import { expect, test } from 'claude-code/testing'

import { blockCells } from '../hooks/blocks'
import { claudeTempRoot, convertedPath, imageNumbers, pasteFile } from '../hooks/find'
import { fitCells, fitRow } from '../hooks/fit'
import { decodeThumb, pngSize } from '../hooks/png'
import { drawsPictures, rendererOf } from '../hooks/terminal'
import { GRAY16, PALETTE, RGBA } from './fixtures'

const bytes = (base64: string) => Uint8Array.from(atob(base64), c => c.charCodeAt(0))
const pixel = (thumb: { width: number; rgb: Uint8Array }, x: number, y: number) => {
  const at = (y * thumb.width + x) * 3
  return [...thumb.rgb.subarray(at, at + 3)]
}
/** A pixel at alpha 128 over the decoder's dark backdrop. */
const halfOver = (c: number) => Math.round((c * 128 + 0x1e * 127) / 255)

function pngHead(width: number, height: number): Uint8Array {
  const head = new Uint8Array(24)
  head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(head.buffer).setUint32(16, width)
  new DataView(head.buffer).setUint32(20, height)
  return head
}

test('the draft names its images in order, each once', () => {
  expect(imageNumbers('look [Image #2] and [Image #1] again [Image #2]')).toEqual([2, 1])
  expect(imageNumbers('[Image 1] [image #3] #4')).toEqual([])
})

test('the temp folder nests under CLAUDE_CODE_TMPDIR, /tmp or %TEMP%', () => {
  expect(claudeTempRoot({ isWindows: false, base: undefined, uid: '501' })).toBe('/tmp/claude-501')
  expect(claudeTempRoot({ isWindows: false, base: '/scratch/', uid: '501' })).toBe('/scratch/claude-501')
  expect(claudeTempRoot({ isWindows: true, base: 'C:\\Temp\\', uid: '' })).toBe('C:\\Temp/claude')
  expect(claudeTempRoot({ isWindows: true, base: undefined, uid: '' })).toBeUndefined()
})

test('a paste is found by its number, not by a longer number with the same start', () => {
  const entries = [
    { name: '12.webp', kind: 'file' },
    { name: '1.webp', kind: 'dir' },
    { name: '1.jpg', kind: 'file' },
  ]
  expect(pasteFile(entries, 1)).toBe('1.jpg')
  expect(pasteFile(entries, 3)).toBeUndefined()
  expect(convertedPath('/t/p/s/images', 4)).toBe('/t/p/s/image-view-4.png')
})

test('a PNG size comes from its IHDR', () => {
  expect(pngSize(pngHead(1630, 632))).toEqual({ width: 1630, height: 632 })
  expect(pngSize(Uint8Array.from('\xff\xd8\xff\xe0 this is a jpeg, not a png', c => c.charCodeAt(0)))).toBeNull()
  expect(pngSize(pngHead(10, 10).subarray(0, 12))).toBeNull()
})

test('a tile keeps its picture\'s shape', () => {
  expect(fitCells({ width: 500, height: 500 })).toEqual({ columns: 12, rows: 6 })
  expect(fitCells({ width: 3000, height: 500 })).toEqual({ columns: 32, rows: 3 })
  expect(fitCells({ width: 100, height: 2000 })).toEqual({ columns: 4, rows: 6 })
  expect(fitCells(null)).toEqual({ columns: 19, rows: 6 })
})

test('a row of tiles shrinks to fit the band', () => {
  const square = { width: 500, height: 500 }
  expect(fitRow([square], 20, 120)).toEqual([{ columns: 12, rows: 6 }])
  // Border and number take 3 rows; the picture gets the rest.
  expect(fitRow([square], 7, 120)).toEqual([{ columns: 8, rows: 4 }])
  // Three 6-row squares need 44 columns; 40 makes them 5 rows.
  expect(fitRow([square, square, square], 20, 40)).toEqual(Array(3).fill({ columns: 10, rows: 5 }))
})

test('tiles too many even at one row end in +N, and a band under 4 rows draws none', () => {
  const square = { width: 500, height: 500 }
  // Five one-row squares take 34 columns, 37 with " +5": four fit in 36.
  expect(fitRow(Array(10).fill(square), 20, 36)).toEqual(Array(4).fill({ columns: 4, rows: 1 }))
  expect(fitRow([square], 3, 120)).toEqual([])
})

test('PNG decoding undoes every row filter', () => {
  const thumb = decodeThumb(bytes(RGBA))!
  expect([thumb.width, thumb.height]).toEqual([64, 40])
  for (const [x, y] of [[0, 0], [31, 7], [5, 39], [20, 22]] as const) {
    expect(pixel(thumb, x, y)).toEqual([x * 4, y * 6, (x * y) % 256])
  }
  for (const [x, y] of [[32, 0], [63, 39], [40, 13]] as const) {
    expect(pixel(thumb, x, y)).toEqual([halfOver(x * 4), halfOver(y * 6), halfOver((x * y) % 256)])
  }
})

test('PNG decoding reads palettes with transparency and 16-bit gray', () => {
  const palette = decodeThumb(bytes(PALETTE))!
  expect(pixel(palette, 0, 0)).toEqual([0x1e, 0x1e, 0x1e])
  expect(pixel(palette, 3, 2)).toEqual([5 * 16, 255 - 5 * 16, (5 * 37) % 256])
  const gray = decodeThumb(bytes(GRAY16))!
  expect(pixel(gray, 5, 2)).toEqual(Array(3).fill(((5 * 8000 + 2 * 1000) % 65536) >> 8))
})

test('a PNG that can\'t be decoded gives no thumbnail', () => {
  const png = bytes(RGBA)
  expect(decodeThumb(png.subarray(0, 40))).toBeNull()
  expect(decodeThumb(new Uint8Array(100))).toBeNull()
  const corrupt = png.slice()
  corrupt.fill(0xff, 60, 200)
  expect(decodeThumb(corrupt)).toBeNull()
})

test('half-block cells average the thumbnail, top pixel in front, bottom behind', () => {
  // 64x40 in 8x2 cells is 8x4 pixels, each the mean of an 8x10 box.
  const thumb = decodeThumb(bytes(RGBA))!
  const words = new Uint32Array(bytes(blockCells(thumb, 8, 2)).buffer)
  expect(words.length).toBe(8 * 2 * 3)
  expect(words[0]).toBe(0x2580)
  const mean = (y0: number, f: (x: number, y: number) => number) => {
    let sum = 0
    for (let y = y0; y < y0 + 10; y++) for (let x = 0; x < 8; x++) sum += f(x, y)
    return Math.round(sum / 80)
  }
  const color = (y0: number) =>
    (mean(y0, x => x * 4) << 16) | (mean(y0, (_, y) => y * 6) << 8) | mean(y0, (x, y) => (x * y) % 256)
  expect(words[1]).toBe(color(0))
  expect(words[2]).toBe(color(10))
})

test('real pictures only where Claude Code draws them', () => {
  expect(drawsPictures({ TERM: 'xterm-kitty' })).toBe(true)
  expect(drawsPictures({ TERM_PROGRAM: 'ghostty' })).toBe(true)
  expect(drawsPictures({ KITTY_WINDOW_ID: '4' })).toBe(true)
  expect(drawsPictures({ TERM: 'xterm-256color', TERM_PROGRAM: 'Apple_Terminal' })).toBe(false)
  expect(drawsPictures({ TERM_PROGRAM: 'vscode' })).toBe(false)
  expect(drawsPictures({ TERM_PROGRAM: 'WezTerm' })).toBe(false)
  expect(drawsPictures({ TERM: 'xterm-kitty', TMUX: '/tmp/tmux-501/default,1,0' })).toBe(false)
  expect(drawsPictures({ TERM: 'xterm-kitty', STY: '1234.pts-0.host' })).toBe(false)
  expect(drawsPictures({ TERM: 'xterm-kitty', CLAUDE_CODE_SESSION_KIND: 'bg' })).toBe(false)
  expect(drawsPictures({ TMUX: '/tmp/tmux-501/default,1,0', CLAUDE_CODE_FORCE_TERMINAL_IMAGES: '1' })).toBe(true)
})

test('the renderer setting beats the variable, which beats the guess', () => {
  expect(drawsPictures({ TERM_PROGRAM: 'iTerm.app', CLAUDE_IMAGE_VIEW_RENDERER: 'image' })).toBe(true)
  expect(drawsPictures({ TERM: 'xterm-kitty', CLAUDE_IMAGE_VIEW_RENDERER: 'blocks' })).toBe(false)
  expect(drawsPictures({ TERM: 'xterm-kitty', CLAUDE_IMAGE_VIEW_RENDERER: 'image' }, 'blocks')).toBe(false)
  expect(drawsPictures({ TERM_PROGRAM: 'vscode' }, 'image')).toBe(true)
  expect(rendererOf('blocks')).toBe('blocks')
  expect(rendererOf('pixels')).toBe('auto')
  expect(rendererOf(undefined)).toBe('auto')
})

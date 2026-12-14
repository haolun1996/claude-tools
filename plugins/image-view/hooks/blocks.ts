// Half-block thumbnails: each cell is ▀ with the upper pixel as its foreground and the lower as
// its background, so a cell shows two pixels.

import type { Thumb } from './png'

const UPPER_HALF = 0x2580

/** The mean color of the thumbnail's pixels under the box [x0, x1) x [y0, y1), as 0xRRGGBB. */
function meanColor(thumb: Thumb, x0: number, x1: number, y0: number, y1: number): number {
  let r = 0
  let g = 0
  let b = 0
  let count = 0
  for (let y = y0; y < Math.min(y1, thumb.height); y++) {
    for (let x = x0; x < Math.min(x1, thumb.width); x++) {
      const at = (y * thumb.width + x) * 3
      r += thumb.rgb[at]!
      g += thumb.rgb[at + 1]!
      b += thumb.rgb[at + 2]!
      count++
    }
  }
  if (count === 0) return 0
  return (Math.round(r / count) << 16) | (Math.round(g / count) << 8) | Math.round(b / count)
}

/** The edges of `parts` equal slices of `length` pixels, each at least one pixel. */
function slices(length: number, parts: number): [number, number][] {
  const edges: [number, number][] = []
  for (let i = 0; i < parts; i++) {
    const start = Math.floor((i * length) / parts)
    edges.push([start, Math.max(start + 1, Math.floor(((i + 1) * length) / parts))])
  }
  return edges
}

/**
 * The `cells` of a `Raster` `columns` x `rows` that draws `thumb`, base64: per cell three
 * 32-bit words, the character, the foreground and the background.
 */
export function blockCells(thumb: Thumb, columns: number, rows: number): string {
  const xs = slices(thumb.width, columns)
  const ys = slices(thumb.height, rows * 2)
  const words = new Uint32Array(columns * rows * 3)
  let at = 0
  for (let row = 0; row < rows; row++) {
    const [top0, top1] = ys[row * 2]!
    const [bottom0, bottom1] = ys[row * 2 + 1]!
    for (const [x0, x1] of xs) {
      words[at++] = UPPER_HALF
      words[at++] = meanColor(thumb, x0, x1, top0, top1)
      words[at++] = meanColor(thumb, x0, x1, bottom0, bottom1)
    }
  }
  return toBase64(new Uint8Array(words.buffer))
}

// The engine has Uint8Array's base64 methods; the bundled lib types don't declare them yet.

export function toBase64(bytes: Uint8Array): string {
  return (bytes as Uint8Array & { toBase64(): string }).toBase64()
}

export function fromBase64(base64: string): Uint8Array {
  return (Uint8Array as unknown as { fromBase64(text: string): Uint8Array }).fromBase64(base64)
}

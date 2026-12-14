import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { PastedImage, StoredThumb } from '../types'
import { blockCells, fromBase64, toBase64 } from './blocks'
import { claudeTempRoot, convertedPath, imageNumbers, pasteFile, viewerCommand } from './find'
import { fitRow } from './fit'
import type { Size } from './fit'
import { decodeThumb, pngSize } from './png'
import { drawsPictures, rendererOf } from './terminal'
import type { Renderer } from './terminal'

// Pasting an image raises no prompt.edit (its tag shows on the next keystroke), so the draft
// is read on a timer instead.
const POLL_MS = 200

// Bump the shape tag when PastedImage changes: it declines what an earlier version stored.
const images = atom({ plugin: 'image-view', key: 'images' } as const, [], { shape: 'images-1' })

/** What one paste's file turned out to be, kept so a poll doesn't read it again. */
type Known = { size: Size | null; thumb: StoredThumb | null }

const memo = {
  renderer: 'auto' as Renderer,
  pictures: undefined as boolean | undefined,
  root: undefined as string | null | undefined,
  dir: undefined as { session: string; path: string } | undefined,
  viewer: undefined as readonly string[] | undefined,
  isPolling: false,
  /** The tags last drawn in full; undefined while a drawn file is missing, so it's looked for again. */
  settled: undefined as string | undefined,
  /** The list last written, so a poll that finds the same tiles doesn't redraw the band. */
  written: undefined as string | undefined,
  known: new Map<string, Known>(),
  /** Files that will never be a PNG (they're longer than a header and don't start like one). */
  notPng: new Set<string>(),
  /** Pastes sips could not convert, so a broken one isn't tried on every poll. */
  unconvertible: new Set<string>(),
}

/** Whether Claude Code draws Image as a picture here, read from the environment once a session. */
async function picturesHere($: EngineInterface): Promise<boolean> {
  memo.pictures ??= drawsPictures(
    {
      TERM: await $.env.get('TERM'),
      TERM_PROGRAM: await $.env.get('TERM_PROGRAM'),
      TMUX: await $.env.get('TMUX'),
      STY: await $.env.get('STY'),
      KITTY_WINDOW_ID: await $.env.get('KITTY_WINDOW_ID'),
      GHOSTTY_RESOURCES_DIR: await $.env.get('GHOSTTY_RESOURCES_DIR'),
      CLAUDE_CODE_FORCE_TERMINAL_IMAGES: await $.env.get('CLAUDE_CODE_FORCE_TERMINAL_IMAGES'),
      CLAUDE_CODE_SESSION_KIND: await $.env.get('CLAUDE_CODE_SESSION_KIND'),
      CLAUDE_IMAGE_VIEW_RENDERER: await $.env.get('CLAUDE_IMAGE_VIEW_RENDERER'),
    },
    memo.renderer,
  )
  return memo.pictures
}

/** Claude Code's temp folder, worked out once. */
async function tempRoot($: EngineInterface): Promise<string | undefined> {
  if (memo.root === undefined) {
    const base = await $.env.get('CLAUDE_CODE_TMPDIR')
    const isWindows = (await $.env.get('OS')) === 'Windows_NT'
    const uid = isWindows ? '' : (await $.process.run(['id', '-u'])).stdout.trim()
    memo.root = claudeTempRoot({ isWindows, base: isWindows ? (base ?? (await $.env.get('TEMP'))) : base, uid }) ?? null
  }
  return memo.root ?? undefined
}

/**
 * The session's paste cache, `<tmp>/<project>/<session>/images`. The project folder is named
 * after a working directory that may have moved since, so it's found by the session id.
 */
async function imagesDir($: EngineInterface): Promise<string | undefined> {
  const session = await $.session.id()
  if (memo.dir?.session === session) return memo.dir.path
  const root = await tempRoot($)
  if (root === undefined) return undefined
  for (const entry of await $.fs.list(root).catch(() => [])) {
    const path = `${root}/${entry.name}/${session}/images`
    if (entry.kind === 'dir' && (await $.fs.exists(path))) {
      memo.dir = { session, path }
      return path
    }
  }
  return undefined
}

/**
 * The PNG to draw for paste `n`. The terminal decodes only PNG, so another format (WebP, JPEG,
 * HEIC, ...) is converted once with macOS's sips; elsewhere it has none.
 */
async function drawablePng($: EngineInterface, dir: string, n: number): Promise<string | undefined> {
  const cached = `${dir}/${n}.png`
  if (await $.fs.exists(cached)) return cached
  const converted = convertedPath(dir, n)
  if (await $.fs.exists(converted)) return converted
  const name = pasteFile(await $.fs.list(dir).catch(() => []), n)
  if (name === undefined || memo.unconvertible.has(`${dir}/${name}`)) return undefined
  const { exitCode } = await $.process
    .run(['sips', '-s', 'format', 'png', '-Z', '800', `${dir}/${name}`, '--out', converted])
    .catch(() => ({ exitCode: 1 }))
  if (exitCode === 0) return converted
  memo.unconvertible.add(`${dir}/${name}`)
  return undefined
}

/** Paste `n` as its tile draws it. */
async function describe($: EngineInterface, dir: string | undefined, n: number): Promise<PastedImage> {
  const none: PastedImage = { n, path: null, size: null, thumb: null }
  const path = dir === undefined ? undefined : await drawablePng($, dir, n)
  if (path === undefined || memo.notPng.has(path)) return none
  let known = memo.known.get(path)
  if (known === undefined) {
    // Over the 4 MiB read limit it still draws, only without its aspect ratio.
    const base64 = await $.fs.read(path, { as: 'bytes' }).then(bytes => bytes.base64, () => undefined)
    if (base64 === undefined) known = { size: null, thumb: null }
    else {
      const size = pngSize(fromBase64(base64.slice(0, 32)))
      if (size === null) {
        // No longer than a header, it may still be being written: look again next poll.
        if (base64.length > 32) memo.notPng.add(path)
        return none
      }
      const thumb = (await picturesHere($)) ? null : decodeThumb(fromBase64(base64))
      known = { size, thumb: thumb && { width: thumb.width, height: thumb.height, rgb: toBase64(thumb.rgb) } }
    }
    memo.known.set(path, known)
  }
  return { n, path, ...known }
}

/** Reads the draft and writes its tiles when they changed. */
async function poll($: EngineInterface) {
  if (memo.isPolling) return
  memo.isPolling = true
  try {
    const numbers = imageNumbers((await $.prompt.read()).text)
    const tags = numbers.join(',')
    if (tags === memo.settled) return
    const dir = numbers.length > 0 ? await imagesDir($) : undefined
    const list: PastedImage[] = []
    for (const n of numbers) list.push(await describe($, dir, n))
    memo.settled = list.every(image => image.path !== null) ? tags : undefined
    const json = JSON.stringify(list)
    if (json === memo.written) return
    await update($, images, () => list)
    memo.written = json
  } finally {
    memo.isPolling = false
  }
}

/** Opens paste `n` as it was cached, in its own format, in the system's image viewer. */
async function openPaste($: EngineInterface, n: number) {
  const dir = await imagesDir($)
  const name = dir === undefined ? undefined : pasteFile(await $.fs.list(dir).catch(() => []), n)
  if (dir === undefined || name === undefined) {
    $.ui.toast(`Image #${n} is no longer in Claude Code's cache`)
    return
  }
  if (memo.viewer === undefined) {
    if ((await $.env.get('OS')) === 'Windows_NT') memo.viewer = viewerCommand('windows')
    else {
      const { stdout } = await $.process.run(['uname', '-s']).catch(() => ({ stdout: '' }))
      memo.viewer = viewerCommand(stdout.trim() === 'Darwin' ? 'darwin' : 'other')
    }
  }
  const command = memo.viewer
  const { exitCode, stderr } = await $.process
    .run([...command, `${dir}/${name}`])
    .catch((error: unknown) => ({ exitCode: 1, stderr: String(error) }))
  // Explorer exits 1 even when it opened the file.
  if (exitCode !== 0 && command[0] !== 'explorer.exe') $.ui.toast(`Image #${n} could not be opened: ${stderr.trim()}`)
}

export const register: Register = (on, options) => {
  memo.renderer = rendererOf(options.renderer)

  on('session.start', async ($, e, next) => {
    memo.pictures = undefined
    $.clock.every(POLL_MS, () => poll($))
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.hasSurvey) return next(e)
    const list = await read($, images)
    if (list.length === 0) return next(e)
    const cells = fitRow(list.map(image => image.size), e.props.maxRows, e.props.bodyColumns)
    if (cells.length === 0) return next(e)
    const below = await next(e)
    const { Box, Button, Image, Raster, Text } = $.ui.resolve(e)

    const picture = (image: PastedImage, columns: number, rows: number) => {
      if (image.path === null) {
        return (
          <Box width={columns} height={rows} alignItems="center" justifyContent="center">
            <Text dimColor wrap="truncate">no preview</Text>
          </Box>
        )
      }
      if (image.thumb !== null) {
        const thumb = { ...image.thumb, rgb: fromBase64(image.thumb.rgb) }
        return <Raster key={`blocks-${image.n}`} columns={columns} rows={rows} cells={blockCells(thumb, columns, rows)} />
      }
      return (
        <Image
          key={`image-${image.n}`}
          source={{ file: image.path, format: 'png' }}
          columns={columns}
          rows={rows}
          alt={`[Image #${image.n}]`}
        />
      )
    }

    const hidden = list.length - cells.length
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" columnGap={1}>
          {cells.map(({ columns, rows }, i) => {
            const image = list[i]!
            const label = <Text dimColor>#{image.n}</Text>
            return (
              <Box key={`tile-${image.n}`} flexDirection="column" alignItems="center" borderStyle="round" borderDimColor>
                {picture(image, columns, rows)}
                {/* A row as wide as the picture: a Button stretches across a column, so its text would sit left. */}
                <Box width={columns} flexDirection="row" justifyContent="center">
                  {image.path === null ? (
                    label
                  ) : (
                    // The number opens the paste: click it, or Tab to it and press Enter.
                    <Button key={`open-${image.n}`} plain onPress={() => openPaste($, image.n)}>
                      {label}
                    </Button>
                  )}
                </Box>
              </Box>
            )
          })}
          {hidden > 0 && <Text dimColor>+{hidden}</Text>}
        </Box>
        {below}
      </Box>
    )
  })
}

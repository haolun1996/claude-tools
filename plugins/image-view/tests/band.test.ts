import { expect, mock, test } from 'claude-code/testing'

import { RGBA } from './fixtures'

// Each test has its own session id: the module keeps what it learns about files between tests.

const GHOSTTY: Record<string, string> = { TERM_PROGRAM: 'ghostty' }
const ENTRY = { size: 0, mtimeMs: 0, isLink: false }
const ran = (stdout: string) => ({
  value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

function pngHead(width: number, height: number): string {
  const head = new Uint8Array(33)
  head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(head.buffer).setUint32(16, width)
  new DataView(head.buffer).setUint32(20, height)
  return btoa(String.fromCharCode(...head))
}

const BAND = {
  plugin: 'image-view',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  surface: 'terminal',
  viewport: { columns: 120, rows: 40 },
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 120, scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

const START = { surface: 'terminal', isInteractive: true, cwd: '/work' } as const

test('a paste shows without another keystroke and clears when the draft does', async ($, on) => {
  const clock = mock.clock(on)
  const dir = '/tmp/claude-501/-work/sess-1/images'
  let draft = 'see [Image #1] [Image #2]'
  on('session.start', () => ({ cwd: '/work' }))
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('env.get', (_, e) => ({ value: GHOSTTY[e.name] }))
  on('process.run', () => ran('501\n'))
  on('session.id', () => ({ value: 'sess-1' }))
  // Another project's folder and a stray file sit beside the one holding this session.
  on('fs.list', () => ({
    value: [
      { name: '-other', kind: 'dir', ...ENTRY },
      { name: 'notes.txt', kind: 'file', ...ENTRY },
      { name: '-work', kind: 'dir', ...ENTRY },
    ],
  }))
  on('fs.exists', (_, e) => ({ value: e.path === dir || e.path === `${dir}/1.png` }))
  on('fs.read', () => ({ value: { base64: pngHead(800, 400) } }))
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine band'] }))

  await $.session.start(START)
  await clock.advance(200)

  const ui = await $.ui.mount(BAND)
  expect((await ui.find({ type: 'Image' }))?.props).toMatchObject({
    source: { file: `${dir}/1.png`, format: 'png' },
    columns: 24,
    rows: 6,
  })
  // #2 has no cached file: a placeholder, not a broken Image.
  expect(await ui.find({ type: 'Text', text: 'no preview' })).toBeDefined()
  await ui.unmount()

  draft = ''
  await clock.advance(200)
  const after = await $.ui.mount(BAND)
  expect(await after.find({ type: 'Image' })).toBeUndefined()
  expect(await after.find({ type: 'Text', text: 'engine band' })).toBeDefined()
})

test('a tile with no preview is neither read again nor redrawn on every poll', async ($, on) => {
  const clock = mock.clock(on)
  const dir = '/tmp/claude-501/-work/sess-2/images'
  const draft = 'see [Image #1] [Image #2]'
  let reads = 0
  let writes = 0
  on('session.start', () => ({ cwd: '/work' }))
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('env.get', (_, e) => ({ value: GHOSTTY[e.name] }))
  on('process.run', () => ran('501\n'))
  on('session.id', () => ({ value: 'sess-2' }))
  on('fs.list', () => ({ value: [{ name: '-work', kind: 'dir', ...ENTRY }] }))
  // #1 is a JPEG under a .png name; #2 was never cached.
  on('fs.exists', (_, e) => ({ value: e.path === dir || e.path === `${dir}/1.png` }))
  on('fs.read', () => {
    reads++
    return { value: { base64: btoa('\xff\xd8\xff\xe0 this is a jpeg, not a png...') } }
  })
  on('state.set', (_, e, next) => {
    writes++
    return next(e)
  })

  await $.session.start(START)
  for (let i = 0; i < 3; i++) await clock.advance(200)

  expect(reads).toBe(1)
  expect(writes).toBe(1)
})

test('tiles that don\'t fit become +N, and a band too short for one draws nothing', async ($, on) => {
  const clock = mock.clock(on)
  const draft = Array.from({ length: 10 }, (_, i) => `[Image #${i + 1}]`).join(' ')
  on('session.start', () => ({ cwd: '/work' }))
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('env.get', (_, e) => ({ value: GHOSTTY[e.name] }))
  on('process.run', () => ran('501\n'))
  on('session.id', () => ({ value: 'sess-3' }))
  on('fs.list', () => ({ value: [{ name: '-work', kind: 'dir', ...ENTRY }] }))
  on('fs.exists', () => ({ value: true }))
  on('fs.read', () => ({ value: { base64: pngHead(500, 500) } }))
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine band'] }))

  await $.session.start(START)
  await clock.advance(200)

  const narrow = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 36 } })
  expect(await narrow.find({ type: 'Text', text: '#4' })).toBeDefined()
  expect(await narrow.find({ type: 'Text', text: '#5' })).toBeUndefined()
  expect(await narrow.find({ type: 'Text', text: '+6' })).toBeDefined()
  await narrow.unmount()

  const short = await $.ui.mount({ ...BAND, props: { ...BAND.props, maxRows: 3 } })
  expect(await short.find({ type: 'Image' })).toBeUndefined()
  expect(await short.find({ type: 'Text', text: /^\+/ })).toBeUndefined()
  expect(await short.find({ type: 'Text', text: 'engine band' })).toBeDefined()
})

test('a file caught mid-write is read again on the next poll', async ($, on) => {
  const clock = mock.clock(on)
  const dir = '/tmp/claude-501/-work/sess-4/images'
  const draft = 'see [Image #1]'
  let reads = 0
  on('session.start', () => ({ cwd: '/work' }))
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('env.get', (_, e) => ({ value: GHOSTTY[e.name] }))
  on('process.run', () => ran('501\n'))
  on('session.id', () => ({ value: 'sess-4' }))
  on('fs.list', () => ({ value: [{ name: '-work', kind: 'dir', ...ENTRY }] }))
  on('fs.exists', () => ({ value: true }))
  // The first read sees only 10 bytes.
  on('fs.read', () => ({ value: { base64: reads++ === 0 ? pngHead(500, 500).slice(0, 16) : pngHead(500, 500) } }))
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine band'] }))

  await $.session.start(START)
  await clock.advance(200)
  await clock.advance(200)

  expect(reads).toBe(2)
  const ui = await $.ui.mount(BAND)
  expect((await ui.find({ type: 'Image' }))?.props).toMatchObject({ source: { file: `${dir}/1.png`, format: 'png' } })
})

test('a webp paste is converted to PNG once and drawn from the copy', async ($, on) => {
  const clock = mock.clock(on)
  const session = '/tmp/claude-501/-work/sess-5'
  const dir = `${session}/images`
  const out = `${session}/image-view-1.png`
  const draft = 'see [Image #1]'
  const converted = new Set<string>()
  const runs: (readonly string[])[] = []
  on('session.start', () => ({ cwd: '/work' }))
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('env.get', (_, e) => ({ value: GHOSTTY[e.name] }))
  on('session.id', () => ({ value: 'sess-5' }))
  on('fs.list', (_, e) => ({
    value:
      e.path === dir
        ? [
            { name: '12.webp', kind: 'file', ...ENTRY },
            { name: '1.webp', kind: 'file', ...ENTRY },
          ]
        : [{ name: '-work', kind: 'dir', ...ENTRY }],
  }))
  on('fs.exists', (_, e) => ({ value: e.path === dir || converted.has(e.path) }))
  on('process.run', (_, e) => {
    if (e.argv[0] === 'id') return ran('501\n')
    runs.push(e.argv)
    converted.add(e.argv.at(-1) ?? '')
    return ran('')
  })
  on('fs.read', () => ({ value: { base64: pngHead(800, 400) } }))
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine band'] }))

  await $.session.start(START)
  await clock.advance(200)
  await clock.advance(200)

  expect(runs).toEqual([['sips', '-s', 'format', 'png', '-Z', '800', `${dir}/1.webp`, '--out', out]])
  const ui = await $.ui.mount(BAND)
  expect((await ui.find({ type: 'Image' }))?.props).toMatchObject({ source: { file: out, format: 'png' }, columns: 24, rows: 6 })
})

for (const [name, env, drawn, notDrawn] of [
  ['a terminal without pictures gets colored half blocks', { TERM_PROGRAM: 'Apple_Terminal' }, 'Raster', 'Image'],
  ['kitty gets the real picture', { TERM: 'xterm-kitty' }, 'Image', 'Raster'],
] as const) {
  test(name, async ($, on) => {
    const clock = mock.clock(on)
    const session = `sess-${drawn}`
    const dir = `/tmp/claude-501/-work/${session}/images`
    on('session.start', () => ({ cwd: '/work' }))
    on('prompt.read', () => ({ value: { text: 'see [Image #1]', cursor: 14 } }))
    on('env.get', (_, e) => ({ value: (env as Record<string, string>)[e.name] }))
    on('process.run', () => ran('501\n'))
    on('session.id', () => ({ value: session }))
    on('fs.list', () => ({ value: [{ name: '-work', kind: 'dir', ...ENTRY }] }))
    on('fs.exists', (_, e) => ({ value: e.path === dir || e.path === `${dir}/1.png` }))
    on('fs.read', () => ({ value: { base64: RGBA } }))
    on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine band'] }))

    await $.session.start(START)
    await clock.advance(200)

    const ui = await $.ui.mount(BAND)
    expect(await ui.find({ type: notDrawn })).toBeUndefined()
    // 64x40: 6 rows, and round(6 * 2 * 64 / 40) = 19 columns.
    expect((await ui.find({ type: drawn }))?.props).toMatchObject({ columns: 19, rows: 6 })
  })
}

for (const [platform, env, root] of [
  ['macOS and Linux', { CLAUDE_CODE_TMPDIR: '/scratch/' }, '/scratch/claude-501'],
  // The test engine resolves paths for the platform it runs on, so %TEMP% is POSIX-style here.
  ['Windows', { OS: 'Windows_NT', TEMP: '/Users/me/AppData/Local/Temp\\' }, '/Users/me/AppData/Local/Temp/claude'],
] as const) {
  test(`on ${platform} the cache is looked for where Claude Code nests its temp folder`, async ($, on) => {
    const clock = mock.clock(on)
    const listed: string[] = []
    on('session.start', () => ({ cwd: '/work' }))
    on('prompt.read', () => ({ value: { text: 'see [Image #1]', cursor: 14 } }))
    on('env.get', (_, e) => ({ value: (env as Record<string, string>)[e.name] }))
    on('process.run', () => ran('501\n'))
    on('session.id', () => ({ value: `sess-${platform}` }))
    on('fs.list', (_, e) => {
      listed.push(e.path)
      return { value: [] }
    })
    on('fs.exists', () => ({ value: false }))

    await $.session.start(START)
    await clock.advance(200)

    expect(listed[0]).toBe(root)
  })
}

test('clicking a tile\'s number opens the cached paste in its own format', async ($, on) => {
  const clock = mock.clock(on)
  const session = '/tmp/claude-501/-work/sess-6'
  const dir = `${session}/images`
  const draft = 'see [Image #2]'
  const runs: (readonly string[])[] = []
  on('session.start', () => ({ cwd: '/work' }))
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('env.get', (_, e) => ({ value: GHOSTTY[e.name] }))
  on('session.id', () => ({ value: 'sess-6' }))
  on('fs.list', (_, e) => ({
    value: e.path === dir ? [{ name: '2.jpg', kind: 'file', ...ENTRY }] : [{ name: '-work', kind: 'dir', ...ENTRY }],
  }))
  on('fs.exists', (_, e) => ({ value: e.path === dir || e.path === `${session}/image-view-2.png` }))
  on('process.run', (_, e) => {
    if (e.argv[0] === 'id') return ran('501\n')
    if (e.argv[0] === 'uname') return ran('Darwin\n')
    runs.push(e.argv)
    return ran('')
  })
  on('fs.read', () => ({ value: { base64: pngHead(800, 400) } }))
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine band'] }))

  await $.session.start(START)
  await clock.advance(200)
  const band = await $.ui.mount(BAND)
  // The tile draws the converted PNG, but the click opens the original JPEG.
  await band.press({ key: 'open-2' })
  expect(runs.at(-1)).toEqual(['open', `${dir}/2.jpg`])
})

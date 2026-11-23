import { expect, test } from 'claude-code/testing'

import { drawBlocks } from '../hooks/blocks'
import { parse } from '../hooks/markdown'
import { styleOf } from '../hooks/options'
import { dot } from '../hooks/rows'

const text = (lines: { text: string }[][]) => lines.map(l => l.map(r => r.text).join(''))
const block = (n: number) => '```js\n' + Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n') + '\n```'

test('short code blocks have no numbers; long ones get a gutter', () => {
  expect(text(drawBlocks(styleOf({}), parse(block(3)), 40))).toEqual(['  line 1', '  line 2', '  line 3'])
  const long = text(drawBlocks(styleOf({}), parse(block(12)), 40))
  expect(long[0]).toBe('   1 line 1')
  expect(long[11]).toBe('  12 line 12')
  expect(text(drawBlocks(styleOf({ lineNumbers: 'always' }), parse(block(2)), 40))[0]).toBe('  1 line 1')
  expect(text(drawBlocks(styleOf({ lineNumbers: 'off' }), parse(block(12)), 40))[0]).toBe('  line 1')
})

test('a block over 40 lines folds to 20 with a button that opens it', () => {
  const style = styleOf({})
  const closed = drawBlocks(style, parse(block(45)), 40)
  expect(closed).toHaveLength(21)
  const toggle = closed[20]?.[1]
  expect(toggle?.text).toBe('+25 more lines')
  expect(toggle?.action?.kind).toBe('fold')
  const id = toggle?.action?.kind === 'fold' ? toggle.action.id : ''
  const open = drawBlocks({ ...style, openFolds: new Set([id]) }, parse(block(45)), 40)
  expect(open).toHaveLength(46)
  expect(open[45]?.[1]?.text).toBe('show less')
  // codeFold open starts whole; off never folds.
  expect(drawBlocks(styleOf({ codeFold: 'open' }), parse(block(45)), 40)).toHaveLength(46)
  expect(drawBlocks(styleOf({ codeFold: 'off' }), parse(block(45)), 40)).toHaveLength(45)
})

test('a footnote mark in a reply is a button that toasts its note', async ($, on) => {
  on('command.register', () => ({ value: { command: 'lumen' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const toasts: string[] = []
  on('ui.toast', (_, e) => (toasts.push(e.text), { value: undefined }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({
    plugin: 'lumen', component: 'AssistantMessage', requestId: 'f1',
    props: { text: 'Fast[^1] code.\n\n[^1]: Measured on M3.', isFirstOfReply: true },
    surface: 'terminal',
  })
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.length).toBeGreaterThan(0)
  const key = buttons[0]?.key ?? ''
  await ui.press({ key })
  expect(toasts).toEqual(['¹ Measured on M3.'])
  await ui.unmount()
})

test('the running dot blinks only when asked', () => {
  expect(dot(styleOf({}), 'running').text).toBe('◌')
  expect(dot(styleOf({ runningDot: 'blink' }), 'running', true).text).toBe('●')
  expect(dot(styleOf({ runningDot: 'blink' }), 'running', false).text).toBe(' ')
  expect(dot(styleOf({ runningDot: 'blink' }), 'done', false).text).toBe('●')
})

// Lines of styled runs to elements: one Text per line, a Text per run inside
// it, a Link around a run that points at a web page, and a Button around a run
// that does something when pressed (a footnote mark, "+N more lines").

import type { ElementTable, RenderElement } from 'claude-code'

import type { Line, Run, RunAction } from './inline'

/** What the drawing does when a run with an action is pressed. */
export type OnAction = (action: RunAction) => unknown

const textProps = (run: Run) => ({
  ...(run.color !== undefined ? { color: run.color } : {}),
  ...(run.bg !== undefined ? { backgroundColor: run.bg } : {}),
  ...(run.bold ? { bold: true as const } : {}),
  ...(run.italic ? { italic: true as const } : {}),
  ...(run.strike ? { strikethrough: true as const } : {}),
  ...(run.underline ? { underline: true as const } : {}),
  ...(run.dim ? { dimColor: true as const } : {}),
})

const runElement = (el: ElementTable, run: Run): RenderElement => {
  const { Text, Link } = el
  const text = <Text {...textProps(run)}>{run.text}</Text>
  return run.href !== undefined ? <Link href={run.href}>{text}</Link> : text
}

const actionKey = (a: RunAction, n: number) => (a.kind === 'fold' ? `fold-${a.id}` : `note-${n}-${a.text.slice(0, 24)}`)

export const lineElement = (el: ElementTable, line: Line, onAction?: OnAction, row = 0): RenderElement => {
  const { Text, Box, Button } = el
  if (line.length === 0) return <Text> </Text>
  const picture = line.find(r => r.image !== undefined)?.image
  if (picture !== undefined && 'Image' in el) {
    const { Image } = el
    return <Image source={{ png: picture.png }} columns={picture.columns} rows={picture.rows} alt={picture.alt} />
  }
  if (onAction === undefined || !line.some(r => r.action !== undefined)) {
    return <Text wrap="truncate-end">{line.map(run => runElement(el, run))}</Text>
  }
  // A line holding buttons: runs between them as Text, each action run a plain Button.
  const parts: RenderElement[] = []
  let plain: Run[] = []
  const flush = () => {
    if (plain.length > 0) parts.push(<Text wrap="truncate-end">{plain.map(run => runElement(el, run))}</Text>)
    plain = []
  }
  line.forEach((run, n) => {
    const action = run.action
    if (action === undefined) {
      plain.push(run)
      return
    }
    flush()
    parts.push(
      <Button key={`${actionKey(action, row * 1000 + n)}`} plain onPress={() => onAction(action)}>
        <Text {...textProps(run)}>{run.text}</Text>
      </Button>,
    )
  })
  flush()
  return <Box flexDirection="row">{parts}</Box>
}

export const linesElement = (el: ElementTable, lines: readonly Line[], onAction?: OnAction): RenderElement => {
  const { Box } = el
  return <Box flexDirection="column">{lines.map((l, n) => lineElement(el, l, onAction, n))}</Box>
}

// /lumen config: a pane with each style and a button per choice. A press
// saves the setting, the mod reloads with it and the sample on top redraws.

import type { ElementTable, EngineInterface, RenderElement } from 'claude-code'

import { drawBlocks } from './blocks'
import { chatLines, hasLabel, isHugging } from './chat'
import type { Line, Run } from './inline'
import { parse } from './markdown'
import type { Style } from './options'
import {
  BUBBLE_LABELS, CLOCKS, CODE_FOLDS, CODE_STYLES, LINE_NUMBERS, RUNNING_DOTS, DIFF_STYLES, HEADING_STYLES, LIST_MARKERS, PIE_STYLES, PROMPT_STYLES,
  REPLY_STYLES, TABLE_LAYOUTS, TABLE_STYLES, TASK_STYLES, TOOL_OUTPUTS, TOOL_STYLES,
} from './options'
import { THEME_NAMES } from './theme'
import { linesElement } from './view'
import { lineWidth, wrap } from './wrap'

export const CONFIG_PANE = 'lumen-config'

type Step = { key: string; title: string; choices: readonly string[]; current: (s: Style) => string }

const STEPS: Step[] = [
  { key: 'theme', title: 'Theme', choices: THEME_NAMES, current: s => s.themeName.replace(/^random.*/, 'random') },
  { key: 'promptStyle', title: 'Your prompts', choices: PROMPT_STYLES, current: s => s.promptStyle },
  { key: 'replyStyle', title: 'Replies', choices: REPLY_STYLES, current: s => s.replyStyle },
  { key: 'tableStyle', title: 'Tables', choices: TABLE_STYLES, current: s => s.tableStyle },
  { key: 'codeStyle', title: 'Code blocks', choices: CODE_STYLES, current: s => s.codeStyle },
  { key: 'lineNumbers', title: 'Code line numbers', choices: LINE_NUMBERS, current: s => s.lineNumbers },
  { key: 'codeFold', title: 'Long code blocks', choices: CODE_FOLDS, current: s => s.codeFold },
  { key: 'toolStyle', title: 'Tool rows', choices: TOOL_STYLES, current: s => s.toolStyle },
  { key: 'toolOutput', title: 'Tool output', choices: TOOL_OUTPUTS, current: s => s.toolOutput },
  { key: 'diffStyle', title: 'Diffs', choices: DIFF_STYLES, current: s => s.diffStyle },
  { key: 'runningDot', title: 'Running dot', choices: RUNNING_DOTS, current: s => s.runningDot },
  { key: 'headingStyle', title: 'Headings', choices: HEADING_STYLES, current: s => s.headingStyle },
  { key: 'tableLayout', title: 'Table layout', choices: TABLE_LAYOUTS, current: s => s.tableLayout },
  { key: 'taskStyle', title: 'Task lists', choices: TASK_STYLES, current: s => s.taskStyle },
  { key: 'listMarker', title: 'List markers', choices: LIST_MARKERS, current: s => s.listMarker },
  { key: 'bubbleLabels', title: 'Bubble labels', choices: BUBBLE_LABELS, current: s => s.bubbleLabels },
  { key: 'clock', title: 'Clock', choices: CLOCKS, current: s => s.clock },
  { key: 'pieStyle', title: 'Pie charts', choices: PIE_STYLES, current: s => s.pieStyle },
]

const tint = (text: string, color: string | undefined, extra: Omit<Run, 'text' | 'color'> = {}): Run =>
  color === undefined ? { text, ...extra } : { text, color, ...extra }

/** A prompt and a reply in the chosen prompt and reply styles, so those choices show in the pane. */
export const chatPreview = (style: Style, columns: number): Line[] => {
  const t = style.theme
  const out: Line[] = []
  const label = (text: string, color: string | undefined): Line[] => (style.bubbleLabels === 'off' ? [] : [[tint(text, color, { bold: true })]])

  if (style.promptStyle === 'off') out.push([{ text: '> fix the failing build', dim: true }])
  else {
    const look = style.promptStyle
    const lines = chatLines(look, w => wrap([tint('fix the failing build', t.promptText ?? t.heading)], w), {
      columns, maxInner: Math.max(10, Math.floor(columns * 0.75) - 4), border: t.promptBorder, fill: t.promptFill, accent: t.accent,
    })
    const head = hasLabel(look) ? label(style.bubbleLabels === 'large' ? 'You ⬤ ' : 'You ●', t.promptBorder) : []
    const all = [...head, ...lines]
    // Hugging looks sit on the right, as they do in the chat.
    out.push(...(isHugging(look) ? all.map(l => [{ text: ' '.repeat(Math.max(0, columns - lineWidth(l))) }, ...l]) : all))
  }
  out.push([])

  const reply: Line = [{ text: 'Fixed: the test now passes in ' }, tint('120 ms', t.number), { text: '.' }]
  if (style.replyStyle === 'off') {
    out.push([tint('● ', t.accent), ...reply])
    return out
  }
  const look = style.replyStyle
  if (hasLabel(look)) out.push(...label(style.bubbleLabels === 'large' ? '⬤  Claude' : '● Claude', t.replyBorder ?? 'claude'))
  out.push(...chatLines(look, w => wrap(reply, w), { columns, maxInner: columns - 4, border: t.replyBorder ?? 'claude', fill: t.replyFill, accent: t.replyBorder ?? t.accent }))
  return out
}

const SAMPLE = `## Sample

Some **bold**, *italic* and \`code\`, version v2.1.0 in ~/src/app.ts.

- [x] done
- [ ] to do

| Name | Time |
|---|---:|
| build | 120 ms |

\`\`\`bash
npm test -- --watch
\`\`\``

/** Saves one setting; the mod reloads with it. */
export async function choose($: EngineInterface, key: string, value: string): Promise<void> {
  const saved = await $.config.set({ key: `lumen.${key}`, value }).catch((err: unknown) => ({ deny: String(err) }))
  if ('deny' in saved && saved.deny) $.ui.toast(`Could not save ${key}: ${saved.deny}`)
}

export async function drawConfig($: EngineInterface, el: ElementTable, style: Style, columns: number): Promise<RenderElement> {
  const { Box, Text, Button } = el
  const t = style.theme
  return (
    <Box flexDirection="column">
      <Text dimColor>Press a choice to save it. The sample redraws in the new look.</Text>
      <Box marginTop={1}>{linesElement(el, chatPreview(style, Math.max(30, columns - 2)))}</Box>
      <Box marginTop={1}>{linesElement(el, drawBlocks(style, parse(SAMPLE), Math.max(20, columns - 2)))}</Box>
      {STEPS.map(step => {
        const now = step.current(style)
        return (
          <Box flexDirection="column" marginTop={1}>
            <Text bold {...(t.heading !== undefined ? { color: t.heading } : {})}>{step.title}</Text>
            <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
              {step.choices.map(choice => (
                <Button key={`${step.key}-${choice}`} onPress={() => choose($, step.key, choice)}>
                  {choice === now ? `● ${choice}` : `○ ${choice}`}
                </Button>
              ))}
            </Box>
          </Box>
        )
      })}
    </Box>
  )
}

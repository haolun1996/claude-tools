// The chat's look: bubbles and frames around prompts and replies, the clock,
// and durations.

import type { Line, Run } from './inline'
import type { Clock } from './options'
import { lineWidth, padLine } from './wrap'

const colorOf = (color: string | undefined): Omit<Run, 'text'> => (color === undefined ? {} : { color })

/** Gives runs without a background the fill, and pads each line to `inner` with it. */
const filled = (lines: Line[], inner: number, fill: string | undefined): Line[] =>
  lines.map(l => {
    const withBg = fill === undefined ? l : l.map(r => (r.bg === undefined ? { ...r, bg: fill } : r))
    return padLine(withBg, inner, fill === undefined ? {} : { bg: fill })
  })

/** A rounded frame around lines, filled inside when `fill` is given. */
export const bubble = (lines: Line[], inner: number, border: string | undefined, fill: string | undefined): Line[] => {
  const b = { ...colorOf(border), ...(border === undefined ? { dim: true } : {}) }
  const pad: Run = { text: ' ', ...(fill !== undefined ? { bg: fill } : {}) }
  return [
    [{ ...b, text: `╭${'─'.repeat(inner + 2)}╮` }],
    ...filled(lines, inner, fill).map(l => [{ ...b, text: '│' }, pad, ...l, pad, { ...b, text: '│' }]),
    [{ ...b, text: `╰${'─'.repeat(inner + 2)}╯` }],
  ]
}

/** Lines on a fill to the edge, with half blocks as soft top and bottom edges. */
export const solid = (lines: Line[], inner: number, fill: string): Line[] => {
  const edge = (top: boolean): Line => [{ text: (top ? '▄' : '▀').repeat(inner + 2), color: fill }]
  // The side cells are full blocks in the fill color, not spaces on a fill: a
  // terminal may stretch a row's leading background a cell past where it starts,
  // so a row that opens on a background would stick out past the half-block edges.
  const pad: Run = { text: '█', color: fill }
  return [edge(true), ...filled(lines, inner, fill).map(l => [pad, ...l, pad]), edge(false)]
}

/** The widest line, at least `min`. */
export const widest = (lines: readonly Line[], min = 1) => Math.max(min, ...lines.map(lineWidth))

/** "6m 20s", "1h 5m", "42s", "850ms". */
export const formatDuration = (ms: number): string => {
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = Math.round(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${sec}s`
  return `${sec}s`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * A time of day as the clock option reads it, in the user's time zone (`offsetMinutes`
 * east of UTC); a time from another day than `now` gets its date.
 */
export const formatTime = (at: number, now: number, offsetMinutes: number, clock: Exclude<Clock, 'off'>): string => {
  const local = new Date(at + offsetMinutes * 60_000)
  const today = new Date(now + offsetMinutes * 60_000)
  const h = local.getUTCHours()
  const m = String(local.getUTCMinutes()).padStart(2, '0')
  const time = clock === '24h' ? `${String(h).padStart(2, '0')}:${m}` : `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'AM' : 'PM'}`
  const sameDay = local.getUTCFullYear() === today.getUTCFullYear() && local.getUTCMonth() === today.getUTCMonth() && local.getUTCDate() === today.getUTCDate()
  return sameDay ? time : `${MONTHS[local.getUTCMonth()]} ${local.getUTCDate()} ${time}`
}

/** "+0800" or "-0530" to minutes east of UTC. */
export const parseOffset = (text: string): number => {
  const m = /^([+-])(\d{2})(\d{2})$/.exec(text.trim())
  if (!m) return 0
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
}

export type ChatLook = 'bubble' | 'solid' | 'framed' | 'wide' | 'bar' | 'chevron'

/** Whether a look draws a label (You ● / ● Claude) over it. */
export const hasLabel = (look: ChatLook) => look === 'bubble' || look === 'solid' || look === 'framed' || look === 'wide'

/** Whether a look hugs its text (and so can sit on the right); wide, bar and chevron span the row. */
export const isHugging = (look: ChatLook) => look === 'bubble' || look === 'solid' || look === 'framed'

/**
 * One prompt or reply in a chat look, the same for both sides: `draw(width)`
 * lays the body out at a width, and the look frames it.
 * - bubble: a frame with a fill, as wide as the text (up to `maxInner`)
 * - solid: the fill to the edges with half blocks, no frame
 * - framed: the frame alone
 * - wide: the frame across the whole row
 * - bar: a colored ▌ down the left
 * - chevron: a bold ❯ before the first line
 */
export const chatLines = (
  look: ChatLook,
  draw: (width: number) => Line[],
  o: { columns: number; maxInner: number; border: string | undefined; fill: string | undefined; accent: string | undefined },
): Line[] => {
  const mark = (text: string, color: string | undefined, bold = false): Run => ({ text, ...colorOf(color), ...(bold ? { bold: true } : {}) })
  if (look === 'bar') return draw(o.columns - 2).map(l => [mark('▌ ', o.border), ...l])
  if (look === 'chevron') return draw(o.columns - 2).map((l, n) => [mark(n === 0 ? '❯ ' : '  ', o.accent, true), ...l])
  if (look === 'wide') {
    const inner = Math.max(10, o.columns - 4)
    return bubble(draw(inner), inner, o.border, undefined)
  }
  const lines = draw(o.maxInner)
  const inner = Math.min(o.maxInner, widest(lines, 10))
  if (look === 'solid' && o.fill !== undefined) return solid(lines, inner, o.fill)
  return bubble(lines, inner, o.border, look === 'bubble' ? o.fill : undefined)
}

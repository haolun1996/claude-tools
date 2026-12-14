// Whether Claude Code's Image element draws a picture here. It decides that itself and does
// not tell mods, so this repeats its rule from the environment it reads.

export const RENDERERS = ['auto', 'image', 'blocks'] as const
export type Renderer = (typeof RENDERERS)[number]

export type TerminalEnv = {
  TERM?: string
  TERM_PROGRAM?: string
  TMUX?: string
  STY?: string
  KITTY_WINDOW_ID?: string
  GHOSTTY_RESOURCES_DIR?: string
  CLAUDE_CODE_FORCE_TERMINAL_IMAGES?: string
  CLAUDE_CODE_SESSION_KIND?: string
  CLAUDE_IMAGE_VIEW_RENDERER?: string
}

/** A setting or variable read as a renderer; anything else is `auto`. */
export function rendererOf(value: unknown): Renderer {
  return RENDERERS.find(renderer => renderer === value) ?? 'auto'
}

/**
 * True for real pictures, false for half blocks. The `renderer` setting decides when it is not
 * `auto`, then CLAUDE_IMAGE_VIEW_RENDERER. Otherwise Claude Code's rule: always when
 * CLAUDE_CODE_FORCE_TERMINAL_IMAGES is set; never in tmux, screen or a background session;
 * else only in kitty and Ghostty, which it knows by name (WezTerm and the like get alt text).
 */
export function drawsPictures(env: TerminalEnv, setting: Renderer = 'auto'): boolean {
  const chosen = setting !== 'auto' ? setting : rendererOf(env.CLAUDE_IMAGE_VIEW_RENDERER)
  if (chosen !== 'auto') return chosen === 'image'
  if (env.CLAUDE_CODE_FORCE_TERMINAL_IMAGES) return true
  if (env.TMUX || env.STY || env.CLAUDE_CODE_SESSION_KIND === 'bg') return false
  if (env.KITTY_WINDOW_ID || env.GHOSTTY_RESOURCES_DIR) return true
  return /kitty|ghostty/i.test(env.TERM ?? '') || /^ghostty$/i.test(env.TERM_PROGRAM ?? '')
}

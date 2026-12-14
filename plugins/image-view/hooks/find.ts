// Where Claude Code keeps pasted images, and the pure parts of finding one.

export type Entry = { name: string; kind: string }

/** The image numbers a draft's `[Image #n]` tags name, first appearance first, each once. */
export function imageNumbers(draft: string): number[] {
  const numbers: number[] = []
  for (const match of draft.matchAll(/\[Image #(\d+)\]/g)) {
    const n = Number(match[1])
    if (!numbers.includes(n)) numbers.push(n)
  }
  return numbers
}

/**
 * Claude Code's own temp folder: `<base>/claude-<uid>`, or `<base>\claude` on Windows.
 * `base` is CLAUDE_CODE_TMPDIR when set (the folder Claude Code nests its own in), else
 * /tmp, or %TEMP% on Windows. Undefined when Windows gives no base.
 */
export function claudeTempRoot(at: { isWindows: boolean; base: string | undefined; uid: string }): string | undefined {
  if (at.isWindows) return at.base === undefined ? undefined : `${at.base.replace(/[\\/]+$/, '')}/claude`
  return `${(at.base ?? '/tmp').replace(/\/+$/, '')}/claude-${at.uid}`
}

/** The cached file of paste `n` among a folder's entries (`<n>.png`, `<n>.webp`, ...). */
export function pasteFile(entries: readonly Entry[], n: number): string | undefined {
  return entries.find(entry => entry.kind === 'file' && entry.name.startsWith(`${n}.`))?.name
}

/** Where a non-PNG paste's converted copy goes: beside the session's `images` folder. */
export function convertedPath(imagesDir: string, n: number): string {
  return `${imagesDir.replace(/\/images$/, '')}/image-view-${n}.png`
}

/** The command that opens a file in the system's viewer: open, xdg-open or Explorer. */
export function viewerCommand(system: 'windows' | 'darwin' | 'other'): readonly string[] {
  if (system === 'windows') return ['explorer.exe']
  return system === 'darwin' ? ['open'] : ['xdg-open']
}

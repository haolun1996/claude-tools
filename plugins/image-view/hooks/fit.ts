// Sizing the tiles: each keeps its picture's shape, and the row always fits the band.

export type Size = { width: number; height: number }
export type Cells = { columns: number; rows: number }

/** The tallest a picture gets, in cell rows. */
const MAX_ROWS = 6
const MAX_COLUMNS = 32
const MIN_COLUMNS = 4
/** A cell is about twice as tall as it is wide. */
const CELL_ASPECT = 2
/** The shape of a paste whose size is unknown. */
const DEFAULT_SIZE: Size = { width: 16, height: 10 }
/** A tile's border on each side, plus its number under the picture. */
const CHROME_ROWS = 3
const CHROME_COLUMNS = 2
const GAP = 1

/** The picture box of a tile at most `maxRows` tall, in the picture's aspect ratio. */
export function fitCells(size: Size | null, maxRows = MAX_ROWS): Cells {
  const { width, height } = size ?? DEFAULT_SIZE
  const wanted = Math.round((maxRows * CELL_ASPECT * width) / height)
  if (wanted <= MAX_COLUMNS) return { columns: Math.max(MIN_COLUMNS, wanted), rows: maxRows }
  // Too wide: cap the width and give up rows to keep the shape.
  const rows = Math.max(1, Math.round((MAX_COLUMNS * height) / (CELL_ASPECT * width)))
  return { columns: MAX_COLUMNS, rows: Math.min(rows, maxRows) }
}

/** Columns a row of tiles takes, with a `+N` label after it when `hidden` > 0. */
function rowColumns(cells: readonly Cells[], hidden: number): number {
  let total = 0
  for (const cell of cells) total += cell.columns + CHROME_COLUMNS
  total += GAP * Math.max(0, cells.length - 1)
  return hidden > 0 ? total + GAP + `+${hidden}`.length : total
}

/**
 * The picture boxes of one row of tiles that fits the band whole, so it never scrolls: the
 * tallest tiles that fit `maxRows` with their chrome and `bodyColumns` side by side. When even
 * one-row tiles are too wide, the first ones that fit beside a `+N` for the rest; none when the
 * band can't hold one tile.
 */
export function fitRow(sizes: readonly (Size | null)[], maxRows: number, bodyColumns: number): Cells[] {
  const tallest = Math.min(MAX_ROWS, maxRows - CHROME_ROWS)
  if (tallest < 1) return []
  for (let rows = tallest; rows > 1; rows--) {
    const cells = sizes.map(size => fitCells(size, rows))
    if (rowColumns(cells, 0) <= bodyColumns) return cells
  }
  const cells = sizes.map(size => fitCells(size, 1))
  for (let shown = cells.length; shown > 0; shown--) {
    if (rowColumns(cells.slice(0, shown), cells.length - shown) <= bodyColumns) return cells.slice(0, shown)
  }
  return []
}

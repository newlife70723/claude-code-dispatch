import { cellsOf } from './util'
/** `text` centred in `cells` (the extra cell, where odd, on the right). */
export const centredOf = (text: string, cells: number): string => {
  const left = Math.max(0, Math.floor((cells - text.length) / 2))

  return `${' '.repeat(left)}${text}`.padEnd(cells)
}

/** A path made to fit `room` cells: its end kept, `…` in front where it is cut. */
/**
 * A text cut into lines of at most `cells` cells (a wide character counts two), for a table cell
 * whose wrapped lines keep its indent. Breaks after a space where one lies in the line's second half,
 * else at the cell limit. Never an empty list.
 */
export function wrapCellsOf(text: string, cells: number): string[] {
  const room = Math.max(1, cells)
  const lines: string[] = []
  let line = ''
  let used = 0
  for (const char of text.replace(/\s+/g, ' ').trim()) {
    const width = cellsOf(char)
    if (used + width > room) {
      const space = line.lastIndexOf(' ')
      if (char !== ' ' && space >= line.length / 2) {
        lines.push(line.slice(0, space))
        line = line.slice(space + 1)
      } else {
        lines.push(line.trimEnd())
        line = ''
      }
      used = cellsOf(line)
      if (char === ' ' && line === '') continue
    }
    line += char
    used += width
  }
  lines.push(line)

  return lines
}

/**
 * A path cut to `room` terminal cells from the left, its end kept: `…` and the last folders. A wide
 * character (CJK, a full-width bracket) counts two cells, so a cut path never runs past `room`.
 */
export function shortPathOf(path: string, room: number): string {
  if (cellsOf(path) <= room) return path
  const chars = [...path]
  let used = 0
  let start = chars.length
  while (start > 0 && used + cellsOf(chars[start - 1] ?? '') <= Math.max(1, room - 1)) {
    start--
    used += cellsOf(chars[start] ?? '')
  }
  const tail = chars.slice(start).join('')
  const cut = tail.search(/[\\/]/)

  // Cut at a folder boundary where one is near, so the end reads as whole folders.
  return `…${cut > 0 && cut < tail.length - 4 ? tail.slice(cut) : tail}`
}

/**
 * Main keys (blocks with no frame) packed into rows that fit `room` cells: each
 * key takes its label's cells, one cell between keys; a key never splits.
 */
export function keyRowsOf<T extends { label: string }>(keys: readonly T[], room: number): T[][] {
  const rows: T[][] = []
  let used = 0
  for (const key of keys) {
    const width = key.label.length
    const row = rows.at(-1)
    if (row !== undefined && used + 1 + width <= room) {
      row.push(key)
      used += 1 + width
    } else {
      rows.push([key])
      used = width
    }
  }

  return rows
}

// ---- tab icons ------------------------------------------------------------------

/** A #rrggbb colour mixed toward `toward` by `amount` (0: as is, 1: all `toward`). */
export function mixColour(colour: string, toward: string, amount: number): string {
  const parse = (hex: string): number[] => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16))
  const [a, b] = [parse(colour), parse(toward)]
  if (a.some(Number.isNaN) || b.some(Number.isNaN)) return colour

  return `#${a.map((one, at) => Math.round(one + ((b[at] ?? one) - one) * amount).toString(16).padStart(2, '0')).join('')}`
}

/** A colour as drawn: as is, or dimmed toward `dimTo` where given. */
export const dimmedOf = (colour: string, dimTo?: string): string => (dimTo === undefined ? colour : mixColour(colour, dimTo, 0.45))

/** A run of cells drawn alike. */
/** A run of an icon's row; `isMargin`: the figure column's margin round the picture, not the picture. */
export type IconRun = { text: string; colour?: string; background?: string; isInverse?: boolean; isBold?: boolean; isMargin?: boolean }

/** Adds a cell to a row's runs, joining it to the last run where it is drawn alike. */
function pushRun(runs: IconRun[], one: IconRun): void {
  const last = runs.at(-1)
  if (last !== undefined && last.colour === one.colour && last.background === one.background && last.isInverse === one.isInverse) last.text += one.text
  else runs.push(one)
}

// ---- pixel icons ----------------------------------------------------------------
//
// A tab's icon as pixels in half blocks: a letter of the palette per pixel,
// '.' none (the pane's own background, nothing drawn); one cell a pixel
// across, two pixels to a cell down (▄ in the lower pixel's colour, the
// upper's as its background), so a pixel is about square: 8 × 8 pixels take
// 8 cells × 4 rows. Each icon is drawn by hand, in one colour, nothing drawn
// outside its shape. The English label goes under it.
//
// No seams: a font's blocks can be lower than the cell (Menlo's █ and ▀ end 2.5 px
// short of its top at 16; ▄ reaches its bottom), and the terminal's ground then
// shows as a line. So a full cell is a space on a ground, a cell of two colours is ▄
// on one, and ▀ stays only where nothing is drawn above it. Under a pixel, an upper
// pixel alone is an inverse ▄: the colour is the ground, the lower half the terminal's own.

export type PixelIcon = { rows: string[]; palette: Record<string, string> }

/** A pixel icon's width in cells: one a pixel. */
export const pixelCellsOf = (icon: PixelIcon): number => Math.max(0, ...icon.rows.map(row => row.length))

/** A pixel icon's rows as the pane draws them (two pixel rows to a cell row), each as runs; dimmed toward `dimTo` where given, but for the palette letters in `bright`. */
export function pixelLinesOf(icon: PixelIcon, dimTo?: string, bright: readonly string[] = []): IconRun[][] {
  const colourOf = (pixel: string | undefined): string | undefined => {
    const colour = pixel === undefined ? undefined : icon.palette[pixel]

    return colour === undefined ? undefined : dimmedOf(colour, pixel !== undefined && bright.includes(pixel) ? undefined : dimTo)
  }
  const lines: IconRun[][] = []
  for (let y = 0; y < icon.rows.length; y += 2) {
    const [upper, lower] = [icon.rows[y] ?? '', icon.rows[y + 1] ?? '']
    const runs: IconRun[] = []
    for (let x = 0; x < upper.length; x++) {
      const [top, bottom] = [colourOf(upper[x]), colourOf(lower[x])]
      if (top === undefined && bottom === undefined) pushRun(runs, { text: ' ' })
      else if (bottom === undefined) pushRun(runs, y > 0 && colourOf(icon.rows[y - 1]?.[x]) !== undefined ? { text: '▄', colour: top, isInverse: true } : { text: '▀', colour: top })
      else if (top === undefined) pushRun(runs, { text: '▄', colour: bottom })
      else if (top === bottom) pushRun(runs, { text: ' ', background: top })
      else pushRun(runs, { text: '▄', colour: bottom, background: top })
    }
    lines.push(runs)
  }

  return lines
}

// ---- the busy snake and the count badge -------------------------------------------

/** The palette letter of the snake's lit pixels (drawn bright, never dimmed). */
export const LIT = '*'

/** How many pixels of the outline the snake lights. */
export const SNAKE_LENGTH = 3

/** Where the snake's head is now on a path of `length` pixels: one step each `stepMs`, from the clock. */
export const snakeAtOf = (length: number, stepMs: number, now: number): number => (length === 0 ? 0 : Math.floor(now / stepMs) % length)

/** The icon with SNAKE_LENGTH pixels of `path` (x, y), ending at `head`, lit in `colour`. */
export function litOf(icon: PixelIcon, path: readonly (readonly [number, number])[], head: number, colour: string): PixelIcon {
  const rows = icon.rows.map(row => [...row])
  for (let back = 0; back < Math.min(SNAKE_LENGTH, path.length); back++) {
    const [x, y] = path[(head - back + path.length) % path.length] ?? [0, 0]
    const row = rows[y]
    if (row !== undefined && x < row.length) row[x] = LIT
  }

  return { rows: rows.map(row => row.join('')), palette: { ...icon.palette, [LIT]: colour } }
}

/** A count as a badge: '' for none, the digit, or 9+ past nine. */
export const badgeTextOf = (count: number): string => (count <= 0 ? '' : count > 9 ? '9+' : String(count))

/** A row's runs with its last `cells` cells taken off (to make room for a badge in the corner). */
export function trimRunsOf(runs: readonly IconRun[], cells: number): IconRun[] {
  const kept = runs.map(run => ({ ...run }))
  let left = cells
  while (left > 0 && kept.length > 0) {
    const last = kept[kept.length - 1] as IconRun
    const chars = [...last.text]
    if (chars.length <= left) {
      left -= chars.length
      kept.pop()
    } else {
      last.text = chars.slice(0, chars.length - left).join('')
      left = 0
    }
  }

  return kept
}

// ---- label + value rows (0.1.56) --------------------------------------------------
//
// Every "label  value" row of the pane (the TASK tab's facts, a module's settings rows, the FOLDER panel, PROXY, SETTINGS)
// takes its label column from here: one width for all rows of a block, that of its widest label (at least the
// block's usual width), so no label wraps and every value starts in the same column; a value too long for its
// column wraps at that column (hanging indent), never under the label.

/** The least a value column keeps: below it the labels give way (cut with …), never the values. */
export const VALUE_LEAST = 16
/** The least a label column keeps, cut or not (a cell, three of the name and …, a cell). */
export const LABEL_LEAST = 6

/**
 * The label column for a block's rows: `pad` cells beside the widest label (`least` at the least), within
 * `cells` so that the values keep VALUE_LEAST; on a pane too narrow for both, the labels give way to LABEL_LEAST.
 */
export function labelColumnOf(names: readonly string[], cells: number, least: number, pad = 2): number {
  const widest = Math.max(least, ...names.map(name => cellsOf(name) + pad))

  return Math.max(Math.min(LABEL_LEAST, widest), Math.min(widest, cells - VALUE_LEAST))
}

/** A label in its column: `lead` cells before it, cut with … where it is wider than the column allows, padded by cells. */
export function labelTextOf(name: string, column: number, lead = 1): string {
  const room = Math.max(1, column - lead - 1)
  let text = name
  if (cellsOf(name) > room) {
    text = ''
    for (const char of name) {
      if (cellsOf(`${text}${char}…`) > room) break
      text += char
    }
    text += '…'
  }
  const line = `${' '.repeat(lead)}${text}`

  return `${line}${' '.repeat(Math.max(0, column - cellsOf(line)))}`
}

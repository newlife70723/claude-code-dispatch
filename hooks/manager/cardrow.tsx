import { AMBER, GREEN, MUTED, TRACK } from '../core/constants'
import { RED } from '../core/board'
import { cellsOf, fitCells } from '../core/util'

// ---- a collapsed task card: one row (README, Design: a card row) -------------
//
//   [ fe-keys      ] needs you 3h      63%  ✉ 1  » ✓ ↑ ▾
//   chip             gauge box                keys
//
// The chip: the task's name on a solid ground of its own colour (edgeColourOf, the colour its
// replies get in the conversation), one width for every card. The gauge box: its ground IS the
// context fill, a tint of the task's colour fading from the chip's side up to the fill, then a
// faint ground to its end; the status word and the age at its left, the % at its right end. The
// keys outside it. Each text over the tint keeps its colour where it reads (3:1); else it is lifted
// toward the ink, keeping its hue, so a loud red word stays red. Pure: no engine, tested alone.

/** The chip's dark ink (the conversation's tag chip draws the same). */
export const CHIP_INK = '#1b1a17'

/** The light ink: on a dark ground (a done card's chip, a lifted word). */
export const INK = '#d6dae4'

/** The dark ground the tints are mixed toward (a dark terminal's). */
export const BASE = '#1b1f27'

/** The dim grey of the age and of a kept % (not live): reads at 3:1 on the box's faint ground of every task colour (#2109 ②: #6b7385 before, on a fainter ground). */
export const KEPT = '#7a8294'

/** The least contrast a chip's ink has on its ground, and a text on the box's tint. */
export const CHIP_CONTRAST = 4.5
export const BOX_CONTRAST = 3

/** A run of text in one look: the row is built of these, so its width can be counted. */
export type Run = { text: string; color?: string; ground?: string; isBold?: boolean }

/** The cells a list of runs takes. */
export const runsCells = (runs: readonly Run[]): number => runs.reduce((sum, run) => sum + cellsOf(run.text), 0)

/** A colour between `a` and `b` (#rrggbb), t from 0 (a) to 1 (b). */
export function mix(a: string, b: string, t: number): string {
  const part = (hex: string, at: number): number => Number.parseInt(hex.slice(at, at + 2), 16)
  const step = (at: number): string => Math.round(part(a, at) + (part(b, at) - part(a, at)) * Math.min(1, Math.max(0, t))).toString(16).padStart(2, '0')

  return `#${step(1)}${step(3)}${step(5)}`
}

/** WCAG relative luminance of #rrggbb. */
function luminanceOf(hex: string): number {
  const channel = (at: number): number => {
    const v = Number.parseInt(hex.slice(at, at + 2), 16) / 255

    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }

  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

/** WCAG contrast ratio of two colours, 1 to 21. */
export function contrastOf(a: string, b: string): number {
  const [hi, lo] = [luminanceOf(a), luminanceOf(b)].sort((x, y) => y - x) as [number, number]

  return (hi + 0.05) / (lo + 0.05)
}

/** The ink that reads best on a ground: the dark chip ink or the light ink. */
export const inkOn = (ground: string): string => (contrastOf(CHIP_INK, ground) >= contrastOf(INK, ground) ? CHIP_INK : INK)

/** The mark at the end of a chip's name where the task has a note: a pencil, one cell. */
export const NOTE_MARK = '✎'

/** The widest chip: a name of 12 cells (the longest id today, claude-tools) and a cell each side. */
export const CHIP_MAX = 14

/** The narrowest chip, when the pane is narrow: a name of 6 cells. */
export const CHIP_MIN = 8

/** One chip width for every card: the longest name (with ✎ where a note is) and a cell each side, at most CHIP_MAX. */
export function chipCellsOf(names: readonly { id: string; hasNote: boolean }[]): number {
  return Math.min(CHIP_MAX, Math.max(CHIP_MIN - 2, ...names.map(one => cellsOf(one.id) + (one.hasNote ? 1 : 0))) + 2)
}

/** A chip's ground: the task's colour; a done card's greyed and darkened (the light ink reads on it). */
export const chipGroundOf = (edge: string, isDone: boolean): string => (isDone ? mix(mix(edge, TRACK, 0.5), BASE, 0.5) : edge)

/** The chip's text: the name (✎ at its end where a note is: one cell, not an emoji), a cell each side, exactly `cells` wide. */
export function chipTextOf(id: string, hasNote: boolean, cells: number): string {
  const room = cells - 2 - (hasNote ? 1 : 0)
  const name = fitCells(id, room)

  return ` ${name}${' '.repeat(Math.max(0, room - cellsOf(name)))}${hasNote ? NOTE_MARK : ''} `
}

/** The box's bar colour: the task's own; red from 80 % (not on a done card). */
export const barColourOf = (edge: string, fill: number | undefined, isDone: boolean): string => (!isDone && fill !== undefined && fill >= 80 ? RED : edge)

/** How long ago, short: 5m, 3h, 2d (99d at most); blank when unknown. */
export function ageOf(at: number | undefined, now: number): string {
  if (at === undefined || !Number.isFinite(at)) return ''
  const minutes = Math.max(0, Math.round((now - at) / 60_000))
  if (minutes < 60) return `${minutes}m`
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)}h`

  return `${Math.min(99, Math.round(minutes / 1440))}d`
}

/** When a task last moved: the later of its tasks.md Updated (a day, or a day and a time) and its ctx.json's `at`. */
export function movedAtOf(updated: string, ctxAt: number | undefined): number | undefined {
  const day = Date.parse(updated.trim().replace(' ', 'T'))
  const all = [Number.isNaN(day) ? undefined : day, ctxAt].filter((one): one is number => one !== undefined && Number.isFinite(one))

  return all.length === 0 ? undefined : Math.max(...all)
}

/** The status column's cells in the box. */
export const WORD_CELLS = 9

/** The box's narrowest: a space, the word, the %, a space. */
export const BOX_MIN = 1 + WORD_CELLS + 4 + 1

/** The box with the age: a space, the word, a space, the age (3), the %, a space. */
export const BOX_WITH_AGE = 1 + WORD_CELLS + 1 + 3 + 4 + 1

/** How much of the task's colour the faint ground holds (#2109 ②: 5 % before, so every card looked the same grey-blue). */
export const FAINT_SHARE = 0.12

/** The faint ground of a card (README, Design: a card's panels): the gauge box past its fill, and the open card's panels. */
export const faintOf = (bar: string): string => mix(bar, BASE, 1 - FAINT_SHARE)

/** The grey of the rows in an open card's panels: MUTED would read below 4.5:1 on the faint ground of some colours; this reads at 5:1 on all. */
export const PANEL_MUTED = '#a0a7b8'

/**
 * The open card's info table (README, Design: info tables): a checkerboard of two grounds of the task's
 * colour, deep (24 %) and light (14 %) (#2279): in a row the label and its value take one each, the next
 * row the other way round (the first row: label deep, value light), so each row and each column stands
 * apart without a line (a terminal underline takes the text's colour, so a faint line cannot be drawn).
 * The labels' words a light grey, not bold (quieter than an action chip's dark bold ink on the full tint;
 * 4.5:1 on both grounds on every pool colour); the values in the light ink (6.1:1 at least). A value of
 * several lines keeps its row's two grounds. INFO_BANDED false: every row as the first.
 */
export const INFO_DEEP_SHARE = 0.24
export const INFO_LIGHT_SHARE = 0.14
export const INFO_LABEL_INK = '#bac1cd'
export const INFO_BANDED = true
export const infoLookOf = (colour: string, isBanded = INFO_BANDED) => {
  const deep = mix(colour, BASE, 1 - INFO_DEEP_SHARE)
  const light = mix(colour, BASE, 1 - INFO_LIGHT_SHARE)

  return { labels: isBanded ? [deep, light] : [deep], labelInk: INFO_LABEL_INK, bands: isBanded ? [light, deep] : [light], ink: INK, labelCells: 9 }
}

/** What the box says and how its ground fills. */
export type BoxInput = {
  /** The status column: the status word, or what stands in for it a while (n unsent, ✓ pushed). */
  word: string
  wordColor: string
  isWordBold: boolean
  /** The age (blank: unknown); dropped where the box is narrower than BOX_WITH_AGE. */
  age: string
  /** The context fill, 0 to 100; undefined: none known (the % shows –, the box has no fill). */
  fill: number | undefined
  /** Whether the fill is live (bright) or kept from the last report (dim). */
  isLive: boolean
  /** The bar's colour (barColourOf). */
  bar: string
  /** A module's mark right after the status word (0.1.53: SCHEDULE's clock): one glyph, one cell, a space before it. */
  mark?: { glyph: string; color: string }
  cells: number
}

/** A text's colour on a ground: its own where it reads (BOX_CONTRAST), else lifted toward the ink step by step, keeping its hue. */
export function liftedOn(color: string, ground: string): string {
  for (let at = 0; at <= 10; at++) {
    const one = mix(color, INK, at / 10)
    if (contrastOf(one, ground) >= BOX_CONTRAST) return one
  }

  return INK
}

/**
 * The gauge box, exactly `cells` wide: the word and the age at the left, the % at the right end (a cell in).
 * Its ground: a tint of the bar colour from its left up to the fill, strongest at the left and fading along it
 * (a red bar's tint fainter, so a red word still reads red on it), one edge cell part way, then a faint ground
 * to its end, so the box shows where it ends. Every text cell lifted to read on its ground.
 */
export function gaugeBoxOf(input: BoxInput): Run[] {
  const cells = Math.max(BOX_MIN - 4, input.cells)
  const hasAge = cells >= BOX_WITH_AGE && input.age !== ''
  const percent = (input.fill === undefined ? '–' : `${input.fill}%`).padStart(4)
  const wordCells = Math.max(1, Math.min(WORD_CELLS, cells - 1 - 4 - 1))
  const right: Run[] = [{ text: percent, color: input.fill !== undefined && input.fill >= 80 ? RED : input.isLive ? MUTED : KEPT }, { text: ' ' }]
  const ageCells = hasAge ? 4 : 0
  // The mark takes two cells after the word (a space, the glyph): from the word's own padding first, then from the gap
  // before the %; where there is no room left the word is cut shorter, so the box keeps its width.
  const markCells = input.mark === undefined ? 0 : 2
  const room = Math.max(1, Math.min(cellsOf(input.word), wordCells, cells - 1 - ageCells - runsCells(right) - markCells))
  const word = input.mark === undefined ? fitCells(input.word, wordCells) : fitCells(input.word, room)
  const wordRuns: Run[] =
    input.mark === undefined
      ? [{ text: `${word}${' '.repeat(wordCells - cellsOf(word))}`, color: input.wordColor, ...(input.isWordBold ? { isBold: true } : {}) }]
      : [
          { text: word, color: input.wordColor, ...(input.isWordBold ? { isBold: true } : {}) },
          { text: ' ' },
          { text: input.mark.glyph, color: input.mark.color, isBold: true },
          { text: ' '.repeat(Math.max(0, wordCells - cellsOf(word) - markCells)) },
        ]
  const left: Run[] = [{ text: ' ' }, ...wordRuns, ...(hasAge ? [{ text: ' ' }, { text: input.age.padStart(3), color: KEPT }] : [])]
  const runs = [...left, { text: ' '.repeat(Math.max(0, cells - runsCells(left) - runsCells(right))) }, ...right]
  const exact = ((input.fill ?? 0) / 100) * cells
  const full = Math.min(cells, Math.floor(exact))
  const edge = full < cells ? exact - full : 0
  // How far each cell is mixed toward the dark ground: the fill holds 40 % of the task's colour at its left, fading to 24 % (#2109 ②: 28 % to 12 % before); a red bar's 26 % to 18 %.
  const [strongest, span] = input.bar === RED ? [0.74, 0.08] : [0.6, 0.16]
  const tintAt = (at: number): string => mix(input.bar, BASE, strongest + (full <= 1 ? 0 : (at / (full - 1)) * span))
  const faint = faintOf(input.bar)
  const groundAt = (at: number): string => (at < full ? tintAt(at) : at === full && edge > 0 ? mix(tintAt(Math.max(0, full - 1)), faint, 1 - edge) : faint)
  // Cell by cell: each its ground, each text lifted to read on it; neighbours of one look joined again.
  const out: Run[] = []
  let at = 0
  for (const run of runs) {
    for (const char of run.text) {
      const ground = groundAt(at)
      const one: Run = { text: char, ground, ...(run.color === undefined || char.trim() === '' ? {} : { color: liftedOn(run.color, ground) }), ...(run.isBold === true ? { isBold: true } : {}) }
      const last = out[out.length - 1]
      if (last !== undefined && last.ground === one.ground && last.color === one.color && last.isBold === one.isBold) last.text += char
      else out.push(one)
      at += cellsOf(char)
    }
  }

  return out
}

/** The box's cells: the row's width less the chip and the keys. */
export const boxCellsOf = (width: number, chipCells: number, keyCells: number): number => width - chipCells - keyCells

/** Loud cards (needs you; failed, stopped?, idle?, stuck?) come first, with a rule after them. */
export const isLoudKind = (kind: string): boolean => kind === 'needs' || kind === 'blocked'

/**
 * The status column's text and colour: reports not given to the manager yet first (n unsent, amber: the manager does not
 * know; it lasts until the next try, and must not hide behind a loud word, the cards that need the person most); then a
 * loud word, bold in its colour (needs you amber; failed, stopped?, idle?, stuck? red); else a git mark a while; else the
 * quiet word in its own colour, not bold: running green (as the working count), waiting grey-blue, done grey.
 */
export function statusOf(look: { kind: string; word: string; color: string }, unsent: number, mark: { text: string; isOk: boolean } | undefined): { word: string; color: string; isBold: boolean } {
  if (unsent > 0) return { word: `${unsent} unsent`, color: AMBER, isBold: true }
  if (isLoudKind(look.kind)) return { word: look.word, color: look.color, isBold: true }
  if (mark !== undefined) return { word: mark.text, color: mark.isOk ? GREEN : RED, isBold: false }

  return { word: look.word, color: look.color, isBold: false }
}

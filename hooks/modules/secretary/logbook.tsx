import { cellsOf, fitCells } from '../../core/util'

// ---- the secretary's Log as a book page (0.1.37) -------------------------------------------------
//
// Drawn like the NOTES blackboard: grounds and half blocks, no box characters. A dark cover in two tones
// (lit on the top and left), coils of the spiral down the left edge, a page of muted paper ruled by
// alternate shades, a red margin with the time left of it, the edges of the pages under it on the
// right, a ribbon bookmark hanging out at the bottom and the bottom-right corner turned down. Newest
// entry first; the page shows as many entries as its rows hold, and the tab pages through the rest.

/** One run of cells: its text, ink and ground; bold where given. */
export type PageRun = { text: string; colour?: string; background?: string; isBold?: boolean }

/** The page's colours: muted, for a dark terminal. */
export const LOGBOOK = {
  coverLight: '#5a5048',
  cover: '#3b3530',
  coverDark: '#2a2622',
  coil: '#9aa0a8',
  paper: '#c9c2b0',
  ruled: '#bfb8a5',
  edge: '#a9a290',
  fold: '#9f9886',
  margin: '#b0675e',
  ink: '#3a3d4a',
  inkDim: '#6d6a62',
  ribbon: '#8e4a46',
} as const

/** One log line as the page needs it. */
export type LogbookLine = { at: string; event: string; request?: string; tool?: string; capability?: string }

/** A text padded with spaces to that many cells (a CJK character counts 2), cut with … where longer. */
export const padCells = (text: string, cells: number): string => {
  const fitted = fitCells(text, cells)

  return fitted + ' '.repeat(Math.max(0, cells - cellsOf(fitted)))
}

/** One entry's columns: time, action, request id, tool (an MCP tool by its own name) and capability. */
export const logColumnsOf = (line: LogbookLine): [string, string, string, string] => [
  line.at.slice(11, 16),
  line.event,
  line.request ?? '',
  [line.tool?.split('__').at(-1), line.capability].filter(Boolean).join(' '),
]

/** The cells the page's parts take: cover and coil on the left, the time and margin, the page edges and cover on the right. */
const LEFT = 3
const TIME = 7
const RIGHT = 3

/** The narrowest page drawn: narrower than the time needs, the time is left out. */
export const LOGBOOK_MIN = 15

/**
 * The only glyphs the page draws besides its text (0.1.37): the block elements every Windows console font has
 * (Consolas in conhost, Cascadia in Windows Terminal), one cell each on Windows and on a Mac alike; no box
 * characters and no quadrants (U+2596–259F, missing from Consolas).
 */
export const LOGBOOK_GLYPHS = '▀▄█▌▐ '

/**
 * The Log as a book page, `width` cells wide (at least LOGBOOK_MIN) and `rows` high in all (at least 5: the cover's edges, the heading and the ribbon's tail take 4): rows of runs, the cells of
 * each row adding up to `width`. `offset` entries are skipped from the newest; `shown` says which, `pages`
 * the page count and `page` this one (from 1).
 */
export function logbookOf(log: readonly LogbookLine[], width: number, rows: number, offset: number): { rows: PageRun[][]; shown: [number, number]; total: number; perPage: number; page: number; pages: number } {
  const c = LOGBOOK
  const all = Math.max(5, rows)
  const perPage = Math.max(1, all - 4)
  const newest = log.slice().reverse()
  const from = Math.max(0, Math.min(Math.floor(offset / perPage) * perPage, Math.max(0, Math.ceil(newest.length / perPage) - 1) * perPage))
  const page = newest.slice(from, from + perPage)
  const cells = Math.max(LOGBOOK_MIN, width)
  // Too narrow for the time and 8 cells of text: no time column (the margin stays).
  const time = cells - LEFT - TIME - 1 - RIGHT >= 8 ? TIME : 0
  const inner = cells - LEFT - time - 1 - RIGHT
  // The columns' widths from the whole log, so they stay put from page to page.
  const cols = newest.map(logColumnsOf)
  const widthOf = (at: number, cap: number): number => Math.min(cap, Math.max(0, ...cols.map(one => cellsOf(one[at] ?? ''))))
  const [event, request] = [widthOf(1, 14), widthOf(2, 12)]
  const ribbonAt = LEFT + time + 1 + inner - 4
  const pages = Math.max(1, Math.ceil(newest.length / perPage))
  const pageNo = Math.floor(from / perPage) + 1
  const ground = (y: number): string => (y % 2 === 0 ? c.paper : c.ruled)
  // The left side of a paper row: the cover's lit edge, then on every other row a coil of the spiral, through the cover into its hole in the page.
  const leftOf = (y: number): PageRun[] => [
    { text: ' ', background: c.coverLight },
    { text: y % 2 === 1 ? '▄' : ' ', colour: c.coil, background: c.cover },
    { text: y % 2 === 1 ? '▄' : ' ', colour: c.coil, background: ground(y) },
  ]
  // The right side: two page edges under this one, then the cover's dark edge.
  const rightOf = (): PageRun[] => [
    { text: '▌', colour: c.paper, background: c.edge },
    { text: '▌', colour: c.edge, background: c.fold },
    { text: ' ', background: c.coverDark },
  ]
  const out: PageRun[][] = []
  // The cover's top edge, lit.
  out.push([
    { text: '▄'.repeat(cells - 1), colour: c.coverLight },
    { text: '▄', colour: c.cover },
  ])
  // The heading: "Log" in ink, the page number at the right.
  const headRoom = time + 1 + inner
  // The page number where it fits beside the heading.
  const pageText = pages > 1 && headRoom >= 4 + cellsOf(`p. ${pageNo}/${pages}`) + 2 ? `p. ${pageNo}/${pages}` : ''
  out.push([
    ...leftOf(0),
    { text: ' Log', colour: c.ink, background: c.paper, isBold: true },
    { text: ' '.repeat(Math.max(0, headRoom - 4 - (pageText === '' ? 0 : cellsOf(pageText) + 1))), background: c.paper },
    ...(pageText === '' ? [] : [{ text: `${pageText} `, colour: c.inkDim, background: c.paper }]),
    ...rightOf(),
  ])
  // The entries, then ruled empty lines to fill a page that is not full.
  for (let at = 0; at < perPage; at++) {
    const y = at + 1
    const one = page[at]
    const columns = one === undefined ? undefined : logColumnsOf(one)
    const text = columns === undefined ? '' : [padCells(columns[1], event), padCells(columns[2], request), columns[3]].filter((part, k) => k < 2 || part !== '').join('  ').trimEnd()
    out.push([
      ...leftOf(y),
      ...(time > 0 ? [{ text: padCells(columns === undefined ? '' : ` ${columns[0]}`, time), colour: c.inkDim, background: ground(y) }] : []),
      { text: '▌', colour: c.margin, background: ground(y) },
      ...(at === perPage - 1
        ? [
            // The last line: the page's bottom-right corner turned down.
            { text: padCells(text === '' ? '' : ` ${text}`, inner - 1), colour: c.ink, background: ground(y) },
            { text: '▄', colour: c.fold, background: ground(y) },
          ]
        : [{ text: padCells(text === '' ? '' : ` ${text}`, inner), colour: c.ink, background: ground(y) }]),
      ...rightOf(),
    ])
  }
  // The bottom: the cover's dark edge, the ribbon bookmark coming out under it, its tail below.
  out.push([
    { text: '▀', colour: c.coverLight },
    { text: '▀'.repeat(ribbonAt - 1), colour: c.cover },
    { text: '██', colour: c.ribbon },
    { text: '▀'.repeat(Math.max(0, cells - ribbonAt - 2)), colour: c.coverDark },
  ])
  out.push([
    { text: ' '.repeat(ribbonAt) },
    { text: '▌', colour: c.ribbon },
    { text: '▐', colour: c.ribbon },
    { text: ' '.repeat(Math.max(0, cells - ribbonAt - 2)) },
  ])

  return { rows: out, shown: [from, from + page.length], total: newest.length, perPage, page: pageNo, pages }
}

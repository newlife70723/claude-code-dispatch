// The secretary's Log as a book page (0.1.37): its drawing, widths, paging and glyphs (the tab drawing it: tests/secretary.test.ts).

import { expect } from 'claude-code/testing'
import { test } from './helpers'
import { LOGBOOK, LOGBOOK_GLYPHS, LOGBOOK_MIN, logbookOf } from '../hooks/modules/secretary/logbook'
import type { LogbookLine, PageRun } from '../hooks/modules/secretary/logbook'
import { cellsOf } from '../hooks/core/util'

const EVENTS: [string, string, string, string][] = [
  ['request', 'r7k2', '', 'jira-comment'], ['approved', 'r7k2', '', ''], ['started', 'r7k2', '', ''], ['tool', 'r7k2', 'mcp__claude_ai_Atlassian_Rovo__addCommentToJiraIssue', ''],
  ['report', 'r7k2', '', ''], ['request', 'r7k3', '', 'pkg-install'], ['approved', 'r7k3', '', ''], ['tool', 'r7k3', 'Bash', ''], ['report', 'r7k3', '', ''],
  ['request', 'r7k4', '', 'az-upload'], ['waiting', 'r7k4', '', 'az-upload'], ['approved', 'r7k4', '', ''], ['tool', 'r7k4', 'Bash', ''], ['report', 'r7k4', '', ''],
]
const LOG: LogbookLine[] = EVENTS.map((e, i) => ({ at: `2026-12-23T09:${String(10 + i * 3).padStart(2, '0')}:00.000Z`, event: e[0], request: e[1], ...(e[2] ? { tool: e[2] } : {}), ...(e[3] ? { capability: e[3] } : {}) }))

const textOf = (row: readonly PageRun[]): string => row.map(run => run.text).join('')
const widthOf = (row: readonly PageRun[]): number => cellsOf(textOf(row))
/** The page's own drawing (not its text): every run that is not ink. */
const drawnOf = (rows: readonly PageRun[][]): PageRun[] => rows.flat().filter(run => run.colour !== LOGBOOK.ink && run.colour !== LOGBOOK.inkDim)

test('the logbook (pure): every row exactly as wide as the page at 49 and 76 cells (the 53 and 80 column docks) and narrow ones; narrower than the time needs, no time column; the heading, the entries newest first with their columns lined up (an MCP tool by its own name), the margin, the ribbon and the turned corner in their places', () => {
  for (const width of [49, 76, 30, 20, LOGBOOK_MIN]) {
    for (const rows of [6, 10, 18]) {
      const book = logbookOf(LOG, width, rows, 0)
      expect([width, rows, book.rows.length]).toEqual([width, rows, rows])
      for (const row of book.rows) expect([width, rows, widthOf(row)]).toEqual([width, rows, width])
    }
  }
  // Narrower than the narrowest page: drawn at LOGBOOK_MIN.
  expect(logbookOf(LOG, 8, 10, 0).rows.every(row => widthOf(row) === LOGBOOK_MIN)).toBe(true)
  const book = logbookOf(LOG, 49, 10, 0)
  const lines = book.rows.map(textOf)
  // Top: the cover's lit edge; then the heading with the page number; six entries; the bottom edge; the ribbon's tail.
  expect(lines[0]).toBe('▄'.repeat(49))
  expect(lines[1]).toMatch(/^ {3} Log +p\. 1\/3 ▌▌ $/)
  expect(lines[2]).toBe(` ▄▄ 09:49 ▌ report    r7k4${' '.repeat(20)}▌▌ `)
  expect(lines[4]).toContain(' 09:43 ▌ approved  r7k4 ')
  expect(lines[5]).toContain(' 09:40 ▌ waiting   r7k4  az-upload')
  expect(lines[7]?.endsWith('▄▌▌ ')).toBe(true)
  expect(lines[8]).toMatch(/^▀+██▀+$/)
  expect(lines[9]?.trim()).toBe('▌▐')
  expect(lines[9]?.indexOf('▌')).toBe(lines[8]?.indexOf('█'))
  // The colours: the cover in its tones, paper ruled by two shades, the margin red, the ribbon.
  const runs = book.rows[2] ?? []
  expect(runs.map(run => run.background)).toEqual([LOGBOOK.coverLight, LOGBOOK.cover, LOGBOOK.ruled, LOGBOOK.ruled, LOGBOOK.ruled, LOGBOOK.ruled, LOGBOOK.edge, LOGBOOK.fold, LOGBOOK.coverDark])
  expect(book.rows[3]?.[3]?.background).toBe(LOGBOOK.paper)
  expect(runs[4]).toEqual({ text: '▌', colour: LOGBOOK.margin, background: LOGBOOK.ruled })
  expect(book.rows[8]?.find(run => run.text === '██')?.colour).toBe(LOGBOOK.ribbon)
  // An MCP tool by its own name; the capability after it.
  const all = logbookOf(LOG, 76, 18, 0).rows.map(textOf)
  expect(all.some(line => line.includes('tool      r7k2  addCommentToJiraIssue'))).toBe(true)
  expect(all.some(line => line.includes('request   r7k2  jira-comment'))).toBe(true)
  expect(all.join('\n')).not.toContain('mcp__')
  // 20 cells: no time column, the margin first, the text cut to fit.
  const narrow = logbookOf(LOG, 20, 10, 0).rows.map(textOf)
  expect(narrow[2]).toBe(" ▄▄▌ report    r…▌▌ ")
  expect(narrow.join('\n')).not.toContain('09:49')
  // A wide name: cut by display cells (a CJK character counts 2), the row still exact.
  const wide = logbookOf([...LOG, { at: '2026-12-23T10:00:00.000Z', event: '報告送出了沒有問題', request: 'r9' }], 30, 10, 0)
  expect(wide.rows.every(row => widthOf(row) === 30)).toBe(true)
})

test('the logbook (pure): pages of rows − 4 entries, newest first; an offset snaps to its page and past the end to the last one; a short last page is filled with ruled empty lines; the columns stay put from page to page; one page: no page number', () => {
  const pages = [0, 6, 12].map(offset => logbookOf(LOG, 49, 10, offset))
  expect(pages.map(one => [one.page, one.pages, one.perPage, one.shown, one.total])).toEqual([
    [1, 3, 6, [0, 6], 14],
    [2, 3, 6, [6, 12], 14],
    [3, 3, 6, [12, 14], 14],
  ])
  expect(logbookOf(LOG, 49, 10, 7).shown).toEqual([6, 12])
  expect(logbookOf(LOG, 49, 10, 99).shown).toEqual([12, 14])
  expect(logbookOf(LOG, 49, 10, -3).shown).toEqual([0, 6])
  // Newest first across the pages: 09:49 … 09:10.
  const times = pages.flatMap(one => one.rows.slice(2, 8).map(textOf).map(line => /\d\d:\d\d/.exec(line)?.[0]).filter(Boolean))
  expect(times).toEqual(LOG.map(one => one.at.slice(11, 16)).reverse())
  // The last page: two entries, four ruled empty lines (the shades still alternate), then the corner.
  const last = pages[2]?.rows ?? []
  expect(last.slice(4, 8).map(textOf).every(line => /^ [ ▄][ ▄] {7}▌ +[ ▄]?▌▌ $/.test(line))).toBe(true)
  expect(last.slice(2, 8).map(row => row[3]?.background)).toEqual([LOGBOOK.ruled, LOGBOOK.paper, LOGBOOK.ruled, LOGBOOK.paper, LOGBOOK.ruled, LOGBOOK.paper])
  // The request column starts at the same cell on every page, measured from the whole log: an old entry with a long action moves it on page 1 too.
  const longer = [{ at: '2026-12-23T08:00:00.000Z', event: 'capability-on', request: 'r1' }, ...LOG]
  const spread = [0, 6, 12].map(offset => logbookOf(longer, 49, 10, offset))
  const at = (book: (typeof spread)[number]): number[] => book.rows.slice(2, 8).map(textOf).filter(line => /▌ \S+ +r\d/.test(line)).map(line => line.search(/r\d/))
  expect([...new Set(spread.flatMap(at))]).toEqual([' 09:49 ▌ capability-on  '.length + 3])
  // All on one page: no page number.
  const one = logbookOf(LOG, 76, 18, 0)
  expect([one.pages, textOf(one.rows[1] ?? []).includes('p. ')]).toEqual([1, false])
})

test('the logbook (pure): Windows-safe: its drawing uses only the block elements every Windows console font has (▀ ▄ █ ▌ ▐), one cell each; no box characters and no quadrants anywhere; its colours are its own palette', () => {
  const palette = new Set<string>(Object.values(LOGBOOK))
  for (const width of [49, 76, 20]) {
    const rows = logbookOf(LOG, width, 10, 0).rows
    const drawn = drawnOf(rows).map(run => run.text).join('')
    expect([...new Set(drawn)].filter(char => !LOGBOOK_GLYPHS.includes(char))).toEqual([])
    const everything = rows.map(textOf).join('')
    expect(/[\u2500-\u257f\u2596-\u259f]/.test(everything)).toBe(false)
    for (const run of rows.flat()) for (const colour of [run.colour, run.background]) if (colour !== undefined) expect(palette.has(colour)).toBe(true)
  }
  expect(LOGBOOK_GLYPHS.trim()).toBe('▀▄█▌▐')
})

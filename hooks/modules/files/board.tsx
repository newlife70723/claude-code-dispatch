import { cellsOf, fitCells } from '../../core/util'

// ---- the FILES tab as manila folders (0.1.41) ---------------------------------------------------
//
// Drawn like the NOTES blackboard and the secretary's Log: grounds and half blocks, no box characters.
// Each part of the tab (Inbox, Send, From the PCs) is a manila folder, all alike: its title on a tab at
// the left edge, in line with the content (one indent for all of it), standing a half row above the folder,
// an empty row between every two folders. No key rides on a tab. The keys are solid chips; a run with `press` is part of a
// key, named as the pane's Button is (files-open-folder, files-choose, files-to-<id>, files-send, files-in-<n>).

/** One run of cells: its text, ink and ground; bold where given; `press` names the key it is part of. */
export type BoardRun = { text: string; colour?: string; background?: string; isBold?: boolean; press?: string }

/** What the tab shows, already in words. */
export type FilesView = {
  inbox: readonly { from: string; at: string; size: string; name: string }[]
  /** Where files land (shown beside Inbox); with it, [Open folder]. */
  folder?: string
  /** The file chosen to send, "name (size)". */
  chosen?: string
  targets: readonly { id: string; name: string; isChosen: boolean }[]
  canSend: boolean
  said: readonly { text: string; isBad: boolean }[]
  connection: readonly { text: string; isBad: boolean }[]
  /** The head's line about the PCs' outboxes; undefined: not the head (no such part). */
  waiting?: string
}

/** The only glyphs drawn besides text (and ✓): blocks every Windows console font has (as the Log page). */
export const BOARD_GLYPHS = '▀▄█▌▐ '

/** The narrowest board drawn. */
export const FILES_BOARD_MIN = 30

type Role = 'text' | 'dim' | 'head' | 'key' | 'send' | 'sel' | 'unsel' | 'ok' | 'bad'
type Span = { text: string; role: Role; press?: string; isCut?: boolean }
type Part = { title: string; lines: Span[][] }
type Inks = Record<Role, { colour: string; background?: string; isBold?: boolean }>

/** A text padded with spaces to that many cells, cut with … where longer. */
const padTo = (text: string, cells: number): string => {
  const fitted = fitCells(text, Math.max(0, cells))

  return fitted + ' '.repeat(Math.max(0, cells - cellsOf(fitted)))
}

/** The parts and their lines, the same for every look. */
function partsOf(view: FilesView, inner: number): Part[] {
  const fromCells = Math.min(12, Math.max(4, ...view.inbox.map(one => cellsOf(one.from))))
  const inbox: Span[][] = []
  // [Open folder] first in the Inbox folder, the path beside it.
  if (view.folder !== undefined) inbox.push([{ text: ' Open folder ', role: 'key', press: 'files-open-folder' }, { text: view.folder, role: 'dim', isCut: true }])
  if (view.inbox.length === 0) inbox.push([{ text: 'No files yet.', role: 'dim' }])
  else {
    inbox.push([{ text: fitCells(`${padTo('From', fromCells)}  Time    Size     Name`, inner), role: 'dim' }])
    view.inbox.forEach((one, at) =>
      inbox.push([
        { text: padTo(`${padTo(one.from, fromCells)}  ${padTo(one.at, 6)}  ${padTo(one.size, 7)}  ${one.name}`, inner - 2), role: 'text', press: `files-in-${at}` },
        { text: ' ✓', role: 'ok', press: `files-in-${at}` },
      ]),
    )
  }
  const send: Span[][] = [
    [{ text: 'File', role: 'dim' }, { text: ' Choose… ', role: 'key', press: 'files-choose' }, { text: view.chosen ?? 'none', role: view.chosen === undefined ? 'dim' : 'text' }],
    [
      { text: 'To  ', role: 'dim' },
      ...(view.targets.length === 0
        ? [{ text: 'no other machine in network.json', role: 'dim' as Role }]
        : view.targets.map(one => ({ text: ` ${one.name} `, role: (one.isChosen ? 'sel' : 'unsel') as Role, press: `files-to-${one.id}` }))),
    ],
  ]
  if (view.canSend) send.push([{ text: ' SEND ', role: 'send', press: 'files-send' }])
  for (const one of view.said) send.push([{ text: one.text, role: one.isBad ? 'bad' : 'text' }])
  if (view.connection.length > 0) {
    send.push([{ text: 'Connection', role: 'dim' }])
    for (const one of view.connection) send.push([{ text: one.text, role: one.isBad ? 'bad' : 'dim', isCut: true }])
  }
  const parts: Part[] = [
    { title: 'Inbox', lines: inbox },
    { title: 'Send', lines: send },
  ]
  if (view.waiting !== undefined) parts.push({ title: 'From the PCs', lines: [[{ text: view.waiting, role: 'dim' }]] })

  return parts
}

/** Lines of spans flowed into rows `inner` cells wide (a span gap of one cell; a long text span wraps by words). */
function flowOf(spans: Span[], inner: number): Span[][] {
  const rows: Span[][] = [[]]
  let used = 0
  for (const span of spans) {
    const cells = cellsOf(span.text)
    // One cell between spans, none between two parts of one key (an inbox row and its ✓).
    const before = rows[rows.length - 1]?.at(-1)
    const gap = used === 0 || (span.press !== undefined && before?.press === span.press) ? 0 : 1
    if (used > 0 && used + gap + cells > inner) {
      rows.push([])
      used = 0
    }
    const row = rows[rows.length - 1] as Span[]
    if (cells > inner && span.press === undefined && span.isCut !== true) {
      // A long text: by words, row after row.
      let line = ''
      for (const word of span.text.split(' ')) {
        const next = line === '' ? word : `${line} ${word}`
        if (cellsOf(next) > inner - (rows[rows.length - 1]?.length ? used + 1 : 0) && line !== '') {
          ;(rows[rows.length - 1] as Span[]).push({ ...span, text: line })
          rows.push([])
          used = 0
          line = word
        } else line = next
      }
      ;(rows[rows.length - 1] as Span[]).push({ ...span, text: fitCells(line, inner) })
      used = cellsOf(fitCells(line, inner))
      continue
    }
    if (gap > 0) row.push({ text: ' ', role: 'dim' })
    // A cut text takes what is left of its row.
    const room = span.isCut === true ? inner - used - gap : inner
    const text = fitCells(span.text, Math.max(1, room))
    row.push({ ...span, text })
    used += gap + cellsOf(text)
  }

  return rows
}

/** A row of spans as runs on `ground`, padded to `inner`. */
function runsOf(spans: Span[], inner: number, ground: string, inks: Inks): BoardRun[] {
  const out: BoardRun[] = []
  let used = 0
  for (const span of spans) {
    const ink = inks[span.role]
    out.push({ text: span.text, colour: ink.colour, background: ink.background ?? ground, ...(ink.isBold ? { isBold: true } : {}), ...(span.press === undefined ? {} : { press: span.press }) })
    used += cellsOf(span.text)
  }
  if (used < inner) out.push({ text: ' '.repeat(inner - used), background: ground })

  return out
}

/** The FILES tab as manila folders, `width` cells wide (at least FILES_BOARD_MIN): rows of runs, each adding up to `width`. */
export function filesBoardOf(view: FilesView, width: number): BoardRun[][] {
  return foldersOf(view, Math.max(FILES_BOARD_MIN, width))
}

// -- the folders --------------------------------------------------------------------------------

/** The folders' colours: manila, ink, and the keys' chips. */
export const FOLDER = { manila: '#c2b083', ink: '#3a3d4a', inkDim: '#6d6a62', key: '#4a4e5c', keyInk: '#ece8dc', send: '#2f7d57', chosen: '#4b6f96', other: '#b3ab96', ok: '#2f7d57', bad: '#9a4a2a' } as const

const PAPER_INKS: Inks = {
  text: { colour: FOLDER.ink },
  dim: { colour: FOLDER.inkDim },
  head: { colour: FOLDER.ink, isBold: true },
  key: { colour: FOLDER.keyInk, background: FOLDER.key, isBold: true },
  send: { colour: '#f4f6fb', background: FOLDER.send, isBold: true },
  sel: { colour: '#f4f6fb', background: FOLDER.chosen, isBold: true },
  unsel: { colour: FOLDER.ink, background: FOLDER.other },
  ok: { colour: FOLDER.ok },
  bad: { colour: FOLDER.bad },
}

function foldersOf(view: FilesView, cells: number): BoardRun[][] {
  const inner = cells - 2
  const out: BoardRun[][] = []
  partsOf(view, inner).forEach((part, at) => {
    // The same empty row between every two folders.
    if (at > 0) out.push([{ text: ' '.repeat(cells) }])
    // The tab at the left edge: the title in line with the folder's content, standing a half row above the folder's top edge.
    const tab = ` ${part.title} `
    out.push([
      { text: tab, colour: PAPER_INKS.head.colour, background: FOLDER.manila, isBold: true },
      { text: '▄'.repeat(cells - cellsOf(tab)), colour: FOLDER.manila },
    ])
    for (const spans of part.lines.flatMap(line => flowOf(line, inner))) out.push([{ text: ' ', background: FOLDER.manila }, ...runsOf(spans, inner, FOLDER.manila, PAPER_INKS), { text: ' ', background: FOLDER.manila }])
    // The folder's bottom edge, a half row.
    out.push([{ text: '▀'.repeat(cells), colour: FOLDER.manila }])
  })

  return out
}

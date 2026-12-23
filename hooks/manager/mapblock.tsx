// ---- the MAP block in the DISPATCH pane ---------------------------------------------------------
//
// README, Network map (the MAP block). At the top of the DISPATCH pane's content: a dark-blue block
// (no frame: its ground is its edge) titled ≡ MAP, with [⤢ Expand] at its top right that opens the NETWORK view (hooks/manager/map.tsx, as it is). The
// machines of network.json side by side in equal columns, the head first, each a picture in block
// characters (a laptop for a Mac, a monitor and tower for a PC, a box for a server) with its role
// tag at its top left (HEAD amber, NODE in the machine's own colour) and its name centred under it
// (★ before this machine), nothing else. The screen is lit in the machine's colour while it is
// reachable (this machine; one whose last ssh from SYNC or ⇄ SWITCH got there; one not tried yet)
// and dim grey where the last ssh could not connect (hooks/core/reach.tsx): no probe of its own.
// A click on a machine does what ⇄ SWITCH does (hooks/core/switch.tsx, openSwitch); on this one it
// flashes "you are here". The machines are a Client (mapblockclient.tsx): a click never selects.
// Too narrow for every picture, as many as fit show, ‹ and › at the sides page through the rest.
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'
import type { Machine, Network } from '../core/network'
import { HEAD_LABEL, NODE_LABEL, screenOf } from '../core/network'
import { isThisMachine, openSwitch, switchableNow, switchedNow } from '../core/switch'
import { networkNow } from '../core/roles'
import { reachOf } from '../core/reach'
import { connectionLineOf, healthOf, lookAround, whoOf } from '../core/connection'
import { AMBER, INK, MUTED } from '../core/constants'
import { cellOf, cellsOf, fitCells } from '../core/util'
import type { BlockColumn, BlockPage, BlockProps, BlockRun } from './mapblockclient'

/** The block's Client key, and the press key of [⤢ Expand]. */
export const MAP_BLOCK_KEY = 'map-block'
export const MAP_BIG_KEY = 'map-block-big'

/** The label of the key that opens the NETWORK view. */
export const EXPAND_LABEL = '[⤢ Expand]'

/** The block's ground: a dark blue. */
export const BLOCK_GROUND = '#14223d'

/** The frame of a picture, lit and dim; a dim screen. */
const FRAME = '#9aa3b5'
const FRAME_DIM = '#4a5060'
const SCREEN_DIM = '#3a4050'

/**
 * The pictures, the mockup's (map-block-mockup.txt): ▓ is the screen, drawn in the machine's
 * colour (or dim); every other glyph its frame. Five rows each.
 */
export const PICTURES: Record<Machine['kind'], readonly string[]> = {
  laptop: ['  ▗▄▄▄▄▄▄▄▄▄▄▖  ', '  ▐▓▓▓▓▓▓▓▓▓▓▌  ', '  ▐▓▓▓▓▓▓▓▓▓▓▌  ', '▗▄▟▄▄▄▄▄▄▄▄▄▄▙▄▖', '▝▀▀▀▀▀▀▀▀▀▀▀▀▀▀▘'],
  desktop: ['▗▄▄▄▄▄▄▄▖ ▗▄▄▖', '▐▓▓▓▓▓▓▓▌ ▐▀▀▌', '▐▓▓▓▓▓▓▓▌ ▐▄▄▌', '▝▀▀▀█▀▀▀▘ ▐  ▌', '  ▄▄█▄▄   ▝▀▀▘'],
  server: ['▗▄▄▄▄▄▄▄▄▖', '▐▓▓▓▓▓▓▓▓▌', '▐▀▀▀▀▀▀▀▀▌', '▐▓▓▓▓▓▓▓▓▌', '▝▀▀▀▀▀▀▀▀▘'],
}

/** Where a picture's role tag starts: over its screen's left edge. */
const TAG_AT: Record<Machine['kind'], number> = { laptop: 2, desktop: 0, server: 0 }

/** The columns a machine's picture takes in the block; where they do not all fit, the block pages (‹ ›). */
export const PICTURE_CELLS = 18

/** What the block knows of one machine. */
export type BlockMachine = { id: string; name: string; kind: Machine['kind']; isHead: boolean; colour: string; isHere: boolean; isLit: boolean; canSwitch: boolean }

/** The machines as the block draws them: the head first, each with its colour, whether it is this machine, lit, and can be switched to. */
export function blockMachinesOf(net: Network, isHere: (machine: Machine) => boolean, reach: (id: string) => boolean | undefined, switchable: ReadonlySet<string>): BlockMachine[] {
  const ordered = [...net.machines.filter(one => one.isHead), ...net.machines.filter(one => !one.isHead)]
  let other = 0

  return ordered.map(machine => {
    const at = machine.isHead ? 0 : other++
    const here = isHere(machine)

    return { id: machine.id, name: machine.name, kind: machine.kind, isHead: machine.isHead, colour: screenOf(machine, at), isHere: here, isLit: here || reach(machine.id) !== false, canSwitch: !here && switchable.has(machine.id) }
  })
}

/** A text centred in `cells` by display width (a CJK character takes two), cut to fit. */
export function centredOf(text: string, cells: number): { text: string; left: number } {
  const shown = fitCells(text, cells)
  const left = Math.max(0, Math.floor((cells - cellsOf(shown)) / 2))

  return { text: shown, left }
}

/** One grid cell while laying out: its glyph ('' behind a wide one), how it is drawn, whose it is. */
type GridCell = { ch: string; colour?: string; background?: string; isBold?: boolean; col: number; part: BlockRun['part'] }

const runsOf = (row: GridCell[]): BlockRun[] => {
  const runs: BlockRun[] = []
  for (const cell of row) {
    if (cell.ch === '') continue
    const last = runs.at(-1)
    if (last !== undefined && last.colour === cell.colour && last.background === cell.background && last.isBold === cell.isBold && last.col === cell.col && last.part === cell.part) last.text += cell.ch
    else runs.push({ text: cell.ch, ...(cell.colour === undefined ? {} : { colour: cell.colour }), ...(cell.background === undefined ? {} : { background: cell.background }), ...(cell.isBold === true ? { isBold: true } : {}), col: cell.col, part: cell.part })
  }

  return runs
}

/** Puts a text into a grid row at x, by display width (a wide glyph takes its cell and the next, left empty). */
function put(row: GridCell[], x: number, text: string, look: Omit<GridCell, 'ch'>): void {
  let at = x
  for (const ch of text) {
    const width = cellOf(ch)
    if (at < 0 || at + width > row.length) break
    row[at] = { ch, ...look }
    if (width === 2) row[at + 1] = { ch: '', ...look }
    at += width
  }
}

/** A role tag's text and colours: HEAD amber, NODE in the machine's colour (dim grey where it is not reached). */
const tagOf = (one: BlockMachine): { text: string; background: string } => ({ text: ` ${one.isHead ? HEAD_LABEL : NODE_LABEL} `, background: one.isHead ? AMBER : one.isLit ? one.colour : FRAME_DIM })

/** A machine's name as the block writes it: ★ before this machine. */
const nameOf = (one: BlockMachine): string => `${one.isHere ? '★ ' : ''}${one.name}`

/** The cells each side the arrows ‹ and › take, where not every machine fits. */
export const ARROW_CELLS = 2

/** One page of machines laid out in `width` cells: pictures side by side in equal columns, centred (`first`: the first one's place among all). */
export function pageOf(machines: readonly BlockMachine[], width: number, first: number): BlockPage {
  const blank = (col = -1): GridCell[] => Array.from({ length: width }, () => ({ ch: ' ', col, part: 'space' as const }))
  const count = Math.max(1, machines.length)
  const cells = Math.floor(width / count)
  const hereTextOf = (cellsFor: number): string => {
    const { text, left } = centredOf('you are here', cellsFor)

    return `${' '.repeat(left)}${text}`.padEnd(cellsFor, ' ')
  }
  const grid: GridCell[][] = Array.from({ length: 7 }, () => blank())
  const columns: BlockColumn[] = []
  // The columns centred in the block: what is left over split each side.
  const offset = Math.floor((width - cells * count) / 2)
  machines.forEach((one, at) => {
    const from = offset + at * cells
    for (const row of grid) for (let x = from; x < from + cells; x++) row[x] = { ch: ' ', col: at, part: 'space' }
    const picture = PICTURES[one.kind]
    const pictureCells = Math.max(...picture.map(line => cellsOf(line)))
    const left = from + Math.floor((cells - pictureCells) / 2)
    const tag = tagOf(one)
    put(grid[0] as GridCell[], Math.max(from, left + TAG_AT[one.kind]), tag.text, { colour: INK, background: tag.background, isBold: true, col: at, part: 'tag' })
    // A picture wider than its column (a block under PICTURE_CELLS) is left out: the tag and the name stay.
    if (pictureCells <= cells) {
      picture.forEach((line, y) => {
        let x = left
        for (const ch of line) {
          const isScreen = ch === '▓'
          if (ch !== ' ') put(grid[y + 1] as GridCell[], x, ch, { colour: isScreen ? (one.isLit ? one.colour : SCREEN_DIM) : one.isLit ? FRAME : FRAME_DIM, col: at, part: 'picture' })
          x += cellOf(ch)
        }
      })
    }
    const room = Math.max(1, cells - 1)
    const { text, left: nameLeft } = centredOf(nameOf(one), room)
    // The name's whole column is its run, so hover lights the full width and "you are here" can stand in.
    put(grid[6] as GridCell[], from, `${' '.repeat(nameLeft)}${text}${' '.repeat(Math.max(0, room - nameLeft - cellsOf(text)))}`, { colour: one.isLit ? '#d6dae4' : MUTED, isBold: true, col: at, part: 'name' })
    columns.push({ id: one.id, at: first + at, from, to: from + cells, canSwitch: one.canSwitch, isHere: one.isHere, hereText: hereTextOf(room) })
  })

  return { rows: grid.map(runsOf), columns }
}

/**
 * The block's machines laid out in `width` cells, the head first, one computer a page (0.1.23):
 * a single machine centred alone; two or more a carousel, ‹ and › at the sides (ARROW_CELLS each)
 * to page through the rest.
 */
export function blockLayoutOf(machines: readonly BlockMachine[], width: number): Pick<BlockProps, 'pages' | 'arrows' | 'perPage'> {
  if (machines.length <= 1) return { pages: [pageOf(machines, width, 0)], arrows: false, perPage: 1 }
  const inner = Math.max(1, width - 2 * ARROW_CELLS)
  const perPage = 1
  const pages: BlockPage[] = []
  for (let first = 0; first < machines.length; first += perPage) pages.push(pageOf(machines.slice(first, first + perPage), inner, first))

  return { pages, arrows: true, perPage }
}

/** The block as text, one line a row (for the tests and the report). */
export const blockTextOf = (rows: readonly BlockRun[][]): string => rows.map(row => row.map(run => run.text).join('').trimEnd()).join('\n')

/** The MAP block for the DISPATCH pane, `room` cells wide inside the pane's frame; `openBig` opens the NETWORK view. */
export function drawMapBlock($: EngineInterface, e: RenderInput<'Pane'>, room: number, openBig: () => void): RenderElement {
  const { Box, Text, Button } = $.ui.resolve(e)
  const { Client } = $.ui.resolve(e) as unknown as { Client: (props: Record<string, unknown>) => RenderElement }
  // Inside a cell of padding each side (the ground is the block's edge: no frame).
  const width = Math.max(10, room - 2)
  const machines = blockMachinesOf(networkNow(), isThisMachine, reachOf, switchableNow())
  const layout = blockLayoutOf(machines, width)
  const said = switchedNow().at(-1)
  const big = EXPAND_LABEL
  const others = networkNow().machines.filter(one => one.ssh !== undefined && !isThisMachine(one))
  lookAround($, others.map(whoOf), () => $.ui.invalidate('ui.render'))

  return (
    <Box key="map-block-box" flexDirection="column" backgroundColor={BLOCK_GROUND} paddingX={1} marginTop={1} marginBottom={1}>
      <Box flexDirection="row">
        <Text color="#c8d8ff" weight="bold">≡ MAP</Text>
        <Text>{' '.repeat(Math.max(1, width - 5 - cellsOf(big)))}</Text>
        <Button key={MAP_BIG_KEY} plain label="Open the NETWORK view: the whole map, its links, SYNC and its help" onPress={openBig}>
          <Text color="#c8d8ff" weight="bold">{big}</Text>
        </Button>
      </Box>
      <Client key={MAP_BLOCK_KEY} module="./mapblockclient.tsx" width={width} height={7} props={{ ...layout, width, hover: '#3d5a8c', flash: AMBER }} />
      {/* Connection (0.1.40): per other machine with an ssh entry, what Tailscale says and when ssh last got there. */}
      {others.map(one => {
        const line = connectionLineOf(one.name, healthOf(one.id), Date.now())

        return (
          <Text key={`map-conn-${one.id}`} color={line.isBad ? AMBER : MUTED} wrap="truncate">
            {line.text}
          </Text>
        )
      })}
      {said !== undefined && <Text color={MUTED} wrap="wrap">{said}</Text>}
    </Box>
  )
}

/** The block's click on a machine (a Client message): ⇄ SWITCH's window on it. True where the message was the block's. */
export async function mapBlockMessage($: EngineInterface, element: string, data: unknown, redraw: () => void): Promise<boolean> {
  if (element !== MAP_BLOCK_KEY || data === null || typeof data !== 'object') return false
  const id = (data as { switchTo?: unknown }).switchTo
  if (typeof id !== 'string') return true
  const opening = openSwitch($, id).then(redraw, redraw)
  // A Windows machine is checked first (seconds): "checking its manager…" meanwhile.
  redraw()
  await opening

  return true
}

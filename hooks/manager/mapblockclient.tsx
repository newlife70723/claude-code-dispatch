// ---- the MAP block's machines: its surface module ----------------------------------------------
//
// Drawn as a Client by the MAP block in the DISPATCH pane (hooks/manager/mapblock.tsx), which
// lays the machines out in pages (blockLayoutOf) and hands them here. A Client holds the pointer
// from its press to its release, so a click never selects text; as the DISPATCH ⇄ NETWORK bar
// (switchbar.tsx), a release within a few cells of its press is a click on what it went down on:
// a machine, or ‹ / › where not every machine fits (they page through the rest, wrapping).
// Pointing at a machine that can be clicked lights its name; the keys ← / → walk the machines
// (the page follows) and Enter or space clicks the one lit. A click on this machine flashes
// "you are here"; on another, the hooks module opens ⇄ SWITCH's window.
import type { ClientModule, ClientPointerEvent } from 'claude-code'

/** One run of a row: its text, colours, which machine of its page it belongs to (-1: none) and what part it is. */
export type BlockRun = { text: string; colour?: string; background?: string; isBold?: boolean; col: number; part: 'tag' | 'picture' | 'name' | 'space' }

/** A machine on a page: its place among all (`at`), its columns on the page, whether a click does anything. */
export type BlockColumn = { id: string; at: number; from: number; to: number; canSwitch: boolean; isHere: boolean; hereText: string }

/** One page: its rows (seven: the tag, five of picture, the name) and its machines. */
export type BlockPage = { rows: BlockRun[][]; columns: BlockColumn[] }

/** What the block hands this module: its pages, whether ‹ › show, how many machines a page holds, its width and colours. */
export type BlockProps = { pages: BlockPage[]; arrows: boolean; perPage: number; width: number; hover: string; flash: string }

type BlockState = { down?: { x: number; y: number }; page?: number; hover?: number; flash?: number; flashLeft?: number }

/** How far a press may move before its release and still be a click (as the switch bar). */
export const BLOCK_SLOP_X = 4
export const BLOCK_SLOP_Y = 1

/** The cells ‹ and › take each side, as the layout leaves them (mapblock.tsx ARROW_CELLS). */
const ARROWS = 2

/** The rows of a page. */
const ROWS = 7

/** What lies at a cell of the block: ‹ (prev), › (next), a machine (its place among all), or nothing. */
export type BlockTarget = { kind: 'prev' } | { kind: 'next' } | { kind: 'machine'; at: number } | undefined

export function targetAtOf(props: Pick<BlockProps, 'pages' | 'arrows' | 'width'>, page: number, x: number, y: number): BlockTarget {
  if (x < 0 || y < 0 || y >= ROWS || x >= props.width) return undefined
  if (props.arrows && x < ARROWS) return { kind: 'prev' }
  if (props.arrows && x >= props.width - ARROWS) return { kind: 'next' }
  const inner = props.arrows ? x - ARROWS : x
  const one = props.pages[page]?.columns.find(column => inner >= column.from && inner < column.to)

  return one === undefined ? undefined : { kind: 'machine', at: one.at }
}

/** What a press clicks: what lay under its down, where the release came within the slop; undefined for a drag or none. */
export function clickedOf(props: Pick<BlockProps, 'pages' | 'arrows' | 'width'>, page: number, down: { x: number; y: number } | undefined, up: { x: number; y: number }): BlockTarget {
  if (down === undefined) return undefined
  if (Math.abs(up.x - down.x) > BLOCK_SLOP_X || Math.abs(up.y - down.y) > BLOCK_SLOP_Y) return undefined

  return targetAtOf(props, page, down.x, down.y)
}

/** The page after a step of ‹ (-1) or › (+1), wrapping. */
export const pageStepOf = (pages: number, page: number, step: number): number => (pages <= 0 ? 0 : (((page + step) % pages) + pages) % pages)

/** The machine the keys light next: ← and → walk them (wrapping), from none to the first or last. */
export function walkOf(count: number, from: number | undefined, key: string): number | undefined {
  if (count === 0) return undefined
  if (key === 'right' || key === 'down') return from === undefined ? 0 : (from + 1) % count
  if (key === 'left' || key === 'up') return from === undefined ? count - 1 : (from - 1 + count) % count

  return from
}

/** The page counter, " 2 / 3" (a cell before it), at the right end of the tag row; none with one page. */
export const counterOf = (page: number, pages: number): string => (pages > 1 ? ` ${page + 1} / ${pages}` : '')

/** A row less its last `cells` cells (the tag row ends in spaces where the counter goes). */
export function cutRunsOf(row: readonly BlockRun[], cells: number): BlockRun[] {
  const out = row.map(run => ({ ...run }))
  let left = cells
  while (left > 0 && out.length > 0) {
    const last = out[out.length - 1] as BlockRun
    const chars = [...last.text]
    if (chars.length <= left) {
      left -= chars.length
      out.pop()
    } else {
      last.text = chars.slice(0, chars.length - left).join('')
      left = 0
    }
  }

  return out
}

const MapBlock: ClientModule<BlockProps, BlockState> = (props, surface) => {
  const { Box, Text } = surface.elements
  const state = surface.state ?? {}
  const pages = Math.max(1, props.pages.length)
  const page = Math.min(state.page ?? 0, pages - 1)
  const all = props.pages.flatMap(one => one.columns)
  const pageOfMachine = (at: number): number => Math.min(pages - 1, Math.floor(at / Math.max(1, props.perPage)))
  const act = (target: BlockTarget): void => {
    const now = surface.state ?? {}
    if (target === undefined) return
    if (target.kind !== 'machine') {
      surface.setState({ ...now, down: undefined, page: pageStepOf(pages, page, target.kind === 'prev' ? -1 : 1) })

      return
    }
    const one = all.find(column => column.at === target.at)
    if (one === undefined) return
    if (one.isHere) surface.setState({ ...now, down: undefined, flash: one.at, flashLeft: 3 })
    else if (one.canSwitch) surface.post({ switchTo: one.id })
  }
  // The "you are here" flash: three ticks of half a second; the timer is started once.
  if (surface.state === undefined) {
    surface.every(500, () => {
      const now = surface.state ?? {}
      if (now.flash === undefined) return
      const left = (now.flashLeft ?? 1) - 1
      surface.setState(left > 0 ? { ...now, flashLeft: left } : { ...now, flash: undefined, flashLeft: undefined })
    })
    surface.setState({})
  }
  surface.onPointer((event: ClientPointerEvent) => {
    const now = surface.state ?? {}
    if (event.type === 'down' && (event.button ?? 'left') === 'left') surface.setState({ ...now, down: { x: event.x, y: event.y } })
    else if (event.type === 'up') {
      const target = clickedOf(props, page, now.down, { x: event.x, y: event.y })
      surface.setState({ ...now, down: undefined })
      act(target)
    } else if (event.type === 'move' && event.button === undefined) {
      const target = targetAtOf(props, page, event.x, event.y)
      const one = target?.kind === 'machine' ? all.find(column => column.at === target.at) : undefined
      const hover = one !== undefined && (one.canSwitch || one.isHere) ? one.at : undefined
      if (hover !== now.hover) surface.setState({ ...now, hover })
    } else if (event.type === 'leave' && now.hover !== undefined) surface.setState({ ...now, hover: undefined })
  })
  surface.onKey(event => {
    const now = surface.state ?? {}
    if (event.key === 'return' || event.key === ' ' || event.key === 'space') {
      if (now.hover !== undefined) act({ kind: 'machine', at: now.hover })

      return
    }
    const next = walkOf(all.length, now.hover, event.key)
    // The page follows the machine lit.
    if (next !== now.hover) surface.setState({ ...now, hover: next, page: next === undefined ? now.page : pageOfMachine(next) })
  })
  const arrowOf = (glyph: string, y: number, key: string) => (
    <Text key={key} color="#c8d8ff" weight="bold">
      {y === 3 ? (glyph === '‹' ? '‹ ' : ' ›') : '  '}
    </Text>
  )
  const shown = props.pages[page]
  // The page counter (0.1.23), "2 / 3", at the right end of the tag row; none with one page.
  const counter = counterOf(page, pages)
  const rowOf = (row: readonly BlockRun[], y: number): readonly BlockRun[] => (y === 0 && counter !== '' ? cutRunsOf(row, [...counter].length) : row)

  return (
    <Box flexDirection="column">
      {(shown?.rows ?? []).map((row, y) => (
        <Box key={`block-row-${y}`} flexDirection="row">
          {props.arrows && arrowOf('‹', y, `prev-${y}`)}
          {rowOf(row, y).map((run, x) => {
            const at = run.col >= 0 ? shown?.columns[run.col]?.at : undefined
            const isFlash = run.part === 'name' && at !== undefined && at === state.flash
            const isLit = run.part === 'name' && at !== undefined && at === state.hover
            const text = isFlash ? (shown?.columns[run.col]?.hereText ?? run.text) : run.text
            const colour = isFlash ? props.flash : isLit ? '#ffffff' : run.colour

            return (
              <Text key={`block-${y}-${x}`} {...(colour === undefined ? {} : { color: colour })} {...(isLit && !isFlash ? { backgroundColor: props.hover } : run.background === undefined ? {} : { backgroundColor: run.background })} {...(run.isBold === true || isLit || isFlash ? { weight: 'bold' as const } : {})}>
                {text}
              </Text>
            )
          })}
          {y === 0 && counter !== '' && (
            <Text key="block-counter" color="#8fa3c8">
              {counter}
            </Text>
          )}
          {props.arrows && arrowOf('›', y, `next-${y}`)}
        </Box>
      ))}
    </Box>
  )
}

export default MapBlock

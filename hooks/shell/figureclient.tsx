// ---- the figure row: its surface module (0.1.26) ----------------------------------------------
//
// The row of figures at the top of the DISPATCH pane (the Manager, the Secretary, the gear…) is
// drawn as one Client, not as Buttons: a Button under the pointer is inverted by the terminal, and
// that cannot be turned off. Here the pointer over a figure shows its other frame instead (the
// Manager and the Secretary raise a hand; the others show at full strength). A Client also holds
// the pointer from its press to its release, so a click never selects text, and a release within
// a few cells of its press is a click on the figure it went down on. A release with no press
// before it (a trackpad tap whose press got lost, as the mouse test showed) counts as a click on
// the figure under it. ← / → walk the figures and Enter or space presses the one lit. A press is
// posted to the hooks module ({ figure: id }), which does what the figure's key did.
import type { ClientModule, ClientPointerEvent } from 'claude-code'
import type { IconRun } from '../core/draw'

/** One figure: its id, what it does in words (as its key's label was), where its column starts and ends, its rows at rest and under the pointer. */
export type FigureColumn = { id: string; label: string; from: number; to: number; rest: IconRun[][]; up: IconRun[][] }

/** What the pane hands this module. */
export type FigureProps = { figures: FigureColumn[]; width: number; rows: number }

type FigureState = { down?: { x: number; y: number }; hover?: number }

/** How far a press may move before its release and still be a click. */
export const FIGURE_SLOP_X = 3
export const FIGURE_SLOP_Y = 1

/** The figure at a cell, by its place in the row; undefined between figures or outside. */
export function figureAtOf(props: Pick<FigureProps, 'figures' | 'width' | 'rows'>, x: number, y: number): number | undefined {
  if (x < 0 || y < 0 || y >= props.rows || x >= props.width) return undefined
  const at = props.figures.findIndex(one => x >= one.from && x < one.to)

  return at < 0 ? undefined : at
}

/** What a release clicks: the figure under its press where the release came within the slop; with no press seen, the figure under the release. */
export function figureClickedOf(props: Pick<FigureProps, 'figures' | 'width' | 'rows'>, down: { x: number; y: number } | undefined, up: { x: number; y: number }): number | undefined {
  if (down === undefined) return figureAtOf(props, up.x, up.y)
  if (Math.abs(up.x - down.x) > FIGURE_SLOP_X || Math.abs(up.y - down.y) > FIGURE_SLOP_Y) return undefined

  return figureAtOf(props, down.x, down.y)
}

/** ← / → from the figure lit (none: the first or the last), wrapping. */
export function figureWalkOf(count: number, now: number | undefined, key: string): number | undefined {
  if (count === 0) return undefined
  if (key === 'right') return now === undefined ? 0 : (now + 1) % count
  if (key === 'left') return now === undefined ? count - 1 : (now - 1 + count) % count

  return now
}

const FigureRow: ClientModule<FigureProps, FigureState> = (props, surface) => {
  const { Box, Text } = surface.elements
  const state = surface.state ?? {}
  const press = (at: number | undefined): void => {
    const one = at === undefined ? undefined : props.figures[at]
    if (one !== undefined) surface.post({ figure: one.id })
  }
  surface.onPointer((event: ClientPointerEvent) => {
    const now = surface.state ?? {}
    if (event.type === 'down' && (event.button ?? 'left') === 'left') surface.setState({ ...now, down: { x: event.x, y: event.y } })
    else if (event.type === 'up') {
      const at = figureClickedOf(props, now.down, { x: event.x, y: event.y })
      surface.setState({ ...now, down: undefined })
      press(at)
    } else if (event.type === 'move' && event.button === undefined) {
      const hover = figureAtOf(props, event.x, event.y)
      if (hover !== now.hover) surface.setState({ ...now, hover })
    } else if (event.type === 'leave' && now.hover !== undefined) surface.setState({ ...now, hover: undefined })
  })
  surface.onKey(event => {
    const now = surface.state ?? {}
    if (event.key === 'return' || event.key === ' ' || event.key === 'space') {
      press(now.hover)

      return
    }
    const next = figureWalkOf(props.figures.length, now.hover, event.key)
    if (next !== now.hover) surface.setState({ ...now, hover: next })
  })

  return (
    <Box flexDirection="column">
      {Array.from({ length: props.rows }, (_, y) => {
        let x = 0
        const cells: ReturnType<typeof Text>[] = []
        props.figures.forEach((one, at) => {
          if (one.from > x) cells.push(<Text key={`gap-${y}-${at}`}>{' '.repeat(one.from - x)}</Text>)
          const runs = (at === state.hover ? one.up : one.rest)[y] ?? []
          runs.forEach((run, r) =>
            cells.push(
              <Text key={`fig-${y}-${at}-${r}`} {...(run.colour === undefined ? {} : { color: run.colour })} {...(run.background === undefined ? {} : { backgroundColor: run.background })} {...(run.isInverse === true ? { inverse: true } : {})} {...(run.isBold === true ? { weight: 'bold' as const } : {})}>
                {run.text}
              </Text>,
            ),
          )
          x = one.to
        })

        return (
          <Box key={`figure-row-${y}`} flexDirection="row">
            {cells}
          </Box>
        )
      })}
    </Box>
  )
}

export default FigureRow

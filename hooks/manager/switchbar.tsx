// ---- DISPATCH ⇄ NETWORK: the switch bar's surface module ------------------------------------
//
// Drawn as a Client at the top of the DISPATCH pane and of the NETWORK map
// (hooks/manager/map.tsx, switchBarOf). Why a Client and not two Buttons or
// the engine's own tab strip: a trackpad click or tap often moves the finger
// a little, and Ghostty reports the pointer to the pixel, so a press with a
// move within one cell already reads as a drag there: the label is selected
// as text and nothing switches. A Client holds the pointer from its `down` to
// its `up` (the transcript neither selects nor scrolls meanwhile), and this
// one counts a press and release within a few cells as a click on the half it
// went down on. The keyboard way stays: ← / d, → / n, Enter or space for the
// other view, once the bar has the keys (a click on it, or Tab in a full pane).
import type { ClientModule, ClientPointerEvent } from 'claude-code'

/** The two views the bar switches between. */
export type SwitchView = 'dispatch' | 'network'

/** What the bar is handed: the view shown in the pane it sits in, its width, its colours. */
export type SwitchBarProps = { shown: SwitchView; columns: number; colours: { on: string; onInk: string; off: string; offInk: string } }

/** The press under way: where the button went down (cells of the region). */
type SwitchBarState = { down?: { x: number; y: number } }

/** The bar's rows: one above and one under the labels, so a finger has three rows to land on. */
export const SWITCH_ROWS = 3

/** How far a press may move between its down and its up and still be a click: cells across, rows down. */
export const SLOP_X = 4
export const SLOP_Y = 1

/** The view a half of the bar stands for: the left half DISPATCH, the right half NETWORK. */
export const viewAtOf = (x: number, columns: number): SwitchView => (x < Math.floor(columns / 2) ? 'dispatch' : 'network')

/**
 * Where a press switches to: the view under its `down`, when the `up` came
 * within SLOP_X cells and SLOP_Y rows of it (a trackpad's small move, a tap)
 * and the down was inside the bar; undefined for a drag, or a press outside.
 */
export function switchTargetOf(down: { x: number; y: number } | undefined, up: { x: number; y: number }, columns: number, rows = SWITCH_ROWS): SwitchView | undefined {
  if (down === undefined) return undefined
  if (down.x < 0 || down.y < 0 || down.x >= columns || down.y >= rows) return undefined
  if (Math.abs(up.x - down.x) > SLOP_X || Math.abs(up.y - down.y) > SLOP_Y) return undefined

  return viewAtOf(down.x, columns)
}

/** The view a key asks for, from the one shown: ← or d DISPATCH, → or n NETWORK, Enter or space the other one. */
export function keyTargetOf(key: string, shown: SwitchView): SwitchView | undefined {
  if (key === 'left' || key === 'd') return 'dispatch'
  if (key === 'right' || key === 'n') return 'network'
  if (key === 'return' || key === ' ' || key === 'space') return shown === 'dispatch' ? 'network' : 'dispatch'

  return undefined
}

/** A label centred in `cells`. */
const centredOf = (text: string, cells: number): string => {
  const left = Math.max(0, Math.floor((cells - text.length) / 2))

  return `${' '.repeat(left)}${text}`.padEnd(cells, ' ').slice(0, Math.max(0, cells))
}

const SwitchBar: ClientModule<SwitchBarProps, SwitchBarState> = (props, surface) => {
  const { Box, Text } = surface.elements
  const columns = Math.max(2, props.columns)
  const go = (view: SwitchView | undefined): void => {
    // The view shown already: nothing to do (a double click lands here twice).
    if (view !== undefined && view !== props.shown) surface.post({ switchTo: view })
  }
  surface.onPointer((event: ClientPointerEvent) => {
    if (event.type === 'down' && (event.button ?? 'left') === 'left') surface.setState({ down: { x: event.x, y: event.y } })
    else if (event.type === 'up') {
      const target = switchTargetOf(surface.state?.down, { x: event.x, y: event.y }, columns)
      surface.setState({})
      go(target)
    }
  })
  surface.onKey(event => go(keyTargetOf(event.key, props.shown)))
  const half = Math.floor(columns / 2)
  const pressed = surface.state?.down === undefined ? undefined : viewAtOf(surface.state.down.x, columns)
  const partOf = (view: SwitchView, cells: number, row: number) => {
    const isOn = view === props.shown || view === pressed
    const label = view === 'dispatch' ? '◧ DISPATCH' : '≡ NETWORK'

    return (
      <Text key={`${view}-${row}`} backgroundColor={isOn ? props.colours.on : props.colours.off} color={isOn ? props.colours.onInk : props.colours.offInk} weight={isOn ? 'bold' : undefined}>
        {row === 1 ? centredOf(label, cells) : ' '.repeat(cells)}
      </Text>
    )
  }

  return (
    <Box flexDirection="column">
      {Array.from({ length: SWITCH_ROWS }, (_, row) => (
        <Box key={`switch-row-${row}`} flexDirection="row">
          {partOf('dispatch', half, row)}
          {partOf('network', columns - half, row)}
        </Box>
      ))}
    </Box>
  )
}

export default SwitchBar

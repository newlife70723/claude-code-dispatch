// ---- the mouse test's probe: every pointer event over its region, as the engine hands it ----------
//
// /dispatch mousetest (0.1.24). A press, each move while held, the release, and the edge crossings
// are posted to the plugin with what the surface reported (cells, the pixel fraction where the
// terminal gives one, the button, the time), so a trackpad tap can be read as it really arrives.
import type { ClientModule, ClientPointerEvent } from 'claude-code'

type ProbeProps = { columns: number; rows: number }
type ProbeState = { isDown?: boolean; count?: number }

const Probe: ClientModule<ProbeProps, ProbeState> = (props, surface) => {
  const { Box, Text } = surface.elements
  const state = surface.state ?? {}
  surface.onPointer((event: ClientPointerEvent) => {
    const now = surface.state ?? {}
    // A hover move (no button) is left out: only what a press does.
    if (event.type === 'move' && event.button === undefined) return
    surface.post({ type: event.type, x: event.x, y: event.y, ...(event.fine === undefined ? {} : { fx: Math.round(event.fine.x * 1000) / 1000, fy: Math.round(event.fine.y * 1000) / 1000 }), ...(event.button === undefined ? {} : { button: event.button }), ...(event.shift === true ? { shift: true } : {}), ...(event.alt === true ? { alt: true } : {}), ...(event.ctrl === true ? { ctrl: true } : {}), at: typeof Date === 'undefined' ? 0 : Date.now() })
    if (event.type === 'down') surface.setState({ ...now, isDown: true, count: (now.count ?? 0) + 1 })
    else if (event.type === 'up') surface.setState({ ...now, isDown: false })
  })
  const label = state.isDown === true ? ' held… ' : ` tap or click here (${state.count ?? 0} presses) `
  const left = Math.max(0, Math.floor((props.columns - label.length) / 2))

  return (
    <Box flexDirection="column">
      {Array.from({ length: props.rows }, (_, y) => (
        <Text key={`probe-${y}`} backgroundColor={state.isDown === true ? '#3d5a8c' : '#24324a'} color="#c8d8ff">
          {y === Math.floor(props.rows / 2) ? `${' '.repeat(left)}${label}`.padEnd(props.columns) : ' '.repeat(props.columns)}
        </Text>
      ))}
    </Box>
  )
}

export default Probe

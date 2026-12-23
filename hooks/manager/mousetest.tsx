// ---- /dispatch mousetest: how a press really arrives (0.1.24; a view of the DISPATCH pane since 0.1.25) ----
//
// A view for finding why a tap on a MacBook trackpad in Ghostty selects text instead of pressing. It
// holds a probe region (a Client: every press, held move and release, with the pixel fraction where
// the terminal gives one) and three plain Buttons that count their presses, as the pane's keys are
// drawn. Every event goes to <manager folder>/.dispatch/mousetest.log, one line each, so it can be
// read afterwards. It changes nothing else; Esc, ✕ or a figure goes back to DISPATCH.
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'
import { MUTED, PANE, TITLE, here } from '../core/constants'
import { dockColumnsNow } from './map'
import { join } from '../core/util'

export const PROBE_KEY = 'mouse-probe'

const test = { lines: [] as string[], presses: { a: 0, b: 0, c: 0 } as Record<string, number>, started: 0 }

const stampOf = (at: number): string => (test.started === 0 || at === 0 ? '' : `+${at - test.started}ms `)

async function keep($: EngineInterface, line: string): Promise<void> {
  test.lines.push(line)
  if (test.lines.length > 400) test.lines.splice(0, test.lines.length - 400)
  if (here.folder === undefined) return
  await $.fs.write(join(here.folder, '.dispatch', 'mousetest.log'), `${test.lines.join('\n')}\n`).catch(() => undefined)
}

/** Shows the test in the DISPATCH pane (no second pane, so no tab row), a fresh log. */
export async function openMouseTest($: EngineInterface): Promise<void> {
  test.lines = []
  test.presses = { a: 0, b: 0, c: 0 }
  test.started = Date.now()
  await keep($, `mouse test started ${new Date(test.started).toISOString()}`)
  here.view = 'mousetest'
  await $.ui.open({ id: PANE, title: TITLE, columns: dockColumnsNow(), backgroundColor: 'transparent' }).catch(() => undefined)
  $.ui.invalidate('ui.render')
}

/** A probe event (a Client message): one log line. True where the message was the probe's. */
export async function mouseTestMessage($: EngineInterface, element: string, data: unknown): Promise<boolean> {
  if (element !== PROBE_KEY || data === null || typeof data !== 'object') return false
  const one = data as { type?: string; x?: number; y?: number; fx?: number; fy?: number; button?: string; shift?: boolean; alt?: boolean; ctrl?: boolean; at?: number }
  const fine = one.fx === undefined ? 'no pixels' : `px ${one.fx},${one.fy}`
  const mods = [one.shift ? 'shift' : '', one.alt ? 'alt' : '', one.ctrl ? 'ctrl' : ''].filter(word => word !== '').join('+')
  await keep($, `${stampOf(one.at ?? 0)}probe ${one.type} cell ${one.x},${one.y} ${fine}${one.button === undefined ? '' : ` ${one.button}`}${mods === '' ? '' : ` ${mods}`}`)
  $.ui.invalidate('ui.render')

  return true
}

/** The test view, under the figure row. */
export function drawMouseTest($: EngineInterface, e: RenderInput<'Pane'>): RenderElement {
  const { Box, Text, Button } = $.ui.resolve(e)
  const { Client } = $.ui.resolve(e) as unknown as { Client: (props: Record<string, unknown>) => RenderElement }
  const width = Math.max(20, e.props.bodyColumns - 4)
  const keyOf = (id: 'a' | 'b' | 'c') => (
    <Button key={`mouse-key-${id}`} plain label={`Test key ${id.toUpperCase()}`} onPress={() => {
      test.presses[id] = (test.presses[id] ?? 0) + 1
      void keep($, `${stampOf(Date.now())}key ${id.toUpperCase()} pressed (${test.presses[id]})`).then(() => $.ui.invalidate('ui.render'))
    }}>
      <Text backgroundColor="#5b7fd0" color="#0d1117" weight="bold">{` KEY ${id.toUpperCase()} · ${test.presses[id] ?? 0} `}</Text>
    </Button>
  )

  return (
    <Box flexDirection="column">
      <Text color={MUTED} wrap="wrap">Tap the blue area a few times with the trackpad, then click it, then tap each KEY. If text gets selected instead, note where. Every event is written to .dispatch/mousetest.log in the manager folder. Esc or ✕ goes back.</Text>
      <Box key="probe-gap" height={1} />
      <Client key={PROBE_KEY} module="./mousetestclient.tsx" width={width} height={5} props={{ columns: width, rows: 5 }} />
      <Box key="keys-gap" height={1} />
      <Box key="mouse-keys" flexDirection="row" columnGap={3}>
        {keyOf('a')}
        {keyOf('b')}
        {keyOf('c')}
      </Box>
      <Box key="log-gap" height={1} />
      {test.lines.slice(-12).map((line, at) => (
        <Text key={`mouse-log-${at}`} color={MUTED} wrap="truncate-end">{line}</Text>
      ))}
    </Box>
  )
}

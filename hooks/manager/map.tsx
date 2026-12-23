// ---- NETWORK: the network map, the DISPATCH pane over the whole window (0.1.25) -----------------
//
// Opened by /dispatch map or the MAP block's [⤢ Expand] (both the person's): the DISPATCH pane itself
// shows the map and asks for placement 'full', so no second pane opens and Claude Code draws no tab
// row. The engine gives it the whole terminal (one row stays its own); Escape, a figure or ✕ brings
// it back to its dock seat and DISPATCH. It draws layoutOf's cells (hooks/core/network.tsx), the
// machine pressed, and under the map the roles file: where it is read, ACCEPT while a change waits,
// SYNC on the head. ⇄ SWITCH under a machine opens a terminal window on its manager (hooks/core/switch.tsx).
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'
import type { Cell } from '../core/network'
import { SWITCH_LABEL, layoutOf, listLinesOf } from '../core/network'
import { oldEntriesNow, removeKeyOf, removeOld, switchKeyOf, switchTo, switchableNow, switchedNow } from '../core/switch'
import { ACCEPT_KEY, SYNC_KEY, acceptRoles, isSyncingNow, networkNow, readRoles, rolesFreedNow, rolesPathNow, syncRoles, syncedNow } from '../core/roles'
import { isOldCompanyMachine } from '../core/proxy'
import { AMBER, CALM, INK, MUTED, PANE, TITLE, WIDTH, here } from '../core/constants'
import { join } from '../core/util'

const view = { shown: undefined as string | undefined, wasFull: false, dockColumns: WIDTH, backAt: 0 }

/** How long after coming back from the whole window the dock's drawings are not taken as its width (the seat may still be settling). */
const SETTLE_MS = 2000

/**
 * The dock's width as last drawn there (0.1.27): every open of the DISPATCH pane asks for it. An open that leaves
 * `columns` out asks for the default share (up to 45% of the window), so the full-window open of 0.1.25 and 0.1.26
 * brought the pane back from NETWORK much wider than before. Read from each drawing outside the whole window.
 */
export function noteDockWidth(placement: string, bodyColumns: number | undefined, now: number): void {
  if (placement === 'full' || here.view === 'network' || now - view.backAt < SETTLE_MS) return
  if (bodyColumns !== undefined && bodyColumns > 0) view.dockColumns = bodyColumns
}

/** A new session: the dock's width is not known yet (the pane's own WIDTH until it is drawn). */
export function resetDockWidth(): void {
  view.dockColumns = WIDTH
  view.backAt = 0
  view.wasFull = false
}

/** The width every open of the DISPATCH pane asks the dock for: the one it had. */
export const dockColumnsNow = (): number => view.dockColumns

/**
 * Leaving the full window any way (Escape, ctrl+x tab, a dialog) returns the DISPATCH pane to its dock seat,
 * which no hook can stop: the NETWORK view goes with it, so DISPATCH and its MAP block show again. The engine
 * draws the pane again when its seat changes; `placement` says the seat. True once, as it leaves.
 */
export function leftFullSeat(placement: string): boolean {
  if (placement === 'full') {
    view.wasFull = true

    return false
  }
  if (!view.wasFull) return false
  view.wasFull = false
  view.backAt = Date.now()

  return true
}

/**
 * NETWORK (0.1.25): the DISPATCH pane itself shows the map and asks for the whole window, so no second
 * pane opens and Claude Code draws no tab row. The open comes first, in the person's own press or
 * command (an open made later counts as unasked and earns no full seat); then the roles file is read.
 */
export async function openMap($: EngineInterface): Promise<void> {
  view.wasFull = false
  here.view = 'network'
  const opened = $.ui.open({ id: PANE, title: 'NETWORK', placement: 'full', columns: view.dockColumns, backgroundColor: 'transparent' }).catch(() => undefined)
  await readRoles($, isOldCompanyMachine()).catch(() => undefined)
  await opened
  $.ui.invalidate('ui.render')
}

/** ✕ (the person's close) on NETWORK or MOUSE TEST is "back": the DISPATCH pane stays and shows DISPATCH in the dock. */
export const isCloseBack = (id: string, kind: string, view: string): boolean => id === PANE && kind === 'person' && (view === 'network' || view === 'mousetest')

/**
 * Back from NETWORK (or MOUSE TEST) to a view of the DISPATCH pane: the pane is opened again with no
 * placement, which asks for its dock seat again (each open sets the seat anew), under its own title.
 */
export async function backToDock($: EngineInterface, to: 'dispatch' | 'settings'): Promise<void> {
  view.wasFull = false
  view.backAt = Date.now()
  here.view = to
  await $.ui.open({ id: PANE, title: TITLE, columns: view.dockColumns, backgroundColor: 'transparent' }).catch(() => undefined)
  $.ui.invalidate('ui.render')
}

/** The map pane's content, under the figure row the shell draws over it (drawPane's NETWORK). */
export function drawMap($: EngineInterface, e: RenderInput<'Pane'>): RenderElement {
  const { Box, Text, Button } = $.ui.resolve(e)
  // The body less the shell's gap each side.
  const width = Math.max(20, e.props.bodyColumns - 4)
  const net = networkNow()
  const switchable = switchableNow()
  const cells = layoutOf(net, width, view.shown, switchable)
  const redraw = (): void => $.ui.invalidate('ui.render')
  const textOf = (run: Cell, text: string, key: string) => (
    <Text key={key} {...(run.colour === undefined ? {} : { color: run.colour })} {...(run.background === undefined ? {} : { backgroundColor: run.background })} {...(run.isBold === true ? { weight: 'bold' as const } : {})} {...(run.isInverse === true ? { inverse: true } : {})}>
      {text}
    </Text>
  )
  /** ⇄ SWITCH of a machine: the person's press opens the window on its manager. */
  const switchButtonOf = (id: string, inside: RenderElement) => {
    const name = net.machines.find(one => one.id === id)?.name ?? id

    return (
      <Button key={switchKeyOf(id)} plain label={`Open a terminal window on ${name}'s manager (ssh, claude attach)`} onPress={press => {
        void switchTo($, press, id).then(redraw)
        // A Windows machine is checked first (seconds): "checking its manager…" meanwhile.
        redraw()
      }}>
        {inside}
      </Button>
    )
  }
  /** One row of cells as runs; a run of a machine's label is its press. */
  const rowOf = (row: Cell[], y: number) => {
    const runs: { cell: Cell; text: string }[] = []
    for (const cell of row) {
      const last = runs.at(-1)
      if (last !== undefined && last.cell.colour === cell.colour && last.cell.background === cell.background && last.cell.isBold === cell.isBold && last.cell.isInverse === cell.isInverse && last.cell.press === cell.press) last.text += cell.ch
      else runs.push({ cell, text: cell.ch })
    }
    const trimmed = runs.length > 0 && runs.at(-1)?.cell.background === undefined && runs.at(-1)?.cell.press === undefined ? [...runs.slice(0, -1), { ...(runs.at(-1) as { cell: Cell; text: string }), text: (runs.at(-1)?.text ?? '').trimEnd() }] : runs

    return (
      <Box key={`map-row-${y}`} flexDirection="row">
        {trimmed.map((run, x) => {
          const press = run.cell.press
          if (press === undefined) return textOf(run.cell, run.text, `map-${y}-${x}`)
          if (press.startsWith('switch:')) return switchButtonOf(press.slice('switch:'.length), textOf(run.cell, run.text, `map-in-${y}-${x}`))
          const name = net.machines.find(one => one.id === press)?.name ?? press

          return (
            <Button key={`map-machine-${press}-${y}-${x}`} plain label={`Show ${name}: its role and how it is reached`} onPress={() => {
              view.shown = view.shown === press ? undefined : press
              redraw()
            }}>
              {textOf(run.cell, run.text, `map-in-${y}-${x}`)}
            </Button>
          )
        })}
      </Box>
    )
  }
  const freed = rolesFreedNow()
  const path = rolesPathNow()
  const isHeadFile = path !== undefined && here.folder !== undefined && path.toLowerCase() === join(here.folder, 'network.json').toLowerCase()
  const canSync = isHeadFile && net.machines.some(one => one.ssh !== undefined && !one.isHead)

  return (
    <Box flexDirection="column">
      {cells === undefined ? (
        <Box flexDirection="column">
          <Text color={MUTED} wrap="wrap">{`Too narrow for the map (it needs ${Math.max(60, 30 * (net.machines.length - 1))} columns): one line a machine. Esc goes back.`}</Text>
          {listLinesOf(net).map((line, at) => (
            <Text key={`map-list-${at}`} color={at === 0 ? AMBER : undefined} wrap="wrap">{`${at === 0 ? '★' : '·'} ${line}`}</Text>
          ))}
          {net.machines.filter(one => switchable.has(one.id)).map(one => (
            <Box key={`map-list-switch-${one.id}`} flexDirection="row" columnGap={1}>
              {switchButtonOf(one.id, <Text backgroundColor={CALM} color={INK} weight="bold">{SWITCH_LABEL}</Text>)}
              <Text>{one.name}</Text>
            </Box>
          ))}
        </Box>
      ) : (
        cells.map(rowOf)
      )}
      <Box flexDirection="column" marginTop={1}>
        <Text color={MUTED} wrap="wrap">{path === undefined ? `Roles: no network.json yet in ${here.folder ?? 'the manager folder'}; proxy mode keeps its old rule (a Windows manager folder is the company's).` : `Roles: ${path}`}</Text>
        {freed.length > 0 && (
          <Box flexDirection="column">
            <Text color={AMBER} wrap="wrap">{`The roles file changed and would make proxy mode freer: ${freed.join('; ')}. The roles accepted before stand until you press ACCEPT.`}</Text>
            <Box flexDirection="row">
              <Button key={ACCEPT_KEY} plain label="Accept the roles file as it is now" onPress={press => {
                void acceptRoles($, press).then(redraw)
              }}>
                <Text backgroundColor={AMBER} color={INK} weight="bold">{' ACCEPT '}</Text>
              </Button>
            </Box>
          </Box>
        )}
        {canSync && (
          <Box flexDirection="row" columnGap={1}>
            <Button key={SYNC_KEY} plain label="Copy network.json to the other machines over SSH" onPress={press => {
              void syncRoles($, press).then(redraw)
              redraw()
            }}>
              <Text backgroundColor={CALM} color={INK} weight="bold">{isSyncingNow() ? ' SYNC … ' : ' SYNC '}</Text>
            </Button>
            <Text color={MUTED}>copies network.json to the other machines (ssh), as ~/.claude/dispatch-network.json</Text>
          </Box>
        )}
        {switchable.size > 0 && <Text color={MUTED} wrap="wrap">{'⇄ SWITCH opens a terminal window here (Ghostty where installed) on that machine\'s manager session (ssh, claude attach); you press its keys there. A Windows PC\'s manager is checked first and, where it does not run, woken in its desktop session. Leaving: ← or ctrl+z, then close the window.'}</Text>}
        {switchedNow().map((line, at) => (
          <Text key={`map-switched-${at}`} color={/: (a window opened|checking|[0-9a-f]{8,}: removed)/.test(line) ? MUTED : AMBER} wrap="wrap">{`  ${line}`}</Text>
        ))}
        {(() => {
          const old = oldEntriesNow()
          if (old === undefined) return null

          return (
            <Box flexDirection="row" columnGap={1}>
              <Button key={removeKeyOf(old.id)} plain label={`Remove the old entries of that manager (claude rm ${old.ids.join(' ')} over SSH; one that runs is left)`} onPress={press => {
                void removeOld($, press, old.id).then(redraw)
              }}>
                <Text backgroundColor={AMBER} color={INK} weight="bold">{' REMOVE '}</Text>
              </Button>
              <Text color={MUTED}>{old.ids.join(', ')}</Text>
            </Box>
          )
        })()}
        {syncedNow().map((line, at) => (
          <Text key={`map-synced-${at}`} color={/: copied$/.test(line) ? MUTED : AMBER} wrap="wrap">{`  ${line}`}</Text>
        ))}
      </Box>
    </Box>
  )
}

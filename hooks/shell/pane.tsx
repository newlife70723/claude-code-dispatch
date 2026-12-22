import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'
import { AMBER, MUTED, PANE, TITLE, WIDTH, here } from '../core/constants'
import { shell } from './state'
import { errorTextOf } from '../core/refs'
import { CALM, FRAME_CELLS, TRACK } from '../core/constants'
import { chooseTab } from '../core/tabs'
import { GEAR_ICON } from '../manager/settings'
import type { ModuleContract } from './contract'
import { MANAGER_ID, allModules, drawModule, isModuleOn, moduleStatesOf, tabModules } from './registry'
import { PANE_DIM, SNAKE_COLOUR, SNAKE_STEP_MS, TAB_GAP } from '../core/constants'
import { LIT, badgeTextOf, litOf, pixelCellsOf, pixelLinesOf, snakeAtOf, trimRunsOf } from '../core/draw'
import { designKitOf } from './kit'
import { managerViewOf } from '../manager/view'
import { backToDock, drawMap, leftFullSeat } from '../manager/map'
import { drawMouseTest } from '../manager/mousetest'

/**
 * The shell: the whole DISPATCH pane. The gap round it (two cells each side,
 * a row above and below, where a frame line once was), the tab strip (one
 * pixel icon per module, its badge and busy snake), the `── <tab> ──` rule,
 * then the chosen tab: the Manager's view (managerViewOf) or a module's
 * (drawModule). The Manager may answer a gate view (no folder chosen yet,
 * or not the manager session), drawn alone. Drawn by the pane's ui.render
 * hook, inside its try/catch.
 */
/**
 * The control characters a drawing may not hold: every C0 one but tab and
 * newline, DEL and the C1 range. The engine refuses a whole drawing that holds
 * one in a text, and the pane goes blank with no error a hook can catch (seen
 * 2026-12-14: a form feed in a task's progress.md, from "E:\wt\fe-keys"
 * written with an undoubled backslash, blanked the pane when its card opened).
 */
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g

/** A text safe to draw: a carriage return dropped (a CRLF file), every other control character shown as U+FFFD, so it is seen, not hidden. */
export const drawableText = (text: string): string => text.replace(/\r(?=\n)|\r$/g, '').replace(CONTROL, '\uFFFD')

/**
 * A drawing with every string in it made drawable (drawableText): string
 * children and string props (a Button's label) at any depth. A part with
 * nothing to change is kept as it is (its press handles too).
 */
export function drawableOf<T>(node: T, depth = 0): T {
  if (typeof node === 'string') return drawableText(node) as T
  if (depth > 64 || node === null || typeof node !== 'object') return node
  if (Array.isArray(node)) {
    const mapped = node.map(one => drawableOf(one, depth + 1))

    return (mapped.some((one, at) => one !== node[at]) ? mapped : node) as T
  }
  const element = node as { props?: Record<string, unknown>; children?: unknown }
  let isChanged = false
  let props = element.props
  if (props !== undefined && props !== null && typeof props === 'object') {
    const cleaned = Object.fromEntries(Object.entries(props).map(([key, value]) => [key, typeof value === 'string' ? drawableText(value) : key === 'children' ? drawableOf(value, depth + 1) : value]))
    if (Object.entries(cleaned).some(([key, value]) => value !== props?.[key])) {
      props = cleaned
      isChanged = true
    }
  }
  const children = element.children === undefined ? undefined : drawableOf(element.children, depth + 1)
  if (children !== element.children) isChanged = true

  return (isChanged ? { ...element, ...(props === undefined ? {} : { props }), ...(children === undefined ? {} : { children }) } : node) as T
}

/** The pane's line for the module hooks that threw (none: undefined): how many, and the newest. */
export function moduleErrorLineOf(errors: readonly { module: string; hook: string; error: string }[]): string | undefined {
  const newest = errors.at(-1)

  return newest === undefined ? undefined : `⚠ ${errors.length} module error${errors.length === 1 ? '' : 's'}; newest: ${newest.module} ${newest.hook}: ${newest.error}`
}

/** A tab in the tab row: a module's, or the gear (SETTINGS, the Manager's own view). */
type TabLike = Pick<ModuleContract, 'id' | 'title' | 'label' | 'icon' | 'pixels' | 'badge' | 'outline' | 'busy'>

/** The gear's tab: a peer of the modules' figures (hooks/manager/settings.tsx GEAR_ICON), not a module. */
const SETTINGS_TAB: TabLike = { id: 'settings', title: 'settings', label: 'Settings', icon: '✻', pixels: GEAR_ICON }

/** NETWORK's and MOUSE TEST's places in the figure row: no figure of their own; the rule names them. */
const NETWORK_TAB: TabLike = { id: 'network', title: 'network', label: 'Network', icon: '≡' }
const MOUSE_TAB: TabLike = { id: 'mousetest', title: 'mouse test', label: 'Mouse test', icon: '◎' }

/**
 * The whole DISPATCH pane. Since 0.1.25 it is the only pane: NETWORK (the map, over the whole window) and
 * MOUSE TEST are views of it, so Claude Code never draws its tab row for the mod. Over them the same figure
 * row, none lit and the rule naming the view; a figure pressed there shows its view in the dock again.
 */
export function drawPane($: EngineInterface, e: RenderInput<'Pane'>): RenderElement {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const room = Math.max(24, (e.props as { bodyColumns?: number }).bodyColumns ?? WIDTH)
    // Left the whole window (Escape, ctrl+x tab, a dialog): NETWORK goes with it.
    if (leftFullSeat(e.props.placement) && here.view === 'network') {
      here.view = 'dispatch'
      void $.ui.open({ id: PANE, title: TITLE, columns: WIDTH, backgroundColor: 'transparent' }).catch(() => undefined)
    }
    const isFull = e.props.placement === 'full'
    const network = here.view === 'network' ? drawMap($, e) : here.view === 'mousetest' ? drawMouseTest($, e) : undefined
    const isNetwork = network !== undefined
    // The Manager, where it is on, may answer a gate view (no folder chosen yet, or not the manager session), drawn alone.
    const view = !isNetwork && isModuleOn(MANAGER_ID) ? managerViewOf($, e, designKitOf(ui), room) : undefined
    if (view !== undefined && 'gate' in view) return view.gate
    // Modules the settings want on but that need one that is off: one dim line each, where their tab would be.
    const blocked = moduleStatesOf(shell.switches).blocked
    const blockedLines = blocked.map(one => (
      <Text key={`blocked-${one.module.id}`} color={TRACK} wrap="wrap">{`◌ ${one.reason}`}</Text>
    ))
    // A module hook that threw (its part was left out): one line, how many and the newest, until Claude restarts.
    const errorText = moduleErrorLineOf(shell.moduleErrors)
    const errorLine = errorText === undefined ? undefined : (
      <Text key="module-errors" color={AMBER} wrap="truncate">{errorText}</Text>
    )

    /**
     * The tab row at the top of the frame: one round key per module, the
     * chosen one bright, then the chosen tab's name. A module other than the
     * manager draws everything under it (a throw there is said in one line).
     */
    // Only the modules with a tab (a module with hasTab false adds its parts to the Manager's cards).
    const modules = tabModules()
    // No module on: what to do, and why any is off.
    if (modules.length === 0) {
      return (
        <Box key="pane-frame" flexDirection="column" paddingX={2} paddingY={1}>
          <Text color={AMBER} weight="bold">No module is on.</Text>
          <Text color={MUTED} wrap="wrap">{`Turn one on in dispatch.json: "modules": { "manager": true } (or ${allModules().filter(one => one.id !== MANAGER_ID).map(one => `"${one.id}"`).join(', ')}), then /dispatch.`}</Text>
          {blockedLines}
        </Box>
      )
    }
    // The gear (0.1.22): a tab beside the modules' while the Manager draws its view; SETTINGS is the Manager's, chosen by here.view.
    const hasGear = (view !== undefined || isNetwork) && isModuleOn(MANAGER_ID)
    const isSettings = !isNetwork && hasGear && here.view === 'settings'
    const tabs: TabLike[] = [...modules, ...(hasGear ? [SETTINGS_TAB] : [])]
    const chosen: TabLike | undefined = isNetwork ? (here.view === 'mousetest' ? MOUSE_TAB : NETWORK_TAB) : isSettings ? SETTINGS_TAB : (modules.find(one => one.id === shell.tab) ?? modules[0])
    // Icons (pixels in half blocks) where every module's column fits (as wide as its label would be, and a gap each); a narrower pane gets one glyph per tab.
    const iconWidthOf = (one: TabLike): number | undefined => (one.pixels === undefined ? undefined : pixelCellsOf(one.pixels))
    const tabCells = tabs.map(one => {
      const width = iconWidthOf(one)

      return width === undefined ? 2 : Math.max(one.label.length, width)
    })
    const isIconTabs = room - FRAME_CELLS + TAB_GAP >= tabCells.reduce((sum, cells) => sum + cells + TAB_GAP, 0)
    const tabRow = (
      <Box key="tab-row" flexDirection="column">
        <Box flexDirection="row" columnGap={isIconTabs ? TAB_GAP : 1}>
          {tabs.slice(0, isIconTabs ? tabs.length : Math.max(1, Math.floor((room - FRAME_CELLS + 1) / 3))).map((one, at) => {
            const isChosen = one.id === chosen?.id
            // The whole icon is the key: one Text of its rows (its colour, dimmed when not chosen); no label under it, the rule below names the chosen tab.
            const cells = tabCells[at] ?? 8
            const dimTo = isChosen ? undefined : PANE_DIM
            const width = iconWidthOf(one) ?? 0
            const pad = Math.floor((cells - width) / 2)
            // What waits for the person: a badge on the top-right corner, amber; while the tab's work runs, a lit snake round the outline (bright even when not chosen).
            const badge = badgeTextOf(one.badge?.() ?? 0)
            const isBusy = one.outline !== undefined && one.busy?.() === true
            const icon = one.pixels !== undefined && isBusy && one.outline !== undefined ? litOf(one.pixels, one.outline, snakeAtOf(one.outline.length, SNAKE_STEP_MS, Date.now()), SNAKE_COLOUR) : one.pixels
            const lines = isIconTabs && icon !== undefined ? pixelLinesOf(icon, dimTo, [LIT]) : undefined
            const right = Math.max(0, cells - pad - width)

            return (
              <Button key={`tab-${one.id}`} plain label={one.id === SETTINGS_TAB.id ? 'Show the settings' : `Show the ${one.title} tab${badge === '' ? '' : ` (${badge} waiting)`}`} onPress={() => {
                // The gear shows SETTINGS; a module's figure leaves it (the Manager's shows DISPATCH again). From NETWORK or MOUSE TEST, or the whole window, the pane goes back to its dock seat.
                if (isNetwork || isFull) {
                  if (one.id !== SETTINGS_TAB.id) void chooseTab($, one.id).catch(() => undefined)
                  void backToDock($, one.id === SETTINGS_TAB.id ? 'settings' : 'dispatch')

                  return
                }
                if (one.id === SETTINGS_TAB.id) {
                  here.view = 'settings'
                  $.ui.invalidate('ui.render')

                  return
                }
                here.view = 'dispatch'
                void chooseTab($, one.id).catch(() => undefined)
                $.ui.invalidate('ui.render')
              }}>
                {lines === undefined ? (
                  <Text color={isChosen ? CALM : TRACK} weight={isChosen ? 'bold' : undefined}>
                    {` ${one.icon}`}
                    {badge === '' ? '' : <Text color={AMBER} weight="bold">{badge}</Text>}
                  </Text>
                ) : (
                  <Text>
                    {lines.flatMap((runs, y) => {
                      // The badge takes the right margin first, then the icon's last cells on its top row.
                      const corner = y === 0 ? badge : ''
                      const shown = corner === '' ? runs : trimRunsOf(runs, Math.max(0, corner.length - right))

                      return [
                        ' '.repeat(pad),
                        ...shown.map((run, x) => (
                          <Text key={`icon-${one.id}-${y}-${x}`} {...(run.colour === undefined ? {} : { color: run.colour })} {...(run.background === undefined ? {} : { backgroundColor: run.background })} {...(run.isInverse === true ? { inverse: true } : {})}>
                            {run.text}
                          </Text>
                        )),
                        ' '.repeat(Math.max(0, right - corner.length)),
                        ...(corner === '' ? [] : [<Text key={`badge-${one.id}`} color={AMBER} weight="bold">{corner}</Text>]),
                        ...(y < lines.length - 1 ? ['\n'] : []),
                      ]
                    })}
                  </Text>
                )}
              </Button>
            )
          })}
        </Box>
        {blockedLines}
        {errorLine}
        <Text color={MUTED}>{`── ${chosen?.title ?? 'manager'} `.padEnd(room - FRAME_CELLS, '─')}</Text>
      </Box>
    )
    const moduleView = (() => {
      if (chosen === undefined || isSettings || isNetwork) return undefined
      try {
        return drawModule($, e, chosen.id, room - FRAME_CELLS)
      } catch (error) {
        return <Text color={AMBER} wrap="wrap">{`The ${chosen.title} tab could not be drawn: ${errorTextOf(error)}`}</Text>
      }
    })()
    // NETWORK or MOUSE TEST: the figure row over the view.
    if (isNetwork) {
      return (
        <Box key="pane-frame" flexDirection="column" paddingX={2} paddingY={1}>
          {tabRow}
          <Box key="network-view" flexDirection="column" marginTop={1}>
            {network}
          </Box>
        </Box>
      )
    }
    // Another module's tab (or the Manager's, where the Manager is off: none can be chosen then).
    if (moduleView !== undefined || view === undefined) {
      return (
        <Box key="pane-frame" flexDirection="column" paddingX={2} paddingY={1}>
          {tabRow}
          <Box key={`tab-view-${chosen?.id ?? ''}`} flexDirection="column" marginTop={1}>
            {moduleView}
          </Box>
        </Box>
      )
    }

    // The Manager's tab: its body under the tab strip, in the same gap (not drawn while SETTINGS shows).
    const body = isSettings ? [] : view.body()

    return (
      <Box key="pane-frame" flexDirection="column" paddingX={2} paddingY={1}>
        {tabRow}
        {/* SETTINGS (the gear, 0.1.22) or the Manager's view; every part it gives, however many (two module notices make six). */}
        {isSettings ? view.settings() : body}
      </Box>
    )
}

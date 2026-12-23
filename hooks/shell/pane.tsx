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
import type { IconRun, PixelIcon } from '../core/draw'
import { designKitOf } from './kit'
import { managerViewOf } from '../manager/view'
import { backToDock, dockColumnsNow, drawMap, leftFullSeat, noteDockWidth } from '../manager/map'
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
type TabLike = Pick<ModuleContract, 'id' | 'title' | 'label' | 'icon' | 'pixels' | 'raised' | 'badge' | 'outline' | 'busy'>

/** The gear's tab: a peer of the modules' figures (hooks/manager/settings.tsx GEAR_ICON), not a module. */
const SETTINGS_TAB: TabLike = { id: 'settings', title: 'settings', label: 'Settings', icon: '✻', pixels: GEAR_ICON }

/** How the pane was last drawn: whether over the whole window, and whether NETWORK or MOUSE TEST showed (a figure's press reads it). */
const seat = { isFull: false, isNetwork: false }

/** The figure row's arrows (0.1.36): their ids in the row's Client, the cells each takes, and the gap after ‹ and before ›. */
export const FIGURE_PREV = '‹'
export const FIGURE_NEXT = '›'
export const FIGURE_ARROW_GAP = 2

/** The most figures the row shows at once (0.1.38): more than this, and ‹ › page through them in fixed pages. */
export const FIGURE_PAGE = 3

/** Which page of the figure row shows (0.1.38): kept while tabs are chosen, so the pages never reshuffle. */
const figurePage = { page: 0 }

/**
 * Which figures the row shows (0.1.38): all of them where there are at most FIGURE_PAGE and they fit with their gaps;
 * else fixed pages in tab order (1–3, 4–6, …) with ‹ and › at the row's ends, `page` counted from 0 and wrapping both
 * ways. No figure is kept in view by rule: the chosen one is on its own page like any other. A page holds fewer
 * (2, then 1) only where FIGURE_PAGE would not fit beside the arrows. `isPaged` says whether the arrows show; undefined
 * where not even one figure fits beside them (glyphs then).
 */
export function figureWindowOf(cells: readonly number[], page: number, room: number, gap: number): { shown: number[]; isPaged: boolean; page: number; pages: number } | undefined {
  const widthOf = (list: readonly number[]): number => list.reduce((sum, at) => sum + (cells[at] ?? 0), 0) + gap * Math.max(0, list.length - 1)
  const all = cells.map((_, at) => at)
  if (all.length <= FIGURE_PAGE && widthOf(all) <= room) return { shown: all, isPaged: false, page: 0, pages: 1 }
  const inner = room - 2 * (1 + FIGURE_ARROW_GAP)
  const pagesOf = (size: number): number[][] => Array.from({ length: Math.ceil(all.length / size) }, (_, k) => all.slice(k * size, k * size + size))
  for (let size = Math.min(FIGURE_PAGE, all.length); size >= 1; size--) {
    const pages = pagesOf(size)
    if (!pages.every(one => widthOf(one) <= inner)) continue
    const at = ((page % pages.length) + pages.length) % pages.length

    return { shown: pages[at] ?? [], isPaged: pages.length > 1, page: at, pages: pages.length }
  }

  return undefined
}

/**
 * Where each figure of the row starts (0.1.39): the space between ‹ and ›, or the whole row without them (`inner` cells, from `start`), shared
 * equally: the same gap before the first figure, between each two and after the last, so a short page sits centred.
 * Where that gap would be narrower than `gap`, the figures keep `gap` between them and the group is centred.
 */
export function spreadOf(cells: readonly number[], start: number, inner: number, gap: number): number[] {
  const free = inner - cells.reduce((sum, one) => sum + one, 0)
  const even = free / (cells.length + 1)
  const between = even >= gap ? even : gap
  const edge = even >= gap ? even : Math.max(0, (free - gap * (cells.length - 1)) / 2)
  let at = start + edge

  return cells.map(one => {
    const from = Math.round(at)
    at += one + between

    return from
  })
}

/** The figure row's Client (0.1.26): its key, and the message it posts for a press. */
export const FIGURE_ROW_KEY = 'figure-row'

/**
 * A figure pressed (the figure row's Client, or a narrow pane's glyph key): the gear shows SETTINGS; a module's figure
 * leaves it (the Manager's shows DISPATCH again). From NETWORK or MOUSE TEST, or the whole window, the pane goes back to its dock seat.
 */
export function pressFigure($: EngineInterface, id: string): void {
  if (seat.isNetwork || seat.isFull) {
    if (id !== SETTINGS_TAB.id) void chooseTab($, id).catch(() => undefined)
    void backToDock($, id === SETTINGS_TAB.id ? 'settings' : 'dispatch')

    return
  }
  if (id === SETTINGS_TAB.id) {
    here.view = 'settings'
    $.ui.invalidate('ui.render')

    return
  }
  here.view = 'dispatch'
  void chooseTab($, id).catch(() => undefined)
  $.ui.invalidate('ui.render')
}

/** The figure row's message: a figure's press. True where the message was the row's. */
export function figureRowMessage($: EngineInterface, element: string, data: unknown): boolean {
  if (element !== FIGURE_ROW_KEY || data === null || typeof data !== 'object') return false
  const id = (data as { figure?: unknown }).figure
  // An arrow turns the row to the next or the previous fixed page (wrapping).
  if (id === FIGURE_PREV || id === FIGURE_NEXT) {
    figurePage.page += id === FIGURE_NEXT ? 1 : -1
    $.ui.invalidate('ui.render')

    return true
  }
  if (typeof id === 'string') pressFigure($, id)

  return true
}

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
    const { Client } = ui as unknown as { Client: (props: Record<string, unknown>) => RenderElement }
    const room = Math.max(24, (e.props as { bodyColumns?: number }).bodyColumns ?? WIDTH)
    // Left the whole window (Escape, ctrl+x tab, a dialog): NETWORK goes with it.
    if (leftFullSeat(e.props.placement) && here.view === 'network') {
      here.view = 'dispatch'
      void $.ui.open({ id: PANE, title: TITLE, columns: dockColumnsNow(), backgroundColor: 'transparent' }).catch(() => undefined)
    }
    // The dock's width as drawn (0.1.27): what every open of the pane asks for, so NETWORK gives it back unchanged.
    noteDockWidth(e.props.placement, (e.props as { bodyColumns?: number }).bodyColumns, Date.now())
    const isFull = e.props.placement === 'full'
    const network = here.view === 'network' ? drawMap($, e) : here.view === 'mousetest' ? drawMouseTest($, e) : undefined
    const isNetwork = network !== undefined
    seat.isFull = isFull
    seat.isNetwork = isNetwork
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
    // More than three (0.1.38): fixed pages of three, ‹ › at the ends to turn them; too narrow for even one beside the arrows, glyphs.
    const paged = figureWindowOf(tabCells, figurePage.page, room - FRAME_CELLS, TAB_GAP)
    if (paged !== undefined) figurePage.page = paged.page
    /** A figure's rows, its column's whole width: the icon (dimmed toward `dimTo`), centred, the badge on its top-right corner. */
    const figureLinesOf = (one: TabLike, icon: PixelIcon, dimTo: string | undefined, cells: number, badge: string): IconRun[][] => {
      const width = pixelCellsOf(icon)
      const pad = Math.floor((cells - width) / 2)
      const right = Math.max(0, cells - pad - width)

      return pixelLinesOf(icon, dimTo, [LIT]).map((runs, y) => {
        // The badge takes the right margin first, then the icon's last cells on its top row.
        const corner = y === 0 ? badge : ''
        const shown = corner === '' ? runs : trimRunsOf(runs, Math.max(0, corner.length - right))

        return [
          ...(pad > 0 ? [{ text: ' '.repeat(pad), isMargin: true }] : []),
          ...shown,
          ...(right - corner.length > 0 ? [{ text: ' '.repeat(right - corner.length), isMargin: true }] : []),
          ...(corner === '' ? [] : [{ text: corner, colour: AMBER, isBold: true }]),
        ]
      })
    }
    /**
     * The figures (0.1.26): one Client, so the pointer over a figure shows its other frame (a raised hand) instead of the
     * terminal's inverted Button, and a press never selects text. Each figure at rest is dimmed unless chosen; under the
     * pointer, its raised frame (or the icon) at full strength. While its work runs, the snake goes round both.
     */
    const figureRow = (() => {
      if (paged === undefined) return undefined
      let x = paged.isPaged ? 1 + FIGURE_ARROW_GAP : 0
      // 0.1.39: the figures spread evenly between the arrows, or across the whole row where there are none.
      const spread = spreadOf(paged.shown.map(at => tabCells[at] ?? 8), x, room - FRAME_CELLS - 2 * x, TAB_GAP)
      const figures = paged.shown.map(at => {
        const one = tabs[at] as TabLike
        const cells = tabCells[at] ?? 8
        const badge = badgeTextOf(one.badge?.() ?? 0)
        const isBusy = one.outline !== undefined && one.busy?.() === true
        const snakeOf = (icon: PixelIcon): PixelIcon => (isBusy && one.outline !== undefined ? litOf(icon, one.outline, snakeAtOf(one.outline.length, SNAKE_STEP_MS, Date.now()), SNAKE_COLOUR) : icon)
        const pixels = one.pixels ?? { rows: [], palette: {} }
        const from = spread[paged.shown.indexOf(at)] ?? x
        x = from + cells + TAB_GAP

        return {
          id: one.id,
          label: one.id === SETTINGS_TAB.id ? 'Show the settings' : `Show the ${one.title} tab${badge === '' ? '' : ` (${badge} waiting)`}`,
          from,
          to: from + cells,
          rest: figureLinesOf(one, snakeOf(pixels), one.id === chosen?.id ? undefined : PANE_DIM, cells, badge),
          up: figureLinesOf(one, snakeOf(one.raised ?? pixels), undefined, cells, badge),
        }
      })
      const rows = Math.max(1, ...figures.map(one => one.rest.length))
      // The arrows: one cell each at the row's ends, on its middle line; brighter under the pointer.
      const arrowOf = (id: string, from: number, label: string) => {
        const lines = (colour: string): IconRun[][] => Array.from({ length: rows }, (_, y) => (y === Math.floor(rows / 2) ? [{ text: id, colour, isBold: true }] : [{ text: ' ', isMargin: true }]))

        return { id, label, from, to: from + 1, rest: lines(MUTED), up: lines(CALM) }
      }
      const width = Math.max(1, room - FRAME_CELLS, x - TAB_GAP)
      if (paged.isPaged) figures.unshift(arrowOf(FIGURE_PREV, 0, 'Show the earlier figures'))
      if (paged.isPaged) figures.push(arrowOf(FIGURE_NEXT, width - 1, 'Show the later figures'))

      return <Client key={FIGURE_ROW_KEY} module="./figureclient.tsx" width={width} height={rows} props={{ figures, width, rows }} />
    })()
    const tabRow = (
      <Box key="tab-row" flexDirection="column">
        {figureRow ?? (
          <Box flexDirection="row" columnGap={1}>
            {tabs.slice(0, Math.max(1, Math.floor((room - FRAME_CELLS + 1) / 3))).map(one => {
              // A pane too narrow for the figures: one glyph a tab, as a key.
              const isChosen = one.id === chosen?.id
              const badge = badgeTextOf(one.badge?.() ?? 0)

              return (
                <Button key={`tab-${one.id}`} plain label={one.id === SETTINGS_TAB.id ? 'Show the settings' : `Show the ${one.title} tab${badge === '' ? '' : ` (${badge} waiting)`}`} onPress={() => pressFigure($, one.id)}>
                  <Text color={isChosen ? CALM : TRACK} weight={isChosen ? 'bold' : undefined}>
                    {` ${one.icon}`}
                    {badge === '' ? '' : <Text color={AMBER} weight="bold">{badge}</Text>}
                  </Text>
                </Button>
              )
            })}
          </Box>
        )}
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

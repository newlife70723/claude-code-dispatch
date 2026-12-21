import type { EngineInterface, RenderChildren, RenderElement, RenderInput, ToolSpec } from 'claude-code'
import type { PixelIcon } from '../core/draw'
import type { ExecutorMode } from '../core/types'
import { shell } from './state'
import { drawJira, jiraModule, refreshJira } from '../modules/jira'
import { managerModule } from '../manager/view'
import { drawSecretary, refreshSecretary, secretaryModule } from '../modules/secretary'

// ---- the pane's modules (tabs) --------------------------------------------------
//
// The shell (hooks/shell/) draws the tab strip and the chosen module. Every
// tab is a module described by a ModuleManifest: the Manager (hooks/manager/,
// shipped with the shell, on by default), the Secretary (on by default) and
// Jira (off by default). Which are on comes from the settings
// (dispatch.json "modules": { "<id>": true | false }); a module whose
// requirement is off is off too, with a reason the tab strip shows. The
// engine follows $ only into functions called by name, so a module's draw and
// refresh are named in drawModule and refreshModule below (one case each);
// the Manager's view is drawn by the shell itself (managerViewOf).

/** A part of a module that needs another module (Jira: "make a task from a ticket" needs the Manager). */
export type ModuleFeature = { id: string; title: string; requires: string[] }

/**
 * What a card key or tab is told about its card: plain data. (The engine
 * follows $ only into functions called by name, so a module draws its keys
 * and tabs through a named function, never a closure in its manifest: the
 * Manager in its own view, another module through drawCardKey / drawCardTab.)
 */
export type CardContext = { id: string; isLocked: boolean }

/**
 * A key a module adds to a task card's row, after the chevron and before ✓ ↑,
 * smallest `order` first (step B3). `cells`: its slot, kept on every card so
 * no row shifts when the key comes or goes (0: no slot now). `whenLocked`:
 * while the card is locked (reports held behind ✉), 'live' is drawn as
 * always, 'blank' becomes a blank of its slot (an emoji cannot be drawn dim).
 */
export type CardKey = { id: string; order: number; cells: () => number; whenLocked: 'live' | 'blank' }

/**
 * A tab a module adds to the panel of a task's open card, after TASK,
 * smallest `order` first, on the cards where `isShown` (step B3); `name`: the
 * label of its press.
 */
export type CardTab = { id: string; title: string; order: number; name: (taskId: string) => string; isShown: (card: CardContext) => boolean }

/** A tool a module registers for the manager session (session mode): the engine's own ToolSpec. */
export type ModuleTool = ToolSpec

/**
 * What a module is, for the shell: one per tab. The first fields place it in
 * the tab strip; `order`, `isDefaultOn` and `requires` decide whether it is
 * on; the rest are optional hooks. `rules`, `badge`, `outline` and `busy` are
 * used now (`ruleSections`, `tools`, `settings`, `state`, `cardKeys` and `cardTabs` too).
 */
export type ModuleManifest = {
  /** Stable: kept in the store as the chosen tab, used in key names and in the settings. */
  id: string
  /** One glyph or emoji: the tab where the pane is too narrow for the pixel icons. */
  icon: string
  /** The tab's icon: 10 pixels high (5 rows of half blocks; no label is drawn under it), its column as wide as the label would be, drawn by hand; bright when chosen, dimmed when not. */
  pixels?: PixelIcon
  /** The English word for the tab: no longer drawn under the icon (its row went to the picture); it keeps the tab's column as wide as before. */
  label: string
  /** Shown under the tab row, and as the tab's label. */
  title: string
  /** Its place in the tab strip, smallest first. */
  order: number
  /** On where the settings do not say. */
  isDefaultOn: boolean
  /** The modules it needs (their ids): with one of them off, it is off too, and the tab strip says why. */
  requires?: string[]
  /** Parts of it that need another module, while the rest works without. */
  features?: ModuleFeature[]
  /** Lines added to the session's rules (.dispatch/manager.md). */
  rules?: (folder: string) => string[]
  /** Whole sections (a heading and its lines) added to the session's rules, after the Manager's "Commit, push" (or alone where the Manager is off); `mode`: how executors run. */
  ruleSections?: (folder: string, mode: ExecutorMode) => string[]
  /** How many things wait for the person in this tab: a badge on the icon's top-right corner (none at 0). */
  badge?: () => number
  /** The icon's outline as pixels (x, y) in order round it: a lit "snake" runs along it while busy() says the tab's work runs. */
  outline?: readonly (readonly [number, number])[]
  busy?: () => boolean
  /** Keys it adds to a task card's row (step B3; drawn by the module, see CardKey). */
  cardKeys?: readonly CardKey[]
  /** Tabs it adds to the panel of a task's open card (step B3; their rows drawn by the module, see CardTab). */
  cardTabs?: readonly CardTab[]
  /** Tools it registers in the manager session (session mode), while it is on; a call of one while it is off is refused (the engine cannot unregister). */
  tools?: ModuleTool[]
  /** Its own settings and their defaults: dispatch.json "settings": { "<id>": { ... } } overrides each, read through moduleSettingOf (a value of another type than its default is not taken). */
  settings?: Record<string, unknown>
  /** The $.store keys it keeps: its own, named once in all the manifests and the shell's SHELL_STORE_KEYS (scripts/check-line.mjs and a test check every key the mod uses). */
  state?: readonly string[]
}

/** The older name of ModuleManifest, kept while the modules move to their scopes (step B). */
export type PaneModule = ModuleManifest

/** The Manager's id: the core's own view, a module like the others for the switch. */
export const MANAGER_ID = 'manager'

/** Every module the mod ships, in tab order, on or off. A function, so nothing is read before every file has loaded. */
export function allModules(): ModuleManifest[] {
  return [managerModule(), secretaryModule(), jiraModule()].sort((a, b) => a.order - b.order)
}

/** A module that is off though the settings want it on, and why. */
export type BlockedModule = { module: ModuleManifest; reason: string }

/**
 * Which modules are on: each where the settings say so (else its default),
 * and only while every module it requires is on too (a requirement that is
 * off turns it off, with the reason). Off because the settings say so: not
 * listed (nothing to say).
 */
export function moduleStatesOf(settings: Readonly<Record<string, boolean>>, modules: readonly ModuleManifest[] = allModules()): { on: ModuleManifest[]; blocked: BlockedModule[] } {
  const wanted = modules.filter(one => settings[one.id] ?? one.isDefaultOn)
  let on = wanted
  // A requirement may itself be blocked: drop until nothing changes.
  for (;;) {
    const ids = new Set(on.map(one => one.id))
    const next = on.filter(one => (one.requires ?? []).every(id => ids.has(id)))
    if (next.length === on.length) break
    on = next
  }
  const onIds = new Set(on.map(one => one.id))
  const titleOf = (id: string): string => modules.find(one => one.id === id)?.label ?? id
  const blocked = wanted
    .filter(one => !onIds.has(one.id))
    .map(one => ({ module: one, reason: `${one.label} needs ${(one.requires ?? []).filter(id => !onIds.has(id)).map(titleOf).join(', ')}, which is off` }))

  return { on, blocked }
}

/** The modules on now, in tab order (the settings as last read). */
export function paneModules(): ModuleManifest[] {
  return moduleStatesOf(shell.switches).on
}

/** Whether a module is on now. */
export function isModuleOn(id: string): boolean {
  return paneModules().some(one => one.id === id)
}

/** Whether a module's feature can be used now: the module is on, and every module the feature needs. */
export function isFeatureOn(moduleId: string, featureId: string): boolean {
  const module = paneModules().find(one => one.id === moduleId)
  const feature = module?.features?.find(one => one.id === featureId)
  if (module === undefined || feature === undefined) return false

  return feature.requires.every(isModuleOn)
}

/**
 * A module's setting: dispatch.json "settings": { "<id>": { "<key>": value } }
 * where that is of its default's type (an array for an array), else the
 * default its manifest declares; undefined for a key it does not declare.
 */
export function moduleSettingOf(id: string, key: string, modules: readonly ModuleManifest[] = allModules(), settings: Readonly<Record<string, Record<string, unknown>>> = shell.settings): unknown {
  const declared = modules.find(one => one.id === id)?.settings
  if (declared === undefined || !(key in declared)) return undefined
  const fallback = declared[key]
  const value = settings[id.toLowerCase()]?.[key]
  const isSameType = value !== undefined && value !== null && typeof value === typeof fallback && Array.isArray(value) === Array.isArray(fallback)

  return isSameType ? value : fallback
}

/** The card keys of the modules on (or `modules`), each with its module, in row order. */
export function cardKeysOf(modules: readonly ModuleManifest[] = paneModules()): { module: string; key: CardKey }[] {
  return modules.flatMap(one => (one.cardKeys ?? []).map(key => ({ module: one.id, key }))).sort((a, b) => a.key.order - b.key.order)
}

/** The card tabs of the modules on (or `modules`) shown on this card, each with its module, in order. */
export function cardTabsOf(card: CardContext, modules: readonly ModuleManifest[] = paneModules()): { module: string; tab: CardTab }[] {
  return modules
    .flatMap(one => (one.cardTabs ?? []).map(tab => ({ module: one.id, tab })))
    .filter(one => one.tab.isShown(card))
    .sort((a, b) => a.tab.order - b.tab.order)
}

/** Another module's card key (the Manager draws its own in its view): one case per module; none declares one yet. */
export function drawCardKey($: EngineInterface, e: RenderInput<'Pane'>, module: string, key: string, card: CardContext): RenderElement | undefined {
  void $
  void e
  void module
  void key
  void card

  return undefined
}

/** Another module's card tab rows (the Manager draws its own in its view): one case per module; none declares one yet. */
export function drawCardTab($: EngineInterface, e: RenderInput<'Pane'>, module: string, tab: string, card: CardContext): RenderChildren[] {
  void $
  void e
  void module
  void tab
  void card

  return []
}

/** Whether any tab's work runs now (its snake moves: the pane is drawn again each step). */
export function isAnyTabBusy(): boolean {
  return paneModules().some(one => one.outline !== undefined && one.busy?.() === true)
}

/** A module reads what it shows (its files, its state); `isTick`: on the pane's tick or /dispatch, where it may also act (the secretary sends what waits), not when a tab is chosen. Only a module that is on. */
export async function refreshModule($: EngineInterface, id: string, isTick = false): Promise<void> {
  if (!isModuleOn(id)) return
  if (id === 'jira') await refreshJira($)
  if (id === 'secretary') await refreshSecretary($, isTick)
}

/** The chosen module's view under the tab row; undefined: the Manager's (drawn by the shell from managerViewOf). */
export function drawModule($: EngineInterface, e: RenderInput<'Pane'>, id: string, room: number): RenderElement | undefined {
  if (id === 'jira') return drawJira($, e, room)
  if (id === 'secretary') return drawSecretary($, e, room)

  return undefined
}

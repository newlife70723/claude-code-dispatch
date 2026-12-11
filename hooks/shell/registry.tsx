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

/** A key a module adds to a task card's row (extension point of the Manager; wired from step B). */
export type CardKey = { key: string; name: string; text: string; press: () => void }

/** A tab a module adds to a task's open card (extension point of the Manager; wired from step B). */
export type CardTab = { id: string; title: string; rows: () => RenderChildren[] }

/** A tool a module registers for the manager session (session mode): the engine's own ToolSpec. */
export type ModuleTool = ToolSpec

/**
 * What a module is, for the shell: one per tab. The first fields place it in
 * the tab strip; `order`, `isDefaultOn` and `requires` decide whether it is
 * on; the rest are optional hooks. `rules`, `badge`, `outline` and `busy` are
 * used now (`ruleSections`, `tools`, `settings` and `state` too); `cardKeys` and `cardTabs` name the
 * extension points a module will use from step B3 (roadmap-core.md).
 */
export type ModuleManifest = {
  /** Stable: kept in the store as the chosen tab, used in key names and in the settings. */
  id: string
  /** One glyph or emoji: the tab where the pane is too narrow for the pixel icons. */
  icon: string
  /** The tab's icon: 8 pixels high (4 rows of half blocks), 8 or 9 across (as wide as its label where that is odd, so it sits in the middle), drawn by hand in one colour; bright when chosen, dimmed when not. */
  pixels?: PixelIcon
  /** The English word under the icon. */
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
  /** Keys it adds to a task card's row (step B). */
  cardKeys?: (taskId: string) => CardKey[]
  /** Tabs it adds to a task's open card (step B). */
  cardTabs?: (taskId: string) => CardTab[]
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

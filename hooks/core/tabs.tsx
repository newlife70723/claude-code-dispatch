import type { EngineInterface } from 'claude-code'
import { here } from './constants'
import { TAB_CHOICE, shell } from '../shell/state'
import { paneModules, refreshModule, tabModules } from '../shell/registry'

// ---- the tabs of the manager's pane ----------------------------------------------

/** The chosen tab's id where it names a module, else the manager's. */
export function tabOf(id: unknown): string {
  const wanted = typeof id === 'string' ? id.trim().toLowerCase() : ''

  return tabModules().find(one => one.id === wanted)?.id ?? 'manager'
}

/** Reads the chosen tab from the store, once a run. */
export async function readTab($: EngineInterface): Promise<void> {
  if (shell.isTabRead) return
  shell.isTabRead = true
  shell.tab = tabOf(await $.store.get(TAB_CHOICE).catch(() => undefined))
}

/** A tab pressed (or /dispatch tab <id>): it is shown and kept; its module reads what it shows at once. */
export async function chooseTab($: EngineInterface, id: string): Promise<string> {
  const tab = tabOf(id)
  shell.tab = tab
  // A new look at that tab: what it shows of the sessions is read again.
  here.sessionsRead = undefined
  shell.isTabRead = true
  await $.store.set(TAB_CHOICE, tab).catch(() => undefined)
  // Drawn at once from what the tab read last; it reads again in the background and draws again where that changed. Never a start or a send from here (the tick does those).
  $.ui.invalidate('ui.render')
  void refreshModule($, tab).catch(() => undefined)

  return tab === id.trim().toLowerCase() ? `Tab: ${tab}` : `No tab "${id.trim()}"; the tabs are ${tabModules().map(one => one.id).join(', ')}. Showing ${tab}.`
}

/** Each module reads what it shows (on the pane's tick and on /dispatch): the chosen tab's, and once each at start. */
export async function refreshModules($: EngineInterface): Promise<void> {
  if (!here.isManager) return
  await readTab($)
  for (const one of paneModules()) await refreshModule($, one.id, true).catch(() => undefined)
}

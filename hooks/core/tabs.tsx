import type { EngineInterface } from 'claude-code'
import { TAB_CHOICE, here } from './constants'
import { paneModules, refreshModule } from '../modules/index'

// ---- the tabs of the manager's pane ----------------------------------------------

/** The chosen tab's id where it names a module, else the manager's. */
export function tabOf(id: unknown): string {
  const wanted = typeof id === 'string' ? id.trim().toLowerCase() : ''

  return paneModules().find(one => one.id === wanted)?.id ?? 'manager'
}

/** Reads the chosen tab from the store, once a run. */
export async function readTab($: EngineInterface): Promise<void> {
  if (here.isTabRead) return
  here.isTabRead = true
  here.tab = tabOf(await $.store.get(TAB_CHOICE).catch(() => undefined))
}

/** A tab pressed (or /dispatch tab <id>): it is shown and kept; its module reads what it shows at once. */
export async function chooseTab($: EngineInterface, id: string): Promise<string> {
  const tab = tabOf(id)
  here.tab = tab
  // A new look at that tab: what it shows of the sessions is read again.
  here.sessionsRead = undefined
  here.isTabRead = true
  // The person looks at the secretary: a request waiting to be sent is tried again at once (not after SECRETARY_RETRY_MS).
  if (tab === 'secretary') here.secretaryTriedAt = 0
  await $.store.set(TAB_CHOICE, tab).catch(() => undefined)
  await refreshModule($, tab).catch(() => undefined)
  $.ui.invalidate('ui.render')

  return tab === id.trim().toLowerCase() ? `Tab: ${tab}` : `No tab "${id.trim()}"; the tabs are ${paneModules().map(one => one.id).join(', ')}. Showing ${tab}.`
}

/** Each module reads what it shows (on the pane's tick and on /dispatch): the chosen tab's, and once each at start. */
export async function refreshModules($: EngineInterface): Promise<void> {
  if (!here.isManager) return
  await readTab($)
  for (const one of paneModules()) await refreshModule($, one.id).catch(() => undefined)
}

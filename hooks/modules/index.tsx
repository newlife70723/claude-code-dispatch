import type { EngineInterface, RenderInput } from 'claude-code'
import type { PixelIcon } from '../core/draw'
import { drawJira, jiraModule, refreshJira } from './jira'
import { managerModule } from './manager'
import { drawSecretary, refreshSecretary, secretaryModule } from './secretary'

// ---- the pane's modules (tabs) --------------------------------------------------
//
// Each tab of the manager's pane is a module: its own file under
// hooks/modules/, registered in paneModules() below (tab order). The
// chosen tab's view replaces everything under the tab row. The engine follows
// $ only into functions called by name, so a module's draw and refresh are
// named in drawModule and refreshModule below (one case each). The manager
// module is the pane's own view (modules/manager.tsx), so it has none here.

export type PaneModule = {
  /** Stable: kept in the store as the chosen tab, used in key names. */
  id: string
  /** One glyph or emoji: the tab where the pane is too narrow for the pixel icons. */
  icon: string
  /** The tab's icon: 8 × 8 pixels in half blocks (8 cells × 4 rows), drawn by hand in one colour; bright when chosen, dimmed when not. */
  pixels?: PixelIcon
  /** The English word under the icon. */
  label: string
  /** Shown under the tab row, and as the tab's label. */
  title: string
  /** Lines added to the manager's rules (.dispatch/manager.md). */
  rules?: (folder: string) => string[]
}


/** The pane's modules, in tab order. A function, so nothing is read before every file has loaded. */
export function paneModules(): PaneModule[] {
  return [managerModule(), jiraModule(), secretaryModule()]
}

/** The chosen module reads what it shows (its files, its state). */
export async function refreshModule($: EngineInterface, id: string): Promise<void> {
  if (id === 'jira') await refreshJira($)
  if (id === 'secretary') await refreshSecretary($)
}

/** The chosen module's view under the tab row; undefined: the manager's own view. */
export function drawModule($: EngineInterface, e: RenderInput<'Pane'>, id: string, room: number): unknown {
  if (id === 'jira') return drawJira($, e, room)
  if (id === 'secretary') return drawSecretary($, e, room)

  return undefined
}

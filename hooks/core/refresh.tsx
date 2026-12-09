import type { EngineInterface } from 'claude-code'
import { needsPerson, readBoard } from './board'
import { here } from './constants'
import { checkContext } from './context'
import { checkGit } from './git'
import { checkPlaces, checkSetupWatch, findHandoff } from './handoff'
import { publishMarks } from './marks'
import { checkSessions, deliverReports } from './reports'
import { keepRootRules } from './sessions'
import { readNotes } from '../modules/notes'
import { refreshModules } from './tabs'

/** Reads the files again; redraws, and says so where a task newly waits for the person. */
export async function refresh($: EngineInterface): Promise<void> {
  if (here.folder === undefined) return
  const board = await readBoard($, here.folder, here.chosen)
  const needs = new Set(board.tasks.filter(needsPerson).map(task => task.id))
  const fresh = [...needs].filter(id => !here.needs.has(id))
  if (fresh.length > 0 && here.board.tasks.length > 0) $.ui.toast(`dispatch: ${fresh.join(', ')} needs you`)
  here.needs = needs
  // The task files changed (an executor reports a commit or push there): git is read again at once.
  const isChanged = JSON.stringify(board) !== JSON.stringify(here.board)
  if (isChanged) {
    here.board = board
    $.ui.invalidate('ui.render')
  }
  if (here.isManager && here.mode === 'session') await checkSessions($).catch(() => undefined)
  await checkContext($).catch(() => undefined)
  await publishMarks($).catch(() => undefined)
  if (here.isManager) await findHandoff($).catch(() => undefined)
  await checkSetupWatch($).catch(() => undefined)
  await checkPlaces($).catch(() => undefined)
  await deliverReports($).catch(() => undefined)
  await readNotes($).catch(() => undefined)
  await refreshModules($).catch(() => undefined)
  await keepRootRules($).catch(() => undefined)
  await checkGit($, isChanged)
}

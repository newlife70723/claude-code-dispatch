import type { EngineInterface } from 'claude-code'
import { needsPerson, readBoard } from './board'
import { here } from './constants'
import { checkContext } from './context'
import { checkGit } from './git'
import { keepColours, publishMarks } from './marks'
import { isOldCompanyMachine, runProxy } from './proxy'
import { readRoles } from './roles'
import { checkSessions, deliverReports } from './reports'
import { keepRootRules } from './sessions'
import { readNotes } from '../manager/notes'
import { refreshModules } from './tabs'
import { readPending } from './pending'

import { GIT_MARK_MS } from './constants'

/** Reads the files again; redraws, and says so where a task newly waits for the person. */
export async function refresh($: EngineInterface): Promise<void> {
  if (here.folder === undefined) return
  // A new look: the session list is read once, then shared by the cards and the tabs.
  here.sessionsRead = undefined
  const board = await readBoard($, here.folder, here.chosen)
  const needs = new Set(board.tasks.filter(needsPerson).map(task => task.id))
  const fresh = [...needs].filter(id => !here.needs.has(id))
  if (fresh.length > 0 && here.board.tasks.length > 0) $.ui.toast(`dispatch: ${fresh.join(', ')} needs you`)
  here.needs = needs
  // The task files changed (an executor reports a commit or push there): git is read again at once.
  const isChanged = JSON.stringify(board) !== JSON.stringify(here.board)
  // Each task's colour from the pool, kept in colours.json (README, Design: task colours).
  const isRecoloured = await keepColours($, here.folder, board.tasks).catch(() => false)
  if (isRecoloured && !isChanged) $.ui.invalidate('ui.render')
  if (isChanged) {
    here.board = board
    $.ui.invalidate('ui.render')
  }
  if (here.isManager && here.mode === 'session') await checkSessions($).catch(() => undefined)
  await checkContext($).catch(() => undefined)
  // What reports given at once (stop row ASK or FLOW) still ask of the person.
  await readPending($).catch(() => undefined)
  await publishMarks($).catch(() => undefined)
  await deliverReports($).catch(() => undefined)
  await readNotes($).catch(() => undefined)
  await refreshModules($).catch(() => undefined)
  // A ✓ / ↑ outcome past its time leaves the card.
  const expired = Object.entries(here.gitMarks).filter(([, mark]) => Date.now() - mark.at >= GIT_MARK_MS)
  for (const [key] of expired) delete here.gitMarks[key]
  if (expired.length > 0) $.ui.invalidate('ui.render')
  await keepRootRules($).catch(() => undefined)
  await checkGit($, isChanged)
  // Proxy mode, where the person turned a switch on: the waiting plans its switches cover (README, Proxy mode).
  await readRoles($, isOldCompanyMachine()).catch(() => undefined)
  await runProxy($).catch(() => undefined)
}

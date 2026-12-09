import type { EngineInterface } from 'claude-code'
import type { Listed } from './types'
import { findTaskDir, readBoard } from './board'
import { readText } from './config'
import { DELIVERED, MADE_BY_DISPATCH, REF_SENT, here } from './constants'
import { readGit } from './git'
import { firstLineOf, personSaysYes } from './plans'
import { stampOf } from './refs'
import { sessionStateOf } from './reports'
import { SECRETARY, secretaryDirOf } from './secretary'
import { claude, listSessions, liveOf, placeOf, sessionNameOf } from './sessions'
import { join, keyOf } from './util'

// ---- deleting a task ---------------------------------------------------------
//
// 🗑 on a card: the task's record goes, recoverably. Its executor session is
// stopped, its folder moved to <parent>\_trash\<id>-<yyyy-MM-dd-HHmm>, its row
// taken out of tasks.md, the hand-off entry the mod made for its folder and its
// counts in the store cleared. The repo, worktree and branches, refs.md and
// the snapshots are never touched; git is only read, for the warning.

const TRASH = '_trash'

/** tasks.md without the row whose first cell is `id` (case ignored); every other line as written. */
export function withoutRow(text: string, id: string): string {
  return text
    .split('\n')
    .filter(line => {
      if (!line.trim().startsWith('|')) return true
      const first = line.trim().replace(/^\|/, '').split('|')[0]?.trim() ?? ''

      return first.toLowerCase() !== id.toLowerCase()
    })
    .join('\n')
}

/** Where a task folder goes when its task is deleted: `_trash` beside it, the id and the local time as its name. */
export function trashPathOf(dir: string, id: string, at: Date): string {
  const parent = dir.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]+$/, '')

  return join(parent, TRASH, `${id}-${stampOf(at).replace(' ', '-').replace(':', '')}`)
}

/** Why the task may not be deleted now (its executor works or waits, a plan waits, reports are unsent), or undefined. */
export function deleteRefusalOf(id: string, live: Listed | undefined): string | undefined {
  if (live !== undefined && (live.status === 'busy' || live.state === 'blocked')) return `its executor session is ${sessionStateOf(live)}`
  // A subagent executor that runs (session mode counts idle sessions as live too: those are stopped, not refused).
  if (here.mode === 'subagent' && here.live.has(id)) return 'its executor is working'
  const plans = here.board.plans?.[id]
  if (plans?.commit === true) return 'a commit plan waits in its folder'
  if (plans?.push === true) return 'a push plan waits in its folder'
  if ((here.unsent[id.toLowerCase()] ?? 0) > 0) return 'it has reports not given to the manager yet'

  return undefined
}

/** The store's map under `key`, without the task's entry. */
async function forgetIn($: EngineInterface, key: string, id: string): Promise<void> {
  const value = await $.store.get(key).catch(() => undefined)
  if (typeof value !== 'object' || value === null || !(id.toLowerCase() in (value as Record<string, unknown>))) return
  const kept = { ...(value as Record<string, unknown>) }
  delete kept[id.toLowerCase()]
  await $.store.set(key, kept).catch(() => undefined)
}

/** Takes out the hand-off entry the mod made for a task folder (one the person set stays). */
async function forgetTaskHandoffPlace($: EngineInterface, dir: string): Promise<void> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  if (home === undefined) return
  const path = join(home, '.claude', 'hand-off-places.json')
  let places: Record<string, unknown>
  try {
    places = JSON.parse((await readText($, path)) ?? '{}') as Record<string, unknown>
  } catch {
    return
  }
  const key = Object.keys(places).find(one => keyOf(one) === keyOf(dir))
  const entry = key === undefined ? undefined : places[key]
  if (key === undefined || entry === null || typeof entry !== 'object' || (entry as { madeBy?: unknown }).madeBy !== MADE_BY_DISPATCH) return
  delete places[key]
  await $.fs.write(path, `${JSON.stringify(places, null, 2)}\n`)
}

/**
 * 🗑 pressed: refused (a toast) while the executor works or waits, a plan
 * waits or reports are unsent; else one question names what happens and
 * warns about each repo's state, and on the person's yes the task is deleted.
 * Answers what to tell the person.
 */
export async function deleteTask($: EngineInterface, id: string): Promise<string> {
  if (here.folder === undefined) return `${id}: no manager folder`
  const live = liveOf(await listSessions($), id)
  const refusal = deleteRefusalOf(id, live)
  if (refusal !== undefined) return `${id}: not deleted: ${refusal}`
  const dir = here.board.dirs[id] ?? (await findTaskDir($, here.folder, id))
  const hasDir = await $.fs.exists(dir).catch(() => false)
  let trash = trashPathOf(dir, id, new Date())
  for (let n = 2; hasDir && (await $.fs.exists(trash).catch(() => false)); n++) trash = `${trashPathOf(dir, id, new Date())}-${n}`
  const repos = here.board.repoLists?.[id] ?? (here.board.repos[id] === undefined ? [] : [here.board.repos[id] as string])
  const warnings: string[] = []
  for (const repo of repos) {
    const state = await readGit($, repo).catch(() => undefined)
    if (state === undefined) warnings.push(`  ${repo}: git could not read it`)
    else {
      if (state.changes) warnings.push(`  ${repo}: has files not committed`)
      if (state.ahead) warnings.push(`  ${repo}: has commits not on the remote (or a branch never pushed)`)
    }
  }
  const question = [
    `Delete the task ${id}?`,
    '',
    ...(live?.id !== undefined ? [`- Its executor session (${sessionNameOf(id)}) is stopped.`] : []),
    hasDir ? `- Its folder moves to ${trash} (move it back to restore it).` : `- It has no folder (${dir}).`,
    '- Its row leaves tasks.md; its counts and the hand-off entry the mod made for its folder are cleared.',
    '- Never touched: the repo, worktree and branches, refs.md, the snapshots.',
    ...(warnings.length > 0 ? ['', 'The repo stays as it is:', ...warnings] : []),
  ].join('\n')
  if (!(await personSaysYes($, question, 'Delete', 'Delete'))) return `${id}: not deleted (your answer)`
  if (live?.id !== undefined) {
    const ran = await claude($, ['stop', live.id])
    if (ran?.exitCode !== 0) return `${id}: not deleted: could not stop ${sessionNameOf(id)}: ${firstLineOf(ran?.out ?? '')}`
  }
  if (hasDir) {
    const quote = (path: string): string => `'${path.replace(/'/g, "''")}'`
    const parent = trash.replace(/[\\/][^\\/]+$/, '')
    const moved = await $.process
      .run(['powershell.exe', '-NoProfile', '-Command', `New-Item -ItemType Directory -Force -Path ${quote(parent)} | Out-Null; Move-Item -LiteralPath ${quote(dir)} -Destination ${quote(trash)} -ErrorAction Stop`], { timeoutMs: 60_000 })
      .catch(() => undefined)
    if (moved === undefined || moved.exitCode !== 0) return `${id}: not deleted: the folder could not be moved (${firstLineOf(moved?.stderr || moved?.stdout || 'PowerShell did not run')}); nothing else changed${live?.id !== undefined ? ' (its session was stopped)' : ''}`
  }
  const tasksPath = join(here.folder, 'tasks.md')
  await $.fs.write(tasksPath, withoutRow((await readText($, tasksPath)) ?? '', id))
  await forgetTaskHandoffPlace($, dir).catch(() => undefined)
  await forgetIn($, DELIVERED, id)
  await forgetIn($, REF_SENT, id)
  delete here.unsent[id.toLowerCase()]
  delete here.givenFloor[id.toLowerCase()]
  if (here.expanded === id) here.expanded = undefined
  here.board = await readBoard($, here.folder, here.chosen)
  $.ui.invalidate('ui.render')
  await $.prompt.fill({ text: `[${id}] deleted: ${hasDir ? `folder moved to ${trash}` : 'it had no folder'} (by 🗑)` }).catch(() => undefined)

  return `${id}: deleted${hasDir ? `, folder in ${trash}` : ''}`
}

/** The folder to trust for a session in `cwd`: the task root where `cwd` is in it (trusting it covers every task folder), else `cwd`. */
export function trustDirOf(cwd: string): string {
  const root = here.taskRoot

  return root !== undefined && keyOf(cwd).startsWith(`${keyOf(root)}/`) ? root : cwd
}

/** open_trust_window: a PowerShell window running claude in the folder to trust, so the person answers Claude's own trust question. */
export async function openTrustWindow($: EngineInterface, id: string): Promise<string> {
  // Task "secretary": the secretary's own folder.
  const isSecretary = id.toLowerCase() === SECRETARY && here.folder !== undefined
  const place = isSecretary ? { cwd: secretaryDirOf(here.folder as string) } : await placeOf($, id)
  if (place === undefined) return `${id}'s brief.md names no repo.`
  const cwd = isSecretary ? place.cwd : trustDirOf(place.cwd)
  const quoted = cwd.replace(/'/g, "''")
  const ran = await $.process
    .run(['powershell.exe', '-NoProfile', '-Command', `Start-Process powershell.exe -WorkingDirectory '${quoted}' -ArgumentList '-NoExit','-Command','claude'`], { timeoutMs: 30_000 })
    .catch(() => undefined)
  // The secretary is tried again at the next look, not after the usual wait.
  if (isSecretary) here.secretaryTriedAt = 0
  if (ran === undefined || ran.exitCode !== 0) return `No window could be opened. The person can run claude in ${cwd} themselves and accept its trust question.`

  return `A window opened in ${cwd} running Claude. The person accepts its trust question there, then types /exit. ${isSecretary ? 'Then the mod starts the secretary and sends the waiting request by itself (within a few minutes).' : 'Then start the executor again.'}`
}

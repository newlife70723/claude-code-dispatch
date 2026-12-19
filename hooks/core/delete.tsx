import type { EngineInterface } from 'claude-code'
import type { Listed } from './types'
import { findTaskDir, readBoard } from './board'
import { readText } from './config'
import { DELIVERED, HELD, MADE_BY_DISPATCH, REF_SENT, here } from './constants'
import { readGit } from './git'
import { firstLineOf, personSaysYes } from './plans'
import { stampOf } from './refs'
import { sessionStateOf } from './reports'
import { SECRETARY, secretaryDirOf, secretaryHere } from './secretary'
import { claude, listSessions, liveOf, placeOf, sessionNameOf } from './sessions'
import { isWindowsPath, join, keyOf } from './util'

// ---- deleting a task ---------------------------------------------------------
//
// DELETE in an open card (once 🗑 on its row), for a discarded task: the task's record goes, recoverably. Its executor session is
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

/** Why the task may not be deleted now (reports are held for its ● (the report inbox), its executor works or waits, a plan waits, reports are unsent), or undefined. */
export function deleteRefusalOf(id: string, live: Listed | undefined): string | undefined {
  // Held reports lock the card: only ✉ works until they are read.
  if ((here.held[id.toLowerCase()]?.length ?? 0) > 0) return `reports held for ${id}: press ● (the report inbox) first`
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
    const problem = await moveFolder($, dir, trash)
    if (problem !== undefined) return `${id}: not deleted: the folder could not be moved (${problem}); nothing else changed${live?.id !== undefined ? ' (its session was stopped)' : ''}`
  }
  const tasksPath = join(here.folder, 'tasks.md')
  await $.fs.write(tasksPath, withoutRow((await readText($, tasksPath)) ?? '', id))
  await forgetTaskHandoffPlace($, dir).catch(() => undefined)
  await forgetIn($, DELIVERED, id)
  await forgetIn($, HELD, id)
  await forgetIn($, REF_SENT, id)
  delete here.unsent[id.toLowerCase()]
  delete here.untrusted[id.toLowerCase()]
  delete here.held[id.toLowerCase()]
  delete here.givenFloor[id.toLowerCase()]
  if (here.expanded === id) here.expanded = undefined
  here.board = await readBoard($, here.folder, here.chosen)
  $.ui.invalidate('ui.render')
  await $.prompt.fill({ text: `[${id}] deleted: ${hasDir ? `folder moved to ${trash}` : 'it had no folder'} (by DELETE)` }).catch(() => undefined)

  return `${id}: deleted${hasDir ? `, folder in ${trash}` : ''}`
}

// ---- archiving a task -------------------------------------------------------
//
// ARCHIVE in an open card, for a finished (done) task: as delete, but the
// folder goes to <parent>\_archive\<id>-<yyyy-MM-dd-HHmm> and a row is added
// to archive.md in the manager folder (id, closed, Jira, branch, outcome,
// folder). 🗑 / DELETE stays for discarded tasks (_trash).

const ARCHIVE = '_archive'

/** The manager folder's list of archived tasks. */
export const ARCHIVE_FILE = 'archive.md'

/** The head of a new archive.md. */
const ARCHIVE_HEAD = '# Archive\n\nTasks archived from the dispatch pane (ARCHIVE), oldest first. Their folders are in `_archive` beside the task folders.\n\n| Id | Closed | Jira | Branch | Outcome | Folder |\n|---|---|---|---|---|---|\n'

/** Where a task folder goes when its task is archived: `_archive` beside it, the id and the local time as its name. */
export function archivePathOf(dir: string, id: string, at: Date): string {
  const parent = dir.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]+$/, '')

  return join(parent, ARCHIVE, `${id}-${stampOf(at).replace(' ', '-').replace(':', '')}`)
}

/** Why the task may not be archived now: delete's reasons, or it is not done. */
export function archiveRefusalOf(id: string, status: string, live: Listed | undefined): string | undefined {
  if (!/^done/i.test(status.trim())) return `it is not done (${status.trim() || 'no status'})`

  return deleteRefusalOf(id, live)
}

/** A brief's "- <name>: <value>" line's value, or undefined. */
export const briefValueOf = (brief: string, name: string): string | undefined => {
  const value = new RegExp(`^\\s*-\\s*${name}:\\s*(.+?)\\s*$`, 'im').exec(brief)?.[1]

  return value === undefined || value === '' ? undefined : value
}

/** One line, at most `cells` characters (… where cut), with no table pipes. */
const oneLineOf = (text: string, cells = 120): string => {
  const flat = text.replace(/\s+/g, ' ').replace(/\|/g, '/').trim()

  return flat.length <= cells ? flat : `${flat.slice(0, cells - 1).trimEnd()}…`
}

/** The first line of a progress.md's "## Now" section (a bullet's text), or undefined. */
export function nowFirstLineOf(progress: string): string | undefined {
  let isNow = false
  for (const line of progress.split(/\r?\n/)) {
    const head = /^##\s+(.+?)\s*$/.exec(line)
    if (head !== null) {
      isNow = /^now\b/i.test(head[1] ?? '')
      continue
    }
    if (isNow && line.trim() !== '') return line.trim().replace(/^[-*]\s+/, '')
  }

  return undefined
}

/** A finished task's outcome in one line: the brief's "- Outcome:" line, else progress.md's first Now line, else its tasks.md "Waiting on" cell. */
export function outcomeOf(brief: string, progress: string, waiting: string): string {
  return oneLineOf(briefValueOf(brief, 'Outcome') ?? nowFirstLineOf(progress) ?? (waiting.trim() === '' ? '-' : waiting))
}

/** The archive.md row for a task: id, closed, Jira (a link where it is a URL), branch, outcome, folder. */
export function archiveRowOf(id: string, closed: string, brief: string, outcome: string, folder: string): string {
  const jira = briefValueOf(brief, 'Jira')
  const jiraCell = jira === undefined || /^none$/i.test(jira) ? '-' : /^https?:\/\//i.test(jira) ? `[${jira.replace(/.*\//, '')}](${jira})` : oneLineOf(jira, 60)
  // The branch name alone: the first token of the brief's "- Branch:" line, before any space or "(" (notes such as "(merged into …)" left out).
  const branch = briefValueOf(brief, 'Branch')?.trim().split(/[\s(]/)[0] ?? ''

  return `| ${id} | ${closed} | ${jiraCell} | ${branch === '' ? '-' : oneLineOf(branch, 80)} | ${outcome} | ${folder} |`
}

/** Moves a task folder, the parent made first (PowerShell Move-Item for a Windows path, else mkdir and mv); undefined when done, else why not. */
async function moveFolder($: EngineInterface, from: string, to: string): Promise<string | undefined> {
  const parent = to.replace(/[\\/][^\\/]+$/, '')
  const quote = (path: string): string => `'${path.replace(/'/g, "''")}'`
  const steps = isWindowsPath(from)
    ? [['powershell.exe', '-NoProfile', '-Command', `New-Item -ItemType Directory -Force -Path ${quote(parent)} | Out-Null; Move-Item -LiteralPath ${quote(from)} -Destination ${quote(to)} -ErrorAction Stop`]]
    : [
        ['/bin/mkdir', '-p', parent],
        ['/bin/mv', from, to],
      ]
  for (const argv of steps) {
    const ran = await $.process.run(argv, { timeoutMs: 60_000 }).catch(() => undefined)
    if (ran === undefined || ran.exitCode !== 0) return firstLineOf(ran?.stderr || ran?.stdout || `${argv[0]} did not run`)
  }

  return undefined
}

/**
 * ARCHIVE pressed: refused (a toast) where the task is not done or delete
 * would be refused; else one question names what happens (with the
 * archive.md row and the repo warnings), and on the person's yes the task is
 * archived. Answers what to tell the person.
 */
export async function archiveTask($: EngineInterface, id: string): Promise<string> {
  if (here.folder === undefined) return `${id}: no manager folder`
  const task = here.board.tasks.find(one => one.id.toLowerCase() === id.toLowerCase())
  const live = liveOf(await listSessions($), id)
  const refusal = archiveRefusalOf(id, task?.status ?? '', live)
  if (refusal !== undefined) return `${id}: not archived: ${refusal}`
  const dir = here.board.dirs[id] ?? (await findTaskDir($, here.folder, id))
  const hasDir = await $.fs.exists(dir).catch(() => false)
  const now = new Date()
  let to = archivePathOf(dir, id, now)
  for (let n = 2; hasDir && (await $.fs.exists(to).catch(() => false)); n++) to = `${archivePathOf(dir, id, now)}-${n}`
  const brief = (await readText($, join(dir, 'brief.md'))) ?? ''
  const row = archiveRowOf(id, stampOf(now), brief, outcomeOf(brief, (await readText($, join(dir, 'progress.md'))) ?? '', task?.waiting ?? ''), hasDir ? to : '-')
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
    `Archive the finished task ${id}?`,
    '',
    ...(live?.id !== undefined ? [`- Its executor session (${sessionNameOf(id)}) is stopped.`] : []),
    hasDir ? `- Its folder moves to ${to}.` : `- It has no folder (${dir}).`,
    `- This row is added to ${join(here.folder, ARCHIVE_FILE)}:`,
    `  ${row}`,
    '- Its row leaves tasks.md; its counts and the hand-off entry the mod made for its folder are cleared.',
    '- Never touched: the repo, worktree and branches, refs.md, the snapshots.',
    ...(warnings.length > 0 ? ['', 'The repo stays as it is:', ...warnings] : []),
  ].join('\n')
  if (!(await personSaysYes($, question, 'Archive', 'Archive'))) return `${id}: not archived (your answer)`
  if (live?.id !== undefined) {
    const ran = await claude($, ['stop', live.id])
    if (ran?.exitCode !== 0) return `${id}: not archived: could not stop ${sessionNameOf(id)}: ${firstLineOf(ran?.out ?? '')}`
  }
  if (hasDir) {
    const problem = await moveFolder($, dir, to)
    if (problem !== undefined) return `${id}: not archived: the folder could not be moved (${problem}); nothing else changed${live?.id !== undefined ? ' (its session was stopped)' : ''}`
  }
  const archivePath = join(here.folder, ARCHIVE_FILE)
  const before = (await readText($, archivePath)) ?? ARCHIVE_HEAD
  await $.fs.write(archivePath, `${before}${before.endsWith('\n') ? '' : '\n'}${row}\n`)
  const tasksPath = join(here.folder, 'tasks.md')
  await $.fs.write(tasksPath, withoutRow((await readText($, tasksPath)) ?? '', id))
  await forgetTaskHandoffPlace($, dir).catch(() => undefined)
  await forgetIn($, DELIVERED, id)
  await forgetIn($, HELD, id)
  await forgetIn($, REF_SENT, id)
  delete here.unsent[id.toLowerCase()]
  delete here.untrusted[id.toLowerCase()]
  delete here.held[id.toLowerCase()]
  delete here.givenFloor[id.toLowerCase()]
  if (here.expanded === id) here.expanded = undefined
  here.board = await readBoard($, here.folder, here.chosen)
  $.ui.invalidate('ui.render')
  await $.prompt.fill({ text: `[${id}] archived: ${hasDir ? `folder moved to ${to}` : 'it had no folder'} (by ARCHIVE)` }).catch(() => undefined)

  return `${id}: archived${hasDir ? `, folder in ${to}` : ''}`
}

/** The folder to trust for a session in `cwd`: the task root where `cwd` is in it (trusting it covers every task folder), else `cwd`. */
export function trustDirOf(cwd: string): string {
  const root = here.taskRoot

  return root !== undefined && keyOf(cwd).startsWith(`${keyOf(root)}/`) ? root : cwd
}

/** The macOS script that runs claude in the folder given as its argument, in a new Terminal window (the shell quoting is AppleScript's own). */
const TERMINAL_SCRIPT = [
  'on run argv',
  'tell application "Terminal"',
  'activate',
  'do script "cd " & quoted form of (item 1 of argv) & " && claude"',
  'end tell',
  'end run',
].flatMap(line => ['-e', line])

/** open_trust_window: a window (PowerShell on Windows, Terminal on macOS) running claude in the folder to trust, so the person answers Claude's own trust question. */
export async function openTrustWindow($: EngineInterface, id: string): Promise<string> {
  // Task "secretary": the secretary's own folder.
  const isSecretary = id.toLowerCase() === SECRETARY && here.folder !== undefined
  const place = isSecretary ? { cwd: secretaryDirOf(here.folder as string) } : await placeOf($, id)
  if (place === undefined) return `${id}'s brief.md names no repo.`
  const cwd = isSecretary ? place.cwd : (here.untrusted[id.toLowerCase()] ?? trustDirOf(place.cwd))
  const argv = isWindowsPath(cwd)
    ? ['powershell.exe', '-NoProfile', '-Command', `Start-Process powershell.exe -WorkingDirectory '${cwd.replace(/'/g, "''")}' -ArgumentList '-NoExit','-Command','claude'`]
    : ['osascript', ...TERMINAL_SCRIPT, cwd]
  // macOS asks the person once whether Terminal may be controlled: time to answer.
  const ran = await $.process.run(argv, { timeoutMs: isWindowsPath(cwd) ? 30_000 : 120_000 }).catch(() => undefined)
  // The secretary is tried again at the next look, not after the usual wait.
  if (isSecretary) secretaryHere.triedAt = 0
  if (ran === undefined || ran.exitCode !== 0) return `No window could be opened. The person can run claude in ${cwd} themselves and accept its trust question.`

  return `A window opened in ${cwd} running Claude. The person accepts its trust question there, then types /exit. ${isSecretary ? 'Then the mod starts the secretary and sends the waiting request by itself (within a few minutes).' : 'Then start the executor again.'}`
}

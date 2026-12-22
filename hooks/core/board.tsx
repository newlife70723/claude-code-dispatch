import type { EngineInterface } from 'claude-code'
import { PERMISSIONS_RECORD, presetNoteOf } from './permissions'
import type { Board, ExecutorModel, Look, Progress, Task } from './types'
import { readText } from './config'
import { AMBER, COMMIT_PLAN_FILE, CTX_FILE, EXECUTOR_MODELS, GREEN, MUTED, PUSH_PLAN_FILE, RULES_FILE, SHARED_RULES, WAITING, here } from './constants'
import { lastCtxAtOf, lastCtxOf } from './context'
import { readCommitPlans, readPushPlans, repoOnLineOf, worktreeBaseOf } from './plans'
import { keepExecutorFiles, managerRules, moduleRules } from './rules'
import { MANAGER_ID, isModuleOn, moduleSessionOf, moduleSettingOf } from '../shell/registry'
import { claude, reposOf, sessionOf } from './sessions'
import { join, keyOf } from './util'

export const RED = '#e5534b'

/** What the keys put in the prompt: the person sends it, the manager relays it to the task's executor. */
export const commitText = (id: string): string => `Commit ${id}`

export const pushText = (id: string): string => `Push ${id}`

/** What a task's name puts in front of the prompt, in the manager: the message after it is for that task. */
export const taskPrefix = (id: string): string => `[${id}] `

export const isExecutorModel = (word: unknown): word is ExecutorModel => typeof word === 'string' && (EXECUTOR_MODELS as readonly string[]).includes(word)

const MAX_TASKS = 30

const IMPORT_LINE = '@.dispatch/manager.md'

// ---- the files --------------------------------------------------------------

const TASKS_MD = [
  '# Tasks',
  '',
  '| Id | Status | Where | Waiting on | Updated |',
  '|---|---|---|---|---|',
  '',
  'Status: `running`, `needs you`, `blocked`, `done`.',
  "Each task's details are in `tasks/<id>/` (`brief.md`, `progress.md`).",
  '',
].join('\n')

const BRIEF_MD = [
  '# <id>: <one-line goal>',
  '',
  '- Ticket: <link or none>',
  '- Repo / worktree: <full path> (several repos: leave this line empty and list them under it, "  1. <full path>", "  2. <full path>")',
  '- Branch: <name>',
  "- Executor: <the executor's agent id, filled in by the manager>",
  '- Allowed: <e.g. commit locally: yes / push: no>',
  '- Checks: <the commands ✓ runs in the repo before it commits, e.g. npx -p typescript tsc --noEmit -p tsconfig.json; several: " ; "; a numbered repo: "2: dotnet build"; none: none>',
  '',
  '## Goal',
  '<what must be true when the task is done>',
  '',
  '## References',
  '- <files, docs, notes to read first>',
  '',
  '## Constraints',
  "- <the person's decisions and rules for this task>",
  '',
  '## Done when',
  '- <checkable result: tests pass, page shows X, ...>',
  '',
].join('\n')

const PROGRESS_MD = [
  '# Progress: <id>',
  '',
  '## Now',
  '<what is being done>',
  '',
  '## Done',
  '- <date time> <step and result>',
  '',
  '## Next',
  '- <next steps>',
  '',
  '## Questions',
  '- (none)',
  '',
].join('\n')

/** Lays out the manager folder; a file already there is kept. Answers what was written. */
export async function layOut($: EngineInterface, folder: string): Promise<string[]> {
  const files: [string, string][] = [
    [join(folder, 'tasks.md'), TASKS_MD],
    [join(folder, 'tasks', '_template', 'brief.md'), BRIEF_MD],
    [join(folder, 'tasks', '_template', 'progress.md'), PROGRESS_MD],
  ]
  const written: string[] = []
  for (const [path, text] of files) {
    if (await $.fs.exists(path).catch(() => false)) continue
    await $.fs.write(path, text)
    written.push(path)
  }

  return written
}

/**
 * Writes the manager's rules to .dispatch/manager.md (where they changed) and
 * makes sure the folder's CLAUDE.md imports them: a CLAUDE.md of the person's
 * keeps all it says, the import line added once at its end.
 */
export async function keepRules($: EngineInterface, folder: string): Promise<void> {
  const rulesPath = join(folder, ...RULES_FILE)
  // The Manager off: only the lines of the modules that are on; no executor files.
  const isManager = isModuleOn(MANAGER_ID)
  const rules = `${isManager ? managerRules(folder, here.model, here.mode) : moduleRules(folder)}\n`
  if ((await readText($, rulesPath)) !== rules) await $.fs.write(rulesPath, rules)
  if (isManager && here.mode === 'session') await keepExecutorFiles($, folder).catch(() => undefined)
  const claudePath = join(folder, 'CLAUDE.md')
  const claude = await readText($, claudePath)
  if (claude === undefined) {
    await $.fs.write(claudePath, `# Manager\n\nThe dispatch mod's rules for this folder (kept up to date by the mod):\n\n${IMPORT_LINE}\n\nYour own rules go below.\n`)
    return
  }
  if (await $.fs.exists(join(folder, SHARED_RULES)).catch(() => false)) {
    const lines = claude.split(/\r?\n/)
    if (!lines.some(line => line.trim() === `@${SHARED_RULES}`)) {
      const ending = claude.endsWith('\n') ? '' : '\n'
      await $.fs.write(claudePath, `${claude}${ending}\n@${SHARED_RULES}\n`)

      return keepRules($, folder)
    }
  }
  if (claude.split(/\r?\n/).some(line => line.trim() === IMPORT_LINE)) return
  const ending = claude.endsWith('\n') ? '' : '\n'
  await $.fs.write(claudePath, `${claude}${ending}\n## Dispatch\nThe dispatch mod's rules for this folder (kept up to date by the mod):\n\n${IMPORT_LINE}\n`)
}

/** The rows of tasks.md's table, the template's header and rule left out. */
export function tasksOf(text: string): Task[] {
  const tasks: Task[] = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) continue
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
    const [id = '', status = '', where = '', waiting = '', updated = ''] = cells
    if (id === '' || /^-+$/.test(id.replace(/:/g, '')) || id.toLowerCase() === 'id') continue
    tasks.push({ id, status, where, waiting, updated })
  }

  return tasks.slice(0, MAX_TASKS)
}

/** The Now, Next and Questions sections of a progress.md. */
export function progressOf(text: string): Progress {
  const sections = new Map<string, string[]>()
  let now: string[] | undefined
  for (const line of text.split(/\r?\n/)) {
    const head = /^##\s+(.+?)\s*$/.exec(line)
    if (head !== null) {
      now = []
      sections.set((head[1] ?? '').toLowerCase(), now)
      continue
    }
    if (now !== undefined && line.trim() !== '') now.push(line.trim().replace(/^[-*]\s+/, ''))
  }
  const of = (name: string): string[] => [...sections.entries()].find(([key]) => key.startsWith(name))?.[1] ?? []
  const questions = of('questions').filter(line => !/^\(?none\)?$/i.test(line))

  return { now: of('now').join(' '), next: of('next'), questions }
}

export const needsPerson = (task: Task): boolean => /needs|wait|input/i.test(task.status)

export const isDone = (task: Task): boolean => /^done/i.test(task.status)

/**
 * Whether the ✓ and ↑ keys may light for a task: done, or waiting for the
 * person (the commit and push flow ends in NEEDS_INPUT, which sets the row to
 * needs you). Running or blocked: dim, so nothing is committed while the
 * executor still works.
 */
export const isGitReady = (task: Task): boolean => isDone(task) || needsPerson(task)

/** How long a running row's session may be not working before the card says so (a report is given, and the row changed, within one 5 s look). */
export const STALE_MS = 90_000

/** Whether a row says running (no other status word: needs you, blocked, done). */
export const isRunningRow = (task: Task): boolean => !needsPerson(task) && !/block|fail/i.test(task.status) && !isDone(task)

/**
 * How a task's row is drawn: its mark, its word and its color. Red is kept
 * for what may be wrong: a status that says it failed, and a row that says
 * running while its executor session has not been working for STALE_MS (the
 * stale check, session mode): "stopped?" (no session) or "idle?" (live, not
 * on a turn); or says it works while its conversation has not grown for
 * STUCK_MS (STUCK_TOOL_MS inside a tool call): "stuck?". A blocked row only waits for someone else: grey-blue
 * "waiting" (tasks.md keeps the word blocked).
 */
export function lookOf(task: Task): Look {
  if (needsPerson(task)) return { kind: 'needs', word: 'needs you', color: AMBER }
  if (/fail/i.test(task.status)) return { kind: 'blocked', word: 'failed', color: RED }
  if (/block/i.test(task.status)) return { kind: 'waiting', word: 'waiting', color: WAITING }
  if (isDone(task)) return { kind: 'done', word: 'done', color: MUTED }
  const stale = here.stale[task.id]
  if (stale !== undefined) return { kind: 'blocked', word: `${stale}?`, color: RED }

  return { kind: 'running', word: task.status === '' ? 'running' : task.status, color: GREEN }
}

/** The day as tasks.md writes it (yyyy-MM-dd, local). */
const dayOf = (at: Date): string => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`

/** A Waiting on that says nothing: empty, or a dash as the manager writes for none. */
const isEmptyWaiting = (text: string): boolean => /^[-—–\s]*$/.test(text)

/** The ✉ part the mod puts in front of a Waiting on while a report is held: "✉ <STATUS> #<n>" ("⚠ ✉ …" with a warning), then " · " and the rest. */
const MAIL_PREFIX = /^(?:⚠ )?✉ \S+(?: #\d+)?(?: · |\s*$)/u

/** A Waiting on without the mod's ✉ part: what the manager or a NEXT line wrote. */
export const withoutMailOf = (waiting: string): string => waiting.replace(MAIL_PREFIX, '').trim()

/** A Waiting on with `mail` ("✉ DONE #5") in front of what it says (an older ✉ part replaced, never stacked); `mail` alone where it says nothing. */
export function withMailOf(mail: string, waiting: string): string {
  const rest = withoutMailOf(waiting)

  return isEmptyWaiting(rest) ? mail : `${mail} · ${rest}`
}

/** A report's NEXT line: who acts next and what, or none (the task is done); undefined where there is none or it is not of that form. */
export type Next = { who: string; what: string } | 'none'

export function nextOf(answer: string): Next | undefined {
  const line = /^\s*NEXT:[ \t]*(.*?)\s*$/m.exec(answer)?.[1]
  if (line === undefined) return undefined
  if (/^none\.?$/i.test(line)) return 'none'
  const parts = /^([^\s:][^:]{0,39}?)\s*:\s*(\S.*)$/.exec(line)
  if (parts === null) return undefined

  return { who: parts[1] ?? '', what: parts[2] ?? '' }
}

/**
 * The row a NEXT line asks for: the person (the word "person", or a name in
 * the Manager's setting personNames, case ignored) or the manager: needs you;
 * the executor: running; anyone else: blocked; none: done. Waiting on is
 * "<who>: <what>" (the person by the first of personNames where set).
 */
export function rowOfNext(next: Next, personNames: readonly string[]): { status: string; waiting: string } {
  if (next === 'none') return { status: 'done', waiting: '-' }
  const who = next.who.toLowerCase()
  const isPerson = who === 'person' || personNames.some(name => name.toLowerCase() === who)
  const name = isPerson ? (personNames[0] ?? next.who) : next.who
  const status = isPerson || who === 'manager' ? 'needs you' : who === 'executor' ? 'running' : 'blocked'

  return { status, waiting: `${name}: ${next.what}` }
}

/** The Manager's setting personNames: names that count as the person on a NEXT line (dispatch.json "settings": { "manager": { "personNames": ["Pat"] } }). */
export const personNamesOf = (): string[] => {
  const names = moduleSettingOf(MANAGER_ID, 'personNames')

  return Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string' && name.trim() !== '').map(name => name.trim()) : []
}

/**
 * tasks.md with the row of `id` (case ignored) set to `status` (kept where
 * undefined) and its Waiting on (where given: the text, or a function of the
 * old one), updated today; every other line as written (a BOM, CRLF endings
 * and the other rows kept). Undefined where there is no such row or nothing
 * changes.
 */
export function rowWithStatusOf(text: string, id: string, status: string | undefined, waiting: string | ((old: string) => string) | undefined, at: Date): string | undefined {
  const lines = text.split('\n')
  for (const [n, raw] of lines.entries()) {
    const cr = raw.endsWith('\r') ? '\r' : ''
    const line = cr === '' ? raw : raw.slice(0, -1)
    if (!line.trim().startsWith('|')) continue
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
    if ((cells[0] ?? '').toLowerCase() !== id.toLowerCase()) continue
    while (cells.length < 5) cells.push('')
    const next = [...cells]
    if (status !== undefined) next[1] = status
    if (waiting !== undefined) next[3] = (typeof waiting === 'string' ? waiting : waiting(cells[3] ?? '')).replace(/\|/g, '/')
    if (next[1] === cells[1] && next[3] === cells[3]) return undefined
    next[4] = dayOf(at)
    lines[n] = `| ${next.join(' | ')} |${cr}`

    return lines.join('\n')
  }

  return undefined
}

/**
 * The mod writes a task's row itself, so it does not hang on the manager
 * remembering: running when its executor is given a message (the ✉ part of
 * Waiting on taken away), needs you when a report is held for it (the ✉ part
 * put in front of Waiting on), and, when the person presses ● (the report inbox), the row its
 * NEXT line asks for (rowOfNext). The board follows at once; the manager
 * still writes what the person tells it directly, done's Outcome, and rows
 * after a report without a NEXT line.
 */
export async function setTaskStatus($: EngineInterface, id: string, status: string | undefined, waiting?: string | ((old: string) => string)): Promise<void> {
  if (here.folder === undefined) return
  const path = join(here.folder, 'tasks.md')
  const text = await readText($, path)
  if (text === undefined) return
  const next = rowWithStatusOf(text, id, status, waiting, new Date())
  if (next === undefined) return
  await $.fs.write(path, next)
  const waitingOf = (old: string): string => (waiting === undefined ? old : typeof waiting === 'string' ? waiting : waiting(old)).replace(/\|/g, '/')
  here.board = { ...here.board, tasks: here.board.tasks.map(task => (task.id.toLowerCase() === id.toLowerCase() ? { ...task, status: status ?? task.status, waiting: waitingOf(task.waiting) } : task)) }
  $.ui.invalidate('ui.render')
}

/** The list's order: what needs the person first, then what may be wrong (red), what runs, what waits for someone else, what is done last. */
const RANK = { needs: 0, blocked: 1, running: 2, waiting: 3, done: 4 } as const

export const rankOf = (task: Task): number => RANK[lookOf(task).kind]

/** The task the detail shows: the one chosen, else the first that needs the person, else the first open one. */
function chosenOf(tasks: readonly Task[], chosen: string | undefined): Task | undefined {
  return (
    tasks.find(task => chosen !== undefined && task.id.toLowerCase() === chosen.toLowerCase()) ??
    tasks.find(needsPerson) ??
    tasks.find(task => !isDone(task)) ??
    tasks[0]
  )
}

/** Where a new task's folder goes: under the task root, else (none chosen) under the manager's tasks folder. */
function newTaskDirOf(folder: string, id: string): string {
  return here.taskRoot === undefined ? join(folder, 'tasks', id) : join(here.taskRoot, id)
}

/**
 * A task's folder: the one that holds its brief.md, looked for under the
 * manager's tasks folder (older tasks), the task root and the roots used
 * before it; none yet: where a new one goes.
 */
export async function findTaskDir($: EngineInterface, folder: string, id: string): Promise<string> {
  const places = [join(folder, 'tasks', id), ...[here.taskRoot, ...here.taskRoots].flatMap(root => (root === undefined ? [] : [join(root, id)]))]
  for (const place of places) if (await $.fs.exists(join(place, 'brief.md')).catch(() => false)) return place

  return newTaskDirOf(folder, id)
}

/** A task's folder as the board last found it. */
export function dirOf(id: string): string {
  // A module's own session is no task: its folder is its module's.
  const session = moduleSessionOf(here.folder, id)
  if (session !== undefined) return session.folder
  const found = here.board.dirs[id] ?? Object.entries(here.board.dirs).find(([key]) => key.toLowerCase() === id.toLowerCase())?.[1]

  return found ?? newTaskDirOf(here.folder ?? '', id)
}

/** True where `dir` lies inside the manager folder (an older task's folder): a session there would read the manager's CLAUDE.md. */
export function isInManager(dir: string): boolean {
  const manager = keyOf(here.folder ?? '')

  return manager !== '' && (keyOf(dir) === manager || keyOf(dir).startsWith(`${manager}/`))
}

export async function readBoard($: EngineInterface, folder: string, chosen: string | undefined): Promise<Board> {
  const tasks = tasksOf((await readText($, join(folder, 'tasks.md'))) ?? '')
  const task = chosenOf(tasks, chosen)
  const dirs: Record<string, string> = {}
  for (const one of tasks) dirs[one.id] = await findTaskDir($, folder, one.id)
  const text = task === undefined ? undefined : await readText($, join(dirs[task.id] ?? '', 'progress.md'))
  const repos: Record<string, string> = {}
  const lastCtx: Record<string, number> = {}
  const lastCtxAt: Record<string, number> = {}
  const executors: Record<string, string> = {}
  const agentIds: Record<string, string[]> = {}
  const sessions: Record<string, string> = {}
  const repoLists: Record<string, string[]> = {}
  const plans: Record<string, { commit: boolean; push: boolean; worktree?: string }> = {}
  const presets: Record<string, { text: string; isBad: boolean }> = {}
  for (const one of tasks) {
    const brief = (await readText($, join(dirs[one.id] ?? '', 'brief.md'))) ?? ''
    const repo = repoOf(brief)
    if (repo !== undefined) repos[one.id] = repo
    const executor = executorOf(brief)
    if (executor !== undefined) executors[one.id] = executor
    const ids = executorIdsOf(brief)
    if (ids.length > 0) agentIds[one.id] = ids
    const session = sessionOf(brief)
    if (session !== undefined) sessions[one.id] = session.resume
    const presetNote = presetNoteOf(await readText($, join(dirs[one.id] ?? '', PERMISSIONS_RECORD)), session !== undefined)
    if (presetNote !== undefined) presets[one.id] = presetNote
    const ctxText = (await readText($, join(dirs[one.id] ?? '', CTX_FILE))) ?? ''
    const kept = lastCtxOf(ctxText)
    if (kept !== undefined) lastCtx[one.id] = kept
    const keptAt = lastCtxAtOf(ctxText)
    if (keptAt !== undefined) lastCtxAt[one.id] = keptAt
    const all = reposOf(brief)
    if (all.length > 0) repoLists[one.id] = all
    // A waiting plan, usable or not: a broken one still lights the key, and its press says what is wrong.
    const commitRead = readCommitPlans(await readText($, join(dirs[one.id] ?? '', COMMIT_PLAN_FILE)))
    const pushRead = readPushPlans(await readText($, join(dirs[one.id] ?? '', PUSH_PLAN_FILE)))
    const [commit, push] = [commitRead !== undefined, pushRead !== undefined]
    // A plan in an executor's worktree: its path and branch on the card (README, Worktrees).
    const worktrees = [
      ...(commitRead !== undefined && 'plans' in commitRead ? commitRead.plans.map(each => ({ ...each.plan, into: undefined as string | undefined, remote: '' })) : []),
      ...(pushRead !== undefined && 'plans' in pushRead ? pushRead.plans.map(each => each.plan) : []),
    ].filter(plan => repoOnLineOf(plan.repo, all) === undefined && worktreeBaseOf(plan.repo, all) !== undefined)
    const worktree = [...new Set(worktrees.map(plan => `${plan.repo} · ${plan.branch}${plan.into === undefined ? '' : ` → ${plan.remote} ${plan.into}`}`))].join('; ')
    if (commit || push) plans[one.id] = { commit, push, ...(worktree === '' ? {} : { worktree }) }
  }

  return { tasks, chosen: task?.id, detail: text === undefined ? undefined : progressOf(text), repos, lastCtx, lastCtxAt, executors, agentIds, sessions, dirs, repoLists, plans, presets }
}

/**
 * The repo a brief.md names on its "Repo / worktree:" line: the first full
 * path there (`E:\wt\x`, `/home/x`), words around it left out; none for a
 * placeholder (`<full path>`), "none", or no such line.
 */
export function repoOf(brief: string): string | undefined {
  // The first of reposOf: the line's first path, else the first of the numbered list under it.
  return reposOf(brief)[0]
}

/**
 * The agent id a brief.md names first on its "- Executor:" line (the manager
 * records each executor's id there, the newest first); none for a
 * placeholder (`<agentId>`), "none", or no such line.
 */
export function executorOf(brief: string): string | undefined {
  const line = /^\s*[-*]?\s*Executor\s*:\s*(.*)$/im.exec(brief)
  const first = (line?.[1] ?? '').replace(/`/g, '').trim().split(/[\s,;(]+/)[0] ?? ''

  return /^[A-Za-z0-9][\w.-]*$/.test(first) && !/^(none|n\/a|-)$/i.test(first) ? first : undefined
}

/**
 * Every agent id a brief.md's "- Executor:" line names: the first, and those
 * in its "(earlier: a, b)"; the free words around them are left out.
 */
export function executorIdsOf(brief: string): string[] {
  const first = executorOf(brief)
  const line = /^\s*[-*]?\s*Executor\s*:\s*(.*)$/im.exec(brief)?.[1] ?? ''
  const earlier = (/\(\s*earlier\s*:\s*([^)]*)\)/i.exec(line)?.[1] ?? '')
    .replace(/`/g, '')
    .split(/[\s,;]+/)
    .filter(one => /^[A-Za-z0-9][\w.-]*$/.test(one))

  return [...new Set([...(first === undefined ? [] : [first]), ...earlier])]
}

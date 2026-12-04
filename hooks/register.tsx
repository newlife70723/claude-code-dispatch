// dispatch: one folder is the "manager" of a person's work. A Claude session
// started there hands each task to an executor (an agent type this mod
// defines), relays the executors' questions, and keeps a task list; the person
// talks to the manager alone. The mod:
// - until a manager folder is assigned, the DISPATCH pane opens by itself (until
//   the person closes it once) and offers "Use this folder" / "Choose a folder…";
//   /dispatch setup shows that choice again, /dispatch setup <folder> assigns at once;
// - the folder is kept in ~/.claude/dispatch.json, and tasks.md and the task
//   templates are laid out there (never over a file);
// - in a session started in that folder: adds the manager's rules to the
//   system prompt, defines dispatch:executor, and draws the DISPATCH pane:
//   the task list, and the Now / Next / Questions of the task chosen;
// - anywhere else it adds nothing.
import type { EngineInterface, Register } from 'claude-code'

const PANE = 'dispatch'
const TITLE = 'DISPATCH'
const WIDTH = 44
/** How often the open pane reads the task files again. */
const READ_EVERY_MS = 5_000
// The colors of the dashboard mod, so the two read as one set.
const GREEN = '#4ec98a'
const AMBER = '#e0af4f'
const RED = '#e5534b'
const CALM = '#7aa2f7'
const TRACK = '#4a5060'
const MUTED = '#8b93a5'
/** The width of the detail's label column (NOW, NEXT, ASK). */
const LABEL_CELLS = 6
/** The ink on a colored chip, and the fill under the chosen task's row. */
const INK = '#1b1f27'
const KEY_FILL = '#2b3345'
/** The keys' labels, padded as the dashboard's tabs are. */
const USE_THIS = ' USE THIS FOLDER '
const CHOOSE = ' CHOOSE FOLDER… '
const CHOOSING = ' CHOOSING… '
const NEW_TASK = ' + NEW TASK '
const SETUP = ' ≡ FOLDER '
/** What NEW TASK puts in the prompt: the person writes the rest and sends it. */
const NEW_TASK_TEXT = 'New task: '
/**
 * The two git keys on a task card, after its chevron, each one glyph kept
 * here to swap at one place: COMMIT commits the task's work, PUSH pushes it.
 */
const COMMIT_GLYPH = '✓'
const PUSH_GLYPH = '↑'
/** What the keys put in the prompt: the person sends it, the manager relays it to the task's executor. */
const commitText = (id: string): string => `Commit ${id}`
const pushText = (id: string): string => `Push ${id}`
const MAX_TASKS = 30

/** One row of tasks.md: | Id | Status | Where | Waiting on | Updated |. */
type Task = { id: string; status: string; where: string; waiting: string; updated: string }
/** What a task's progress.md says now. */
type Progress = { now: string; next: string[]; questions: string[] }
/**
 * `repos`: each task's repo, as its brief.md names it; a task without one has no git keys.
 * `lastCtx`: each task's executor's context fill when it last reported, as its ctx.json keeps it.
 * `executors`: each task's executor's agent id, the first on its brief.md's "- Executor:" line.
 */
type Board = { tasks: Task[]; chosen?: string; detail?: Progress; repos: Record<string, string>; lastCtx: Record<string, number>; executors: Record<string, string> }

// The module's own state: rebuilt on reload from the files.
const here = {
  folder: undefined as string | undefined,
  /** Where this session started: what "Use this folder" assigns. */
  root: '',
  isManager: false,
  /** The pane shows the choice (not yet assigned, or /dispatch setup). */
  isChoosing: false,
  isPicking: false,
  /** What the pane says under the choice: the folder window failed, and so on. */
  note: '',
  board: { tasks: [], repos: {}, lastCtx: {}, executors: {} } as Board,
  chosen: undefined as string | undefined,
  /** The task whose card is open (its chevron pressed); none at the start: every card shows its label and status only. */
  expanded: undefined as string | undefined,
  isWatching: false,
  /** The git keys checking git now: `commit-<id>`, `push-<id>`. */
  checking: new Set<string>(),
  /** Each repo's git state as last read (undefined: git could not read it), and when. */
  git: new Map<string, { state: GitState | undefined; at: number }>(),
  isCheckingGit: false,
  /** Each subagent's context as its last model response measured it, in tokens, by agent id. */
  agentTokens: new Map<string, number>(),
  /** Each task's executor's context fill, a whole percentage: only for a live executor whose fill is known. */
  ctx: {} as Record<string, number>,
  /** The executors that reported (their turn ended) and have not answered since: their number is the kept one, not live. */
  reported: new Set<string>(),
  needs: new Set<string>(),
}
/**
 * Where the manager's rules are kept, inside the manager folder, and the line
 * of its CLAUDE.md that imports them. Claude Code reads CLAUDE.md itself as a
 * session starts there, so no other plugin's prompt hook can drop the rules.
 */
const RULES_FILE = ['.dispatch', 'manager.md'] as const
const IMPORT_LINE = '@.dispatch/manager.md'
/** The brief.md line where the manager records the task's executor's agent id. */
const EXECUTOR_LINE = '- Executor: '
/** The $.store key: the person closed the pane while nothing was assigned; it opens by itself no more. */
const DISMISSED = 'unassigned-pane-closed'

const sepOf = (path: string): string => (path.includes('\\') ? '\\' : '/')
const keyOf = (path: string): string => path.replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase()
const join = (folder: string, ...parts: string[]): string => [folder.replace(/[\\/]+$/, ''), ...parts].join(sepOf(folder))
const fit = (text: string, room: number): string => (text.length > room ? `${text.slice(0, Math.max(0, room - 1))}…` : text)

async function configFile($: EngineInterface): Promise<string | undefined> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))

  return home === undefined ? undefined : join(home, '.claude', 'dispatch.json')
}

async function readText($: EngineInterface, path: string): Promise<string | undefined> {
  try {
    const read = await $.fs.read(path)

    return typeof read === 'string' ? read : undefined
  } catch {
    return undefined
  }
}

async function folderOf($: EngineInterface): Promise<string | undefined> {
  const file = await configFile($)
  const text = file === undefined ? undefined : await readText($, file)
  if (text === undefined) return undefined
  try {
    const kept = JSON.parse(text) as { folder?: unknown }

    return typeof kept.folder === 'string' && kept.folder !== '' ? kept.folder : undefined
  } catch {
    return undefined
  }
}

async function rootOf($: EngineInterface): Promise<string> {
  return $.session.root().catch(() => $.session.cwd())
}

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
  '- Repo / worktree: <full path>',
  '- Branch: <name>',
  "- Executor: <the executor's agent id, filled in by the manager>",
  '- Allowed: <e.g. commit locally: yes / push: no>',
  '',
  '## Goal',
  '<what must be true when the task is done>',
  '',
  '## References',
  '- <files, docs, hand-off notes to read first>',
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
async function layOut($: EngineInterface, folder: string): Promise<string[]> {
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
async function keepRules($: EngineInterface, folder: string): Promise<void> {
  const rulesPath = join(folder, ...RULES_FILE)
  const rules = `${managerRules(folder)}\n`
  if ((await readText($, rulesPath)) !== rules) await $.fs.write(rulesPath, rules)
  const claudePath = join(folder, 'CLAUDE.md')
  const claude = await readText($, claudePath)
  if (claude === undefined) {
    await $.fs.write(claudePath, `# Manager\n\nThe dispatch mod's rules for this folder (kept up to date by the mod):\n\n${IMPORT_LINE}\n\nYour own rules go below.\n`)
    return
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

const needsPerson = (task: Task): boolean => /needs|wait|input/i.test(task.status)
const isDone = (task: Task): boolean => /^done/i.test(task.status)

type Look = { kind: 'needs' | 'blocked' | 'running' | 'done'; word: string; color: string }

/** How a task's row is drawn: its mark, its word and its color. */
function lookOf(task: Task): Look {
  if (needsPerson(task)) return { kind: 'needs', word: 'needs you', color: AMBER }
  if (/block|fail/i.test(task.status)) return { kind: 'blocked', word: 'blocked', color: RED }
  if (isDone(task)) return { kind: 'done', word: 'done', color: MUTED }

  return { kind: 'running', word: task.status === '' ? 'running' : task.status, color: GREEN }
}

/** The list's order: what needs the person first, what is done last. */
const RANK = { needs: 0, blocked: 1, running: 2, done: 3 } as const
const rankOf = (task: Task): number => RANK[lookOf(task).kind]

/** The task the detail shows: the one chosen, else the first that needs the person, else the first open one. */
function chosenOf(tasks: readonly Task[], chosen: string | undefined): Task | undefined {
  return (
    tasks.find(task => chosen !== undefined && task.id.toLowerCase() === chosen.toLowerCase()) ??
    tasks.find(needsPerson) ??
    tasks.find(task => !isDone(task)) ??
    tasks[0]
  )
}

async function readBoard($: EngineInterface, folder: string, chosen: string | undefined): Promise<Board> {
  const tasks = tasksOf((await readText($, join(folder, 'tasks.md'))) ?? '')
  const task = chosenOf(tasks, chosen)
  const text = task === undefined ? undefined : await readText($, join(folder, 'tasks', task.id, 'progress.md'))
  const repos: Record<string, string> = {}
  const lastCtx: Record<string, number> = {}
  const executors: Record<string, string> = {}
  for (const one of tasks) {
    const brief = (await readText($, join(folder, 'tasks', one.id, 'brief.md'))) ?? ''
    const repo = repoOf(brief)
    if (repo !== undefined) repos[one.id] = repo
    const executor = executorOf(brief)
    if (executor !== undefined) executors[one.id] = executor
    const kept = lastCtxOf((await readText($, join(folder, 'tasks', one.id, CTX_FILE))) ?? '')
    if (kept !== undefined) lastCtx[one.id] = kept
  }

  return { tasks, chosen: task?.id, detail: text === undefined ? undefined : progressOf(text), repos, lastCtx, executors }
}

/**
 * The repo a brief.md names on its "Repo / worktree:" line: the first full
 * path there (`E:\wt\x`, `/home/x`), words around it left out; none for a
 * placeholder (`<full path>`), "none", or no such line.
 */
export function repoOf(brief: string): string | undefined {
  const line = /^\s*[-*]?\s*Repo(?:\s*\/\s*worktree)?\s*:\s*(.+)$/im.exec(brief)
  if (line === null) return undefined
  const value = (line[1] ?? '').replace(/`/g, '')
  const path = /(?:[A-Za-z]:[\\/]|\/)[^\s()<>,;`]*/.exec(value)?.[0]?.replace(/[.\\/]+$/, '')

  return path === undefined || path === '' ? undefined : path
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

/** What a repo has for the git keys: files not committed, and commits not on the remote. */
type GitState = { changes: boolean; ahead: boolean }
/** How long a repo's git state is trusted before the pane reads it again, where nothing else changed. */
const GIT_FRESH_MS = 30_000

/**
 * Reads `git status --porcelain=v2 --branch`: one read-only call answers both.
 * `ahead`: the `# branch.ab +N` count; a branch with no upstream has commits
 * to push where it has any (its push would make it); a repo with no commit
 * yet has none.
 */
export function gitStateOf(porcelain: string): GitState {
  const lines = porcelain.split(/\r?\n/).filter(line => line !== '')
  const changes = lines.some(line => !line.startsWith('#'))
  const ab = lines.find(line => line.startsWith('# branch.ab '))
  const hasUpstream = lines.some(line => line.startsWith('# branch.upstream '))
  const isInitial = lines.some(line => line === '# branch.oid (initial)')
  const ahead = ab !== undefined ? Number(/\+(\d+)/.exec(ab)?.[1] ?? '0') > 0 : !hasUpstream && !isInitial

  return { changes, ahead }
}

/** A repo's git state, read-only; undefined where git could not read it. */
async function readGit($: EngineInterface, repo: string): Promise<GitState | undefined> {
  const ran = await $.process.run(['git', 'status', '--porcelain=v2', '--branch'], { cwd: repo }).catch(() => undefined)

  return ran === undefined || ran.exitCode !== 0 ? undefined : gitStateOf(ran.stdout)
}

/**
 * Reads the git state of the done tasks' repos (only theirs: the keys of any
 * other task are dim anyway), each at most every GIT_FRESH_MS unless `force`;
 * redraws where one changed. One pass at a time.
 */
async function checkGit($: EngineInterface, force: boolean): Promise<void> {
  if (here.isCheckingGit) return
  here.isCheckingGit = true
  try {
    const repos = new Set(here.board.tasks.filter(isDone).map(task => here.board.repos[task.id]).filter((repo): repo is string => repo !== undefined))
    let isChanged = false
    for (const repo of repos) {
      const known = here.git.get(repo)
      if (!force && known !== undefined && Date.now() - known.at < GIT_FRESH_MS) continue
      const state = await readGit($, repo)
      if (JSON.stringify(state) !== JSON.stringify(known?.state)) isChanged = true
      here.git.set(repo, { state, at: Date.now() })
    }
    if (isChanged) $.ui.invalidate('ui.render')
  } finally {
    here.isCheckingGit = false
  }
}

/** Reads the files again; redraws, and says so where a task newly waits for the person. */
async function refresh($: EngineInterface): Promise<void> {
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
  await checkContext($).catch(() => undefined)
  await checkGit($, isChanged)
}

/**
 * The file beside a task's progress.md that keeps its executor's context fill
 * as it last reported: `{ "ctx": 45, "at": "<ISO time>" }`. The only file the
 * pane writes in a task folder; it outlives the executor and a restart.
 */
const CTX_FILE = 'ctx.json'

/** The fill a ctx.json keeps, a whole percentage; undefined where none is readable. */
export function lastCtxOf(text: string): number | undefined {
  try {
    const kept = (JSON.parse(text) as { ctx?: unknown }).ctx

    return typeof kept === 'number' && Number.isFinite(kept) ? Math.max(0, Math.min(100, Math.round(kept))) : undefined
  } catch {
    return undefined
  }
}

/** The fill of `tokens` in the session's window, a whole percentage; undefined where the window is unknown. */
async function fillOf($: EngineInterface, tokens: number): Promise<number | undefined> {
  const window = (await $.session.usage().catch(() => undefined))?.context.window ?? 0

  return window > 0 ? Math.min(100, Math.round((tokens / window) * 100)) : undefined
}

/**
 * An executor's turn ended: it reported (DONE, NEEDS_INPUT, BLOCKED). Its
 * last measured fill is kept in its task's ctx.json, and its card shows that
 * kept number, not a live one, until the executor answers again.
 */
async function keepLastCtx($: EngineInterface, agentId: string): Promise<void> {
  if (here.folder === undefined) return
  const tokens = here.agentTokens.get(agentId)
  const agent = (await $.agent.list().catch(() => [])).find(one => one.id === agentId)
  if (tokens === undefined || agent === undefined || agent.type !== 'dispatch:executor') return
  const task = here.board.tasks.find(one => one.id.toLowerCase() === agent.name?.toLowerCase())
  const fill = await fillOf($, tokens)
  if (task === undefined || fill === undefined) return
  here.reported.add(agentId)
  if (here.board.lastCtx[task.id] !== fill) {
    await $.fs.write(join(here.folder, 'tasks', task.id, CTX_FILE), `${JSON.stringify({ ctx: fill, at: new Date().toISOString() })}\n`)
    here.board = { ...here.board, lastCtx: { ...here.board.lastCtx, [task.id]: fill } }
  }
  await checkContext($)
  $.ui.invalidate('ui.render')
}

/** The executor states that still hold a context worth showing: one at work, or about to be. */
const LIVE = new Set(['pending', 'running', 'waiting', 'idle'])

/** A response's context, in tokens: every input token it was answered over, cached or not. */
export const contextTokensOf = (usage: { input_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number }): number =>
  usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens

/**
 * The context fill of each task's executor: the agents of this session of
 * type dispatch:executor, live, and named as a task (the manager starts each
 * with name "<id>"), whose last model response this mod saw. The window is
 * the session's: an executor inherits the session's model.
 */
async function checkContext($: EngineInterface): Promise<void> {
  if (!here.isManager) return
  const agents = await $.agent.list().catch(() => [])
  const ctx: Record<string, number> = {}
  for (const task of here.board.tasks) {
    const agent = [...agents]
      .reverse()
      .find(one => one.type === 'dispatch:executor' && LIVE.has(one.status) && one.name?.toLowerCase() === task.id.toLowerCase())
    // One that reported and waits (idle) is not live: its card shows the kept number.
    const tokens = agent === undefined || here.reported.has(agent.id) ? undefined : here.agentTokens.get(agent.id)
    const fill = tokens === undefined ? undefined : await fillOf($, tokens)
    if (fill !== undefined) ctx[task.id] = fill
  }
  if (JSON.stringify(ctx) !== JSON.stringify(here.ctx)) {
    here.ctx = ctx
    $.ui.invalidate('ui.render')
  }
}

// ---- the manager ------------------------------------------------------------

function managerRules(folder: string): string {
  return [
    '# Dispatch: this session is the manager',
    `This session was started in the manager folder ${folder}. The person talks to you, the manager; executors do the work.`,
    '',
    '## What the manager does',
    `- Keeps ${join(folder, 'tasks.md')} up to date: one row per task (| Id | Status | Where | Waiting on | Updated |). Status is one of running, needs you, blocked, done. Only tasks this manager started and runs through its executors belong here: never list work decided or done elsewhere.`,
    '- Starts, resumes and stops executors; relays their questions to the person and the answers back.',
    '- Reports to the person when a task is done, when an executor needs them, or when something failed; nothing else unless asked.',
    "- Does not do task work itself. Small lookups to answer the person (a task's files, git status, git log) are fine.",
    '',
    '## At the start of a conversation',
    "Read tasks.md and each open task's progress.md. Tell the person in a few lines what is open and what waits for them.",
    '',
    '## A new task',
    '1. Choose a short id (the ticket key if there is one).',
    `2. Create ${join(folder, 'tasks', '<id>', 'brief.md')} from ${join(folder, 'tasks', '_template', 'brief.md')}: goal, repo and worktree (full path), branch, references, constraints, what is allowed (commit, push), done when. Show it to the person before starting if anything in it is a guess.`,
    `3. Create progress.md beside it from the template, and add the task's row to tasks.md (status running).`,
    '4. Start an executor: the Agent tool with subagent_type "dispatch:executor", name "<id>", in the background. Its prompt is the task folder\'s full path plus anything the person just said.',
    `5. Record the executor's agent id (the Agent tool's result gives it) in the task's brief.md, as the line "${EXECUTOR_LINE}<agentId>" under the Branch line. Where the line already names an id, the new one goes first and the old ones are kept after it: "${EXECUTOR_LINE}<new id> (earlier: <old ids>)".`,
    'An urgent task works the same way: a new folder, a new executor. The running executors keep going.',
    '',
    '## When an executor reports',
    'It returns STATUS: DONE, NEEDS_INPUT or BLOCKED.',
    '- NEEDS_INPUT: ask the person its questions, short and numbered. Send the answer to the same executor with SendMessage (to: "<id>"). Set the row to needs you while waiting, back to running after.',
    '- BLOCKED: tell the person what blocks it and what is needed.',
    "- DONE: check progress.md, tell the person the result in a few lines, set the row to done.",
    'Update the row (status, waiting on, updated) every time.',
    `If an executor is gone (after a restart), first resume it: SendMessage to the agent id on its brief.md's "${EXECUTOR_LINE}" line (the first id there). Only where that fails (no id, or the id is unknown) start a new one on the same folder (progress.md and the brief are enough to continue), and record its id as in step 5.`,
    '',
    '## Commit, push',
    'The person sends "Commit <id>" or "Push <id>" (the ✓ and ↑ keys on a done task\'s card fill them in). Send it to that task\'s executor with SendMessage (if it is gone: resume it by its recorded id, else start one on the folder, as above). The executor prepares and returns NEEDS_INPUT with a summary: relay it, short. Only when the person answers yes to that summary, tell the executor to go on. Never let a commit or a push happen without that yes.',
    '',
    "The person's own rules are in this folder's CLAUDE.md: put them into every brief's constraints.",
    '',
    'If you are an executor (dispatch:executor) and see this, it is not for you: follow your own instructions.',
  ].join('\n')
}

function executorPrompt(folder: string): string {
  return [
    `You are an executor. The manager gives you a task folder, ${join(folder, 'tasks', '<id>')}. You cannot talk to the person; the manager relays.`,
    '',
    '## Start (and every time you are resumed)',
    '1. Read brief.md and progress.md in the task folder.',
    "2. Read the references the brief names, and the newest note in the task's hand-off folder if there is one.",
    '3. Work in the repo or worktree the brief names, not in the manager folder.',
    '',
    '## While working',
    "- Keep going until the task is done; don't stop to report small steps.",
    '- After each meaningful step, update progress.md (Now / Done / Next / Questions). It is the record that lets a new executor continue if you are gone.',
    '- Follow the brief\'s constraints and its "Allowed" line exactly (commit, push).',
    '',
    '## Stop and report when',
    '- the task is done (check "Done when" first);',
    '- you need a decision from the person, or something only they can do (logins, deploy jobs, secrets, talking to people);',
    '- the next step is hard to undo or outward-facing (deploy, delete, push without permission, sending messages);',
    '- you are stuck after a fair try.',
    'Never guess a decision the person should make.',
    '',
    '## When the manager asks you to commit (“Commit <id>”) or push (“Push <id>”)',
    "1. Prepare only, in the repo and branch the brief names. Commit: `git status`, the files to commit, and a commit message; leave out files the rules say stay local, and name them. Push: the branch, the commits not yet on the remote, the remote's owner (from its URL), and the GitHub account the push will use, checked against the person's rules in the brief (which account belongs to which owner).",
    '2. Return NEEDS_INPUT with that summary and the question "Commit?" or "Push?". Commit or push nothing yet.',
    "3. Only after the person's yes (the manager relays it): do exactly what you showed, then return DONE with the commit or the branch pushed. That yes is the permission for this once, whatever the brief's Allowed line says. A commit is never followed by a push unless the person asks for that push too.",
    '4. If the account is not the one the rules name, or the owner matches no rule: stop and ask. Never switch accounts or change git or gh settings yourself.',
    '',
    '## Your report (your final message)',
    'STATUS: DONE | NEEDS_INPUT | BLOCKED',
    'Summary: 2-5 lines: what you did, what works, what is tested.',
    'Questions: only for NEEDS_INPUT or BLOCKED, numbered, each answerable in a line.',
    'Write the same questions under "## Questions" in progress.md before you return.',
    '',
    '## Rules',
    '- Never print secret values (keys, tokens, passwords) in output, files or reports; refer to them by name.',
    "- Don't test credentials you find.",
    '- Report faithfully: failed tests with their output; skipped steps are said.',
  ].join('\n')
}

/**
 * Opens the system's own folder window, starting at `from`, and answers the
 * folder chosen: '' where the person closed it, undefined where none could be
 * opened (no Windows, no macOS). It waits for the person, up to ten minutes.
 */
async function pickFolder($: EngineInterface, from: string): Promise<string | undefined> {
  const isWindows = from.includes('\\') || /^[a-zA-Z]:/.test(from)
  const argv = isWindows
    ? [
        'powershell.exe',
        '-NoProfile',
        '-STA',
        '-Command',
        [
          'Add-Type -AssemblyName System.Windows.Forms',
          '$f = New-Object System.Windows.Forms.FolderBrowserDialog',
          "$f.Description = 'Which folder should be your dispatch manager?'",
          '$f.ShowNewFolderButton = $true',
          `$f.SelectedPath = '${from.replace(/'/g, "''")}'`,
          // An owner kept on top, so the window opens over the terminal.
          '$o = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }',
          "if ($f.ShowDialog($o) -eq 'OK') { Write-Output $f.SelectedPath }",
        ].join('; '),
      ]
    : ['osascript', '-e', 'POSIX path of (choose folder with prompt "Which folder should be your dispatch manager?")']
  const ran = await $.process.run(argv, { timeoutMs: 600_000 }).catch(() => undefined)
  if (ran === undefined) return undefined
  // osascript ends with an error where the person cancels: that is a close, not a failure.
  if (ran.exitCode !== 0) return isWindows ? undefined : ''

  return ran.stdout.trim().replace(/[\\/]+$/, '')
}

/** Keeps `folder` as the manager, lays out its files, and settles this session. Answers what was written. */
async function assign($: EngineInterface, folder: string): Promise<string[] | undefined> {
  const file = await configFile($)
  if (file === undefined) return undefined
  await $.fs.write(file, `${JSON.stringify({ folder }, null, 2)}\n`)
  const written = await layOut($, folder)
  here.isChoosing = false
  here.note = ''
  await settle($, false)
  $.ui.invalidate('ui.render')

  return written
}

async function openPane($: EngineInterface): Promise<void> {
  await $.ui.open({ id: PANE, title: TITLE, columns: WIDTH }).catch(() => undefined)
}

/** Reads the kept folder; in the manager session, defines the executor and opens the pane. */
async function settle($: EngineInterface, isOpening: boolean): Promise<void> {
  here.folder = await folderOf($)
  here.root = await rootOf($)
  here.isManager = here.folder !== undefined && keyOf(here.root) === keyOf(here.folder)
  if (here.folder === undefined) {
    // Not assigned yet: the pane shows the choice, by itself until the person closes it once.
    here.isChoosing = true
    const isClosed = (await $.store.get(DISMISSED).catch(() => undefined)) === true
    if (isOpening && !isClosed) void openPane($)

    return
  }
  // A folder is assigned now (it may not have been at the last look): the pane shows the work, not the choice.
  here.isChoosing = false
  // The rules file follows this version of the mod; CLAUDE.md imports it.
  await keepRules($, here.folder).catch(() => undefined)
  // Any session can show the work; only the manager's defines the executor and opens the pane by itself.
  await refresh($)
  if (!here.isWatching) {
    here.isWatching = true
    try {
      $.clock.every(READ_EVERY_MS, () => void refresh($).catch(() => undefined))
    } catch {
      // no clock: the pane reads the files when /dispatch is run
    }
  }
  if (!here.isManager) return
  await $.agent
    .register({
      name: 'executor',
      description: `Works one task from the dispatch manager folder (${join(here.folder, 'tasks', '<id>')}) to the end and reports DONE, NEEDS_INPUT or BLOCKED. Give it the task folder's full path.`,
      prompt: executorPrompt(here.folder),
      model: 'inherit',
    })
    .catch(() => undefined)
  if (isOpening) void openPane($)
}

function listText(board: Board): string {
  if (board.tasks.length === 0) return 'No tasks yet.'

  return board.tasks.map(task => `- ${task.id}: ${task.status}${task.waiting !== '' && task.waiting !== '-' ? ` (waiting on ${task.waiting})` : ''}`).join('\n')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command
      .register({ name: 'dispatch', description: 'The manager folder: its tasks; setup [folder] chooses it, show <id> picks the task the pane details' })
      .catch(() => undefined)
    await settle($, true).catch(() => undefined)

    return started
  })

  on('command.run', { command: 'dispatch' }, async ($, e) => {
    const args = e.args.trim()
    const setup = /^setup\b\s*(.*)$/i.exec(args)
    if (setup !== null && (setup[1] ?? '').trim() === '') {
      // No folder named: the pane shows the choice.
      here.root = await rootOf($)
      here.isChoosing = true
      $.ui.invalidate('ui.render')
      await openPane($)

      return { text: 'Choose the manager folder in the DISPATCH pane.' }
    }
    if (setup !== null) {
      const folder = (setup[1] ?? '').trim().replace(/^"(.*)"$/, '$1')
      const written = await assign($, folder)
      if (written === undefined) return { text: 'dispatch: no home folder (USERPROFILE / HOME) to keep the setting in.' }
      if (here.isManager) await openPane($)

      return {
        text: [
          `Manager folder: ${folder}`,
          written.length > 0 ? `Created:\n${written.map(path => `- ${path}`).join('\n')}` : 'Its files were already there; nothing was overwritten.',
          here.isManager ? 'This session is the manager.' : `Start Claude in ${folder} to work as the manager.`,
        ].join('\n'),
      }
    }
    if (here.folder === undefined) await settle($, false)
    if (here.folder === undefined) {
      await openPane($)

      return { text: 'No manager folder yet: choose one in the DISPATCH pane.' }
    }
    const show = /^show\s+(.+)$/i.exec(args)
    if (show !== null) here.chosen = (show[1] ?? '').trim()
    here.board = await readBoard($, here.folder, here.chosen)
    // /dispatch reads git and the executors' context again too.
    await checkContext($).catch(() => undefined)
    await checkGit($, true).catch(() => undefined)
    // The task named opens its card; a name that matches no task opens none.
    if (show !== null && here.board.chosen?.toLowerCase() === here.chosen?.toLowerCase()) here.expanded = here.board.chosen
    $.ui.invalidate('ui.render')
    if (!here.isManager) return { text: `Manager folder: ${here.folder}\n${listText(here.board)}\nStart Claude there to work as the manager.` }
    await $.ui.open({ id: PANE, title: TITLE, columns: WIDTH }).catch(() => undefined)

    return { text: show !== null ? `The pane shows ${here.board.chosen ?? show[1] ?? ''}.` : listText(here.board) }
  })

  // Observe only: a subagent's model response says how full its context is. The stream and its result pass unchanged.
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    if (here.isManager && e.agentId !== undefined && result?.usage) {
      here.agentTokens.set(e.agentId, contextTokensOf(result.usage))
      // It answers again (resumed): its number is live once more.
      here.reported.delete(e.agentId)
    }

    return result
  })

  // Observe only: a subagent's turn ended (an executor reported); its last fill is kept in its task folder.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (here.isManager && e.agentId !== undefined) await keepLastCtx($, e.agentId).catch(() => undefined)

    return done
  })

  // Closed by the person while nothing is assigned: it opens by itself no more (/dispatch opens it).
  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person' && here.folder === undefined) await $.store.set(DISMISSED, true).catch(() => undefined)
    // Closed while moving an assigned manager: the folder stays, and the pane shows the tasks again.
    if (e.id === PANE && here.folder !== undefined) here.isChoosing = false

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const room = Math.max(24, (e.props as { bodyColumns?: number }).bodyColumns ?? WIDTH)
    /** A colored chip: dark ink on the color, a space each side. */
    const chip = (text: string, color: string) => (
      <Text backgroundColor={color} color={INK} weight="bold">
        {` ${text} `}
      </Text>
    )
    /**
     * A key, as the dashboard draws its HAND-OFF tab: a dim round frame, the
     * label bold in its tint on a fill of its own. The whole label is the press.
     */
    const keyButton = (key: string, name: string, label: string, tint: string, press: () => void) => (
      <Box flexDirection="column">
        <Text dimColor>{`╭${'─'.repeat(label.length)}╮`}</Text>
        <Box flexDirection="row">
          <Text dimColor>│</Text>
          <Button key={key} plain label={name} onPress={press}>
            <Text color={tint} backgroundColor={KEY_FILL} weight="bold">
              {label}
            </Text>
          </Button>
          <Text dimColor>│</Text>
        </Box>
        <Text dimColor>{`╰${'─'.repeat(label.length)}╯`}</Text>
      </Box>
    )
    /** A label chip and its text, the text wrapping under itself. */
    const line = (label: string, text: string, color: string, ink?: string) => (
      <Box flexDirection="row" marginTop={1}>
        <Box width={LABEL_CELLS} flexShrink={0}>
          {label === '' ? <Text> </Text> : chip(label, color)}
        </Box>
        <Box flexGrow={1} flexShrink={1} paddingLeft={1}>
          <Text color={ink} wrap="wrap">
            {text}
          </Text>
        </Box>
      </Box>
    )

    /** The work: tiles, the strip, the tasks, the one chosen. */
    const workView = (width = room) => {
      const { chosen, detail } = here.board
      const tasks = [...here.board.tasks].sort((a, b) => rankOf(a) - rankOf(b))
      const count = (kind: Look['kind']): number => tasks.filter(one => lookOf(one).kind === kind).length
      const tiles = [
        { n: count('needs'), word: 'need you', color: AMBER },
        { n: count('running') + count('blocked'), word: 'working', color: GREEN },
        { n: count('done'), word: 'done', color: MUTED },
      ]
      const tileCells = Math.floor((width - 2) / 3)
      // One cell of the strip per share of the tasks, in their order.
      const stripCells = width
      const strip = tasks.length === 0 ? [] : tasks.map(one => ({ color: lookOf(one).color, cells: 0 }))
      strip.forEach((piece, at) => {
        piece.cells = Math.floor(((at + 1) * stripCells) / tasks.length) - Math.floor((at * stripCells) / tasks.length)
      })
      /** The status light in front of a task's name: '● ', in its status color. */
      const lightCells = 2
      /** The chevron at a card's right end: ' ▾ ' closed, ' ▴ ' open. */
      const chevronCells = 3
      /** Inside a card's frame: the border and one cell of padding each side. */
      const innerCells = width - 4
      /** Each git key after the chevron (' ✓ ' commit, ' ↑ ' push), kept on every card so the names line up. */
      const keyCells = 3
      /**
       * The executor's context fill before the chevron (' ctx 45%'), blank where
       * unknown: kept on every card so the cards stay one size. Live: grey. Kept
       * from its last report (no live executor, or one that reported and waits): dim.
       */
      const ctxCells = 9
      const idCells = Math.max(8, innerCells - lightCells - ctxCells - chevronCells - 2 * keyCells)
      const ctxText = (id: string) => {
        const live = here.ctx[id]
        const kept = here.board.lastCtx[id]
        const fill = live ?? kept

        return <Text color={live !== undefined ? MUTED : TRACK}>{(fill === undefined ? '' : `ctx ${fill}%`).padStart(ctxCells)}</Text>
      }
      // The open card's detail is the board's, when the board read that task's progress.md.
      const openId = here.expanded !== undefined && here.expanded === chosen ? chosen : undefined

      return (
        <Box flexDirection="column">
          <Box flexDirection="row" columnGap={1}>
            {tiles.map(tile => (
              <Box key={`tile-${tile.word}`} borderStyle="round" borderColor={tile.n > 0 ? tile.color : TRACK} width={tileCells} flexDirection="column" alignItems="center">
                <Text color={tile.n > 0 ? tile.color : MUTED} weight="bold">
                  {String(tile.n)}
                </Text>
                <Text color={MUTED}>{tile.word}</Text>
              </Box>
            ))}
          </Box>
          {strip.length > 0 && (
            <Text>
              {strip.map(piece => (
                <Text color={piece.color}>{'▀'.repeat(piece.cells)}</Text>
              ))}
            </Text>
          )}
          {tasks.length === 0 && (
            <Box marginTop={1}>
              <Text color={MUTED} wrap="wrap">
                No tasks yet. Press NEW TASK, or tell the manager below what you need.
              </Text>
            </Box>
          )}
          <Box flexDirection="column" marginTop={1}>
            {tasks.map(one => {
              const look = lookOf(one)
              const isOpen = one.id === openId
              // The card's chevron: opens this card (and closes any other), or closes it.
              const toggle = (): void => {
                if (here.expanded === one.id) {
                  here.expanded = undefined
                  $.ui.invalidate('ui.render')
                  return
                }
                here.expanded = one.id
                here.chosen = one.id
                $.ui.invalidate('ui.render')
                void refresh($).catch(() => undefined)
              }
              const repo = here.board.repos[one.id]
              const state = repo === undefined ? undefined : here.git.get(repo)?.state
              /**
               * A git key. No repo: a blank of its size. Dim, no press: the
               * task is not done, or git (as last read) has nothing for it:
               * ✓ no files to commit, ↑ no commits to push, or git unread.
               * Pressed: git is read again first; nothing to do after all, a
               * toast; else the request waits in the prompt for the person.
               */
              const gitKey = (kind: 'commit' | 'push') => {
                const glyph = kind === 'commit' ? COMMIT_GLYPH : PUSH_GLYPH
                if (repo === undefined) return <Text>{' '.repeat(keyCells)}</Text>
                const hasWork = kind === 'commit' ? state?.changes === true : state?.ahead === true
                if (!isDone(one) || !hasWork) return <Text color={TRACK}>{` ${glyph} `}</Text>
                const name = `${kind}-${one.id}`
                const isChecking = here.checking.has(name)
                const press = (): void => {
                  if (here.checking.has(name)) return
                  here.checking.add(name)
                  $.ui.invalidate('ui.render')
                  void (async () => {
                    const fresh = await readGit($, repo).catch(() => undefined)
                    here.git.set(repo, { state: fresh, at: Date.now() })
                    here.checking.delete(name)
                    $.ui.invalidate('ui.render')
                    const has = fresh === undefined ? undefined : kind === 'commit' ? fresh.changes : fresh.ahead
                    if (has === undefined) $.ui.toast(`${one.id}: git could not read ${repo}`)
                    if (has === false) $.ui.toast(`${one.id}: nothing to ${kind}`)
                    if (has === true) await $.prompt.fill({ text: kind === 'commit' ? commitText(one.id) : pushText(one.id) }).catch(() => undefined)
                  })()
                }

                return (
                  <Button key={name} plain label={kind === 'commit' ? commitText(one.id) : pushText(one.id)} onPress={press}>
                    <Text color={isChecking ? MUTED : CALM} weight="bold">
                      {isChecking ? ' … ' : ` ${glyph} `}
                    </Text>
                  </Button>
                )
              }

              return (
                // Every card is framed in its status color, open or closed; closed, it is the same three rows as every other.
                <Box key={`card-${one.id}`} borderStyle="round" borderColor={look.color} flexDirection="column" paddingX={1}>
                  <Box flexDirection="row">
                    <Button key={`task-${one.id}`} plain label={`${isOpen ? 'Close' : 'Open'} ${one.id} (${look.word})`} onPress={toggle}>
                      <Text color={look.color}>{'● '}</Text>
                      <Text color={look.kind === 'done' ? MUTED : undefined} weight="bold">
                        {fit(one.id, idCells).padEnd(idCells)}
                      </Text>
                      {ctxText(one.id)}
                      <Text color={isOpen ? look.color : MUTED} weight="bold">
                        {isOpen ? ' ▴ ' : ' ▾ '}
                      </Text>
                    </Button>
                    {gitKey('commit')}
                    {gitKey('push')}
                  </Box>
                  {isOpen && one.where !== '' && one.where !== '-' && (
                    <Text color={MUTED} wrap="truncate-middle">
                      {one.where}
                    </Text>
                  )}
                  {isOpen && one.updated !== '' && <Text color={MUTED}>{`updated ${one.updated}`}</Text>}
                  {/* The executor's agent id, whole (to resume it by), as the brief records it. */}
                  {isOpen && here.board.executors[one.id] !== undefined && (
                    <Text color={MUTED} wrap="wrap">
                      {`agent ${here.board.executors[one.id] ?? ''}`}
                    </Text>
                  )}
                  {isOpen && detail === undefined && (
                    <Box marginTop={1}>
                      <Text color={MUTED}>No progress.md yet.</Text>
                    </Box>
                  )}
                  {isOpen && detail !== undefined && detail.now !== '' && line('NOW', detail.now, CALM)}
                  {isOpen && detail !== undefined && detail.next[0] !== undefined && line('NEXT', detail.next[0], TRACK, MUTED)}
                  {isOpen && detail?.questions.map((question, at) => line(at === 0 ? 'ASK' : '', `${at + 1}. ${question}`, AMBER, AMBER))}
                </Box>
              )
            })}
          </Box>
        </Box>
      )
    }
    /**
     * The work under something else (the choice, "Manager assigned"): a frame
     * of its own with a TASKS chip, so it reads as its own area.
     */
    const taskArea = () => {
      const open = here.board.tasks.filter(one => !isDone(one)).length
      const waiting = here.board.tasks.filter(needsPerson).length

      return (
        <Box borderStyle="double" borderColor={CALM} flexDirection="column" paddingX={1} marginTop={1}>
          <Box flexDirection="row" justifyContent="space-between">
            {chip('TASKS', CALM)}
            <Text color={waiting > 0 ? AMBER : MUTED} weight={waiting > 0 ? 'bold' : undefined}>
              {waiting > 0 ? `${waiting} waiting for you` : `${open} open`}
            </Text>
          </Box>
          <Box marginTop={1}>{workView(room - 4)}</Box>
        </Box>
      )
    }

    // ---- not assigned yet, or choosing again --------------------------------
    if (here.isChoosing || here.folder === undefined) {
      const isNew = here.folder === undefined
      const tone = isNew ? AMBER : CALM
      const useHere = (): void => {
        if (here.isPicking || here.root === '') return
        void assign($, here.root).catch(() => undefined)
      }
      const browse = (): void => {
        if (here.isPicking) return
        here.isPicking = true
        here.note = ''
        $.ui.invalidate('ui.render')
        void (async () => {
          const folder = await pickFolder($, here.folder ?? here.root).catch(() => undefined)
          here.isPicking = false
          if (folder === undefined) here.note = 'No folder window here: run /dispatch setup <folder>.'
          if (folder !== undefined && folder !== '') await assign($, folder).catch(() => undefined)
          $.ui.invalidate('ui.render')
        })()
      }

      return (
        <Box flexDirection="column">
          <Box borderStyle="round" borderColor={tone} flexDirection="column" paddingX={1}>
            <Box flexDirection="row" justifyContent="space-between">
              {chip(isNew ? 'Not assigned' : 'Move the manager', tone)}
              <Text color={tone}>{isNew ? '◌' : '◉'}</Text>
            </Box>
            {!isNew && (
              <Box marginTop={1}>
                <Text color={MUTED} wrap="truncate-middle">
                  {`now ${here.folder ?? ''}`}
                </Text>
              </Box>
            )}
            <Box marginTop={1}>
              <Text wrap="wrap">Choose the folder that will be your manager. A Claude started there hands each task to an executor and keeps track of it.</Text>
            </Box>
            <Box marginTop={1} flexDirection="column">
              <Text color={MUTED}>{'  you ──▶ manager ──▶ executors'}</Text>
            </Box>
          </Box>
          <Box flexDirection="row" columnGap={1} marginTop={1}>
            {keyButton('use-here', 'Use this folder', USE_THIS, CALM, useHere)}
            {keyButton('browse', 'Choose a folder', here.isPicking ? CHOOSING : CHOOSE, here.isPicking ? MUTED : GREEN, browse)}
          </Box>
          {/* Under the keys, every line starts where the keys' labels do: one cell in. */}
          <Box flexDirection="column" paddingLeft={1}>
            {here.isPicking ? (
              <Text color={MUTED}>Pick one in the folder window.</Text>
            ) : (
              <Box flexDirection="row">
                <Box flexShrink={0}>
                  <Text color={MUTED}>{'This folder  '}</Text>
                </Box>
                <Box flexGrow={1} flexShrink={1}>
                  <Text wrap="wrap">{here.root || '(unknown)'}</Text>
                </Box>
              </Box>
            )}
            {here.note !== '' && (
              <Box marginTop={1}>
                <Text color={AMBER} wrap="wrap">
                  {here.note}
                </Text>
              </Box>
            )}
            <Box marginTop={1}>
              <Text color={MUTED} wrap="wrap">
                {isNew ? 'Not now? Close this pane; /dispatch brings it back.' : 'Close this pane to keep the folder as it is.'}
              </Text>
            </Box>
          </Box>
          {!isNew && taskArea()}
        </Box>
      )
    }

    // ---- assigned, but this session is not the manager ---------------------
    if (!here.isManager) {
      return (
        <Box flexDirection="column">
          <Box borderStyle="round" borderColor={GREEN} flexDirection="column" paddingX={1}>
            <Box flexDirection="row" justifyContent="space-between">
              {chip('Manager assigned', GREEN)}
              <Text color={GREEN}>◉</Text>
            </Box>
            <Box marginTop={1}>
              <Text weight="bold" wrap="truncate-middle">
                {here.folder}
              </Text>
            </Box>
            <Box marginTop={1}>
              <Text color={MUTED} wrap="wrap">
                Start Claude in that folder to talk to the manager. /dispatch setup moves it.
              </Text>
            </Box>
          </Box>
          {taskArea()}
        </Box>
      )
    }

    // The manager's own keys: a new task (the prompt is filled for the person to finish), and the setup.
    const newTask = (): void => {
      void $.prompt.fill({ text: NEW_TASK_TEXT }).catch(() => undefined)
    }
    const setup = (): void => {
      here.isChoosing = true
      $.ui.invalidate('ui.render')
    }

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" columnGap={1}>
          {keyButton('new-task', 'New task', NEW_TASK, GREEN, newTask)}
          {keyButton('setup', 'Manager folder', SETUP, CALM, setup)}
        </Box>
        <Box marginTop={1}>{workView()}</Box>
      </Box>
    )
  })
}

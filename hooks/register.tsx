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
import type { TaskMarks } from '../types'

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
const HANDOFF_YES = ' YES '
const HANDOFF_NO = ' NOT NOW '
/** The HAND-OFF box's key in an open card: change the repo's settings, or set them up where there are none. */
const HANDOFF_CHANGE = ' ≡ CHANGE '
const HANDOFF_SET_UP = ' ≡ SET UP '
/** The id of the hand-off mod's setup popup (its pane), as that mod opens it. */
const HANDOFF_SETUP_PANE = 'hand-off-setup'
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
/**
 * The hand-off key on a task card, first of its keys (🤝 ✓ ↑), where the hand-off mod is
 * installed and the person said yes to it: the task's executor writes a
 * hand-off note in its task folder and stops; the next executor goes on from
 * it. Two cells wide (an emoji): its slot is ' 🤝 ', four cells.
 */
const HANDOFF_GLYPH = '🤝'
/** What a task's name puts in front of the prompt, in the manager: the message after it is for that task. */
const taskPrefix = (id: string): string => `[${id}] `
/** A task prefix already in front of the draft (`[x] `), replaced where the person picks another task. */
const PREFIX = /^\[[^\]\s]+\]\s*/
const handoffText = (id: string): string => `Hand off ${id}`
/** The $.store key of the person's answer to "Use hand-off from DISPATCH?": 'on' or 'off'; unset, the pane asks. */
const HANDOFF_CHOICE = 'handoff'
/** The $.store key of the model executors run on (`/dispatch model <name>`); unset: DEFAULT_MODEL. */
const MODEL_CHOICE = 'model'
/** What `/dispatch model` takes: the Agent tool's aliases, or `inherit` (the manager's own model). */
export const EXECUTOR_MODELS = ['opus', 'sonnet', 'haiku', 'fable', 'inherit'] as const
export type ExecutorModel = (typeof EXECUTOR_MODELS)[number]
export const DEFAULT_MODEL: ExecutorModel = 'opus'
const isExecutorModel = (word: unknown): word is ExecutorModel => typeof word === 'string' && (EXECUTOR_MODELS as readonly string[]).includes(word)
const MAX_TASKS = 30

/** One row of tasks.md: | Id | Status | Where | Waiting on | Updated |. */
type Task = { id: string; status: string; where: string; waiting: string; updated: string }
/** What a task's progress.md says now. */
type Progress = { now: string; next: string[]; questions: string[] }
/**
 * `repos`: each task's repo, as its brief.md names it; a task without one has no git keys.
 * `lastCtx`: each task's executor's context fill when it last reported, as its ctx.json keeps it.
 * `executors`: each task's executor's agent id, the first on its brief.md's "- Executor:" line.
 * `agentIds`: every agent id that line names (the first and the earlier ones), for the transcript marks.
 */
type Board = {
  tasks: Task[]
  chosen?: string
  detail?: Progress
  repos: Record<string, string>
  lastCtx: Record<string, number>
  executors: Record<string, string>
  agentIds: Record<string, string[]>
}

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
  board: { tasks: [], repos: {}, lastCtx: {}, executors: {}, agentIds: {} } as Board,
  /** The marks last kept in $.state for a transcript mod, as JSON text; '' before the first. */
  marks: '',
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
  /** The model each subagent's last model request named (turn.step's `model`), by agent id. */
  agentModels: new Map<string, string>(),
  /** The model the main loop's last request named, in the same spelling: its window is the session's. */
  mainModel: undefined as string | undefined,
  /** The model executors are registered with and the manager is told to pass (kept in $.store). */
  model: DEFAULT_MODEL as ExecutorModel,
  /** Each task's executor's context fill, a whole percentage: only for a live executor whose fill is known. */
  ctx: {} as Record<string, number>,
  /** The tasks with a live executor (pending, running, waiting or idle), by task id. */
  live: new Set<string>(),
  /** The executors that reported (their turn ended) and have not answered since: their number is the kept one, not live. */
  reported: new Set<string>(),
  needs: new Set<string>(),
  /** The hand-off mod is installed: its /handoff is listed. */
  hasHandoff: false,
  /** The person's answer to "Use hand-off from DISPATCH?" (kept in $.store); undefined: not asked yet. */
  handoffChoice: undefined as 'on' | 'off' | undefined,
  /** The setup key's watch on one repo's hand-off settings, while the popup may be open. */
  setupWatch: undefined as { id: string; repo: string; before: string; until: number } | undefined,
  /** The hand-off mod's places file as last read (only while hand-off is on), for the open card's HAND-OFF box. */
  places: '{}',
  /** The executors already told to hand off at this crossing of their repo's auto fill. */
  autoSaid: new Set<string>(),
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
  const rules = `${managerRules(folder, here.model)}\n`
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

// ---- the marks a transcript mod draws ----------------------------------------

/** The edge colours a task can get: none of them a status light's. */
const EDGE_COLOURS = ['#7aa2f7', '#bb9af7', '#2ac3de', '#f7768e', '#73daca', '#e6a0c4'] as const
/** Where the marks are kept for a mod that draws the transcript (app-look): only this mod writes them. */
const MARKS = { plugin: 'dispatch', key: 'marks' } as const
const STATUS_WORD = { needs: 'needs you', blocked: 'blocked', running: 'running', done: 'done' } as const

/** A task's edge colour: from its id alone, so it never changes. */
export function edgeColourOf(id: string): string {
  let hash = 2166136261
  for (const char of id.toLowerCase()) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0

  return EDGE_COLOURS[hash % EDGE_COLOURS.length] ?? EDGE_COLOURS[0]
}

/**
 * The marks for the manager's conversation: each task's edge colour and its
 * status light now, and which task each executor (by agent id) works on.
 */
export function marksOf(board: Board, live: readonly { id: string; name?: string; type: string }[]): TaskMarks {
  const tasks: TaskMarks['tasks'] = {}
  const agents: TaskMarks['agents'] = {}
  for (const task of board.tasks) {
    const key = task.id.toLowerCase()
    const look = lookOf(task)
    tasks[key] = { id: task.id, colour: edgeColourOf(task.id), light: look.color, status: STATUS_WORD[look.kind] }
    for (const agentId of board.agentIds[task.id] ?? []) agents[agentId] = key
  }
  for (const one of live) {
    const key = one.name?.toLowerCase()
    if (one.type === 'dispatch:executor' && key !== undefined && key in tasks) agents[one.id] = key
  }

  return { tasks, agents }
}

/** Keeps the marks where a transcript mod reads them, in the manager session only, and only when they changed. */
async function publishMarks($: EngineInterface): Promise<void> {
  if (!here.isManager) return
  const agents = await $.agent.list().catch(() => [])
  const marks = marksOf(here.board, agents)
  const text = JSON.stringify(marks)
  if (text === here.marks) return
  const { isSet } = await $.state.set(MARKS, marks)
  if (isSet) here.marks = text
}

// ---- reference numbers ---------------------------------------------------------
//
// In the manager session, each message of the person's and each message the
// manager sends an executor gets the next number. The mod counts (in $.store,
// so the count outlives sessions), the model only reads: a hidden context line
// beside the person's message, and one with the result of each message to an
// executor (which starts with "[#<n>] " the manager wrote). The number comes
// back on the executor's own STATUS line: in this build no hook attaches text
// beside a hand-back or a task notification (they reach the model as queued
// deliveries, without a prompt.submit whose context is attached). Each number
// gets a line in the manager folder's refs.md, and each report a "from" line
// when the executor's turn ends.

/** The $.store keys: the last number given, and the last number sent to each task (by its id in lower case). */
const REF_COUNTER = 'ref-counter'
const REF_SENT = 'ref-sent'
const REFS_FILE = 'refs.md'
const REFS_HEAD = '# Reference numbers\n\nOne line per number, written by the dispatch mod: number, date and time, who, first words.\n\n'
/** A number already in front of a message to an executor. */
const SENT_REF = /^\[#\d+\]\s*/
const REF_WORDS = 40

// One at a time: the count and the file are read, then written.
let refTurn: Promise<unknown> = Promise.resolve()
function inRefTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = refTurn.then(work)
  refTurn = run.catch(() => undefined)

  return run
}

const two = (value: number): string => String(value).padStart(2, '0')
/** "2026-01-31 09:05", local time. */
export function stampOf(at: Date): string {
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`
}

/** One line of refs.md: "- #41 · 2026-01-31 09:05 · person · first words". */
export function refLineOf(number: number, at: Date, who: string, text: string): string {
  const words = text.replace(SENT_REF, '').replace(/\s+/g, ' ').trim()

  return `- #${number} · ${stampOf(at)} · ${who} · ${words.length > REF_WORDS ? `${words.slice(0, REF_WORDS)}…` : words}`
}

async function writeRefLine($: EngineInterface, line: string): Promise<void> {
  if (here.folder === undefined) return
  const path = join(here.folder, REFS_FILE)
  const before = (await readText($, path)) ?? REFS_HEAD
  await $.fs.write(path, `${before}${before.endsWith('\n') ? '' : '\n'}${line}\n`)
}

/** Gives the next number, and writes its line (`who`, the message's first words). */
function nextRef($: EngineInterface, who: string, text: string): Promise<number> {
  return inRefTurn(async () => {
    const last = Number(await $.store.get(REF_COUNTER).catch(() => 0))
    const number = (Number.isFinite(last) && last > 0 ? Math.floor(last) : 0) + 1
    await $.store.set(REF_COUNTER, number)
    await writeRefLine($, refLineOf(number, new Date(), who, text)).catch(() => undefined)

    return number
  })
}

async function sentRefs($: EngineInterface): Promise<Record<string, number>> {
  const value = await $.store.get(REF_SENT).catch(() => undefined)

  return typeof value === 'object' && value !== null ? (value as Record<string, number>) : {}
}

/** Keeps the number last sent to a task, for its report. */
function keepSent($: EngineInterface, task: string, number: number): Promise<void> {
  return inRefTurn(async () => {
    await $.store.set(REF_SENT, { ...(await sentRefs($)), [task.toLowerCase()]: number })
  })
}

/** The number the manager wrote in front of a message to an executor. */
const SENT_REF_NUMBER = /^\s*\[#(\d+)\]/
/** The $.store key: executors' agent ids to their tasks, as the Agent results gave them. */
const REF_AGENTS = 'ref-agents'

/** The highest number given or seen so far. */
async function countOf($: EngineInterface): Promise<number> {
  const last = Number(await $.store.get(REF_COUNTER).catch(() => 0))

  return Number.isFinite(last) && last > 0 ? Math.floor(last) : 0
}

/** A number the manager used: the count goes up to it (never down), and it gets its line. */
function seeRef($: EngineInterface, number: number, who: string, text: string): Promise<void> {
  return inRefTurn(async () => {
    if (number > (await countOf($))) await $.store.set(REF_COUNTER, number)
    await writeRefLine($, refLineOf(number, new Date(), who, text)).catch(() => undefined)
  })
}

/** What the manager reads about the numbers for its messages to executors. */
export function sendNote(first: number, isTurn: boolean): string {
  return isTurn
    ? `A message you send an executor (the Agent prompt, or SendMessage's message) starts with "[#<n>] ", written by you: #${first} for the first in this turn, then one more for each next one; after each, the mod names the next number.`
    : `The next message you send an executor starts with "[#${first}] ", then one more for each next one.`
}

/** The number on a report's STATUS line ("STATUS: DONE #12"), if it carries one. */
export function reportNumberOf(answer: string): number | undefined {
  const number = /^\s*STATUS:\s*[A-Z_]+[^\n]*?#(\d+)/m.exec(answer)?.[1]

  return number === undefined ? undefined : Number(number)
}

async function keepAgent($: EngineInterface, agentId: string, task: string): Promise<void> {
  await inRefTurn(async () => {
    const value = await $.store.get(REF_AGENTS).catch(() => undefined)
    const known = typeof value === 'object' && value !== null ? (value as Record<string, string>) : {}
    await $.store.set(REF_AGENTS, { ...known, [agentId]: task })
  })
}

/** The task an agent id works on: as an Agent result named it, else as the briefs and live executors say. */
async function agentTaskOf($: EngineInterface, agentId: string, live: readonly { id: string; name?: string; type: string }[]): Promise<string | undefined> {
  const value = await $.store.get(REF_AGENTS).catch(() => undefined)
  const kept = typeof value === 'object' && value !== null ? (value as Record<string, string>)[agentId] : undefined
  if (kept !== undefined) return kept
  const marks = marksOf(here.board, live)
  const key = marks.agents[agentId]

  return key === undefined ? undefined : marks.tasks[key]?.id
}

/**
 * The task an executor works on: by its name where it has one (the Agent
 * call's `name`, "<id>"), else by its agent id: the id kept from the Agent
 * result that started it, then the briefs' "- Executor:" lines. An executor
 * started with no name (an Agent tool that takes none) is found this way.
 */
async function taskOfAgent($: EngineInterface, agent: { id: string; name?: string }, live: readonly { id: string; name?: string; type: string }[]): Promise<Board['tasks'][number] | undefined> {
  const same = (id: string | undefined) => here.board.tasks.find(task => id !== undefined && task.id.toLowerCase() === id.trim().toLowerCase())
  const byName = same(agent.name)
  if (byName !== undefined) return byName

  return same(await agentTaskOf($, agent.id, live).catch(() => undefined))
}

/** The task an executor message goes to: an Agent call starting an executor, or a SendMessage to a task's name or an executor's agent id. */
export function refTaskOf(board: Board, live: readonly { id: string; name?: string; type: string }[], call: Record<string, unknown>): string | undefined {
  const byName = (name: unknown): string | undefined => (typeof name === 'string' ? board.tasks.find(task => task.id.toLowerCase() === name.trim().toLowerCase())?.id : undefined)
  if (call.tool === 'Agent') {
    if (call.subagent_type !== 'dispatch:executor') return undefined
    const folder = typeof call.prompt === 'string' ? /tasks[\\/]+([^\\/\s"'`]+)/.exec(call.prompt)?.[1] : undefined

    return byName(call.name) ?? byName(folder) ?? (typeof call.name === 'string' && call.name.trim() !== '' ? call.name.trim() : undefined)
  }
  if (call.tool !== 'SendMessage' || typeof call.to !== 'string') return undefined
  const to = call.to.trim()
  const marks = marksOf(board, live)
  const byAgent = marks.agents[to]

  return byName(to) ?? (byAgent === undefined ? undefined : marks.tasks[byAgent]?.id)
}

/** An executor's turn ended with a report: refs.md gets "from <task>" with the number on its STATUS line, else the number last sent to the task. */
async function noteReport($: EngineInterface, agentId: string, answer: string): Promise<void> {
  const live = await $.agent.list().catch(() => [])
  const status = /^\s*STATUS:\s*([A-Z_]+)/m.exec(answer)?.[1]
  const task = status === undefined ? undefined : await agentTaskOf($, agentId, live)
  if (task === undefined) return
  const number = reportNumberOf(answer) ?? (await sentRefs($))[task.toLowerCase()]
  if (number === undefined) return
  await inRefTurn(() => writeRefLine($, refLineOf(number, new Date(), `from ${task}`, `report ${status}`)))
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
  const agentIds: Record<string, string[]> = {}
  for (const one of tasks) {
    const brief = (await readText($, join(folder, 'tasks', one.id, 'brief.md'))) ?? ''
    const repo = repoOf(brief)
    if (repo !== undefined) repos[one.id] = repo
    const executor = executorOf(brief)
    if (executor !== undefined) executors[one.id] = executor
    const ids = executorIdsOf(brief)
    if (ids.length > 0) agentIds[one.id] = ids
    const kept = lastCtxOf((await readText($, join(folder, 'tasks', one.id, CTX_FILE))) ?? '')
    if (kept !== undefined) lastCtx[one.id] = kept
  }

  return { tasks, chosen: task?.id, detail: text === undefined ? undefined : progressOf(text), repos, lastCtx, executors, agentIds }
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

/** Looks whether the hand-off mod is there (as the dashboard mod does: its /handoff is listed); redraws where that changed. */
async function findHandoff($: EngineInterface): Promise<void> {
  const commands = await $.command.list().catch(() => [])
  const has = commands.some(one => one.name === 'handoff' || one.name.endsWith(':handoff'))
  if (has === here.hasHandoff) return
  here.hasHandoff = has
  $.ui.invalidate('ui.render')
}

/** Keeps the person's answer about hand-off, and redraws. */
async function chooseHandoff($: EngineInterface, choice: 'on' | 'off'): Promise<void> {
  here.handoffChoice = choice
  $.ui.invalidate('ui.render')
  await $.store.set(HANDOFF_CHOICE, choice).catch(() => undefined)
}

/** The 🤝 key shows: the hand-off mod is there and the person said yes to it. */
const isHandoffOn = (): boolean => here.isManager && here.hasHandoff && here.handoffChoice === 'on'

/**
 * Whether the hand-off mod has settings for `repo`: an entry of
 * ~/.claude/hand-off-places.json whose key is that folder (as the hand-off mod
 * keys it: lower case, no trailing slash; matched by keyOf, so ignoring case,
 * slash direction and a trailing slash, as the executor rule says), naming a
 * notes folder. Read only.
 */
export function hasHandoffSettings(places: string, repo: string): boolean {
  try {
    const kept = JSON.parse(places) as Record<string, unknown>
    const entry = Object.entries(kept).find(([key]) => keyOf(key) === keyOf(repo))?.[1]
    if (typeof entry === 'string') return entry !== ''
    const folder = entry !== null && typeof entry === 'object' ? (entry as { folder?: unknown }).folder : undefined

    return typeof folder === 'string' && folder !== ''
  } catch {
    return false
  }
}

/** The raw entry `repo` has in the places file ('' where none): what the setup key compares before and after. */
export function placesEntryOf(places: string, repo: string): string {
  try {
    const kept = JSON.parse(places) as Record<string, unknown>
    const entry = Object.entries(kept).find(([key]) => keyOf(key) === keyOf(repo))?.[1]

    return entry === undefined ? '' : JSON.stringify(entry)
  } catch {
    return ''
  }
}

/**
 * The settings in a few words, for the executor: `notes E:\repo\hand-off ·
 * last 10 steps · 5 commits`, with the hand-off mod's defaults where the entry
 * leaves them out. Undefined: no entry.
 */
export function settingsSummaryOf(places: string, repo: string): string | undefined {
  const parts = settingsPartsOf(places, repo)
  if (parts === undefined) return undefined

  return `notes ${parts.folder} · ${parts.steps} · ${parts.commits}${parts.auto === undefined ? '' : ` · auto at ${parts.auto}%`}`
}

/**
 * A repo's hand-off settings in words, the hand-off mod's defaults where the
 * entry leaves them out: its notes folder, `last 10 steps`, `5 commits`, and
 * the auto fill (undefined: off). Undefined: no entry.
 */
export function settingsPartsOf(places: string, repo: string): { folder: string; steps: string; commits: string; auto: number | undefined } | undefined {
  const raw = placesEntryOf(places, repo)
  if (raw === '') return undefined
  const entry = JSON.parse(raw) as unknown
  const one = (typeof entry === 'string' ? { folder: entry } : entry) as { folder?: unknown; exchanges?: unknown; commits?: unknown; auto?: unknown }
  const exchanges = typeof one.exchanges === 'number' ? one.exchanges : 10
  const commits = typeof one.commits === 'number' ? one.commits : 5

  return {
    folder: typeof one.folder === 'string' ? one.folder : '?',
    steps: exchanges === 0 ? 'all steps' : exchanges < 0 ? 'no steps' : `last ${exchanges} steps`,
    commits: commits <= 0 ? 'no commits' : `${commits} commits`,
    auto: typeof one.auto === 'number' && one.auto > 0 ? one.auto : undefined,
  }
}

/** The note an executor reads after a tool result once its context reached the repo's auto hand-off fill. */
export const autoHandoffNote = (fill: number, auto: number): string =>
  `[dispatch] Your context is ${fill}% full, and this task's repo has auto hand-off at ${auto}%. Hand off now, as your rules say: write the hand-off note the usual way and return STATUS: HANDED_OFF.`

/**
 * The auto hand-off note for the agent that just used a tool, or undefined.
 * Only for a dispatch executor (type dispatch:executor, found as a task's by taskOfAgent) whose
 * task's repo has hand-off settings with an auto fill, while hand-off is on,
 * and only once per crossing: said when the context (as its last model
 * response measured it) first reaches the fill, again only after it fell
 * below it and rose back. No settings, auto off, another agent: never.
 */
async function autoNoteFor($: EngineInterface, agentId: string): Promise<string | undefined> {
  if (!isHandoffOn()) return undefined
  const tokens = here.agentTokens.get(agentId)
  if (tokens === undefined) return undefined
  const agents = await $.agent.list().catch(() => [])
  const agent = agents.find(one => one.id === agentId)
  if (agent === undefined || agent.type !== 'dispatch:executor') return undefined
  const task = await taskOfAgent($, agent, agents)
  const repo = task === undefined ? undefined : here.board.repos[task.id]
  const auto = repo === undefined ? undefined : settingsPartsOf(here.places, repo)?.auto
  const fill = auto === undefined ? undefined : await fillOf($, tokens, agentId)
  if (auto === undefined || fill === undefined) return undefined
  if (fill < auto) {
    here.autoSaid.delete(agentId)

    return undefined
  }
  if (here.autoSaid.has(agentId)) return undefined
  here.autoSaid.add(agentId)

  return autoHandoffNote(fill, auto)
}

/** Reads the places file again while hand-off is on, for the open card's HAND-OFF box; redraws where it changed. */
async function checkPlaces($: EngineInterface): Promise<void> {
  if (!isHandoffOn()) return
  const places = (await readPlaces($).catch(() => undefined)) ?? '{}'
  if (places === here.places) return
  here.places = places
  $.ui.invalidate('ui.render')
}

/** What the setup key puts in the prompt once the repo's settings changed: the manager relays it by the "[<id>]" rule. */
const settingsChangedText = (id: string, summary: string): string => `${taskPrefix(id)}hand-off settings changed: ${summary}`
/** How long the setup key watches for a save, at most (a setup cancelled while drawn in the band is never heard closing). */
const SETUP_WATCH_MS = 10 * 60_000

/**
 * The setup key pressed: hand-off's popup opens for the task's repo, and the
 * pane watches that repo's entry in the places file (as it stood before) until
 * it changes, the popup closes, or SETUP_WATCH_MS pass.
 */
async function changeHandoffSettings($: EngineInterface, id: string, repo: string): Promise<void> {
  const before = placesEntryOf((await readPlaces($)) ?? '{}', repo)
  here.setupWatch = { id, repo, before, until: Date.now() + SETUP_WATCH_MS }
  await openHandoffSetup($, repo)
}

/**
 * Looks whether the watched repo's settings changed. Changed: the prompt gets
 * "[<id>] hand-off settings changed: <summary>" for the person to send, and the
 * watch ends. Unchanged past its time: the watch ends, nothing is said.
 */
async function checkSetupWatch($: EngineInterface): Promise<void> {
  const watch = here.setupWatch
  if (watch === undefined) return
  const places = (await readPlaces($).catch(() => undefined)) ?? '{}'
  if (placesEntryOf(places, watch.repo) !== watch.before) {
    here.setupWatch = undefined
    const summary = settingsSummaryOf(places, watch.repo) ?? 'removed'
    await $.prompt.fill({ text: settingsChangedText(watch.id, summary) }).catch(() => undefined)

    return
  }
  if (Date.now() > watch.until) here.setupWatch = undefined
}

/** The hand-off mod's places file, read only; undefined where there is none (or no home folder). */
async function readPlaces($: EngineInterface): Promise<string | undefined> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))

  return home === undefined ? undefined : readText($, join(home, '.claude', 'hand-off-places.json'))
}

/** Opens the hand-off mod's own setup for `repo` (`/handoff setup <repo>`). */
async function openHandoffSetup($: EngineInterface, repo: string): Promise<void> {
  await $.command.run({ command: 'handoff', args: `setup ${/\s/.test(repo) ? `"${repo}"` : repo}` })
}

/**
 * 🤝 pressed. The task's repo has no hand-off settings yet: the hand-off mod's
 * own setup opens for that repo (/handoff setup <repo>), and nothing is sent.
 * Else (or no repo: the note then goes to the task folder) "Hand off <id>"
 * waits in the prompt for the person to send.
 */
async function pressHandoff($: EngineInterface, id: string, repo: string | undefined): Promise<void> {
  if (repo !== undefined) {
    const places = await readPlaces($)
    if (!hasHandoffSettings(places ?? '{}', repo)) {
      await openHandoffSetup($, repo)
      $.ui.toast(`${id}: set up hand-off for ${repo} first, then press ${HANDOFF_GLYPH} again`)

      return
    }
  }
  await $.prompt.fill({ text: handoffText(id) })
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
  await publishMarks($).catch(() => undefined)
  if (here.isManager) await findHandoff($).catch(() => undefined)
  await checkSetupWatch($).catch(() => undefined)
  await checkPlaces($).catch(() => undefined)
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

/**
 * A model's context window by its id, as far as this mod knows it; undefined
 * for a model it does not know. The mod API gives the window of the session's
 * own model alone ($.session.usage), so this table covers an executor that
 * runs on another model. A `[1m]` id has a million; the current families
 * (Fable, Mythos, Opus 4.6 and later, Sonnet 4.6 and later, Haiku 5 and later)
 * a million; older ones 200,000.
 */
export function knownWindowOf(model: string): number | undefined {
  const id = model.toLowerCase()
  if (id.includes('[1m]')) return 1_000_000
  if (/fable|mythos|opus-5|opus-4-[6-9]|sonnet-5|sonnet-4-[6-9]|haiku-5/.test(id)) return 1_000_000
  if (/claude-(3|haiku-4|sonnet-4|opus-4)/.test(id)) return 200_000

  return undefined
}

/**
 * The window an agent's fill is measured against: the session's where the
 * agent runs on the session's model (or its model is not known), else the
 * window of its own model; the session's again for a model the table lacks.
 */
export function windowOf(model: string | undefined, mainModel: string | undefined, sessionWindow: number): number {
  if (model === undefined || model === mainModel) return sessionWindow

  return knownWindowOf(model) ?? sessionWindow
}

/** The fill of `tokens` in the window of `agentId`'s model, a whole percentage; undefined where the window is unknown. */
async function fillOf($: EngineInterface, tokens: number, agentId?: string): Promise<number | undefined> {
  const session = (await $.session.usage().catch(() => undefined))?.context.window ?? 0
  const window = windowOf(agentId === undefined ? undefined : here.agentModels.get(agentId), here.mainModel, session)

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
  const agents = await $.agent.list().catch(() => [])
  const agent = agents.find(one => one.id === agentId)
  if (tokens === undefined || agent === undefined || agent.type !== 'dispatch:executor') return
  const task = await taskOfAgent($, agent, agents)
  const fill = await fillOf($, tokens, agentId)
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
 * type dispatch:executor, live, and found as a task's (taskOfAgent: by name,
 * else by agent id), whose last model response this mod saw. The window is
 * that of the executor's own model (windowOf), which may not be the session's.
 */
async function checkContext($: EngineInterface): Promise<void> {
  if (!here.isManager) return
  const agents = await $.agent.list().catch(() => [])
  const ctx: Record<string, number> = {}
  const live = new Set<string>()
  // Each live executor's task, newest last, so the newest of a task wins.
  const working: { agent: (typeof agents)[number]; task: string }[] = []
  for (const one of agents) {
    if (one.type !== 'dispatch:executor' || !LIVE.has(one.status)) continue
    const task = await taskOfAgent($, one, agents)
    if (task !== undefined) working.push({ agent: one, task: task.id })
  }
  for (const task of here.board.tasks) {
    const agent = [...working].reverse().find(one => one.task === task.id)?.agent
    if (agent !== undefined) live.add(task.id)
    // One that reported and waits (idle) is not live: its card shows the kept number.
    const tokens = agent === undefined || here.reported.has(agent.id) ? undefined : here.agentTokens.get(agent.id)
    const fill = tokens === undefined || agent === undefined ? undefined : await fillOf($, tokens, agent.id)
    if (fill !== undefined) ctx[task.id] = fill
  }
  if (JSON.stringify(ctx) !== JSON.stringify(here.ctx) || [...live].join('\n') !== [...here.live].join('\n')) {
    here.ctx = ctx
    here.live = live
    $.ui.invalidate('ui.render')
  }
}

// ---- the manager ------------------------------------------------------------

/** What step 4 of the rules says about the Agent tool's `model`: the setting's alias, or none for inherit. */
export const modelRule = (model: ExecutorModel): string =>
  model === 'inherit'
    ? 'Leave its model out (the dispatch model setting is inherit).'
    : `Pass model "${model}" (the dispatch model setting).`

function managerRules(folder: string, model: ExecutorModel): string {
  return [
    '# Dispatch: this session is the manager',
    `This session was started in the manager folder ${folder}. The person talks to you, the manager; executors do the task work.`,
    '',
    '## What the manager does',
    `- Keeps ${join(folder, 'tasks.md')} up to date: one row per task (| Id | Status | Where | Waiting on | Updated |). Status is one of running, needs you, blocked, done. Only tasks this manager started and runs through its executors belong here: never list work decided or done elsewhere.`,
    '- Starts, resumes and stops executors; relays their questions to the person and the answers back.',
    '- Reports to the person when a task is done, when an executor needs them, or when something failed; nothing else unless asked.',
    '- Does not do task work itself, and does admin work itself (see Admin work and task work).',
    '- In a reply, every part about a task starts with its own tag line, "── [<id>] #<n> ──", one tag per task per part, <n> the reference number (see Reference numbers); text about no task starts with "── #<n> ──". No number given: the tag line without one ("── [<id>] ──"). (A transcript mod colours each part by its task; a click on a tag line puts "[<id>][<n>] " in front of the person\'s prompt.)',
    '',
    '## Reference numbers',
    `- The dispatch mod numbers each message of the person's and each message you send an executor; you never count, you copy the numbers it names. Beside the person's message you read "Reference number of this exchange: #<n>", and which numbers your messages to executors take in this turn. Every message you send an executor (the Agent prompt that starts one, SendMessage's message) starts with "[#<n>] " that you write, the number the mod named: the first one, then one more for each next one; after each, the tool result names the next number. The mod never changes what you send; a message that already starts with "[#<n>]" stays as it is. An executor's report carries its number on its own STATUS line ("STATUS: DONE #<n>"); nothing else marks it, so read it there (a report without one answers the last message you sent that task). A number names a message, not an order: a report may carry a smaller number than the conversation is at.`,
    `- A message that starts with "[<id>][<n>]" (or "[<n>]") is about what was numbered <n>. Find it in the conversation; where its text is no longer there, look <n> up in ${join(folder, 'refs.md')} (one line per number: date and time, who, first words; kept by the mod) and in the task's progress.md. Then go on as for a message for that task.`,
    '',
    '## Admin work and task work',
    "- Task work needs the task's repo or the task's context: reading or changing code, running checks, anything whose answer is in the repo. The task's executor does it.",
    "- Admin work needs neither: creating or editing a ticket, looking up a sprint or a status, reporting progress from tasks.md and progress.md, explaining a concept, drafting a message. Small lookups to answer the person (a task's files, its git status or git log) count as admin work too. The manager does admin work itself, without waking an executor. A longer admin job may go to a fresh agent that carries no task context, never to a task's executor.",
    "- Admin work about a task: write what came of it into that task's progress.md, so its executor knows.",
    "- Admin actions that are outward-facing or hard to undo (creating a ticket, sending a message) still need the person's yes first.",
    '- Commit, push and hand-off are always the executor\'s (see below).',
    '- Unsure which it is: ask the person.',
    '',
    '## At the start of a conversation',
    "Read tasks.md and each open task's progress.md. Tell the person in a few lines what is open and what waits for them.",
    '',
    '## A new task',
    '1. Choose a short id (the ticket key if there is one).',
    `2. Create ${join(folder, 'tasks', '<id>', 'brief.md')} from ${join(folder, 'tasks', '_template', 'brief.md')}: goal, repo and worktree (full path), branch, references, constraints, what is allowed (commit, push), done when. Show it to the person before starting if anything in it is a guess.`,
    `3. Create progress.md beside it from the template, and add the task's row to tasks.md (status running).`,
    `4. Start an executor: the Agent tool with subagent_type "dispatch:executor", name "<id>" where the Agent tool takes one, in the background. Its prompt is the task folder's full path plus anything the person just said. ${modelRule(model)} So for every executor you start.`,
    `5. Record the executor's agent id (the Agent tool's result gives it) in the task's brief.md, as the line "${EXECUTOR_LINE}<agentId>" under the Branch line. Where the line already names an id, the new one goes first and the old ones are kept after it: "${EXECUTOR_LINE}<new id> (earlier: <old ids>)".`,
    'An urgent task works the same way: a new folder, a new executor. The running executors keep going.',
    '',
    '## When an executor reports',
    'It returns STATUS: DONE, NEEDS_INPUT or BLOCKED (HANDED_OFF: see Hand off).',
    '- NEEDS_INPUT: ask the person its questions, short and numbered. Send the answer to the same executor with SendMessage (to: "<id>"). Set the row to needs you while waiting, back to running after.',
    '- BLOCKED: tell the person what blocks it and what is needed.',
    "- DONE: check progress.md, tell the person the result in a few lines, set the row to done.",
    'Update the row (status, waiting on, updated) every time.',
    `If an executor is gone (after a restart), first resume it: SendMessage to the agent id on its brief.md's "${EXECUTOR_LINE}" line (the first id there). Only where that fails (no id, or the id is unknown) start a new one on the same folder (progress.md and the brief are enough to continue), and record its id as in step 5.`,
    '',
    '## Commit, push',
    'The person sends "Commit <id>" or "Push <id>" (the ✓ and ↑ keys on a done task\'s card fill them in). Send it to that task\'s executor with SendMessage (if it is gone: resume it by its recorded id, else start one on the folder, as above). The executor prepares and returns NEEDS_INPUT with a summary: relay it, short. Only when the person answers yes to that summary, tell the executor to go on. Never let a commit or a push happen without that yes.',
    '',
    '## A message for a task',
    "A message that starts with \"[<id>]\" or \"[<id>][<n>]\" (pressing a task's name on its card, or a tag line in the conversation, puts that in front of the prompt) is for that task. Admin work (see Admin work and task work) you answer yourself, and note it in the task's progress.md where it changes something. Task work: send the rest to its executor with SendMessage (if it is gone: resume it by its recorded id; if that fails, start a new one on the folder with the message, and record its id as in step 5). Update the row (status, waiting on, updated). An id that names no task: ask the person which task they mean.",
    '',
    '## Hand off',
    `The person sends "Hand off <id>" (the ${HANDOFF_GLYPH} key on a task's card fills it in). Send it to that task's executor with SendMessage (if it is gone: resume it by its recorded id; if that fails, there is nothing to hand off: say so). It writes a hand-off note as the hand-off mod would for the task's repo (in the notes folder of the repo's hand-off settings; without a repo or settings, in ${join(folder, 'tasks', '<id>', 'hand-off')}) and returns STATUS: HANDED_OFF with the note's full path. Then start a new executor on the same folder (its prompt: the folder's full path and "continue from the hand-off note <that path>"), record its id as in step 5, keep the row's status, and tell the person in one line. Where the task waits for the person's answer, start the new executor when the answer comes, with the answer. An executor may also return HANDED_OFF unasked (auto hand-off: its context reached the fill set in the repo's hand-off settings): go on the same way, from "Then start a new executor".`,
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
    "2. Read the references the brief names, and the hand-off note the manager names (else the newest note in the task's hand-off folder, if there is one).",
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
    '## When the manager asks you to hand off (“Hand off <id>”)',
    '1. Stop the task work where it stands, and update progress.md.',
    "2. Read the hand-off settings of the task's repo (the first path on the brief's \"Repo / worktree:\" line) in ~/.claude/hand-off-places.json: the entry whose key is that path, matched ignoring case, slash direction (\\ or /) and a trailing slash (keys are usually kept in lower case with backslashes). An entry is the notes folder alone (a string), or { folder, exchanges, commits, pending, files, sdd, sddFolder }. What is missing takes the hand-off mod's defaults: exchanges 10, commits 5, pending, files and sdd true, sddFolder docs/sdd. No repo, or no entry: the folder is " + join(folder, 'tasks', '<id>', 'hand-off') + ' with the defaults.',
    "3. Write the note as the hand-off mod does, to <folder>\\<yyyy-MM-dd>-<HHmm>-<title as a slug>.md. Its first line is \"TASK: <one sentence: what the task is>\", then \"# Hand-off: <title>\", a list (Written: date and time, from how many of the last exchanges; Project folder: the repo; Task folder; Git branch), then ## Where the work stands, ## Next step, ## What the person wants, ## Watch out. With commits above 0: ## Last <commits> commits (the repo's git log) and, with pending, ## Not committed yet. With files: ## Files changed in these exchanges. With sdd: name (do not copy) the SDD files under sddFolder that you read or changed. The exchanges are your own last steps on this task: the last <exchanges> (0: all of them, -1: none).",
    '4. Return STATUS: HANDED_OFF with the note\'s full path, and do nothing more: the next executor goes on from the note.',
    'Auto hand-off: a note after a tool result that starts with "[dispatch] Your context is" (your context reached the fill set in the repo\'s hand-off settings) asks the same. Bring the step in hand to a safe stop, then do steps 1 to 4. Without that note or the manager\'s request, never hand off by yourself.',
    '',
    '## Your report (your final message)',
    'STATUS: DONE | NEEDS_INPUT | BLOCKED (or HANDED_OFF, after a hand-off)',
    'A message from the manager may start with "[#<n>]": its reference number (the manager writes it, as the dispatch mod numbers it). End your report\'s first line with the number of the message you answer: "STATUS: DONE #<n>".',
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
  // The executors' model, which the rules name too.
  const model = await $.store.get(MODEL_CHOICE).catch(() => undefined)
  here.model = isExecutorModel(model) ? model : DEFAULT_MODEL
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
  const choice = await $.store.get(HANDOFF_CHOICE).catch(() => undefined)
  here.handoffChoice = choice === 'on' || choice === 'off' ? choice : undefined
  // The hand-off mod may register /handoff after this mod first looked: look now, and once more a moment later.
  await findHandoff($).catch(() => undefined)
  try {
    $.clock.after(1000, () => void findHandoff($).catch(() => undefined))
  } catch {
    // no clock: the pane looks again at its next read
  }
  await registerExecutor($, here.folder).catch(() => undefined)
  if (isOpening) void openPane($)
}

/**
 * Defines dispatch:executor, on the chosen model. The engine takes a type
 * from the next turn on, and a second register replaces the first: so a
 * changed model holds for executors started after it, not for running ones.
 */
async function registerExecutor($: EngineInterface, folder: string): Promise<void> {
  await $.agent.register({
    name: 'executor',
    description: `Works one task from the dispatch manager folder (${join(folder, 'tasks', '<id>')}) to the end and reports DONE, NEEDS_INPUT or BLOCKED. Give it the task folder's full path.`,
    prompt: executorPrompt(folder),
    model: here.model,
  })
}

const MODEL_USAGE = `/dispatch model ${EXECUTOR_MODELS.join('|')} changes it (default ${DEFAULT_MODEL}).`

/**
 * `/dispatch model [name]`: says the executors' model, or keeps a new one,
 * registers dispatch:executor on it again and rewrites the manager's rules.
 * The manager reads the change at once (the reply's context); the rules file
 * at its next start.
 */
async function chooseModel($: EngineInterface, word: string): Promise<{ text: string; context?: string[] }> {
  if (word === '') return { text: `Executors run on ${here.model}. ${MODEL_USAGE}` }
  if (!isExecutorModel(word)) return { text: `dispatch: no model "${word}". ${MODEL_USAGE}` }
  here.model = word
  await $.store.set(MODEL_CHOICE, word).catch(() => undefined)
  if (here.isManager && here.folder !== undefined) {
    await registerExecutor($, here.folder).catch(() => undefined)
    await keepRules($, here.folder).catch(() => undefined)
  }

  return {
    text: `Executors run on ${word} from now on: the ones started after this. Running executors keep the model they started on.`,
    context: [`The dispatch model setting is now ${word}. When you start an executor: ${modelRule(word)}`],
  }
}

function listText(board: Board): string {
  if (board.tasks.length === 0) return 'No tasks yet.'

  return board.tasks.map(task => `- ${task.id}: ${task.status}${task.waiting !== '' && task.waiting !== '-' ? ` (waiting on ${task.waiting})` : ''}`).join('\n')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command
      .register({ name: 'dispatch', description: "The manager folder: its tasks; setup [folder] chooses it, show <id> opens a task, handoff on|off the 🤝 key, model [opus|sonnet|haiku|fable|inherit] the executors' model" })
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
    const handoff = /^handoff\b\s*(.*)$/i.exec(args)
    if (handoff !== null) {
      const word = (handoff[1] ?? '').trim().toLowerCase()
      if (word !== 'on' && word !== 'off') return { text: `Hand-off in DISPATCH is ${here.handoffChoice ?? 'not chosen yet'}. /dispatch handoff on|off changes it.` }
      await chooseHandoff($, word)
      await findHandoff($).catch(() => undefined)

      return {
        text:
          word === 'off'
            ? `Hand-off in DISPATCH is off: no ${HANDOFF_GLYPH} key on the cards.`
            : here.hasHandoff
              ? `Hand-off in DISPATCH is on: ${HANDOFF_GLYPH} on each task card.`
              : `Hand-off in DISPATCH is on, but the hand-off mod is not installed: no ${HANDOFF_GLYPH} key until it is.`,
      }
    }
    const model = /^model\b\s*(.*)$/i.exec(args)
    if (model !== null) return chooseModel($, (model[1] ?? '').trim().toLowerCase())
    const show = /^show\s+(.+)$/i.exec(args)
    if (show !== null) here.chosen = (show[1] ?? '').trim()
    here.board = await readBoard($, here.folder, here.chosen)
    // /dispatch reads git, the executors' context and whether hand-off is there again too.
    await checkContext($).catch(() => undefined)
    await publishMarks($).catch(() => undefined)
    if (here.isManager) await findHandoff($).catch(() => undefined)
    await checkSetupWatch($).catch(() => undefined)
    await checkPlaces($).catch(() => undefined)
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
    // The model each loop runs on: an executor's fill is measured against its own model's window.
    if (here.isManager && e.agentId === undefined) here.mainModel = e.model
    if (here.isManager && e.agentId !== undefined) here.agentModels.set(e.agentId, e.model)
    if (here.isManager && e.agentId !== undefined && result?.usage) {
      here.agentTokens.set(e.agentId, contextTokensOf(result.usage))
      // It answers again (resumed): its number is live once more.
      here.reported.delete(e.agentId)
    }

    return result
  })

  // Reference numbers, in the manager session: the person's message gets the
  // next number as a hidden context line, with the numbers to use for messages
  // to executors. Only the person's own Enter: a hand-back or a task
  // notification reaches the model as a queued delivery, and no context this
  // hook attached to one was ever seen there (the executor's STATUS line
  // carries the number instead). Any failure lets the prompt through as it was.
  on('prompt.submit', async ($, e, next) => {
    if (!here.isManager || e.command !== undefined) return next(e)
    const note = await (async (): Promise<string | undefined> => {
      if (e.origin.kind !== 'composer' || e.isMeta === true) return undefined
      const number = await nextRef($, 'person', e.text)

      return [
        `Reference number of this exchange: #${number} (from the dispatch mod). Write it in this reply's tag lines: "── [<id>] #${number} ──", and "── #${number} ──" for text about no task.`,
        sendNote(number + 1, true),
      ].join(' ')
    })().catch(() => undefined)

    return next(note === undefined ? e : { ...e, context: [...(e.context ?? []), note] })
  })

  // Observe only (the call's input is never changed, so auto mode's review
  // stands): a message the manager sends an executor (Agent starting one,
  // SendMessage to one) carries "[#<n>] " the manager wrote; the mod keeps
  // which number went to which task, writes refs.md, and tells the manager
  // the next number with the result.
  // An executor whose context reached its repo's auto hand-off fill reads a note after its next tool result: once per crossing, never for any other agent or the main loop.
  on('tool.call', async ($, e, next) => {
    if (here.isManager && e.agentId !== undefined) {
      const done = await next(e)
      if (done.deny !== undefined) return done
      const note = await autoNoteFor($, e.agentId).catch(() => undefined)

      return note === undefined ? done : { ...done, context: [...(done.context ?? []), note] }
    }
    if (!here.isManager || e.agentId !== undefined || (e.tool !== 'Agent' && e.tool !== 'SendMessage')) return next(e)
    const call = e as unknown as Record<string, unknown>
    const seen = await (async () => {
      const text = call[e.tool === 'Agent' ? 'prompt' : 'message']
      if (typeof text !== 'string') return undefined
      const live = await $.agent.list().catch(() => [])
      const task = refTaskOf(here.board, live, call) ?? (e.tool === 'SendMessage' && typeof call.to === 'string' ? await agentTaskOf($, call.to.trim(), live) : undefined)
      if (task === undefined) return undefined
      const number = SENT_REF_NUMBER.exec(text)?.[1]
      if (number === undefined) return { task, number: undefined }
      await seeRef($, Number(number), `to ${task}`, text)
      await keepSent($, task, Number(number))

      return { task, number: Number(number) }
    })().catch(() => undefined)
    const done = await next(e)
    if (seen === undefined || done.deny !== undefined) return done
    const note = await (async () => {
      // An executor just started: its agent id, from the result, belongs to the task.
      if (e.tool === 'Agent') {
        const agentId = /agentId["']?\s*[:=]\s*["']?([A-Za-z0-9_-]+)/.exec(JSON.stringify(done.result ?? ''))?.[1]
        if (agentId !== undefined) await keepAgent($, agentId, seen.task)
      }
      const following = sendNote((await countOf($)) + 1, false)

      return seen.number === undefined ? `This message to ${seen.task} carried no "[#<n>]". ${following}` : following
    })().catch(() => undefined)

    return note === undefined ? done : { ...done, context: [...(done.context ?? []), note] }
  })

  // Observe only: a subagent's turn ended (an executor reported); its last fill is kept in its task folder, and its report gets a "from" line in refs.md.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (here.isManager && e.agentId !== undefined) await keepLastCtx($, e.agentId).catch(() => undefined)
    if (here.isManager && e.agentId !== undefined) await noteReport($, e.agentId, e.answer).catch(() => undefined)

    return done
  })

  // Closed by the person while nothing is assigned: it opens by itself no more (/dispatch opens it).
  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person' && here.folder === undefined) await $.store.set(DISMISSED, true).catch(() => undefined)
    // Closed while moving an assigned manager: the folder stays, and the pane shows the tasks again.
    if (e.id === PANE && here.folder !== undefined) here.isChoosing = false
    // Hand-off's setup popup closed: saved (its file is written before it closes) or cancelled; look once now.
    if (e.id === HANDOFF_SETUP_PANE && here.setupWatch !== undefined) {
      const closed = await next(e)
      here.setupWatch.until = 0
      await checkSetupWatch($).catch(() => undefined)

      return closed
    }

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
      /** The hand-off key after the chevron, before ✓ and ↑ (' 🤝 ', the emoji two cells wide): on every card while hand-off is on, none while off. */
      const handoffCells = isHandoffOn() ? 4 : 0
      /** The task's edge colour as a small square in front of its name ('■ '): the colour its parts get in the conversation. */
      const swatchCells = 2
      const idCells = Math.max(8, innerCells - lightCells - swatchCells - ctxCells - chevronCells - 2 * keyCells - handoffCells)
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
              /**
               * The task's name, in the manager: puts "[<id>] " in front of the
               * draft (in place of another task's prefix; the rest kept), the
               * caret at the end, so the person writes a message for that task.
               */
              const address = (): void => {
                void (async () => {
                  const box = await $.prompt.read().catch(() => undefined)
                  const rest = (box?.text ?? '').replace(PREFIX, '')
                  await $.prompt.fill({ text: `${taskPrefix(one.id)}${rest}` })
                })().catch(() => undefined)
              }
              const light = (
                <Text>
                  <Text color={look.color}>{'● '}</Text>
                  <Text color={edgeColourOf(one.id)}>{'■ '}</Text>
                </Text>
              )
              const name = (
                <Text color={look.kind === 'done' ? MUTED : undefined} weight="bold">
                  {fit(one.id, idCells).padEnd(idCells)}
                </Text>
              )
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

              /**
               * The hand-off key. Pressable where the task has an executor (one
               * recorded in its brief, or one live), done tasks too: it puts
               * "Hand off <id>" in the prompt for the person to send. Else a
               * blank of its size, as an emoji cannot be drawn dim.
               */
              const handoffKey = () => {
                if (!isHandoffOn()) return null
                const hasExecutor = here.board.executors[one.id] !== undefined || here.ctx[one.id] !== undefined || here.live.has(one.id)
                if (!hasExecutor) return <Text>{' '.repeat(handoffCells)}</Text>

                return (
                  <Button key={`handoff-${one.id}`} plain label={handoffText(one.id)} onPress={() => void pressHandoff($, one.id, here.board.repos[one.id]).catch(() => undefined)}>
                    <Text>{` ${HANDOFF_GLYPH} `}</Text>
                  </Button>
                )
              }

              return (
                // Every card is framed in its status color, open or closed; closed, it is the same three rows as every other.
                <Box key={`card-${one.id}`} borderStyle="round" borderColor={look.color} flexDirection="column" paddingX={1}>
                  <Box flexDirection="row">
                    {/* The light and name: in the manager a key of its own that starts a message for the task; elsewhere plain. */}
                    {here.isManager ? (
                      <Button key={`name-${one.id}`} plain label={`Write to ${one.id} (${look.word})`} onPress={address}>
                        {light}
                        {name}
                      </Button>
                    ) : (
                      <Box flexDirection="row">
                        {light}
                        {name}
                      </Box>
                    )}
                    {ctxText(one.id)}
                    {/* The chevron alone opens and closes the card. */}
                    <Button key={`task-${one.id}`} plain label={`${isOpen ? 'Close' : 'Open'} ${one.id}`} onPress={toggle}>
                      <Text color={isOpen ? look.color : MUTED} weight="bold">
                        {isOpen ? ' ▴ ' : ' ▾ '}
                      </Text>
                    </Button>
                    {handoffKey()}
                    {gitKey('commit')}
                    {gitKey('push')}
                  </Box>
                  {/*
                    The HAND-OFF box, first in the open card, while hand-off is on and the
                    task names a repo: the repo's settings and ≡ CHANGE, or "not set up
                    yet" and ≡ SET UP. Either key opens the hand-off mod's setup for the repo.
                  */}
                  {isOpen && isHandoffOn() && repo !== undefined && (() => {
                    const parts = settingsPartsOf(here.places, repo)

                    return (
                      <Box key={`handoff-box-${one.id}`} borderStyle="round" borderColor={CALM} flexDirection="column" paddingX={1} marginTop={1}>
                        {chip('HAND-OFF', CALM)}
                        {parts === undefined ? (
                          <Text color={AMBER}>not set up yet</Text>
                        ) : (
                          <>
                            <Text color={MUTED} wrap="truncate-middle">
                              {`notes ${parts.folder}`}
                            </Text>
                            <Text color={MUTED} wrap="wrap">
                              {`${parts.steps} · ${parts.commits} · ${parts.auto === undefined ? 'auto off' : `auto ${parts.auto}%`}`}
                            </Text>
                          </>
                        )}
                        {keyButton(
                          `handoff-setup-${one.id}`,
                          `${parts === undefined ? 'Set up' : 'Change'} hand-off settings for ${repo}`,
                          parts === undefined ? HANDOFF_SET_UP : HANDOFF_CHANGE,
                          parts === undefined ? AMBER : CALM,
                          () => void changeHandoffSettings($, one.id, repo).catch(() => undefined),
                        )}
                      </Box>
                    )
                  })()}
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

    // Hand-off found and not asked yet: one card above the keys asks whether to use it here.
    const isAsking = here.hasHandoff && here.handoffChoice === undefined
    const askHandoff = isAsking && (
      <Box flexDirection="column" marginBottom={1}>
        <Box borderStyle="round" borderColor={CALM} flexDirection="column" paddingX={1}>
          <Box flexDirection="row" justifyContent="space-between">
            {chip('Hand-off found', CALM)}
            <Text>{HANDOFF_GLYPH}</Text>
          </Box>
          <Box marginTop={1}>
            <Text wrap="wrap">{`The hand-off mod is installed. Use it from DISPATCH? A ${HANDOFF_GLYPH} key on each task card asks its executor to write a hand-off note; the next executor goes on from it.`}</Text>
          </Box>
        </Box>
        <Box flexDirection="row" columnGap={1}>
          {keyButton('handoff-yes', 'Use hand-off', HANDOFF_YES, GREEN, () => void chooseHandoff($, 'on'))}
          {keyButton('handoff-no', 'Not now', HANDOFF_NO, MUTED, () => void chooseHandoff($, 'off'))}
        </Box>
        <Box paddingLeft={1}>
          <Text color={MUTED}>Change later: /dispatch handoff on|off</Text>
        </Box>
      </Box>
    )

    return (
      <Box flexDirection="column">
        {askHandoff}
        <Box flexDirection="row" columnGap={1}>
          {keyButton('new-task', 'New task', NEW_TASK, GREEN, newTask)}
          {keyButton('setup', 'Manager folder', SETUP, CALM, setup)}
        </Box>
        <Box marginTop={1}>{workView()}</Box>
      </Box>
    )
  })
}

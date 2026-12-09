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
/** The dock columns the pane asks for: room for a card row with 🤝, 📸, ✓, ↑ and 🗑 inside the pane's own frame (a width the person dragged wins). */
const WIDTH = 53
/** The manager pane's own rounded frame and its padding: a cell each side for the border, one for the padding. */
const FRAME_CELLS = 4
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
  /** Each task's executor session as its brief.md's "- Session:" line names it: the id it resumes by. */
  sessions: Record<string, string>
  /** Each task's folder: under the manager's tasks folder (older tasks), else under a task root. */
  dirs: Record<string, string>
  /** Every repo each task's brief names on its "Repo / worktree:" line (the first is `repos`'). */
  repoLists?: Record<string, string[]>
  /** Which plans (commit-plan.json, push-plan.json) wait in each task's folder, not done yet. */
  plans?: Record<string, { commit: boolean; push: boolean }>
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
  /** ≡ RESTORE pressed: the snapshot files listed to choose from (open while isRestoreOpen). */
  restoreList: [] as string[],
  isRestoreOpen: false,
  /** ≡ FOLDER pressed: the folder box (manager folder, task root, each with ✎) is open. */
  isFolderOpen: false,
  /** The manager folder comes from DISPATCH_FOLDER for this session: manager ✎ cannot change it. */
  isPinned: false,
  board: { tasks: [], repos: {}, lastCtx: {}, executors: {}, agentIds: {}, sessions: {}, dirs: {} } as Board,
  /** Where new task folders go (dispatch.json's taskRoot), and the roots used before. */
  taskRoot: undefined as string | undefined,
  taskRoots: [] as string[],
  /** How executors run: as Claude sessions of their own (the default) or as subagents of the manager (kept in $.store). */
  mode: 'session' as ExecutorMode,
  /** The live executor sessions by task id, as `claude agents --json` last listed them (manager, session mode). */
  sessionsLive: {} as Record<string, Listed>,
  /** This session as an executor: its task, for the session id it was found under; task '' where it is none. */
  self: undefined as { sessionId: string; task: string } | undefined,
  /** The fill an executor session last wrote to its ctx.json. */
  selfCtx: undefined as number | undefined,
  /** True while reports are being passed into the manager (one pass at a time). */
  isDelivering: false,
  /** The notes in the manager folder's notes.md, as last read. */
  notes: [] as Note[],
  /** The NOTES header pressed open: the unpinned notes show too. */
  isNotesOpen: false,
  /** Notes shown whole (by their line), not cut to one row. */
  notesWhole: new Set<string>(),
  /** Per task (id in lower case): reports written in reports.jsonl and not given to the manager yet, as the last pass counted. */
  unsent: {} as Record<string, number>,
  /** Per task: the count given in this run, a floor where the store and reports-given.json could not be written. */
  givenFloor: {} as Record<string, number>,
  /** Why the last hand-over failed (a hook dropped the prompt, or the submit failed); undefined once one goes through. */
  deliveryProblem: undefined as string | undefined,
  /** After a failed hand-over, no new try before this time (ms), so a hook that drops it is not asked every few seconds. */
  retryAt: 0,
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

/** The terminal cells a character takes: two for CJK, Hangul, full-width forms and emoji, none for a combining mark or variation selector, else one. */
export function cellOf(char: string): number {
  const code = char.codePointAt(0) ?? 0
  if ((code >= 0x300 && code <= 0x36f) || (code >= 0xfe00 && code <= 0xfe0f) || code === 0x200d) return 0
  const isWide =
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0x303e) ||
    (code >= 0x3041 && code <= 0x33ff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0xa000 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1faff) ||
    (code >= 0x20000 && code <= 0x3fffd)

  return isWide ? 2 : 1
}

/** The terminal cells a text takes in one row. */
export const cellsOf = (text: string): number => [...text].reduce((sum, char) => sum + cellOf(char), 0)

/** A text cut to `room` terminal cells, `…` at the end where it is cut. */
export function fitCells(text: string, room: number): string {
  if (cellsOf(text) <= room) return text
  let used = 0
  let kept = ''
  for (const char of text) {
    if (used + cellOf(char) > room - 1) break
    used += cellOf(char)
    kept += char
  }

  return `${kept}…`
}

/**
 * DISPATCH_FOLDER, where set, names the manager folder for this session (and
 * the executors it starts): dispatch.json is then neither read nor written, and
 * the settings are kept in <folder>\.dispatch\config.json. Without it, all
 * stays in ~/.claude/dispatch.json.
 */
const FOLDER_ENV = 'DISPATCH_FOLDER'

async function envFolder($: EngineInterface): Promise<string | undefined> {
  const value = await $.env.get('DISPATCH_FOLDER').catch(() => undefined)

  return typeof value === 'string' && value.trim() !== '' ? value.trim().replace(/^"(.*)"$/, '$1').replace(/[\\/]+$/, '') : undefined
}

async function configFile($: EngineInterface): Promise<string | undefined> {
  const folder = await envFolder($)
  if (folder !== undefined) return join(folder, '.dispatch', 'config.json')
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

/**
 * ~/.claude/dispatch.json: the manager folder, and where new task folders go
 * (`taskRoot`; the roots used before it in `taskRoots`, where older tasks are
 * still looked for).
 */
type Config = { folder?: string; taskRoot?: string; taskRoots?: string[] }

async function readConfig($: EngineInterface): Promise<Config> {
  const pinned = await envFolder($)
  const kept = await readKeptConfig($)

  return pinned === undefined ? kept : { ...kept, folder: pinned }
}

async function readKeptConfig($: EngineInterface): Promise<Config> {
  const file = await configFile($)
  const text = file === undefined ? undefined : await readText($, file)
  if (text === undefined) return {}
  try {
    const kept = JSON.parse(text) as Record<string, unknown>
    const word = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
    const roots = Array.isArray(kept.taskRoots) ? kept.taskRoots.flatMap(one => (word(one) === undefined ? [] : [word(one) as string])) : []
    const folder = word(kept.folder)
    const taskRoot = word(kept.taskRoot)

    return { ...(folder === undefined ? {} : { folder }), ...(taskRoot === undefined ? {} : { taskRoot }), ...(roots.length > 0 ? { taskRoots: roots } : {}) }
  } catch {
    return {}
  }
}

/** Changes some of dispatch.json, keeping the rest; false where there is no home folder to keep it in. */
async function writeConfig($: EngineInterface, change: Config): Promise<boolean> {
  const file = await configFile($)
  if (file === undefined) return false
  await $.fs.write(file, `${JSON.stringify({ ...(await readKeptConfig($)), ...change }, null, 2)}\n`)

  return true
}

async function folderOf($: EngineInterface): Promise<string | undefined> {
  return (await readConfig($)).folder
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
  const rules = `${managerRules(folder, here.model, here.mode)}\n`
  if ((await readText($, rulesPath)) !== rules) await $.fs.write(rulesPath, rules)
  if (here.mode === 'session') await keepExecutorFiles($, folder).catch(() => undefined)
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

const needsPerson = (task: Task): boolean => /needs|wait|input/i.test(task.status)
const isDone = (task: Task): boolean => /^done/i.test(task.status)
/**
 * Whether the ✓ and ↑ keys may light for a task: done, or waiting for the
 * person (the commit and push flow ends in NEEDS_INPUT, which sets the row to
 * needs you). Running or blocked: dim, so nothing is committed while the
 * executor still works.
 */
export const isGitReady = (task: Task): boolean => isDone(task) || needsPerson(task)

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

/** An error as one line for the pane. */
const errorTextOf = (error: unknown): string => (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).split(/\r?\n/)[0] ?? ''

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

/** Where a new task's folder goes: under the task root, else (none chosen) under the manager's tasks folder. */
function newTaskDirOf(folder: string, id: string): string {
  return here.taskRoot === undefined ? join(folder, 'tasks', id) : join(here.taskRoot, id)
}

/**
 * A task's folder: the one that holds its brief.md, looked for under the
 * manager's tasks folder (older tasks), the task root and the roots used
 * before it; none yet: where a new one goes.
 */
async function findTaskDir($: EngineInterface, folder: string, id: string): Promise<string> {
  const places = [join(folder, 'tasks', id), ...[here.taskRoot, ...here.taskRoots].flatMap(root => (root === undefined ? [] : [join(root, id)]))]
  for (const place of places) if (await $.fs.exists(join(place, 'brief.md')).catch(() => false)) return place

  return newTaskDirOf(folder, id)
}

/** A task's folder as the board last found it. */
function dirOf(id: string): string {
  const found = here.board.dirs[id] ?? Object.entries(here.board.dirs).find(([key]) => key.toLowerCase() === id.toLowerCase())?.[1]

  return found ?? newTaskDirOf(here.folder ?? '', id)
}

/** True where `dir` lies inside the manager folder (an older task's folder): a session there would read the manager's CLAUDE.md. */
function isInManager(dir: string): boolean {
  const manager = keyOf(here.folder ?? '')

  return manager !== '' && (keyOf(dir) === manager || keyOf(dir).startsWith(`${manager}/`))
}

async function readBoard($: EngineInterface, folder: string, chosen: string | undefined): Promise<Board> {
  const tasks = tasksOf((await readText($, join(folder, 'tasks.md'))) ?? '')
  const task = chosenOf(tasks, chosen)
  const dirs: Record<string, string> = {}
  for (const one of tasks) dirs[one.id] = await findTaskDir($, folder, one.id)
  const text = task === undefined ? undefined : await readText($, join(dirs[task.id] ?? '', 'progress.md'))
  const repos: Record<string, string> = {}
  const lastCtx: Record<string, number> = {}
  const executors: Record<string, string> = {}
  const agentIds: Record<string, string[]> = {}
  const sessions: Record<string, string> = {}
  const repoLists: Record<string, string[]> = {}
  const plans: Record<string, { commit: boolean; push: boolean }> = {}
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
    const kept = lastCtxOf((await readText($, join(dirs[one.id] ?? '', CTX_FILE))) ?? '')
    if (kept !== undefined) lastCtx[one.id] = kept
    const all = reposOf(brief)
    if (all.length > 0) repoLists[one.id] = all
    // A waiting plan, usable or not: a broken one still lights the key, and its press says what is wrong.
    const commit = readCommitPlan(await readText($, join(dirs[one.id] ?? '', COMMIT_PLAN_FILE))) !== undefined
    const push = readPushPlan(await readText($, join(dirs[one.id] ?? '', PUSH_PLAN_FILE))) !== undefined
    if (commit || push) plans[one.id] = { commit, push }
  }

  return { tasks, chosen: task?.id, detail: text === undefined ? undefined : progressOf(text), repos, lastCtx, executors, agentIds, sessions, dirs, repoLists, plans }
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
 * Reads the git state of the repos of the tasks done or waiting for the
 * person (only theirs: the keys of a running or blocked task are dim anyway), each at most every GIT_FRESH_MS unless `force`;
 * redraws where one changed. One pass at a time.
 */
async function checkGit($: EngineInterface, force: boolean): Promise<void> {
  if (here.isCheckingGit) return
  here.isCheckingGit = true
  try {
    const repos = new Set(here.board.tasks.filter(isGitReady).map(task => here.board.repos[task.id]).filter((repo): repo is string => repo !== undefined))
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

/** The mark on a task folder's hand-off entry that the mod made by itself at the executor's start: not set by the person yet. */
export const MADE_BY_DISPATCH = 'dispatch'

/**
 * A task folder (in the task root) has its own hand-off settings only once the
 * person saved them in hand-off's setup: an entry the hand-off mod wrote (it
 * always writes `exchanges`, and never the mod's mark). The entry the mod made
 * at the executor's start, or an older one with the folder alone, is not that.
 */
export function isTaskHandoffSet(places: string, dir: string): boolean {
  const raw = placesEntryOf(places, dir)
  if (raw === '') return false
  const entry = JSON.parse(raw) as unknown
  if (entry === null || typeof entry !== 'object') return false
  const one = entry as { folder?: unknown; exchanges?: unknown; madeBy?: unknown }

  return typeof one.folder === 'string' && one.folder !== '' && one.madeBy !== MADE_BY_DISPATCH && typeof one.exchanges === 'number'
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
 * Whose hand-off settings a task's hand-off follows: a task in the task root
 * its own task folder's (the executor's session runs there), an older task
 * inside the manager folder its repo's (undefined: no repo).
 */
function handoffPlaceOf(id: string): { folder: string | undefined; isTaskDir: boolean } {
  const dir = dirOf(id)
  if (here.folder !== undefined && !isInManager(dir)) return { folder: dir, isTaskDir: true }

  return { folder: here.board.repos[id], isTaskDir: false }
}

/** Whether that place has settings the person set (see isTaskHandoffSet for a task folder). */
const isHandoffSetFor = (places: string, place: { folder: string | undefined; isTaskDir: boolean }): boolean =>
  place.folder === undefined || (place.isTaskDir ? isTaskHandoffSet(places, place.folder) : hasHandoffSettings(places, place.folder))

/**
 * 🤝 pressed. The task's place (its task folder in the task root, else its
 * repo) has no hand-off settings of the person's yet: the hand-off mod's own
 * setup opens for it (/handoff setup <folder>), and nothing is sent. Else (or
 * no repo: the note then goes to the task folder) "Hand off <id>" waits in the
 * prompt for the person to send.
 */
async function pressHandoff($: EngineInterface, id: string): Promise<void> {
  const place = handoffPlaceOf(id)
  if (place.folder !== undefined) {
    const places = await readPlaces($)
    if (!isHandoffSetFor(places ?? '{}', place)) {
      await openHandoffSetup($, place.folder)
      $.ui.toast(`${id}: set up hand-off for ${place.folder} first, then press ${HANDOFF_GLYPH} again`)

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
  if (here.isManager && here.mode === 'session') await checkSessions($).catch(() => undefined)
  await checkContext($).catch(() => undefined)
  await publishMarks($).catch(() => undefined)
  if (here.isManager) await findHandoff($).catch(() => undefined)
  await checkSetupWatch($).catch(() => undefined)
  await checkPlaces($).catch(() => undefined)
  await deliverReports($).catch(() => undefined)
  await readNotes($).catch(() => undefined)
  await keepRootRules($).catch(() => undefined)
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
    await $.fs.write(join(dirOf(task.id), CTX_FILE), `${JSON.stringify({ ctx: fill, at: new Date().toISOString() })}\n`)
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
  if (here.mode === 'session') {
    // An executor session keeps its own fill in ctx.json; it shows live (bright) while the session works.
    const ctx: Record<string, number> = {}
    const live = new Set<string>()
    for (const [id, one] of Object.entries(here.sessionsLive)) {
      live.add(id)
      const kept = here.board.lastCtx[id]
      if (one.status === 'busy' && kept !== undefined) ctx[id] = kept
    }
    if (JSON.stringify(ctx) !== JSON.stringify(here.ctx) || [...live].join('\n') !== [...here.live].join('\n')) {
      here.ctx = ctx
      here.live = live
      $.ui.invalidate('ui.render')
    }

    return
  }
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

// ---- executors as Claude sessions of their own --------------------------------
//
// In session mode an executor is a background Claude session (`claude --bg`),
// named dispatch-<id>, in its task's repo. The manager starts, messages and
// stops it through this mod's tools; the session's own copy of this mod finds
// which task it is (by its name in `claude agents --json`), passes each report
// to the manager through the task folder (reports.jsonl), keeps its ctx.json
// and the brief's "- Session:" line, and after a HANDED_OFF report clears its
// conversation and goes on from the note. It outlives the manager's /clear and
// restart: the brief keeps the id it is woken by (`claude --bg --resume`).

export type ExecutorMode = 'session' | 'subagent'
const EXECUTOR_MODES: readonly ExecutorMode[] = ['session', 'subagent']
const isExecutorMode = (value: unknown): value is ExecutorMode => typeof value === 'string' && (EXECUTOR_MODES as readonly string[]).includes(value)
/** The $.store key of the executor mode. */
const MODE_CHOICE = 'executor-mode'
/** The brief.md line the mod keeps for an executor session. */
const SESSION_LINE = '- Session: '
/** Each report of a task's executor session, one JSON line each, appended by the session. */
const REPORTS_FILE = 'reports.jsonl'
/** The $.store key: how many lines of each task's reports.jsonl the manager has been given. */
const DELIVERED = 'delivered-reports'
/**
 * The same count, kept beside reports.jsonl too: a store belongs to one copy
 * of the mod (a new install starts with an empty one), the task folder does not.
 */
const GIVEN_FILE = 'reports-given.json'

/**
 * How many reports were given already, from the store's count and the task
 * folder's. A count above the lines reports.jsonl holds is not trusted (the
 * file was cut or replaced). Of the trusted counts the larger wins; with none
 * trusted but some kept, the file was replaced: count from the lines it holds,
 * so nothing old is given again; with none kept at all, nothing was given yet.
 */
export function givenCountOf(stored: number | undefined, kept: number | undefined, lines: number): number {
  const counts = [stored, kept].filter((one): one is number => typeof one === 'number' && Number.isInteger(one) && one >= 0)
  const trusted = counts.filter(one => one <= lines)
  if (trusted.length > 0) return Math.max(...trusted)

  return counts.length > 0 ? lines : 0
}

/** The count in a reports-given.json, or nothing. */
export function givenFileCountOf(text: string | undefined): number | undefined {
  if (text === undefined) return undefined
  try {
    const count = (JSON.parse(text) as { count?: unknown }).count

    return typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : undefined
  } catch {
    return undefined
  }
}
/** The executor's rules and permissions, written in the manager folder, read by each session at its start. */
const EXECUTOR_RULES_FILE = ['.dispatch', 'executor.md'] as const
const EXECUTOR_SETTINGS_FILE = ['.dispatch', 'executor-settings.json'] as const
/** The tools the manager calls are mcp__dispatch__<name>. */
const TOOL_PREFIX = 'mcp__dispatch__'
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
/**
 * How often the list is read while a started or woken session is awaited
 * (each read takes a fraction of a second). Read again at once, not after a
 * $.clock wait: a hook's budget counts clock waits, never its $ calls.
 */
const LIST_TRIES = 40

/** The name an executor session runs under: what messages are addressed to. */
export const sessionNameOf = (id: string): string => `dispatch-${id}`

/** One session as `claude agents --json` lists it; `pid` only while it runs. */
export type Listed = { id?: string; name?: string; sessionId?: string; status?: string; state?: string; pid?: number; cwd?: string }

/** The sessions in `claude agents --json`'s output; undefined where it is not that list. */
export function listedOf(text: string): Listed[] | undefined {
  try {
    const value: unknown = JSON.parse(text)

    return Array.isArray(value) ? (value.filter(one => one !== null && typeof one === 'object') as Listed[]) : undefined
  } catch {
    return undefined
  }
}

async function claude($: EngineInterface, args: readonly string[], cwd?: string, timeoutMs = 30_000): Promise<{ exitCode: number; out: string } | undefined> {
  const ran = await $.process.run(['claude', ...args], { ...(cwd === undefined ? {} : { cwd }), timeoutMs }).catch(() => undefined)

  return ran === undefined ? undefined : { exitCode: ran.exitCode, out: `${ran.stdout}\n${ran.stderr}` }
}

/** The sessions running on this machine (and, with `isAll`, the stopped ones); undefined where the list cannot be had. */
async function listSessions($: EngineInterface, isAll = false): Promise<Listed[] | undefined> {
  const ran = await claude($, ['agents', '--json', ...(isAll ? ['--all'] : [])], undefined, 15_000)

  return ran === undefined || ran.exitCode !== 0 ? undefined : listedOf(ran.out.trim())
}

/** The task's executor session, while it runs. */
const liveOf = (listed: readonly Listed[] | undefined, id: string): Listed | undefined =>
  listed?.find(one => one.pid !== undefined && (one.name ?? '').toLowerCase() === sessionNameOf(id).toLowerCase())

/** Reads the list until `isIt` finds a running session in it (LIST_TRIES reads at most). */
async function waitListed($: EngineInterface, isIt: (one: Listed) => boolean): Promise<Listed | undefined> {
  for (let tries = 0; tries < LIST_TRIES; tries++) {
    const found = (await listSessions($))?.find(one => one.pid !== undefined && isIt(one))
    if (found !== undefined) return found
  }

  return undefined
}

/**
 * A brief's "- Session:" line: the id the session is woken by (its first
 * conversation's), then its conversations, the newest first (a hand-off in
 * place starts a new one). Undefined where the line names none.
 */
export function sessionOf(brief: string): { resume: string; conversations: string[] } | undefined {
  const line = /^\s*[-*]?\s*Session\s*:\s*(.*)$/im.exec(brief)?.[1] ?? ''
  const ids = [...new Set((line.match(UUID) ?? []).map(id => id.toLowerCase()))]
  const [resume, ...rest] = ids
  if (resume === undefined) return undefined

  return { resume, conversations: rest.length > 0 ? rest : [resume] }
}

/** "- Session: <resume>; conversations: <newest> (earlier: <older>, …)". */
export function sessionLineOf(resume: string, conversations: readonly string[]): string {
  const [newest, ...earlier] = conversations.length > 0 ? conversations : [resume]

  return `${SESSION_LINE}${resume}; conversations: ${newest ?? resume}${earlier.length > 0 ? ` (earlier: ${earlier.join(', ')})` : ''}`
}

/** The brief with its "- Session:" line set: in place, else under the Executor line, else under Branch, else at the end of its list. */
export function withSessionLine(brief: string, line: string): string {
  const lines = brief.split('\n')
  const at = lines.findIndex(one => /^\s*[-*]?\s*Session\s*:/i.test(one))
  if (at >= 0) {
    lines[at] = line

    return lines.join('\n')
  }
  const under = ['Executor', 'Branch', 'Repo'].map(word => lines.findIndex(one => new RegExp(`^\\s*[-*]?\\s*${word}\\b[^:]*:`, 'i').test(one))).find(found => found >= 0)
  if (under !== undefined) {
    lines.splice(under + 1, 0, line)

    return lines.join('\n')
  }

  return `${brief.replace(/\n*$/, '')}\n${line}\n`
}

const taskFolderOf = (id: string): string => dirOf(id)
const briefOf = async ($: EngineInterface, id: string): Promise<string> => (await readText($, join(taskFolderOf(id), 'brief.md'))) ?? ''

/** Puts `conversation` first on the task's Session line (and `resume` as the id to wake it by, where given). */
async function keepConversation($: EngineInterface, id: string, conversation: string, resume?: string): Promise<void> {
  const brief = await briefOf($, id)
  if (brief === '') return
  const kept = sessionOf(brief)
  const newest = conversation.toLowerCase()
  if (resume === undefined && kept?.conversations[0] === newest) return
  const conversations = [newest, ...(kept?.conversations ?? []).filter(one => one !== newest)]
  await $.fs.write(join(taskFolderOf(id), 'brief.md'), withSessionLine(brief, sessionLineOf((resume ?? kept?.resume ?? newest).toLowerCase(), conversations)))
}

/** What the tools answer where the folder Claude must run in is not trusted. */
const untrustedText = (id: string, cwd: string): string =>
  `Not started: Claude does not trust ${cwd} yet, and a background session cannot ask. Ask the person whether to trust it; on their yes call ${TOOL_PREFIX}open_trust_window with task "${id}": a window opens there with Claude's own trust question. Tell them to accept it and then type /exit there, and try again once they say it is done.`

/**
 * Every full path on a brief's "Repo / worktree:" line (`E:\wt\a, E:\wt\b`),
 * the words around them left out; none for a placeholder or "none".
 */
export function reposOf(brief: string): string[] {
  const line = /^\s*[-*]?\s*Repo(?:\s*\/\s*worktree)?\s*:\s*(.+)$/im.exec(brief)
  if (line === null) return []
  const value = (line[1] ?? '').replace(/`/g, '')

  return [...value.matchAll(/(?:[A-Za-z]:[\\/]|\/)[^\s()<>,;`]*/g)].map(one => one[0].replace(/[.\\/]+$/, '')).filter(one => one !== '')
}

/**
 * Where a task's executor session runs, and the repos it is given with
 * --add-dir. A task folder outside the manager folder (under the task root):
 * the session starts there, the brief's repos added. An older task folder,
 * inside the manager folder (a session there would read the manager's
 * CLAUDE.md): the session starts in the first repo, as before.
 */
async function placeOf($: EngineInterface, id: string): Promise<{ cwd: string; addDirs: string[]; isTaskDir: boolean } | undefined> {
  const dir = dirOf(id)
  const repos = reposOf(await briefOf($, id))
  if (!isInManager(dir)) return { cwd: dir, addDirs: repos, isTaskDir: true }
  const [first, ...rest] = repos

  return first === undefined ? undefined : { cwd: first, addDirs: rest, isTaskDir: false }
}

/** Each repo as `--add-dir <repo>`, one flag each: the option takes several values, so a value after it must never be the prompt. */
export const addDirArgs = (dirs: readonly string[]): string[] => dirs.flatMap(dir => ['--add-dir', dir])

/** The $.store key: whether executor sessions read their repos' CLAUDE.md (through --add-dir); on unless the person turned it off. */
const REPO_MD_CHOICE = 'repo-claude-md'
/** The setting that makes a session read the CLAUDE.md of the folders added with --add-dir. */
const REPO_MD_ENV = 'CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD'

/** A task folder's CLAUDE.md: the task, and what to read first. Loaded at every start and after every /clear. */
export function taskClaudeMdOf(id: string, repos: readonly string[], isRepoMdOn: boolean): string {
  return [
    `# Task ${id}`,
    '',
    '(Written by the dispatch mod each time the executor starts; changes here are not kept.)',
    '',
    `You are the executor of task ${id}. This folder is its task folder: brief.md, progress.md, hand-off notes and reports.`,
    '',
    'Before anything else, read brief.md and progress.md in this folder, and the newest note in hand-off\\ if there is one.',
    ...(repos.length > 0 ? ['', `The task's repo${repos.length > 1 ? 's' : ''}, added to this session: ${repos.join(', ')}. Work there.`] : []),
    ...(repos.length > 0 && !isRepoMdOn ? [`Read the CLAUDE.md of ${repos.length > 1 ? 'each repo' : 'the repo'} too, where there is one.`] : []),
    '',
  ].join('\n')
}

/** The person's own rules, in the manager folder: the manager's CLAUDE.md imports them, and the task root's CLAUDE.md is a copy. */
const SHARED_RULES = 'my-rules.md'

/** The task root's CLAUDE.md: a copy of the person's rules (a session in a task folder reads it as its parent's). */
export const rootClaudeMdOf = (rulesPath: string, rules: string): string =>
  `<!-- Written by the dispatch mod: a copy of ${rulesPath}. Change that file, not this one. -->\n\n${rules.replace(/\s*$/, '')}\n`

/** Keeps the task root's CLAUDE.md a copy of the person's rules (manager, session mode). */
async function keepRootRules($: EngineInterface): Promise<void> {
  if (!here.isManager || here.mode !== 'session' || here.folder === undefined || here.taskRoot === undefined) return
  const rulesPath = join(here.folder, SHARED_RULES)
  const rules = await readText($, rulesPath)
  if (rules === undefined) return
  const path = join(here.taskRoot, 'CLAUDE.md')
  const text = rootClaudeMdOf(rulesPath, rules)
  if ((await readText($, path)) !== text) await $.fs.write(path, text)
}

/**
 * The hand-off settings of a task folder, where it has none yet: those of
 * its repo (else of the manager folder), with the notes in the task folder's
 * hand-off folder. The hand-off mod in the executor's session reads them (its
 * project is the task folder), its auto hand-off too.
 */
async function keepTaskHandoffPlace($: EngineInterface, dir: string, repo: string | undefined): Promise<void> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  if (home === undefined) return
  const path = join(home, '.claude', 'hand-off-places.json')
  let places: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse((await readText($, path)) ?? '{}')
    if (parsed !== null && typeof parsed === 'object') places = parsed as Record<string, unknown>
  } catch {
    return
  }
  const entryOf = (folder: string | undefined): unknown => (folder === undefined ? undefined : Object.entries(places).find(([key]) => keyOf(key) === keyOf(folder))?.[1])
  if (entryOf(dir) !== undefined) return
  const base = entryOf(repo) ?? entryOf(here.folder)
  const notes = join(dir, 'hand-off')
  // Marked as made by the mod: the person has not set this task's own settings yet (hand-off's setup writes them without the mark).
  places[dir.replace(/[\\/]+$/, '').toLowerCase()] = { ...(base !== null && typeof base === 'object' ? (base as Record<string, unknown>) : {}), folder: notes, madeBy: MADE_BY_DISPATCH }
  await $.fs.write(path, `${JSON.stringify(places, null, 2)}\n`)
}

/** With DISPATCH_FOLDER set (a manager run with --plugin-dir), executors load this same copy of the mod; else nothing. */
async function pluginDirArgs($: EngineInterface): Promise<string[]> {
  if ((await envFolder($)) === undefined) return []
  const root: unknown = $.plugin.root
  if (typeof root !== 'string' || root === '') return []

  return ['--plugin-dir', root.replace(/\//g, '\\')]
}

/** The modes an executor may be started in; bypassPermissions is never passed on. */
const EXECUTOR_PERMISSION_MODES = ['auto', 'default', 'acceptEdits', 'plan', 'dontAsk'] as const
const DEFAULT_PERMISSION_MODE = 'auto'

/** The executor's mode, from `permissions.defaultMode` in executor-settings.json; auto where none (or one not allowed) is set. */
export function permissionModeOf(settingsText: string | undefined): string {
  try {
    const mode = (JSON.parse(settingsText ?? '{}') as { permissions?: { defaultMode?: unknown } }).permissions?.defaultMode

    return typeof mode === 'string' && (EXECUTOR_PERMISSION_MODES as readonly string[]).includes(mode) ? mode : DEFAULT_PERMISSION_MODE
  } catch {
    return DEFAULT_PERMISSION_MODE
  }
}

/** The executor's model as `claude --model` takes it; nothing for inherit (the CLI's own). */
const modelArgs = (): string[] => (here.model === 'inherit' ? [] : ['--model', here.model])

/** The first message an executor session gets: the manager's, with the task folder. */
export const firstMessageOf = (message: string, taskFolder: string): string => `${message.trim()}\n\nTask folder: ${taskFolder}`

/** start_executor: a new background session for the task, its Session line kept, the message sent to it. */
async function startExecutor($: EngineInterface, id: string, message: string): Promise<string> {
  if (here.folder === undefined) return 'No manager folder.'
  if (!(await $.fs.exists(join(dirOf(id), 'brief.md')).catch(() => false))) return `Not started: ${id} has no brief.md in ${dirOf(id)} yet. Write the brief there first.`
  const place = await placeOf($, id)
  if (place === undefined) return `Not started: ${id}'s brief.md names no "Repo / worktree:" path, and its folder is inside the manager folder, so the executor runs in the repo. Add it first.`
  const { cwd, addDirs } = place
  const name = sessionNameOf(id)
  if (liveOf(await listSessions($), id) !== undefined) return `${name} is already running: send it the message with ${TOOL_PREFIX}send_executor.`
  if (place.isTaskDir) {
    const isRepoMdOn = (await $.store.get(REPO_MD_CHOICE).catch(() => undefined)) !== 'off'
    await $.fs.write(join(cwd, 'CLAUDE.md'), taskClaudeMdOf(id, addDirs, isRepoMdOn)).catch(() => undefined)
    if (here.hasHandoff) await keepTaskHandoffPlace($, cwd, addDirs[0]).catch(() => undefined)
    await keepRootRules($).catch(() => undefined)
  }
  const ran = await claude(
    $,
    [
      '--bg',
      // First, one flag per repo: --add-dir takes several values, and the next flag ends them.
      ...addDirArgs(addDirs),
      '--name',
      name,
      '--permission-mode',
      permissionModeOf(await readText($, join(here.folder, ...EXECUTOR_SETTINGS_FILE))),
      ...(await pluginDirArgs($)),
      '--settings',
      join(here.folder, ...EXECUTOR_SETTINGS_FILE),
      '--append-system-prompt-file',
      join(here.folder, ...EXECUTOR_RULES_FILE),
      ...modelArgs(),
    ],
    cwd,
    60_000,
  )
  if (ran === undefined) return 'Not started: the claude command could not be run.'
  if (/not trusted/i.test(ran.out)) return untrustedText(id, trustDirOf(cwd))
  const short = /backgrounded\s*·\s*([0-9a-f]{8})/i.exec(ran.out)?.[1]
  if (short === undefined) return `Not started: claude answered "${ran.out.trim().slice(0, 300)}".`
  const listed = await waitListed($, one => one.id === short)
  const sessionId = listed?.sessionId?.toLowerCase()
  if (sessionId === undefined) return `${name} started (${short}) but does not show in the session list yet; try ${TOOL_PREFIX}send_executor in a moment.`
  await keepConversation($, id, sessionId, sessionId)
  const sent = await $.session.send({ to: name, text: firstMessageOf(message, taskFolderOf(id)) }).catch((error: unknown) => ({ isDelivered: false as const, reason: String(error) }))

  return sent.isDelivered
    ? `Started ${name} (session ${sessionId}, in ${cwd}${addDirs.length > 0 ? `, with ${addDirs.join(', ')}` : ''}) and gave it the message. Its report comes back here as "[dispatch] Report from ${id}". The brief's Session line keeps the session.`
    : `Started ${name} (session ${sessionId}, in ${cwd}), but the message was not delivered: ${sent.reason}`
}

/** send_executor: the message to the task's executor session, woken from its saved session first where it is not running. */
async function sendExecutor($: EngineInterface, id: string, message: string): Promise<string> {
  const name = sessionNameOf(id)
  let woke = ''
  if (liveOf(await listSessions($), id) === undefined) {
    const kept = sessionOf(await briefOf($, id))
    if (kept === undefined) return `${id} has no executor session yet: start one with ${TOOL_PREFIX}start_executor.`
    const cwd = (await placeOf($, id))?.cwd ?? here.folder
    // Its full first id and no other flag: the same session, with its saved options (a short id or any flag starts a copy).
    const ran = await claude($, ['--bg', '--resume', kept.resume], cwd, 60_000)
    if (ran !== undefined && /not trusted/i.test(ran.out)) return untrustedText(id, trustDirOf(cwd ?? ''))
    if ((await waitListed($, one => (one.name ?? '').toLowerCase() === name.toLowerCase())) === undefined)
      return `Not delivered: ${name} could not be woken (claude answered "${(ran?.out ?? '').trim().slice(0, 300)}").`
    woke = ' (woken from its saved session first)'
  }
  const sent = await $.session.send({ to: name, text: message }).catch((error: unknown) => ({ isDelivered: false as const, reason: String(error) }))

  return sent.isDelivered ? `Delivered to ${name}${woke}. Its report comes back here as "[dispatch] Report from ${id}".` : `Not delivered to ${name}: ${sent.reason}`
}

/** stop_executor: ends the task's executor session; its conversation is kept, and send_executor wakes it. */
async function stopExecutor($: EngineInterface, id: string): Promise<string> {
  const live = liveOf(await listSessions($), id)
  if (live?.id === undefined) return `${sessionNameOf(id)} is not running.`
  const ran = await claude($, ['stop', live.id])

  return ran?.exitCode === 0 ? `Stopped ${sessionNameOf(id)}; ${TOOL_PREFIX}send_executor wakes it again.` : `Could not stop ${sessionNameOf(id)}: ${(ran?.out ?? '').trim().slice(0, 300)}`
}

// ---- notes ---------------------------------------------------------------------
//
// The person's notes, in the manager folder's notes.md, one per line:
// `- yyyy-MM-dd [task] 📌 text` (the task and 📌, pinned, optional). The pane
// shows them above the cards: pinned ones always, the rest under the NOTES
// header. ✕ moves a note to notes-deleted.md with the time it was deleted,
// never shown, so the manager can put it back on request.

const NOTES_FILE = 'notes.md'
const NOTES_DELETED_FILE = 'notes-deleted.md'
const PIN_GLYPH = '📌'
/** What ＋ on the NOTES header puts in the prompt: the person types the note and sends it. */
const NOTE_COMMAND = '/dispatch note '
const NOTES_HEAD = '# Notes\n\nOne note per line: `- yyyy-MM-dd [task] 📌 text` (the task and 📌, pinned, optional). The DISPATCH pane shows them; ✕ there moves a note to notes-deleted.md.\n\n'

export type Note = { date: string; task?: string; text: string; isPinned: boolean; line: string }

/** The notes in a notes.md, in file order; any other line is left out. */
export function notesOf(text: string): Note[] {
  return text.split(/\r?\n/).flatMap(line => {
    const match = /^- (\d{4}-\d\d-\d\d)(?: \[([^\]]+)\])?( 📌)? (.+)$/u.exec(line.trimEnd())
    if (match === null) return []
    const task = match[2]?.trim()

    return [{ date: match[1] as string, ...(task === undefined || task === '' ? {} : { task }), text: (match[4] as string).trim(), isPinned: match[3] !== undefined, line: line.trimEnd() }]
  })
}

/** A note as its notes.md line. */
export const noteLineOf = (note: Omit<Note, 'line'>): string => `- ${note.date}${note.task === undefined ? '' : ` [${note.task}]`}${note.isPinned ? ` ${PIN_GLYPH}` : ''} ${note.text.replace(/\s*\r?\n\s*/g, ' ').trim()}`

/** `/dispatch note` text: an optional leading `[<id>]`, then the note. */
export function noteInputOf(input: string): { task?: string; text: string } {
  const match = /^\s*\[([^\]]+)\]\s*(.*)$/s.exec(input)
  const task = match?.[1]?.trim()

  return match === null || task === undefined || task === '' ? { text: input.trim() } : { task, text: (match[2] ?? '').trim() }
}

/** Reads notes.md into the pane's state; redraws where it changed. */
async function readNotes($: EngineInterface): Promise<void> {
  if (here.folder === undefined) return
  const notes = notesOf((await readText($, join(here.folder, NOTES_FILE))) ?? '')
  if (JSON.stringify(notes) === JSON.stringify(here.notes)) return
  here.notes = notes
  $.ui.invalidate('ui.render')
}

/** Adds a note at the end of notes.md (made with its head where there is none). */
async function addNote($: EngineInterface, input: string, at: Date): Promise<string> {
  if (here.folder === undefined) return 'No manager folder yet.'
  const { task, text } = noteInputOf(input)
  if (text === '') return 'Nothing to note: /dispatch note [<id>] <text>'
  const path = join(here.folder, NOTES_FILE)
  const before = (await readText($, path)) ?? NOTES_HEAD
  const line = noteLineOf({ date: stampOf(at).slice(0, 10), ...(task === undefined ? {} : { task }), text, isPinned: false })
  await $.fs.write(path, `${before}${before.endsWith('\n') ? '' : '\n'}${line}\n`)
  await readNotes($)

  return `Noted in ${path}: ${line.slice(2)}`
}

/** 📌 or ✕ on a note: re-reads notes.md and changes that line (the first line equal to it); ✕ moves it to notes-deleted.md with the time. */
async function changeNote($: EngineInterface, note: Note, change: 'pin' | 'delete', at: Date): Promise<void> {
  if (here.folder === undefined) return
  const path = join(here.folder, NOTES_FILE)
  const lines = ((await readText($, path)) ?? '').split('\n')
  const index = lines.findIndex(line => line.trimEnd() === note.line)
  if (index < 0) return
  if (change === 'pin') lines[index] = noteLineOf({ ...note, isPinned: !note.isPinned })
  else {
    lines.splice(index, 1)
    const deletedPath = join(here.folder, NOTES_DELETED_FILE)
    const deleted = (await readText($, deletedPath)) ?? '# Deleted notes\n\nOne per line: `- <deleted at> | <the note as it was in notes.md>`. The manager puts one back on request.\n\n'
    await $.fs.write(deletedPath, `${deleted}${deleted.endsWith('\n') ? '' : '\n'}- ${stampOf(at)} | ${note.line.slice(2)}\n`)
  }
  await $.fs.write(path, lines.join('\n'))
  await readNotes($)
}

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
async function deleteTask($: EngineInterface, id: string): Promise<string> {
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
function trustDirOf(cwd: string): string {
  const root = here.taskRoot

  return root !== undefined && keyOf(cwd).startsWith(`${keyOf(root)}/`) ? root : cwd
}

/** open_trust_window: a PowerShell window running claude in the folder to trust, so the person answers Claude's own trust question. */
async function openTrustWindow($: EngineInterface, id: string): Promise<string> {
  const place = await placeOf($, id)
  if (place === undefined) return `${id}'s brief.md names no repo.`
  const cwd = trustDirOf(place.cwd)
  const quoted = cwd.replace(/'/g, "''")
  const ran = await $.process
    .run(['powershell.exe', '-NoProfile', '-Command', `Start-Process powershell.exe -WorkingDirectory '${quoted}' -ArgumentList '-NoExit','-Command','claude'`], { timeoutMs: 30_000 })
    .catch(() => undefined)
  if (ran === undefined || ran.exitCode !== 0) return `No window could be opened. The person can run claude in ${cwd} themselves and accept its trust question.`

  return `A window opened in ${cwd} running Claude. The person accepts its trust question there, then types /exit. Then start the executor again.`
}

// ---- snapshots ----------------------------------------------------------------
//
// A task packed into one readable file, <task root>\_snapshots\<id>-<date>-<time>.md:
// its brief.md (with an exact "Repo / worktree:" line), progress.md and hand-off
// note, the repo, branch and HEAD, its tasks.md row and its open questions.
// /dispatch restore (or ≡ RESTORE) brings it back as <task root>\<id>.

const SNAPSHOTS = '_snapshots'
const RESTORE_KEY = ' ≡ RESTORE '
/** What 📸 puts in the prompt: the manager has the executor hand off, then packs the task. */
export const snapshotText = (id: string): string => `Snapshot ${id}`

export type Snapshot = {
  id: string
  taken: string
  from: string
  repo: string
  branch: string
  head: string
  note: string
  row: string
  questions: string[]
  /** brief.md, progress.md, hand-off/<note> and the task folder's other files, as they are written back. */
  files: { name: string; text: string }[]
  /** The task folder's files left out, each with why (said in the head; nothing to restore). */
  skipped?: string[]
}

/** What the repo, branch and HEAD say in a snapshot of a task with no repo of its own. */
export const NO_REPO = 'none'

/** A snapshot's file name: <id>-<yyyy-mm-dd>-<hhmm>.md. */
export const snapshotNameOf = (id: string, at: Date): string => `${id}-${stampOf(at).replace(' ', '-').replace(':', '')}.md`

/** The kinds of secret the packing refuses, each found by its look. */
const SECRET_LOOKS: { kind: string; look: RegExp }[] = [
  { kind: 'private key', look: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { kind: 'AWS access key', look: /\bAKIA[0-9A-Z]{16}\b/ },
  { kind: 'GitHub token', look: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/ },
  { kind: 'Slack token', look: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { kind: 'API key (sk-)', look: /\bsk-[A-Za-z0-9_-]{20,}/ },
  { kind: 'JWT', look: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { kind: 'password in a connection string', look: /\b(?:password|pwd)\s*=\s*(?!<|\$|\{|\*)[^;\s'"]{4,}/i },
]
/** A secret-like name given a value: `ApiKey = "a1b2..."`, `token: ...`. Placeholders (<...>, ${...}, ***) are not values. */
const SECRET_SETTING = /\b(password|passwd|secret|client[_-]?secret|api[_-]?key|access[_-]?key|auth[_-]?key|private[_-]?key|token)\b["']?\s*[:=]\s*["']?([^\s"',;)]+)/gi

/**
 * What in `text` looks like a key, a token or a password: the file, the line
 * and the kind, never the value itself.
 */
export function secretsOf(text: string, file: string): { file: string; line: number; kind: string }[] {
  const found: { file: string; line: number; kind: string }[] = []
  text.split(/\r?\n/).forEach((line, at) => {
    for (const { kind, look } of SECRET_LOOKS) if (look.test(line)) found.push({ file, line: at + 1, kind })
    for (const match of line.matchAll(SECRET_SETTING)) {
      const value = match[2] ?? ''
      const isPlaceholder = /^(?:<.*|\$.*|\{.*|\*+|x{3,}.*|%.*|\.\.\.|none|null|true|false|undefined)$/i.test(value)
      const isValueLike = value.length >= 20 || (value.length >= 8 && /[A-Za-z]/.test(value) && /\d/.test(value))
      if (!isPlaceholder && isValueLike) found.push({ file, line: at + 1, kind: `value of ${match[1] ?? 'a secret setting'}` })
    }
  })

  return found
}

/** A fence of tildes longer than any run in `text`, so the text never ends it. */
const fenceOf = (text: string): string => '~'.repeat(Math.max(4, ...[...text.matchAll(/~+/g)].map(run => run[0].length + 1)))

/** The snapshot as its file: a head to read, then each file whole in a fence. */
export function snapshotTextOf(one: Snapshot): string {
  const lines = [
    `# Snapshot: ${one.id}`,
    '',
    'Written by the dispatch mod. `/dispatch restore <this file>` (or ≡ RESTORE in the DISPATCH pane) brings the task back.',
    '',
    `- Task: ${one.id}`,
    `- Taken: ${one.taken}`,
    `- From: ${one.from}`,
    `- Repo / worktree: ${one.repo}`,
    `- Branch: ${one.branch}`,
    `- HEAD: ${one.head}`,
    `- Hand-off note: ${one.note}`,
    ...((one.skipped ?? []).length > 0 ? [`- Skipped: ${(one.skipped ?? []).join('; ')}`] : []),
    // Format 2: each file between its fences exactly as it is (an older snapshot ended each with one newline).
    '- Format: 2',
    '',
    '## tasks.md row',
    '',
    one.row === '' ? '(none)' : one.row,
    '',
    '## Questions for the person',
    '',
    ...(one.questions.length === 0 ? ['- (none)'] : one.questions.map(question => `- ${question}`)),
    '',
    '## Files',
    '',
  ]
  for (const file of one.files) {
    const fence = fenceOf(file.text)
    lines.push(`<!-- snapshot-file: ${file.name} -->`, fence, file.text.replace(/\r\n/g, '\n'), fence, '')
  }

  return lines.join('\n')
}

/** The files a snapshot may write back: a path inside the task folder, plain names, no `.` or `..` part, at most six deep. */
export const isSnapshotFileName = (name: string): boolean => /^[\w. -]+(?:\/[\w. -]+){0,5}$/.test(name) && !name.split('/').some(part => part === '.' || part === '..' || part.trim() === '')

/** A snapshot file read back; undefined where it is none. */
export function snapshotOf(text: string): Snapshot | undefined {
  const plain = text.replace(/\r\n/g, '\n')
  const filesAt = plain.indexOf('\n## Files\n')
  const head = filesAt < 0 ? plain : plain.slice(0, filesAt)
  const field = (name: string): string => new RegExp(`^- ${name}: (.*)$`, 'm').exec(head.split('\n## tasks.md row')[0] ?? '')?.[1]?.trim() ?? ''
  const id = field('Task')
  if (!/^# Snapshot: /.test(plain) || !/^[\w.-]+$/.test(id)) return undefined
  const rowPart = /\n## tasks\.md row\n([\s\S]*?)\n## /.exec(head)?.[1] ?? ''
  const row = rowPart.split('\n').find(line => line.trim().startsWith('|'))?.trim() ?? ''
  const questionPart = /\n## Questions for the person\n([\s\S]*)$/.exec(head)?.[1] ?? ''
  const questions = questionPart
    .split('\n')
    .map(line => line.trim().replace(/^[-*]\s+/, ''))
    .filter(line => line !== '' && !/^\(?none\)?$/i.test(line))
  const files: { name: string; text: string }[] = []
  if (filesAt >= 0) {
    const isExact = field('Format') === '2'
    for (const match of plain.slice(filesAt).matchAll(/<!-- snapshot-file: (.+?) -->\n(~{4,})\n([\s\S]*?)\n\2(?:\n|$)/g)) {
      const name = (match[1] ?? '').trim()
      if (isSnapshotFileName(name)) files.push({ name, text: isExact ? (match[3] ?? '') : `${match[3] ?? ''}\n` })
    }
  }
  const skipped = field('Skipped')

  return {
    id,
    taken: field('Taken'),
    from: field('From'),
    repo: field('Repo / worktree'),
    branch: field('Branch'),
    head: field('HEAD'),
    note: field('Hand-off note'),
    row,
    questions,
    files,
    ...(skipped === '' ? {} : { skipped: skipped.split('; ') }),
  }
}

/**
 * The brief as a snapshot keeps it: an exact "Repo / worktree:" line (the
 * repo's full path alone) and "Branch:" line; what the lines said before,
 * where it was more, kept on a line of its own after each.
 */
export function snapshotBriefOf(brief: string, repo: string, branch: string): string {
  const lines = brief.replace(/\r\n/g, '\n').split('\n')
  const put = (look: RegExp, label: string, value: string, after: RegExp): void => {
    const at = lines.findIndex(line => look.test(line))
    if (at >= 0) {
      const before = (lines[at] ?? '').replace(look, '').trim()
      const kept = before !== '' && before !== value ? [`- ${label} notes (before the snapshot): ${before}`] : []
      lines.splice(at, 1, `- ${label === 'Repo' ? 'Repo / worktree' : label}: ${value}`, ...kept)

      return
    }
    const near = lines.findIndex(line => after.test(line))
    lines.splice(near >= 0 ? near + 1 : Math.min(2, lines.length), 0, `- ${label === 'Repo' ? 'Repo / worktree' : label}: ${value}`)
  }
  put(/^\s*[-*]?\s*Repo(?:\s*\/\s*worktree)?\s*:\s*/i, 'Repo', repo, /^\s*[-*]?\s*(?:Jira|Ticket)\s*:/i)
  put(/^\s*[-*]?\s*Branch\s*:\s*/i, 'Branch', branch, /^\s*[-*]?\s*Repo \/ worktree\s*:/i)

  return lines.join('\n')
}

/** The brief as a restore writes it: no Session or Executor line (those were the old task's), where it came from after Branch. */
export function restoredBriefOf(brief: string, path: string): string {
  const lines = brief
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter(line => !/^\s*[-*]?\s*(?:Session|Executor)\s*:/i.test(line))
  const at = lines.findIndex(line => /^\s*[-*]?\s*Branch\s*:/i.test(line))
  lines.splice(at >= 0 ? at + 1 : Math.min(2, lines.length), 0, `- Restored from: ${path}`)

  return lines.join('\n')
}

/** The task's row in tasks.md as it stands ('' where none). */
export function rowLineOf(tasks: string, id: string): string {
  return tasks.split(/\r?\n/).find(line => line.trim().startsWith('|') && (line.trim().replace(/^\|/, '').split('|')[0] ?? '').trim().toLowerCase() === id.toLowerCase())?.trim() ?? ''
}

/** tasks.md with `row` added after the table's last row (or a new table where it has none). */
export function withRow(tasks: string, row: string): string {
  const lines = tasks.replace(/\r\n/g, '\n').split('\n')
  let last = -1
  lines.forEach((line, at) => {
    if (line.trim().startsWith('|')) last = at
  })
  if (last < 0) return `${tasks.replace(/\s*$/, '')}\n\n| Id | Status | Where | Waiting on | Updated |\n|---|---|---|---|---|\n${row}\n`
  lines.splice(last + 1, 0, row)

  return lines.join('\n')
}

/** The restored row: status running (an executor goes on with it), updated today; the rest as it was. */
export function restoredRowOf(row: string, id: string, today: string): string {
  const cells = row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
  const [, , where = '-', waiting = '-'] = cells

  return `| ${id} | running | ${where} | ${waiting === '' ? '-' : waiting} | ${today} |`
}

/**
 * The brief's repo where its "Repo / worktree:" line is exact (full paths and
 * nothing more); undefined where the line says more, which a snapshot must
 * not guess from (a path in prose may be another task's repo).
 */
export function exactRepoOf(brief: string): string | undefined {
  const line = /^\s*[-*]?\s*Repo(?:\s*\/\s*worktree)?\s*:\s*(.+)$/im.exec(brief)
  const value = (line?.[1] ?? '').replace(/`/g, '')
  const repos = reposOf(brief)
  const rest = repos.reduce((left, one) => left.replace(one, ''), value).replace(/[\s,;\\/.]+/g, '')

  return repos.length > 0 && rest === '' ? repos[0] : undefined
}

const isFullPath = (path: string): boolean => /^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(path)
const folderNameOf = (path: string): string => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''

/** One line of git's answer in `repo`, or undefined where git failed there. */
async function gitLine($: EngineInterface, repo: string, args: string[]): Promise<string | undefined> {
  const ran = await $.process.run(['git', ...args], { cwd: repo, timeoutMs: 30_000 }).catch(() => undefined)
  if (ran === undefined || ran.exitCode !== 0) return undefined
  const line = ran.stdout.trim().split(/\r?\n/)[0]?.trim() ?? ''

  return line === '' ? undefined : line
}

// ---- commit and push, run by the mod on the person's press ----------------
//
// An executor never commits or pushes: on "Commit <id>" / "Push <id>" it
// writes a plan into its task folder. The card's ✓ / ↑ key, with a plan
// there, shows it in the question dialog; on the person's yes the mod runs git
// itself (no model between the yes and git). A used plan is marked done.

const COMMIT_PLAN_FILE = 'commit-plan.json'
const PUSH_PLAN_FILE = 'push-plan.json'

export type CommitPlan = { repo: string; branch: string; head: string; files: string[]; message: string; author: { name: string; email: string } }
export type PushPlan = { repo: string; branch: string; remote: string }

const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

/**
 * A plan file read: none (no file, empty, or done already), a usable plan
 * (with notes for the question, such as keys the mod does not use), or what is
 * wrong with it, each problem naming its key, for a toast.
 */
export type PlanRead<T> = undefined | { plan: T; notes: string[] } | { problems: string[] }

/** The JSON object of a waiting plan file; undefined where there is none or it is done. */
function planObjectOf(text: string | undefined): undefined | { object: Record<string, unknown> } | { problems: string[] } {
  if (text === undefined || text.trim() === '') return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return { problems: [`not valid JSON (${firstLineOf(error instanceof Error ? error.message : String(error))})`] }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { problems: ['not a JSON object'] }
  const object = parsed as Record<string, unknown>

  return object.done !== undefined ? undefined : { object }
}

/** What is wrong with a required text key, or undefined. */
const textProblemOf = (object: Record<string, unknown>, key: string): string | undefined =>
  object[key] === undefined ? `"${key}" missing` : textOf(object[key]) === undefined ? `"${key}" is not a text` : undefined

/** An author (or committer) as {"name", "email"} or as "Name <email>"; undefined where it is neither. */
export function personOf(value: unknown): { name: string; email: string } | undefined {
  if (typeof value === 'string') {
    const match = /^\s*(.*?)\s*<\s*([^<>\s]+@[^<>\s]+)\s*>\s*$/.exec(value)
    const name = textOf(match?.[1])

    return match === null || name === undefined ? undefined : { name, email: match[2] as string }
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const [name, email] = [(value as Record<string, unknown>).name, (value as Record<string, unknown>).email].map(textOf)

  return name === undefined || email === undefined || !email.includes('@') ? undefined : { name, email }
}

const COMMIT_PLAN_KEYS = new Set(['repo', 'branch', 'head', 'files', 'message', 'author', 'committer'])
const PUSH_PLAN_KEYS = new Set(['repo', 'branch', 'remote'])

/** Keys the mod does not use, said in the question (never a refusal). */
function unusedKeysNote(object: Record<string, unknown>, known: Set<string>, why: string): string[] {
  const unused = Object.keys(object).filter(key => !known.has(key))

  return unused.length === 0 ? [] : [`Not used from the plan: ${unused.join(', ')} (${why})`]
}

/**
 * A commit plan read. Taken as well: an author written "Name <email>", a head
 * shortened to 7 or more hex digits (it must start the repo's HEAD), and a
 * committer equal to the author. Refused, naming the key: a missing or
 * malformed key, a committer other than the author.
 */
export function readCommitPlan(text: string | undefined): PlanRead<CommitPlan> {
  const read = planObjectOf(text)
  if (read === undefined || 'problems' in read) return read
  const plan = read.object
  const problems = ['repo', 'branch', 'message'].map(key => textProblemOf(plan, key)).filter((one): one is string => one !== undefined)
  const head = textOf(plan.head)
  if (plan.head === undefined) problems.push('"head" missing')
  else if (head === undefined || !/^[0-9a-f]{7,40}$/i.test(head)) problems.push(`"head" is not a commit sha (7 to 40 hex digits): ${JSON.stringify(plan.head)}`)
  const files = Array.isArray(plan.files) ? plan.files.map(textOf) : undefined
  if (plan.files === undefined) problems.push('"files" missing')
  else if (files === undefined || files.length === 0) problems.push('"files" is not a list of paths')
  else if (files.some(one => one === undefined)) problems.push('"files" holds an entry that is not a path')
  const author = personOf(plan.author)
  if (plan.author === undefined) problems.push('"author" missing')
  else if (author === undefined) problems.push('"author" is neither {"name": "...", "email": "..."} nor "Name <email>"')
  if (plan.committer !== undefined) {
    const committer = personOf(plan.committer)
    if (committer === undefined) problems.push('"committer" is neither {"name": "...", "email": "..."} nor "Name <email>"')
    else if (author !== undefined && (committer.name !== author.name || committer.email.toLowerCase() !== author.email.toLowerCase())) problems.push('"committer" differs from "author" (the mod commits with the author as committer too)')
  }
  if (problems.length > 0 || author === undefined || head === undefined || files === undefined) return { problems }

  return {
    plan: { repo: textOf(plan.repo) as string, branch: textOf(plan.branch) as string, head: head.toLowerCase(), files: files as string[], message: textOf(plan.message) as string, author },
    notes: unusedKeysNote(plan, COMMIT_PLAN_KEYS, 'the mod commits only; a push needs its own plan and ↑'),
  }
}

/** A push plan read (remote: origin where none is named); refused, naming the key, where repo or branch is missing or not a text. */
export function readPushPlan(text: string | undefined): PlanRead<PushPlan> {
  const read = planObjectOf(text)
  if (read === undefined || 'problems' in read) return read
  const plan = read.object
  const problems = ['repo', 'branch'].map(key => textProblemOf(plan, key)).filter((one): one is string => one !== undefined)
  if (plan.remote !== undefined && textOf(plan.remote) === undefined) problems.push('"remote" is not a text')
  if (problems.length > 0) return { problems }

  return { plan: { repo: textOf(plan.repo) as string, branch: textOf(plan.branch) as string, remote: textOf(plan.remote) ?? 'origin' }, notes: unusedKeysNote(plan, PUSH_PLAN_KEYS, 'the mod pushes that branch to that remote only') }
}

/** A commit plan as the executor wrote it; undefined where it is broken, incomplete, or done already. */
export function commitPlanOf(text: string | undefined): CommitPlan | undefined {
  const read = readCommitPlan(text)

  return read !== undefined && 'plan' in read ? read.plan : undefined
}

/** A push plan as the executor wrote it; undefined where it is broken, incomplete, or done already. */
export function pushPlanOf(text: string | undefined): PushPlan | undefined {
  const read = readPushPlan(text)

  return read !== undefined && 'plan' in read ? read.plan : undefined
}

/** A planned path as git lists it: forward slashes, no leading ./ or trailing slash. */
const gitPathOf = (file: string): string => file.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '')

/** Whether a path git listed falls under a planned path (that file, or a folder holding it); case ignored, as on Windows. */
const isUnder = (listed: string, planned: string): boolean => {
  const [path, spec] = [listed.toLowerCase(), gitPathOf(planned).toLowerCase()]

  return spec === '' || spec === '.' || path === spec || path.startsWith(`${spec}/`)
}

/** Why a planned file may not be committed: not a path inside the repo, or a local-only kind (.env…). */
export function planFileProblemOf(file: string): string | undefined {
  if (isFullPath(file) || /^[A-Za-z]:/.test(file)) return `${file}: a full path (the plan names files relative to the repo)`
  if (file.split(/[\\/]/).some(part => part === '..')) return `${file}: outside the repo`
  if (file.startsWith('-')) return `${file}: not a file name`
  if (/(^|[\\/])\.env(\.[^\\/]*)?$/i.test(file)) return `${file}: a local-only file (.env)`

  return undefined
}

/** The owner in a GitHub-like remote URL (https://host/<owner>/… or git@host:<owner>/…), undefined where none. */
export function remoteOwnerOf(url: string): string | undefined {
  return /^(?:[a-z+]+:\/\/(?:[^@/]+@)?[^/]+\/|[^@\s]+@[^:]+:)([^/]+)\//i.exec(url.trim())?.[1]
}

/** The repo of the brief's Repo line a plan names (matched ignoring case, slash direction and a trailing slash), as the line writes it. */
export const repoOnLineOf = (planned: string, repos: readonly string[]): string | undefined => repos.find(one => keyOf(one) === keyOf(planned))

/** git in `repo`: its answer, or undefined where it could not run. */
async function git($: EngineInterface, repo: string, args: string[], stdin?: string): Promise<{ code: number; out: string; err: string } | undefined> {
  const ran = await $.process.run(['git', ...args], { cwd: repo, timeoutMs: 60_000, ...(stdin === undefined ? {} : { stdin }) }).catch(() => undefined)

  return ran === undefined ? undefined : { code: ran.exitCode, out: ran.stdout, err: ran.stderr }
}

const firstLineOf = (text: string): string => text.trim().split(/\r?\n/)[0]?.trim() ?? ''

/** Asks the person; true only on the yes label (a dismissed dialog is a no). */
async function personSaysYes($: EngineInterface, question: string, yes: string, header: string): Promise<boolean> {
  const answer = await $.ui.ask(question, { options: [yes, 'Not now'], header }).catch(() => undefined)

  return answer === yes
}

/**
 * ✓ with a commit plan: checks it against the repo, shows it, and on the
 * person's yes commits exactly those files with that message and author.
 * Answers what to tell the person (a toast); undefined where there is no plan.
 */
export async function commitByPlan($: EngineInterface, id: string, repos: readonly string[]): Promise<string | undefined> {
  const planPath = join(taskFolderOf(id), COMMIT_PLAN_FILE)
  const read = readCommitPlan(await readText($, planPath))
  if (read === undefined) return undefined
  if ('problems' in read) return `${id}: not committed: ${COMMIT_PLAN_FILE} is wrong: ${read.problems.join('; ')}. Ask the executor for a new plan.`
  const { plan, notes } = read
  const repo = repoOnLineOf(plan.repo, repos)
  if (repo === undefined) return `${id}: not committed: the plan names ${plan.repo}, which is not on the brief's Repo line (${repos.join(', ') || 'none'})`
  const branch = await gitLine($, repo, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const head = await gitLine($, repo, ['rev-parse', 'HEAD'])
  // A shortened head is taken where it starts the repo's HEAD.
  if (branch !== plan.branch || head === undefined || !head.toLowerCase().startsWith(plan.head)) return `${id}: not committed: the repo moved since the plan (plan ${plan.branch} at ${plan.head.slice(0, 8)}, repo ${branch ?? '?'} at ${(head ?? '?').slice(0, 8)}). Ask the executor for a new plan.`
  const problems = plan.files.map(planFileProblemOf).filter((one): one is string => one !== undefined)
  if (problems.length > 0) return `${id}: not committed: ${problems.join('; ')}`
  const status = await git($, repo, ['status', '--porcelain=v1', '--untracked-files=all', '--', ...plan.files])
  if (status === undefined || status.code !== 0) return `${id}: not committed: git could not read ${repo}`
  /**
   * Where each planned path is: in the index or the working tree (git add
   * takes it, a removal on disk included), else only in HEAD (a deletion
   * staged by git rm: git add would fail on it, commit --only takes it from
   * HEAD), else nowhere (refused). A path with wildcards is left to git.
   */
  const present = await git($, repo, ['ls-files', '-z', '--cached', '--others', '--', ...plan.files])
  const committed = await git($, repo, ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', ...plan.files])
  if (present === undefined || present.code !== 0 || committed === undefined || committed.code !== 0) return `${id}: not committed: git could not read ${repo}`
  const listOf = (out: string): string[] => out.split('\0').filter(one => one !== '')
  const [here, inHead] = [listOf(present.out), listOf(committed.out)]
  const isPattern = (file: string): boolean => /[*?[]/.test(file)
  const toAdd = plan.files.filter(file => isPattern(file) || here.some(path => isUnder(path, file)))
  const nowhere = plan.files.filter(file => !toAdd.includes(file) && !inHead.some(path => isUnder(path, file)))
  if (nowhere.length > 0) return `${id}: not committed: not in HEAD, the index or the working tree: ${nowhere.join(', ')}`
  if (status.out.trim() === '') return `${id}: nothing to commit in the planned files`
  const author = `${plan.author.name} <${plan.author.email}>`
  const question = [
    `Commit in ${repo} (${plan.branch})?`,
    '',
    'Files:',
    ...status.out.trimEnd().split(/\r?\n/).map(line => `  ${line}`),
    '',
    'Message:',
    ...plan.message.trim().split(/\r?\n/).map(line => `  ${line}`),
    '',
    `Author and committer: ${author}`,
    ...notes,
    'Nothing is pushed.',
  ].join('\n')
  if (!(await personSaysYes($, question, 'Commit', 'Commit'))) return `${id}: not committed (your answer)`
  if (toAdd.length > 0) {
    const added = await git($, repo, ['add', '--', ...toAdd])
    if (added === undefined || added.code !== 0) return `${id}: not committed: git add failed: ${firstLineOf(added?.err ?? '')}`
  }
  const identity = ['-c', `user.name=${plan.author.name}`, '-c', `user.email=${plan.author.email}`]
  const made = await git($, repo, [...identity, 'commit', '--only', '-F', '-', '--', ...plan.files], `${plan.message.trim()}\n`)
  if (made === undefined || made.code !== 0) return `${id}: not committed: git commit failed: ${firstLineOf(made?.err || made?.out || '')}`
  const sha = (await gitLine($, repo, ['rev-parse', 'HEAD'])) ?? '?'
  await $.fs.write(planPath, `${JSON.stringify({ done: sha, at: new Date().toISOString(), plan }, null, 2)}\n`).catch(() => undefined)
  await $.prompt.fill({ text: `[${id}] committed ${sha.slice(0, 7)} "${firstLineOf(plan.message)}" (by ✓, not pushed)` }).catch(() => undefined)

  return `${id}: committed ${sha.slice(0, 7)}`
}

/**
 * ↑ with a push plan: checks the branch, shows the remote, its owner, the
 * account git would use and the commits, and on the person's yes pushes that
 * branch to that remote (never forced). Undefined where there is no plan.
 */
export async function pushByPlan($: EngineInterface, id: string, repos: readonly string[]): Promise<string | undefined> {
  const planPath = join(taskFolderOf(id), PUSH_PLAN_FILE)
  const read = readPushPlan(await readText($, planPath))
  if (read === undefined) return undefined
  if ('problems' in read) return `${id}: not pushed: ${PUSH_PLAN_FILE} is wrong: ${read.problems.join('; ')}. Ask the executor for a new plan.`
  const { plan, notes } = read
  const repo = repoOnLineOf(plan.repo, repos)
  if (repo === undefined) return `${id}: not pushed: the plan names ${plan.repo}, which is not on the brief's Repo line (${repos.join(', ') || 'none'})`
  const branch = await gitLine($, repo, ['rev-parse', '--abbrev-ref', 'HEAD'])
  if (branch !== plan.branch) return `${id}: not pushed: the plan pushes ${plan.branch}, the repo is on ${branch ?? '?'}`
  const url = await gitLine($, repo, ['remote', 'get-url', plan.remote])
  if (url === undefined) return `${id}: not pushed: no remote ${plan.remote} in ${repo}`
  const tracked = await gitLine($, repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/${plan.remote}/${plan.branch}`])
  const log = await git($, repo, ['log', '--oneline', '-20', tracked === undefined ? 'HEAD' : `${plan.remote}/${plan.branch}..HEAD`])
  const commits = (log?.out ?? '').trim()
  if (tracked !== undefined && commits === '') return `${id}: nothing to push`
  const account = await gitLine($, repo, ['config', '--get-urlmatch', 'credential.username', url])
  const question = [
    `Push ${plan.branch} of ${repo}?`,
    '',
    `Remote: ${plan.remote} ${url}`,
    `Owner: ${remoteOwnerOf(url) ?? '(not found in the URL)'}`,
    `Account (git config): ${account ?? '(none set; the credential helper decides)'}`,
    '',
    tracked === undefined ? 'New on the remote; its last commits:' : 'Commits not on the remote yet:',
    ...commits.split(/\r?\n/).map(line => `  ${line}`),
    '',
    ...notes,
    'Not forced.',
  ].join('\n')
  if (!(await personSaysYes($, question, 'Push', 'Push'))) return `${id}: not pushed (your answer)`
  const pushed = await git($, repo, ['push', plan.remote, plan.branch])
  if (pushed === undefined || pushed.code !== 0) return `${id}: not pushed: git push failed: ${firstLineOf(pushed?.err || pushed?.out || '')}`
  await $.fs.write(planPath, `${JSON.stringify({ done: true, at: new Date().toISOString(), plan }, null, 2)}\n`).catch(() => undefined)
  await $.prompt.fill({ text: `[${id}] pushed ${plan.branch} to ${plan.remote} (by ↑)` }).catch(() => undefined)

  return `${id}: pushed ${plan.branch} to ${plan.remote}`
}

/** The newest .md in `folder` (a task's hand-off folder), undefined where none. */
async function newestNoteIn($: EngineInterface, folder: string): Promise<string | undefined> {
  const entries = await $.fs.list(folder).catch(() => [])
  const notes = entries.filter(one => one.kind === 'file' && /\.md$/i.test(one.name)).sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name))

  return notes[0] === undefined ? undefined : join(folder, notes[0].name)
}

/** The task folder's own files a snapshot carries anyway (brief.md, progress.md) or leaves out as the mod's runtime files. */
const RUNTIME_FILES: Record<string, string> = { 'ctx.json': 'runtime', 'reports.jsonl': 'runtime', [GIVEN_FILE]: 'runtime', [COMMIT_PLAN_FILE]: 'a plan for this HEAD only', [PUSH_PLAN_FILE]: 'a plan for this HEAD only', 'CLAUDE.md': 'written by the mod at each start' }
/** A file bigger than this is left out of a snapshot. */
const SNAPSHOT_FILE_MAX = 256 * 1024
const BINARY_NAME = /\.(?:png|jpe?g|gif|bmp|ico|webp|pdf|zip|7z|gz|tgz|rar|exe|dll|so|dylib|bin|db|sqlite|pyc|class|jar|woff2?|ttf|otf|mp[34]|mov|avi|wav)$/i

/**
 * The task folder's other files (drafts and the like), as a snapshot carries
 * them: text files up to SNAPSHOT_FILE_MAX, six folders deep. Left out, each
 * with why: brief.md and progress.md (carried already), the mod's runtime
 * files, the hand-off folder (only the chosen note goes), hidden entries,
 * big or binary files, and names a restore could not write.
 */
async function extraFilesOf($: EngineInterface, folder: string): Promise<{ files: { name: string; text: string }[]; skipped: string[] }> {
  const files: { name: string; text: string }[] = []
  const skipped: string[] = []
  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    const entries = [...(await $.fs.list(dir).catch(() => []))].sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const name = `${prefix}${entry.name}`
      if (prefix === '' && (entry.name === 'brief.md' || entry.name === 'progress.md')) continue
      if (prefix === '' && entry.name === 'hand-off') {
        skipped.push('hand-off/ (only the chosen note)')
        continue
      }
      if (prefix === '' && RUNTIME_FILES[entry.name] !== undefined) {
        skipped.push(`${name} (${RUNTIME_FILES[entry.name] ?? ''})`)
        continue
      }
      if (entry.name.startsWith('.')) {
        skipped.push(`${name} (hidden)`)
        continue
      }
      if (entry.kind === 'dir') {
        if (depth >= 5) skipped.push(`${name}/ (too deep)`)
        else await walk(join(dir, entry.name), `${name}/`, depth + 1)
        continue
      }
      if (entry.kind !== 'file') {
        skipped.push(`${name} (not a plain file)`)
        continue
      }
      if (!isSnapshotFileName(name)) {
        skipped.push(`${name} (name)`)
        continue
      }
      if (entry.size > SNAPSHOT_FILE_MAX) {
        skipped.push(`${name} (${Math.round(entry.size / 1024)} KB, too big)`)
        continue
      }
      if (BINARY_NAME.test(entry.name)) {
        skipped.push(`${name} (binary)`)
        continue
      }
      const text = await readText($, join(dir, entry.name))
      if (text === undefined || text.includes('\u0000') || (text.match(/�/g)?.length ?? 0) > 2) {
        skipped.push(`${name} (${text === undefined ? 'unreadable' : 'binary'})`)
        continue
      }
      files.push({ name, text })
    }
  }
  await walk(folder, '', 0)

  return { files, skipped }
}

/** The brief says the task has no repo of its own: its "Repo / worktree:" line starts with none (or n/a, no repo). */
export const isNoRepoBrief = (brief: string): boolean => /^\s*[-*]?\s*Repo(?:\s*\/\s*worktree)?\s*:\s*(?:none|n\/a|no repo)\b/im.test(brief)

/**
 * Packs a task folder into a snapshot under <task root>\_snapshots. The note:
 * the one named (full, or within the task folder), else the newest in its
 * hand-off folder. The repo: the one named, else the brief's first. Refused,
 * with the reason, where any part is missing or something looks like a secret.
 */
export async function packSnapshot($: EngineInterface, dir: string, options: { id?: string; note?: string; repo?: string; isNoRepo?: boolean } = {}): Promise<{ path?: string; text: string }> {
  if (here.taskRoot === undefined) return { text: 'No snapshot: choose a task folder root first (≡ FOLDER › tasks ✎, or /dispatch taskroot <folder>); snapshots go to <root>\\_snapshots.' }
  const folder = dir.replace(/[\\/]+$/, '')
  const id = options.id ?? folderNameOf(folder)
  if (!/^[\w.-]+$/.test(id)) return { text: `No snapshot: "${id}" is no task id.` }
  const brief = await readText($, join(folder, 'brief.md'))
  if (brief === undefined) return { text: `No snapshot: there is no brief.md in ${folder}.` }
  const progress = (await readText($, join(folder, 'progress.md'))) ?? ''
  const named = options.note?.trim().replace(/^"(.*)"$/, '$1')
  const notePath = named === undefined || named === '' ? await newestNoteIn($, join(folder, 'hand-off')) : isFullPath(named) ? named : join(folder, named)
  const note = notePath === undefined ? undefined : await readText($, notePath)
  if (notePath === undefined || note === undefined) return { text: `No snapshot: ${notePath === undefined ? `no hand-off note in ${join(folder, 'hand-off')}` : `the hand-off note ${notePath} cannot be read`}. Hand the task off first (🤝), or name the note.` }
  // No repo of its own (--no-repo, or a brief whose Repo line says none): repo, branch and HEAD are recorded as none.
  const repoNamed = options.repo?.trim().replace(/^"(.*)"$/, '$1')
  const isNoRepo = options.isNoRepo === true || ((repoNamed === undefined || repoNamed === '') && isNoRepoBrief(brief))
  const repo = isNoRepo ? NO_REPO : (repoNamed || exactRepoOf(brief))?.replace(/[\\/]+$/, '')
  if (repo === undefined || repo === '') return { text: `No snapshot: the brief's "Repo / worktree:" line is not one exact path. Name the repo: /dispatch snapshot ${folder} --repo <full path> (or --no-repo for a task with none).` }
  if (!isNoRepo && !(await $.fs.exists(repo).catch(() => false))) return { text: `No snapshot: the repo ${repo} is not there.` }
  const branch = isNoRepo ? NO_REPO : await gitLine($, repo, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const head = isNoRepo ? NO_REPO : await gitLine($, repo, ['rev-parse', 'HEAD'])
  if (branch === undefined || head === undefined) return { text: `No snapshot: git cannot read the branch and HEAD in ${repo}.` }
  // The row: from the tasks.md of the manager folder the task folder is in (<manager>\tasks\<id>, also another manager's), else this manager's.
  const owner = /^(.*)[\\/]tasks[\\/][^\\/]+$/i.exec(folder)?.[1]
  const ownRow = owner === undefined ? '' : rowLineOf((await readText($, join(owner, 'tasks.md'))) ?? '', id)
  const tasks = ownRow !== '' ? ownRow : here.folder === undefined ? '' : ((await readText($, join(here.folder, 'tasks.md'))) ?? '')
  const noteName = folderNameOf(notePath)
  const extra = await extraFilesOf($, folder)
  const files = [
    { name: 'brief.md', text: snapshotBriefOf(brief, repo, branch) },
    { name: 'progress.md', text: progress },
    { name: `hand-off/${noteName}`, text: note },
    ...extra.files,
  ]
  const one: Snapshot = { id, taken: stampOf(new Date()), from: folder, repo, branch, head, note: noteName, row: rowLineOf(tasks, id), questions: progressOf(progress).questions, files, skipped: extra.skipped }
  const text = snapshotTextOf(one)
  const secrets = [...files.flatMap(file => secretsOf(file.text, file.name)), ...secretsOf(one.row, 'tasks.md row')]
  if (secrets.length > 0) {
    return { text: `No snapshot written: these look like secrets (values not shown):\n${secrets.map(one => `- ${one.file}, line ${one.line}: ${one.kind}`).join('\n')}\nTake them out of the files (a secret is named, never written), then snapshot again.` }
  }
  const store = join(here.taskRoot, SNAPSHOTS)
  let path = join(store, snapshotNameOf(id, new Date()))
  for (let more = 2; await $.fs.exists(path).catch(() => false); more++) path = join(store, snapshotNameOf(id, new Date()).replace(/\.md$/, `-${more}.md`))
  await $.fs.write(path, text)

  const carried = extra.files.length === 0 ? '' : `\nAlso carried (${extra.files.length}): ${extra.files.map(file => file.name).join(', ')}`
  const left = extra.skipped.length === 0 ? '' : `\nLeft out: ${extra.skipped.join('; ')}`

  return { path, text: `Snapshot of ${id} written: ${path}\n(${isNoRepo ? 'no repo of its own' : `repo ${repo}, branch ${branch}, HEAD ${head.slice(0, 8)}`}; note ${noteName})${carried}${left}` }
}

/** The snapshot files under the task root, newest first. */
async function listSnapshots($: EngineInterface): Promise<string[]> {
  if (here.taskRoot === undefined) return []
  const store = join(here.taskRoot, SNAPSHOTS)
  const entries = await $.fs.list(store).catch(() => [])

  return entries
    .filter(one => one.kind === 'file' && /\.md$/i.test(one.name))
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name))
    .map(one => join(store, one.name))
}

/**
 * Restores a snapshot as <task root>\<id>: the files written back, the row
 * added to tasks.md, and "[<id>] ... continue from the hand-off note" put in
 * the prompt for the person to send. Stops first, saying why, where the id
 * is taken or the repo is gone; where the branch or HEAD moved, unless `isAnyway`.
 */
export async function restoreSnapshot($: EngineInterface, path: string, isAnyway: boolean): Promise<string> {
  if (here.folder === undefined || here.taskRoot === undefined) return 'No restore: choose a task folder root first (≡ FOLDER › tasks ✎, or /dispatch taskroot <folder>).'
  const text = await readText($, path)
  const one = text === undefined ? undefined : snapshotOf(text)
  if (one === undefined) return `No restore: ${path} is ${text === undefined ? 'not there' : 'no dispatch snapshot'}.`
  const brief = one.files.find(file => file.name === 'brief.md')
  const note = one.files.find(file => file.name.startsWith('hand-off/'))
  if (brief === undefined || note === undefined) return `No restore: ${path} lacks its brief.md or hand-off note.`
  const dir = join(here.taskRoot, one.id)
  const stops: string[] = []
  if (here.board.tasks.some(task => task.id.toLowerCase() === one.id.toLowerCase()) || (await $.fs.exists(dir).catch(() => false))) stops.push(`the task ${one.id} is there already (tasks.md or ${dir}): remove or rename it first`)
  // A task with no repo of its own: no repo, branch or HEAD to check; its executor runs in the task folder alone.
  const isNoRepo = one.repo.toLowerCase() === NO_REPO
  const isRepo = isNoRepo || (one.repo !== '' && (await $.fs.exists(one.repo).catch(() => false)))
  if (!isRepo) stops.push(`the repo ${one.repo === '' ? '(none named)' : one.repo} is not there`)
  if (stops.length > 0) return `Restore of ${one.id} stopped:\n${stops.map(stop => `- ${stop}`).join('\n')}`
  const moved: string[] = []
  if (!isNoRepo) {
    const branch = await gitLine($, one.repo, ['rev-parse', '--abbrev-ref', 'HEAD'])
    const head = await gitLine($, one.repo, ['rev-parse', 'HEAD'])
    if (branch !== one.branch) moved.push(`branch: the snapshot has ${one.branch}, the repo is on ${branch ?? '(unreadable)'}`)
    if (head !== one.head) moved.push(`HEAD: the snapshot has ${one.head.slice(0, 8)}, the repo is at ${head?.slice(0, 8) ?? '(unreadable)'}`)
  }
  if (moved.length > 0 && !isAnyway) return `Restore of ${one.id} stopped, the repo moved since the snapshot:\n${moved.map(line => `- ${line}`).join('\n')}\nAsk the person. To restore all the same: /dispatch restore "${path}" anyway`
  for (const file of one.files) {
    const target = join(dir, ...file.name.split('/'))
    await $.fs.write(target, file.name === 'brief.md' ? restoredBriefOf(file.text, path) : file.text)
  }
  // No bookmark comes along: this side starts its count of given reports afresh, from its own reports.jsonl.
  const value = await $.store.get(DELIVERED).catch(() => undefined)
  if (typeof value === 'object' && value !== null && one.id.toLowerCase() in (value as Record<string, number>)) {
    const given = { ...(value as Record<string, number>) }
    delete given[one.id.toLowerCase()]
    await $.store.set(DELIVERED, given)
  }
  const tasksPath = join(here.folder, 'tasks.md')
  const tasks = (await readText($, tasksPath)) ?? ''
  await $.fs.write(tasksPath, withRow(tasks, restoredRowOf(one.row === '' ? `| ${one.id} | | ${one.repo} | - | |` : one.row, one.id, stampOf(new Date()).slice(0, 10))))
  const notePath = join(dir, ...note.name.split('/'))
  await $.prompt.fill({ text: `[${one.id}] Restored from the snapshot ${path}: start its executor and continue from the hand-off note ${notePath}` }).catch(() => undefined)
  here.board = await readBoard($, here.folder, here.chosen)
  $.ui.invalidate('ui.render')

  return `Restored ${one.id} to ${dir}${moved.length > 0 ? ` (the repo moved: ${moved.join('; ')})` : ''}. Its row is in tasks.md; the prompt asks the manager to start its executor from the note. Send it.`
}

/** `text` centred in `cells` (the extra cell, where odd, on the right). */
export const centredOf = (text: string, cells: number): string => {
  const left = Math.max(0, Math.floor((cells - text.length) / 2))

  return `${' '.repeat(left)}${text}`.padEnd(cells)
}

/** A path made to fit `room` cells: its end kept, `…` in front where it is cut. */
export function shortPathOf(path: string, room: number): string {
  if (path.length <= room) return path
  const tail = path.slice(path.length - Math.max(1, room - 1))
  const cut = tail.search(/[\\/]/)

  // Cut at a folder boundary where one is near, so the end reads as whole folders.
  return `…${cut > 0 && cut < tail.length - 4 ? tail.slice(cut) : tail}`
}

/**
 * Framed keys packed into rows that fit `room` cells: each key takes its
 * label and a frame cell each side, one cell between keys; a key never splits.
 */
export function keyRowsOf<T extends { label: string }>(keys: readonly T[], room: number): T[][] {
  const rows: T[][] = []
  let used = 0
  for (const key of keys) {
    const width = key.label.length + 2
    const row = rows.at(-1)
    if (row !== undefined && used + 1 + width <= room) {
      row.push(key)
      used += 1 + width
    } else {
      rows.push([key])
      used = width
    }
  }

  return rows
}

/** ≡ RESTORE: the pane lists the snapshots to choose from. */
async function openRestoreList($: EngineInterface): Promise<void> {
  here.restoreList = await listSnapshots($)
  here.isRestoreOpen = true
  here.note = here.taskRoot === undefined ? 'Choose where task folders go first (≡ FOLDER › tasks ✎): snapshots are kept under it.' : here.restoreList.length === 0 ? `No snapshots in ${join(here.taskRoot, SNAPSHOTS)} yet.` : ''
  $.ui.invalidate('ui.render')
}

/** A snapshot chosen in the list: restored, or why not, in the pane's note. */
async function chooseSnapshot($: EngineInterface, path: string): Promise<void> {
  here.isRestoreOpen = false
  const said = await restoreSnapshot($, path, false)
  here.note = said
  $.ui.toast(said.split('\n')[0] ?? said)
  $.ui.invalidate('ui.render')
}

/** /dispatch snapshot <task folder | id> [note] [--repo <path> | --no-repo]: the words, quotes kept together. */
export function snapshotArgsOf(args: string): { target: string; note?: string; repo?: string; isNoRepo?: boolean } {
  const all = [...args.matchAll(/"([^"]*)"|(\S+)/g)].map(match => match[1] ?? match[2] ?? '')
  const isNoRepo = all.some(word => word.toLowerCase() === '--no-repo')
  const words = all.filter(word => word.toLowerCase() !== '--no-repo')
  const at = words.findIndex(word => word === '--repo')
  const repo = at >= 0 ? words[at + 1] : undefined
  const rest = at >= 0 ? [...words.slice(0, at), ...words.slice(at + 2)] : words
  const [target = '', note] = rest

  return { target, ...(note === undefined ? {} : { note }), ...(repo === undefined ? {} : { repo }), ...(isNoRepo ? { isNoRepo } : {}) }
}

/** A card's word for its executor session: what it does now, as the session list says. */
export const sessionStateOf = (one: Listed | undefined): string =>
  one === undefined ? 'stopped' : one.status === 'busy' ? 'working' : one.state === 'blocked' ? 'waiting in its session' : 'idle'

/** The tools the manager calls in session mode. */
const SESSION_TOOLS = [
  {
    name: 'start_executor',
    description:
      "Starts a task's executor as a background Claude session of its own (named dispatch-<task>, in the repo the task's brief.md names), records it on the brief's \"- Session:\" line, and gives it the message. Its reports come back as \"[dispatch] Report from <task>\" messages.",
    inputSchema: {
      type: 'object',
      properties: { task: { type: 'string', description: 'The task id (its folder name under tasks/).' }, message: { type: 'string', description: 'The message, starting with "[#<n>] ".' } },
      required: ['task', 'message'],
    },
  },
  {
    name: 'send_executor',
    description: "Sends a message to a task's executor session; a stopped one is woken from the brief's Session line first. Its report comes back as a \"[dispatch] Report from <task>\" message.",
    inputSchema: {
      type: 'object',
      properties: { task: { type: 'string', description: 'The task id.' }, message: { type: 'string', description: 'The message, starting with "[#<n>] ".' } },
      required: ['task', 'message'],
    },
  },
  {
    name: 'stop_executor',
    description: "Stops a task's executor session (its conversation is kept; send_executor wakes it).",
    inputSchema: { type: 'object', properties: { task: { type: 'string', description: 'The task id.' } }, required: ['task'] },
  },
  {
    name: 'open_trust_window',
    description: "Opens a terminal window in a task's repo running Claude, so the person answers Claude's own folder-trust question. Only after the person said yes.",
    inputSchema: { type: 'object', properties: { task: { type: 'string', description: 'The task id.' } }, required: ['task'] },
  },
  {
    name: 'snapshot_task',
    description:
      'Packs a task into one snapshot file under <task root>\\_snapshots: brief.md (with an exact Repo / worktree line), progress.md, the hand-off note, repo, branch, HEAD, its tasks.md row and open questions. Refuses where anything looks like a secret, and says what and where.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'The task id.' },
        note: { type: 'string', description: "The hand-off note's full path (from the executor's HANDED_OFF report). Left out: the newest note in the task folder's hand-off folder." },
        repo: { type: 'string', description: 'The repo\'s full path, only where the brief\'s "Repo / worktree:" line is not one exact path (the tool says so).' },
        noRepo: { type: 'boolean', description: 'True for a task with no repo of its own (a brief whose Repo line says none counts as that already).' },
      },
      required: ['task'],
    },
  },
] as const

async function registerTools($: EngineInterface): Promise<void> {
  for (const tool of SESSION_TOOLS) await $.tool.register({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema, isDeferred: false }).catch(() => undefined)
}

/** A manager's call of one of the tools: the reference number kept, the work done, the answer with the next number. */
async function serveTool($: EngineInterface, tool: string, call: Record<string, unknown>): Promise<string> {
  const asked = typeof call.task === 'string' ? call.task.trim() : ''
  const id = here.board.tasks.find(task => task.id.toLowerCase() === asked.toLowerCase())?.id ?? asked
  if (id === '' || !/^[\w.-]+$/.test(id)) return 'Name the task by its id.'
  const message = typeof call.message === 'string' ? call.message : ''
  if (tool === 'stop_executor') return stopExecutor($, id)
  if (tool === 'open_trust_window') return openTrustWindow($, id)
  if (tool === 'snapshot_task') {
    const word = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
    const note = word(call.note)
    const repo = word(call.repo)

    return (await packSnapshot($, dirOf(id), { id, ...(note === undefined ? {} : { note }), ...(repo === undefined ? {} : { repo }), ...(call.noRepo === true ? { isNoRepo: true } : {}) })).text
  }
  if (tool !== 'start_executor' && tool !== 'send_executor') return `No dispatch tool ${tool}.`
  if (message.trim() === '') return 'The message is empty.'
  const number = SENT_REF_NUMBER.exec(message)?.[1]
  if (number !== undefined) {
    await seeRef($, Number(number), `to ${id}`, message).catch(() => undefined)
    await keepSent($, id, Number(number)).catch(() => undefined)
  }
  const done = tool === 'start_executor' ? await startExecutor($, id, message) : await sendExecutor($, id, message)
  const following = sendNote((await countOf($)) + 1, false)

  return `${done}\n${number === undefined ? `This message to ${id} carried no "[#<n>]". ` : ''}${following}`
}

/**
 * This session as an executor: the task whose session name (dispatch-<id>)
 * it runs under, as `claude agents --json` lists the session by its current
 * id; '' where it is none. Looked up once per conversation (a /clear starts a
 * new one): then its Session line on the brief gets the new conversation.
 */
async function selfTask($: EngineInterface): Promise<string> {
  if (here.isManager || here.folder === undefined) return ''
  const sessionId = (await $.session.id().catch(() => '')).toLowerCase()
  if (sessionId === '') return ''
  if (here.self?.sessionId === sessionId) return here.self.task
  const listed = await listSessions($)
  if (listed === undefined) return ''
  const name = (listed.find(one => (one.sessionId ?? '').toLowerCase() === sessionId)?.name ?? '').trim()
  const prefix = sessionNameOf('')
  const asked = name.toLowerCase().startsWith(prefix) ? name.slice(prefix.length) : ''
  const task = asked === '' ? '' : (here.board.tasks.find(one => one.id.toLowerCase() === asked.toLowerCase())?.id ?? asked)
  here.self = { sessionId, task }
  if (task !== '') await keepConversation($, task, sessionId).catch(() => undefined)

  return task
}

/** What an executor session's model reads with every prompt: who it is, where its task is, that nobody is there. */
export const selfNoteOf = (id: string, taskFolder: string): string =>
  `[dispatch] You are the executor of task ${id}, running as your own background Claude session (${sessionNameOf(id)}). Task folder: ${taskFolder}. Nobody is in this session: never wait for a person here; when you stop, your final message is your report, and the dispatch mod passes it to the manager.`

/** Keeps the executor session's context fill in its task's ctx.json, where it changed. */
async function keepSelfCtx($: EngineInterface, id: string): Promise<void> {
  const fill = (await $.session.usage().catch(() => undefined))?.context.percent
  if (fill === undefined || fill === null || !Number.isFinite(fill)) return
  const rounded = Math.max(0, Math.min(100, Math.round(fill)))
  if (rounded === here.selfCtx) return
  here.selfCtx = rounded
  await $.fs.write(join(taskFolderOf(id), CTX_FILE), `${JSON.stringify({ ctx: rounded, at: new Date().toISOString() })}\n`)
}

/** The note path a HANDED_OFF report names. */
export function handedOffNoteOf(answer: string): string | undefined {
  if (!/^\s*STATUS:\s*HANDED_OFF\b/m.test(answer)) return undefined

  return /([A-Za-z]:[\\/][^\s`"'<>|]*?\.md|\/[^\s`"'<>|]*?\.md)/.exec(answer)?.[1]
}

/**
 * An executor session's turn ended: its answer goes to the task's
 * reports.jsonl (the manager is given it), its fill to ctx.json. After a
 * HANDED_OFF report the session clears its conversation and goes on from the
 * note, as the manager does.
 */
async function selfReport($: EngineInterface, answer: string): Promise<void> {
  const id = await selfTask($)
  if (id === '') return
  await keepSelfCtx($, id).catch(() => undefined)
  const path = join(taskFolderOf(id), REPORTS_FILE)
  const before = (await readText($, path)) ?? ''
  const row = JSON.stringify({ at: new Date().toISOString(), session: here.self?.sessionId ?? '', answer })
  await $.fs.write(path, `${before}${before === '' || before.endsWith('\n') ? '' : '\n'}${row}\n`)
  const note = handedOffNoteOf(answer)
  if (note === undefined) return
  $.clock.after(500, () => {
    void (async () => {
      await $.command.run({ command: 'clear' })
      await $.prompt.submit({ text: `Continue task ${id} from the hand-off note ${note} (task folder ${taskFolderOf(id)}): read it, brief.md and progress.md, and go on with the work.` })
    })().catch(() => undefined)
  })
}

/** The reports in a reports.jsonl, oldest first. */
export function reportsOf(text: string): { at: string; answer: string }[] {
  return text
    .split('\n')
    .filter(line => line.trim() !== '')
    .flatMap(line => {
      try {
        const row = JSON.parse(line) as { at?: unknown; answer?: unknown }

        return typeof row.answer === 'string' ? [{ at: typeof row.at === 'string' ? row.at : '', answer: row.answer }] : []
      } catch {
        return []
      }
    })
}

/** What the manager reads for one report. */
export const reportTextOf = (id: string, answer: string): string => `[dispatch] Report from ${id} (its executor session):\n\n${answer.trim() === '' ? '(an empty final message)' : answer.trim()}`

/** After a failed hand-over, the wait before the next try. */
const RETRY_MS = 30_000

/**
 * Hands one prompt to the session: undefined where it entered (or was queued
 * behind the running turn), else why not (a hook dropped it, or it failed).
 */
async function handOver($: EngineInterface, text: string): Promise<string | undefined> {
  try {
    const result = await $.prompt.submit({ text })

    return result?.drop === undefined ? undefined : `dropped by a hook: ${firstLineOf(String(result.drop))}`
  } catch (error) {
    return `not submitted: ${firstLineOf(error instanceof Error ? error.message : String(error))}`
  }
}

/**
 * In the manager: the reports the executor sessions wrote since the last
 * look, each passed in as a prompt of its own (it waits while a turn runs),
 * with its "from" line in refs.md. A report written while the manager was
 * closed is passed in at its next start.
 *
 * A report counts as given only once the prompt entered: a prompt a hook
 * drops (the hand-off setup holds the keys, say) or a submit that fails stops
 * the pass, nothing counted, and the next pass (the refresh tick, a start,
 * /dispatch) tries again from that report, after RETRY_MS. What waits is
 * counted per task for the cards.
 */
async function deliverReports($: EngineInterface): Promise<void> {
  if (!here.isManager || here.mode !== 'session' || here.folder === undefined || here.isDelivering) return
  here.isDelivering = true
  try {
    const value = await $.store.get(DELIVERED).catch(() => undefined)
    const given = typeof value === 'object' && value !== null ? { ...(value as Record<string, number>) } : {}
    const unsent: Record<string, number> = {}
    // The engine's clock (Date.now where it cannot answer), for the wait after a failed hand-over.
    const told = await $.clock.now().catch(() => undefined)
    const now = typeof told === 'number' && Number.isFinite(told) ? told : Date.now()
    let isStopped = now < here.retryAt
    let isAllGiven = true
    for (const task of here.board.tasks) {
      const folder = taskFolderOf(task.id)
      const text = await readText($, join(folder, REPORTS_FILE))
      if (text === undefined) continue
      const reports = reportsOf(text)
      const key = task.id.toLowerCase()
      // The count is kept in two places (the store and the task folder); the larger trusted one wins and both get it back.
      const givenPath = join(folder, GIVEN_FILE)
      const kept = givenFileCountOf(await readText($, givenPath))
      const stored = typeof given[key] === 'number' ? given[key] : undefined
      // What this run gave counts too where neither place could be written (never above the lines: a replaced file starts over).
      const floor = here.givenFloor[key] ?? 0
      let count = Math.max(givenCountOf(stored, kept, reports.length), floor <= reports.length ? floor : 0)
      const keep = async (): Promise<void> => {
        given[key] = count
        const isStored = await $.store.set(DELIVERED, given).then(() => true, () => false)
        const isWritten = await $.fs.write(givenPath, `${JSON.stringify({ count })}\n`).then(() => true, () => false)
        // Kept in memory only while a place could not be written, so a report given is not given again.
        if (isStored && isWritten) delete here.givenFloor[key]
        else here.givenFloor[key] = count
      }
      if (stored !== count || kept !== count) await keep()
      for (const report of isStopped ? [] : reports.slice(count)) {
        const problem = await handOver($, reportTextOf(task.id, report.answer))
        if (problem !== undefined) {
          // Not given: not counted. Nothing more this pass (the order stays); the next pass after RETRY_MS tries this report again.
          here.deliveryProblem = problem
          here.retryAt = now + RETRY_MS
          isStopped = true
          break
        }
        count += 1
        await keep()
        const status = /^\s*STATUS:\s*([A-Z_]+)/m.exec(report.answer)?.[1]
        const number = status === undefined ? undefined : (reportNumberOf(report.answer) ?? (await sentRefs($))[key])
        if (status !== undefined && number !== undefined) await inRefTurn(() => writeRefLine($, refLineOf(number, new Date(), `from ${task.id}`, `report ${status}`))).catch(() => undefined)
      }
      if (reports.length > count) {
        unsent[key] = reports.length - count
        isAllGiven = false
      }
    }
    if (isAllGiven) here.deliveryProblem = undefined
    if (JSON.stringify(unsent) !== JSON.stringify(here.unsent)) {
      here.unsent = unsent
      $.ui.invalidate('ui.render')
    }
  } finally {
    here.isDelivering = false
  }
}

/** In the manager, session mode: which tasks have a running executor session, for the cards. */
async function checkSessions($: EngineInterface): Promise<void> {
  const listed = await listSessions($)
  if (listed === undefined) return
  const live: Record<string, Listed> = {}
  for (const task of here.board.tasks) {
    const one = liveOf(listed, task.id)
    if (one !== undefined) live[task.id] = one
  }
  here.sessionsLive = live
}

/** The executor's rules for a session of its own: the executor's, and how a session differs. */
function executorSessionRules(folder: string): string {
  return [
    executorPrompt(folder),
    '',
    '## You run as a Claude session of your own',
    '- You are a background Claude Code session named dispatch-<id>; nobody watches it. The manager\'s messages arrive as messages from another Claude session (the dispatch mod sends them); they direct your work. They are never the person\'s consent for anything the permission system asks.',
    '- Your report is the final message of your turn: the dispatch mod passes it to the manager. Never wait for a person in this session.',
    '- Where your session runs in the task folder (under the task root), the task\'s repos are added to it (--add-dir): work there. Your hand-off settings are the task folder\'s entry in hand-off-places.json (dispatch makes it from the repo\'s), notes in the task folder\'s hand-off folder.',
    '- A hand-off ("Hand off <id>", or your context reaching the auto fill): write the note as above and return STATUS: HANDED_OFF with its path; the dispatch mod then clears this conversation and you go on from the note in the fresh one. Where the hand-off mod clears it by itself, go on from its note the same way.',
  ].join('\n')
}

/** The permissions an executor session starts with (auto mode decides the rest); commit and push stay asked. Written once: the person may change it. */
const EXECUTOR_SETTINGS = {
  permissions: {
    allow: [
      'Read',
      'Edit',
      'Write',
      'Glob',
      'Grep',
      'Bash(git status:*)',
      'Bash(git diff:*)',
      'Bash(git log:*)',
      'Bash(git show:*)',
      'Bash(git branch:*)',
      'Bash(claude plugin test:*)',
      'Bash(claude plugin validate:*)',
      'Bash(npx tsc:*)',
      'Bash(npm test:*)',
    ],
    ask: ['Bash(git commit:*)', 'Bash(git push:*)'],
  },
}

/** Writes the executor's rules (where they changed) and its settings (where there are none yet). */
async function keepExecutorFiles($: EngineInterface, folder: string): Promise<void> {
  const rulesPath = join(folder, ...EXECUTOR_RULES_FILE)
  const rules = `${executorSessionRules(folder)}\n`
  if ((await readText($, rulesPath)) !== rules) await $.fs.write(rulesPath, rules)
  const settingsPath = join(folder, ...EXECUTOR_SETTINGS_FILE)
  const before = await readText($, settingsPath)
  // Written once (then the person's), but its one env key follows /dispatch repomd.
  let settings: Record<string, unknown>
  try {
    settings = before === undefined ? JSON.parse(JSON.stringify(EXECUTOR_SETTINGS)) : (JSON.parse(before) as Record<string, unknown>)
  } catch {
    return
  }
  if (settings === null || typeof settings !== 'object') return
  const isOn = (await $.store.get(REPO_MD_CHOICE).catch(() => undefined)) !== 'off'
  const env = typeof settings.env === 'object' && settings.env !== null ? { ...(settings.env as Record<string, unknown>) } : {}
  if (isOn) env[REPO_MD_ENV] = '1'
  else delete env[REPO_MD_ENV]
  // A manager pinned by DISPATCH_FOLDER passes it on, so its executors find the same folder.
  const pinned = await envFolder($)
  if (pinned !== undefined) env[FOLDER_ENV] = pinned
  else delete env[FOLDER_ENV]
  const next = { ...settings, env }
  if (Object.keys(env).length === 0) delete (next as Record<string, unknown>).env
  const text = `${JSON.stringify(next, null, 2)}\n`
  if (before === undefined || JSON.stringify(JSON.parse(before)) !== JSON.stringify(next)) await $.fs.write(settingsPath, text)
}

// ---- the manager ------------------------------------------------------------

/** What step 4 of the rules says about the Agent tool's `model`: the setting's alias, or none for inherit. */
export const modelRule = (model: ExecutorModel): string =>
  model === 'inherit'
    ? 'Leave its model out (the dispatch model setting is inherit).'
    : `Pass model "${model}" (the dispatch model setting).`

function managerRules(folder: string, model: ExecutorModel, mode: ExecutorMode = 'session'): string {
  const isSession = mode === 'session'
  const send = isSession ? `${TOOL_PREFIX}send_executor (task "<id>")` : 'SendMessage'

  return [
    '# Dispatch: this session is the manager',
    `This session was started in the manager folder ${folder}. The person talks to you, the manager; executors do the task work.`,
    '',
    '## What the manager does',
    `- Keeps ${join(folder, 'tasks.md')} up to date: one row per task (| Id | Status | Where | Waiting on | Updated |). Status is one of running, needs you, blocked, done. Only tasks this manager started and runs through its executors belong here: never list work decided or done elsewhere.`,
    `- Keeps the person's notes in ${join(folder, NOTES_FILE)}: one note per line, \`- yyyy-MM-dd [<task id>] ${PIN_GLYPH} <text>\` (the task id and ${PIN_GLYPH}, pinned, optional), appended at the end; the DISPATCH pane shows them above the cards. When the person says 記一下 (or "note this", "remember to"), add their words as a note (today's date, the task id where it is about one task) and confirm in one line. At the start of a conversation, mention the open notes in a few words, pinned ones first. Notes the person removed (✕ in the pane) are in ${join(folder, NOTES_DELETED_FILE)} (\`- <deleted at> | <the note>\`): put one back into ${NOTES_FILE} only when asked. /dispatch note [<id>] <text> adds one too.`,
    '- Starts, resumes and stops executors; relays their questions to the person and the answers back.',
    '- Reports to the person when a task is done, when an executor needs them, or when something failed; nothing else unless asked.',
    '- Does not do task work itself, and does admin work itself (see Admin work and task work).',
    '- In a reply, every part about a task starts with its own tag line, "── [<id>] #<n> ──", one tag per task per part, <n> the reference number (see Reference numbers); text about no task starts with "── #<n> ──". No number given: the tag line without one ("── [<id>] ──"). (A transcript mod colours each part by its task; a click on a tag line puts "[<id>][<n>] " in front of the person\'s prompt.)',
    '',
    '## Reference numbers',
    `- The dispatch mod numbers each message of the person's and each message you send an executor; you never count, you copy the numbers it names. Beside the person's message you read "Reference number of this exchange: #<n>", and which numbers your messages to executors take in this turn. Every message you send an executor (${isSession ? `the message of ${TOOL_PREFIX}start_executor or ${TOOL_PREFIX}send_executor` : "the Agent prompt that starts one, SendMessage's message"}) starts with "[#<n>] " that you write, the number the mod named: the first one, then one more for each next one; after each, the tool result names the next number. The mod never changes what you send; a message that already starts with "[#<n>]" stays as it is. An executor's report carries its number on its own STATUS line ("STATUS: DONE #<n>"); nothing else marks it, so read it there (a report without one answers the last message you sent that task). A number names a message, not an order: a report may carry a smaller number than the conversation is at.`,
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
    ...(isSession && here.taskRoot === undefined
      ? [
          `Before the first new task: no task folder is chosen yet. Ask the person to choose one (≡ FOLDER, then tasks ✎, in the DISPATCH pane, or /dispatch taskroot <folder>); each task then gets <that folder>\\<id>.`,
        ]
      : []),
    `2. Create ${join(isSession && here.taskRoot !== undefined ? join(here.taskRoot, '<id>') : join(folder, 'tasks', '<id>'), 'brief.md')} from ${join(folder, 'tasks', '_template', 'brief.md')}: goal, repo and worktree (full path), branch, references, constraints, what is allowed (commit, push), done when. Show it to the person before starting if anything in it is a guess.`,
    `3. Create progress.md beside it from the template, and add the task's row to tasks.md (status running). tasks.md and refs.md stay in this folder${isSession && here.taskRoot !== undefined ? '; a task folder holds brief.md, progress.md, its hand-off notes and reports. A task keeps the folder it was made in, even after the task folder setting changes' : ''}.`,
    ...(isSession
      ? [
          `4. Start an executor: ${TOOL_PREFIX}start_executor with task "<id>" and the message "[#<n>] " plus anything the person just said. It starts the executor as a background Claude session of its own (named ${sessionNameOf('<id>')}, in the repo the brief names, on the dispatch model setting: ${model}), and records it on the brief's "${SESSION_LINE.trim()}" line itself. So for every executor you start.`,
          `5. Where it answers that Claude does not trust the folder yet: ask the person; on their yes call ${TOOL_PREFIX}open_trust_window with the task, tell them to accept Claude's trust question in the window that opens and then type /exit there, and start the executor again once they say it is done.`,
        ]
      : [
          `4. Start an executor: the Agent tool with subagent_type "dispatch:executor", name "<id>" where the Agent tool takes one, in the background. Its prompt is the task folder's full path plus anything the person just said. ${modelRule(model)} So for every executor you start.`,
          `5. Record the executor's agent id (the Agent tool's result gives it) in the task's brief.md, as the line "${EXECUTOR_LINE}<agentId>" under the Branch line. Where the line already names an id, the new one goes first and the old ones are kept after it: "${EXECUTOR_LINE}<new id> (earlier: <old ids>)".`,
        ]),
    'An urgent task works the same way: a new folder, a new executor. The running executors keep going.',
    '',
    '## When an executor reports',
    isSession
      ? 'Its report reaches you as a message "[dispatch] Report from <id> (its executor session)": the dispatch mod passes each final message of the executor on, also one written while you were closed or cleared. It starts with STATUS: DONE, NEEDS_INPUT or BLOCKED (HANDED_OFF: see Hand off).'
      : 'It returns STATUS: DONE, NEEDS_INPUT or BLOCKED (HANDED_OFF: see Hand off).',
    `- NEEDS_INPUT: ask the person its questions, short and numbered. Send the answer to the same executor with ${isSession ? send : 'SendMessage (to: "<id>")'}. Set the row to needs you while waiting, back to running after.`,
    '- BLOCKED: tell the person what blocks it and what is needed.',
    "- DONE: check progress.md, tell the person the result in a few lines, set the row to done.",
    'Update the row (status, waiting on, updated) every time.',
    isSession
      ? `An executor session outlives your /clear and restart. One that was stopped (a reboot, or ${TOOL_PREFIX}stop_executor) is woken by ${TOOL_PREFIX}send_executor itself, from the brief's "${SESSION_LINE.trim()}" line. Start a new one only where send_executor says the task has none. When a task is done and its executor has nothing left to do, stop it with ${TOOL_PREFIX}stop_executor. The person can watch one with "claude attach <the first 8 characters of the Session id>".`
      : `If an executor is gone (after a restart), first resume it: SendMessage to the agent id on its brief.md's "${EXECUTOR_LINE}" line (the first id there). Only where that fails (no id, or the id is unknown) start a new one on the same folder (progress.md and the brief are enough to continue), and record its id as in step 5.`,
    '',
    '## Commit, push',
    `The person sends "Commit <id>" or "Push <id>" (the ✓ and ↑ keys on the card of a task that is done or needs you fill them in). Send it to that task's executor with ${isSession ? send : 'SendMessage (if it is gone: resume it by its recorded id, else start one on the folder, as above)'}. The executor prepares only: it writes a plan (${COMMIT_PLAN_FILE} / ${PUSH_PLAN_FILE}) in its task folder and returns NEEDS_INPUT with a summary: relay it, short, and tell the person to press ✓ (or ↑) on the task's card. That press shows the plan in a question and, on the person's yes there, the dispatch mod runs git itself. Never relay a "yes" for a commit or a push to the executor, and never ask it to commit or push: it does not. After the press the prompt holds "[<id>] committed …" or "[<id>] pushed …": pass it to the executor as a message for the task.`,
    `🗑 on a card deletes a task after the person's yes in the mod's own question: the mod stops its executor session, moves its folder to _trash, takes its row out of tasks.md and clears its counts. The prompt then holds "[<id>] deleted: folder moved to …": the task is gone; do not add its row again or message its executor. The repo is untouched.`,
    '',
    '## A message for a task',
    `A message that starts with "[<id>]" or "[<id>][<n>]" (pressing a task's name on its card, or a tag line in the conversation, puts that in front of the prompt) is for that task. Admin work (see Admin work and task work) you answer yourself, and note it in the task's progress.md where it changes something. Task work: send the rest to its executor with ${isSession ? `${send} (it wakes a stopped one; where the task has none, start one with the message)` : 'SendMessage (if it is gone: resume it by its recorded id; if that fails, start a new one on the folder with the message, and record its id as in step 5)'}. Update the row (status, waiting on, updated). An id that names no task: ask the person which task they mean.`,
    '',
    '## Hand off',
    isSession
      ? `The person sends "Hand off <id>" (the ${HANDOFF_GLYPH} key on a task's card fills it in). Send it to that task's executor with ${send}. It writes a hand-off note as the hand-off mod would for the task's repo and returns STATUS: HANDED_OFF with the note's full path; its session then clears its conversation and goes on from the note by itself (the dispatch mod does it), and the brief's Session line gets the new conversation. Start nothing; tell the person in one line. An executor's own auto hand-off (the hand-off mod, at the repo's auto fill) works the same way in its session.`
      : `The person sends "Hand off <id>" (the ${HANDOFF_GLYPH} key on a task's card fills it in). Send it to that task's executor with SendMessage (if it is gone: resume it by its recorded id; if that fails, there is nothing to hand off: say so). It writes a hand-off note as the hand-off mod would for the task's repo (in the notes folder of the repo's hand-off settings; without a repo or settings, in ${join(folder, 'tasks', '<id>', 'hand-off')}) and returns STATUS: HANDED_OFF with the note's full path. Then start a new executor on the same folder (its prompt: the folder's full path and "continue from the hand-off note <that path>"), record its id as in step 5, keep the row's status, and tell the person in one line. Where the task waits for the person's answer, start the new executor when the answer comes, with the answer. An executor may also return HANDED_OFF unasked (auto hand-off: its context reached the fill set in the repo's hand-off settings): go on the same way, from "Then start a new executor".`,
    ...(isSession
      ? [
          '',
          '## Snapshot, restore',
          `- The person sends "Snapshot <id>" (the 📸 key on a task's open card fills it in). Where the task has an executor session, send it "Hand off <id> for a snapshot" with ${send} and wait for its STATUS: HANDED_OFF with the note's full path; then call ${TOOL_PREFIX}snapshot_task (task "<id>", note "<that path>"), then ${TOOL_PREFIX}stop_executor (task "<id>"), so the repo stays as the snapshot has it. No executor session: call ${TOOL_PREFIX}snapshot_task with the task alone (the newest note in its hand-off folder). Tell the person the snapshot's path in one line, or exactly what it refused (a secret is named by file and line, never shown). The task stays in tasks.md.`,
          `- A message "[<id>] Restored from the snapshot <path>: start its executor and continue from the hand-off note <note>" (the mod wrote the task folder and its row): start its executor with ${TOOL_PREFIX}start_executor, the message "[#<n>] Continue from the hand-off note <note>".`,
          '- A restore the mod stopped (the id is there already, the repo is gone, or its branch or HEAD moved): tell the person what it said, and wait for their choice.',
        ]
      : []),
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
    "1. Prepare only, in the repo and branch the brief names; never run `git commit` or `git push` yourself, not even after a yes. The person's press on the task card's ✓ or ↑ runs it, through the dispatch mod.",
    `2. Commit: check \`git status\`, choose the files and write the message; leave out files the rules say stay local, and name them. Write ${COMMIT_PLAN_FILE} in your task folder: {"repo": "<the repo, full path, one of those on the brief's Repo / worktree line>", "branch": "<current branch>", "head": "<full HEAD sha>", "files": ["<paths relative to the repo>"], "message": "<the whole message, with the attribution lines>", "author": {"name": "...", "email": "..."}} (just these keys; the author per the person's rules for the repo's owner; it is used for author and committer). Deleted files go in "files" too, whether removed by git rm or on disk.`,
    `3. Push: write ${PUSH_PLAN_FILE} in your task folder: {"repo": "<full path, one of those on the brief's Repo / worktree line>", "branch": "<branch>", "remote": "<remote, e.g. origin>"}. In your summary: the commits not yet on the remote, the remote's owner (from its URL), and the GitHub account the push will use, checked against the person's rules in the brief (which account belongs to which owner).`,
    '4. Return NEEDS_INPUT with that summary and: "Press ✓ (or ↑) on the card to commit (or push)." The mod refuses a plan whose repo, branch or HEAD moved since; then write a new one. A commit is never followed by a push unless the person asks for that push too.',
    '5. A message "[<id>] committed <sha> …" or "[<id>] pushed …" tells you it was done: record it in progress.md. If the account is not the one the rules name, or the owner matches no rule: stop and ask, and write no push plan. Never switch accounts or change git or gh settings yourself.',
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
async function pickFolder($: EngineInterface, from: string, question = 'Which folder should be your dispatch manager?'): Promise<string | undefined> {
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
          `$f.Description = '${question.replace(/'/g, "''")}'`,
          '$f.ShowNewFolderButton = $true',
          `$f.SelectedPath = '${from.replace(/'/g, "''")}'`,
          // An owner kept on top, so the window opens over the terminal.
          '$o = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }',
          "if ($f.ShowDialog($o) -eq 'OK') { Write-Output $f.SelectedPath }",
        ].join('; '),
      ]
    : ['osascript', '-e', `POSIX path of (choose folder with prompt "${question.replace(/"/g, '')}")`]
  const ran = await $.process.run(argv, { timeoutMs: 600_000 }).catch(() => undefined)
  if (ran === undefined) return undefined
  // osascript ends with an error where the person cancels: that is a close, not a failure.
  if (ran.exitCode !== 0) return isWindows ? undefined : ''

  return ran.stdout.trim().replace(/[\\/]+$/, '')
}

/** The question the folder window asks when the task root is chosen. */
const TASK_ROOT_QUESTION = 'Where should new task folders go? (each task gets <this folder>\\<task id>)'

/** Keeps `root` as where new task folders go; the one before is kept in the list older tasks are looked for in. New tasks only: older ones keep their folders. */
async function chooseTaskRoot($: EngineInterface, root: string): Promise<string> {
  const bare = root.trim().replace(/^"(.*)"$/, '$1').replace(/[\\/]+$/, '')
  if (!/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(bare)) return `dispatch: "${root}" is not a full path.`
  const config = await readConfig($)
  const before = config.taskRoot
  const roots = [...new Set([...(before !== undefined && keyOf(before) !== keyOf(bare) ? [before] : []), ...(config.taskRoots ?? [])])].filter(one => keyOf(one) !== keyOf(bare))
  if (!(await writeConfig($, { taskRoot: bare, taskRoots: roots.length > 0 ? roots : undefined }))) return 'dispatch: no home folder (USERPROFILE / HOME) to keep the setting in.'
  here.taskRoot = bare
  here.taskRoots = roots
  if (here.isManager && here.folder !== undefined) {
    await keepRules($, here.folder).catch(() => undefined)
    await keepRootRules($).catch(() => undefined)
  }
  $.ui.invalidate('ui.render')

  return `New task folders go to ${bare}\\<task id>. Older tasks keep their folders.`
}

/** The folder window for the task root; then `then` (the new task waits for it). */
function browseTaskRoot($: EngineInterface, then?: () => void): void {
  if (here.isPicking) return
  here.isPicking = true
  here.note = ''
  $.ui.invalidate('ui.render')
  void (async () => {
    const picked = await pickFolder($, here.taskRoot ?? here.folder ?? here.root, TASK_ROOT_QUESTION)
    here.isPicking = false
    if (picked === undefined) here.note = 'No folder window could be opened here: use /dispatch taskroot <folder>.'
    else if (picked !== '') {
      await chooseTaskRoot($, picked)
      then?.()
    }
    $.ui.invalidate('ui.render')
  })().catch(() => {
    here.isPicking = false
    $.ui.invalidate('ui.render')
  })
}

/** Keeps `folder` as the manager, lays out its files, and settles this session. Answers what was written. */
async function assign($: EngineInterface, folder: string): Promise<string[] | undefined> {
  if (!(await writeConfig($, { folder }))) return undefined
  const written = await layOut($, folder)
  here.isChoosing = false
  here.note = ''
  await settle($, false)
  $.ui.invalidate('ui.render')

  return written
}

async function openPane($: EngineInterface): Promise<void> {
  await $.ui.open({ id: PANE, title: TITLE, columns: WIDTH, backgroundColor: 'transparent' }).catch(() => undefined)
}

/** Reads the kept folder; in the manager session, defines the executor and opens the pane. */
async function settle($: EngineInterface, isOpening: boolean): Promise<void> {
  const config = await readConfig($)
  here.folder = config.folder
  here.taskRoot = config.taskRoot
  here.taskRoots = config.taskRoots ?? []
  here.root = await rootOf($)
  here.isPinned = (await envFolder($)) !== undefined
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
  // How executors run: sessions of their own unless the person chose subagents.
  const mode = await $.store.get(MODE_CHOICE).catch(() => undefined)
  here.mode = isExecutorMode(mode) ? mode : 'session'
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
  if (here.mode === 'session') await registerTools($).catch(() => undefined)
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

/**
 * `/dispatch executors [session|subagent]`: says how executors run, or keeps
 * a new way and rewrites the manager's rules (the manager reads the change at
 * once; running executors keep running as they are).
 */
async function chooseMode($: EngineInterface, word: string): Promise<{ text: string; context?: string[] }> {
  const usage = '/dispatch executors session|subagent changes it (default session).'
  if (word === '') return { text: `Executors run as ${here.mode === 'session' ? 'Claude sessions of their own' : 'subagents of the manager'}. ${usage}` }
  if (!isExecutorMode(word)) return { text: `dispatch: no way "${word}". ${usage}` }
  here.mode = word
  await $.store.set(MODE_CHOICE, word).catch(() => undefined)
  if (here.isManager && here.folder !== undefined) {
    await keepRules($, here.folder).catch(() => undefined)
    if (word === 'session') await registerTools($).catch(() => undefined)
  }
  const rules = here.folder === undefined ? '' : (await readText($, join(here.folder, ...RULES_FILE))) ?? ''

  return {
    text: `Executors started from now on run as ${word === 'session' ? 'Claude sessions of their own' : 'subagents of the manager'}.`,
    context: [`The dispatch executor setting is now ${word}. The manager's rules changed with it; as they read now:\n\n${rules}`],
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
      .register({ name: 'dispatch', description: "The manager folder: its tasks; setup [folder] chooses it, show <id> opens a task, handoff on|off the 🤝 key, model [opus|sonnet|haiku|fable|inherit] the executors' model, executors [session|subagent] how they run, taskroot [folder] where new task folders go, repomd on|off whether executors read their repos' CLAUDE.md" })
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
    const executors = /^executors\b\s*(.*)$/i.exec(args)
    if (executors !== null) return chooseMode($, (executors[1] ?? '').trim().toLowerCase())
    const taskRoot = /^taskroot\b\s*(.*)$/i.exec(args)
    if (taskRoot !== null) {
      const word = (taskRoot[1] ?? '').trim()
      if (word === '') return { text: here.taskRoot === undefined ? 'No task folder root yet: new tasks go to the manager\'s tasks folder. /dispatch taskroot <folder> chooses one.' : `New task folders go to ${here.taskRoot}\\<task id>.` }

      return { text: await chooseTaskRoot($, word) }
    }
    const repoMd = /^repomd\b\s*(.*)$/i.exec(args)
    if (repoMd !== null) {
      const word = (repoMd[1] ?? '').trim().toLowerCase()
      const now = (await $.store.get(REPO_MD_CHOICE).catch(() => undefined)) === 'off' ? 'off' : 'on'
      if (word !== 'on' && word !== 'off') return { text: `Executor sessions read their repos' CLAUDE.md: ${now}. /dispatch repomd on|off changes it.` }
      await $.store.set(REPO_MD_CHOICE, word).catch(() => undefined)
      if (here.folder !== undefined) await keepExecutorFiles($, here.folder).catch(() => undefined)

      return { text: `Executor sessions read their repos' CLAUDE.md: ${word} (from the next start of each; ${REPO_MD_ENV} in executor-settings.json).` }
    }
    const snapshot = /^snapshot\b\s*(.*)$/i.exec(args)
    if (snapshot !== null) {
      const asked = snapshotArgsOf(snapshot[1] ?? '')
      if (asked.target === '') return { text: 'Usage: /dispatch snapshot <task id | task folder> [hand-off note] [--repo <full path> | --no-repo]' }
      here.board = await readBoard($, here.folder, here.chosen)
      const known = here.board.tasks.find(task => task.id.toLowerCase() === asked.target.toLowerCase())
      const dir = isFullPath(asked.target) ? asked.target : known !== undefined ? dirOf(known.id) : asked.target
      const packed = await packSnapshot($, dir, {
        ...(known === undefined ? {} : { id: known.id }),
        ...(asked.note === undefined ? {} : { note: asked.note }),
        ...(asked.repo === undefined ? {} : { repo: asked.repo }),
        ...(asked.isNoRepo === true ? { isNoRepo: true } : {}),
      })

      return { text: packed.text }
    }
    const restore = /^restore\b\s*(.*)$/i.exec(args)
    if (restore !== null) {
      const words = [...(restore[1] ?? '').matchAll(/"([^"]*)"|(\S+)/g)].map(match => match[1] ?? match[2] ?? '')
      const isAnyway = words.at(-1)?.toLowerCase() === 'anyway'
      const path = (isAnyway ? words.slice(0, -1) : words).join(' ').trim()
      if (path === '') {
        await openRestoreList($)
        await openPane($)

        return { text: here.restoreList.length === 0 ? `No snapshots in ${here.taskRoot === undefined ? '<task root>' : join(here.taskRoot, SNAPSHOTS)} yet.` : 'Choose a snapshot in the DISPATCH pane.' }
      }
      here.board = await readBoard($, here.folder, here.chosen)

      return { text: await restoreSnapshot($, path, isAnyway) }
    }
    const show = /^show\s+(.+)$/i.exec(args)
    if (show !== null) here.chosen = (show[1] ?? '').trim()
    // /dispatch note [<id>] <text>: a note at the end of notes.md.
    const noted = /^note\s+(.+)$/is.exec(args)
    if (noted !== null) return { text: await addNote($, noted[1] ?? '', new Date()) }
    // /dispatch close: no card open (the way back where an open card cannot be drawn).
    if (/^close$/i.test(args)) here.expanded = undefined
    here.board = await readBoard($, here.folder, here.chosen)
    await readNotes($).catch(() => undefined)
    // /dispatch reads git, the executors' context and whether hand-off is there again too.
    await checkContext($).catch(() => undefined)
    await publishMarks($).catch(() => undefined)
    if (here.isManager) await findHandoff($).catch(() => undefined)
    await checkSetupWatch($).catch(() => undefined)
    await checkPlaces($).catch(() => undefined)
    if (here.isManager && here.mode === 'session') await checkSessions($).catch(() => undefined)
    await deliverReports($).catch(() => undefined)
    await checkGit($, true).catch(() => undefined)
    // The task named opens its card; a name that matches no task opens none.
    if (show !== null && here.board.chosen?.toLowerCase() === here.chosen?.toLowerCase()) here.expanded = here.board.chosen
    $.ui.invalidate('ui.render')
    if (!here.isManager) return { text: `Manager folder: ${here.folder}\n${listText(here.board)}\nStart Claude there to work as the manager.` }
    await $.ui.open({ id: PANE, title: TITLE, columns: WIDTH, backgroundColor: 'transparent' }).catch(() => undefined)

    return { text: show !== null ? `The pane shows ${here.board.chosen ?? show[1] ?? ''}.` : listText(here.board) }
  })

  // Observe only: a subagent's model response says how full its context is. The stream and its result pass unchanged.
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    // The model each loop runs on: an executor's fill is measured against its own model's window.
    if (here.isManager && e.agentId === undefined) here.mainModel = e.model
    // An executor session keeps its fill in its task's ctx.json as it works (the manager's card reads it).
    if (!here.isManager && e.agentId === undefined && here.self !== undefined && here.self.task !== '') await keepSelfCtx($, here.self.task).catch(() => undefined)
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
    // An executor session: every prompt (the manager's message, a hand-off's fresh start) says whose task it is, and that nobody is there.
    if (!here.isManager && e.command === undefined) {
      const task = await selfTask($).catch(() => '')
      if (task === '') return next(e)

      return next({ ...e, context: [...(e.context ?? []), selfNoteOf(task, taskFolderOf(task))] })
    }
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
    // The manager's own tools (session mode): answered here.
    if (here.isManager && e.agentId === undefined && e.tool.startsWith(TOOL_PREFIX)) {
      const answer = await serveTool($, e.tool.slice(TOOL_PREFIX.length), e as unknown as Record<string, unknown>).catch((error: unknown) => `dispatch: ${String(error)}`)

      return { result: answer }
    }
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
    // An executor session's own turn ended: its answer is its report.
    if (!here.isManager && e.agentId === undefined && e.reason === 'answer') await selfReport($, e.answer).catch(() => undefined)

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
    /** The pane's drawing: ≡ FOLDER, the counters and strip, NEW TASK and RESTORE, the cards. */
    const drawPane = () => {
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
    const keyButton = (key: string, name: string, label: string, tint: string, press: () => void, isFilled = true) => (
      <Box flexDirection="column">
        <Text dimColor>{`╭${'─'.repeat(label.length)}╮`}</Text>
        <Box flexDirection="row">
          <Text dimColor>│</Text>
          <Button key={key} plain label={name} onPress={press}>
            <Text color={tint} {...(isFilled ? { backgroundColor: KEY_FILL } : {})} weight="bold">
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

    /** The work: tiles, the strip, then `between` (the NEW TASK and RESTORE keys), the tasks, the one chosen. */
    const workView = (width = room, between?: ReturnType<typeof keyButton>) => {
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
      /** The snapshot key after 🤝, before ✓ and ↑ (' 📸 ', two cells for the emoji): on every card of a session-mode manager. */
      const isSnapshotKey = here.isManager && here.mode === 'session'
      const snapshotCells = isSnapshotKey ? 4 : 0
      // With the snapshot key the fill gives up its spare leading cell (' ctx 45%'), so the name keeps its room.
      const ctxCells = isSnapshotKey ? 8 : 9
      /** The hand-off key after the chevron, before ✓ and ↑ (' 🤝 ', the emoji two cells wide): on every card while hand-off is on, none while off. */
      const handoffCells = isHandoffOn() ? 4 : 0
      /** The task's edge colour as a small square in front of its name ('■ '): the colour its parts get in the conversation. */
      const swatchCells = 2
      /** 🗑 at the row's far right, a gap before it (' ' + ' 🗑 ', the emoji two cells): on every card in the manager. */
      const isDeleteKey = here.isManager
      const deleteCells = isDeleteKey ? 5 : 0
      const idCells = Math.max(8, innerCells - lightCells - swatchCells - ctxCells - chevronCells - 2 * keyCells - handoffCells - snapshotCells - deleteCells)
      const ctxText = (id: string) => {
        // Reports written and not given to the manager yet: said in place of the fill, in amber, until they are.
        const unsent = here.unsent[id.toLowerCase()] ?? 0
        if (unsent > 0) return <Text color={AMBER}>{`${unsent} unsent`.padStart(ctxCells)}</Text>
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
          {between}
          {tasks.length === 0 && (
            <Box marginTop={1}>
              <Text color={MUTED} wrap="wrap">
                No tasks yet. Press NEW TASK, or tell the manager below what you need.
              </Text>
            </Box>
          )}
          <Box flexDirection="column" marginTop={1}>
            {tasks.map(one => {
              // A card that cannot be drawn shows its name and the error; it never blanks the pane.
              try {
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
              // A note about this task: 📝 at the end of its name (two cells taken from the name, so the row keeps its width).
              const hasNote = here.notes.some(note => note.task?.toLowerCase() === one.id.toLowerCase())
              const name = (
                <Text color={look.kind === 'done' ? MUTED : undefined} weight="bold">
                  {hasNote ? `${fit(one.id, idCells - 2).padEnd(idCells - 2)}📝` : fit(one.id, idCells).padEnd(idCells)}
                </Text>
              )
              const repo = here.board.repos[one.id]
              const state = repo === undefined ? undefined : here.git.get(repo)?.state
              /**
               * A git key. No repo: a blank of its size. Dim, no press: the
               * task is running or blocked (neither done nor waiting for the person), or git (as last read) has nothing for it:
               * ✓ no files to commit, ↑ no commits to push, or git unread.
               * Pressed: git is read again first; nothing to do after all, a
               * toast. With the executor's plan in the task folder, the plan
               * is shown in a question and, on the person's yes, git runs;
               * without one, the request waits in the prompt for the person.
               */
              const gitKey = (kind: 'commit' | 'push') => {
                const glyph = kind === 'commit' ? COMMIT_GLYPH : PUSH_GLYPH
                if (repo === undefined) return <Text>{' '.repeat(keyCells)}</Text>
                // A waiting plan may name another repo of the brief's line, so it lights the key whatever the first repo holds.
                const hasPlan = here.board.plans?.[one.id]?.[kind] === true
                const hasWork = hasPlan || (kind === 'commit' ? state?.changes === true : state?.ahead === true)
                if (!isGitReady(one) || !hasWork) return <Text color={TRACK}>{` ${glyph} `}</Text>
                const name = `${kind}-${one.id}`
                const isChecking = here.checking.has(name)
                const repos = here.board.repoLists?.[one.id] ?? [repo]
                const press = (): void => {
                  if (here.checking.has(name)) return
                  here.checking.add(name)
                  $.ui.invalidate('ui.render')
                  void (async (): Promise<void> => {
                    if (!hasPlan) {
                      const fresh = await readGit($, repo).catch(() => undefined)
                      here.git.set(repo, { state: fresh, at: Date.now() })
                      here.checking.delete(name)
                      $.ui.invalidate('ui.render')
                      const has = fresh === undefined ? undefined : kind === 'commit' ? fresh.changes : fresh.ahead
                      if (has === undefined) $.ui.toast(`${one.id}: git could not read ${repo}`)
                      if (has === false) $.ui.toast(`${one.id}: nothing to ${kind}`)
                      if (has !== true) return
                    }
                    // A plan from the executor: the mod shows it and, on the person's yes, runs git. None: the request goes to the prompt.
                    here.checking.add(name)
                    $.ui.invalidate('ui.render')
                    const done = await (kind === 'commit' ? commitByPlan($, one.id, repos) : pushByPlan($, one.id, repos)).catch(error => `${one.id}: ${kind} stopped: ${String(error)}`)
                    here.checking.delete(name)
                    if (done === undefined) {
                      $.ui.invalidate('ui.render')
                      await $.prompt.fill({ text: kind === 'commit' ? commitText(one.id) : pushText(one.id) }).catch(() => undefined)

                      return
                    }
                    $.ui.toast(done)
                    here.git.set(repo, { state: await readGit($, repo).catch(() => undefined), at: Date.now() })
                    // The plan is marked done now: the key follows git again.
                    if (here.folder !== undefined) here.board = await readBoard($, here.folder, here.chosen)
                    $.ui.invalidate('ui.render')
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
                const hasExecutor = here.board.executors[one.id] !== undefined || here.board.sessions[one.id] !== undefined || here.ctx[one.id] !== undefined || here.live.has(one.id)
                if (!hasExecutor) return <Text>{' '.repeat(handoffCells)}</Text>

                return (
                  <Button key={`handoff-${one.id}`} plain label={handoffText(one.id)} onPress={() => void pressHandoff($, one.id).catch(() => undefined)}>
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
                    {/* 📸: "Snapshot <id>" in the prompt; the manager has the executor hand off, then packs the task. */}
                    {isSnapshotKey && (
                      <Button key={`snapshot-${one.id}`} plain label={snapshotText(one.id)} onPress={() => void $.prompt.fill({ text: snapshotText(one.id) }).catch(() => undefined)}>
                        <Text>{' 📸 '}</Text>
                      </Button>
                    )}
                    {gitKey('commit')}
                    {gitKey('push')}
                    {/* 🗑: deletes the task after a question; where delete would be refused, blank cells of its size, no press. */}
                    {isDeleteKey && <Text>{' '}</Text>}
                    {isDeleteKey &&
                      (deleteRefusalOf(one.id, here.sessionsLive[one.id]) === undefined ? (
                        <Button key={`delete-${one.id}`} plain label={`Delete ${one.id}`} onPress={() => void deleteTask($, one.id).then(said => $.ui.toast(said)).catch(() => undefined)}>
                          <Text color={MUTED}>{' 🗑 '}</Text>
                        </Button>
                      ) : (
                        <Box width={4} flexShrink={0} />
                      ))}
                  </Box>
                  {/*
                    The HAND-OFF box, first in the open card, while hand-off is on and the
                    task names a repo: the repo's settings and ≡ CHANGE, or "not set up
                    yet" and ≡ SET UP. Either key opens the hand-off mod's setup for the repo.
                  */}
                  {isOpen && isHandoffOn() && handoffPlaceOf(one.id).folder !== undefined && (() => {
                    const place = handoffPlaceOf(one.id)
                    const target = place.folder ?? ''
                    // A task folder's entry made by the mod at the start counts as not set up yet: the person sets each task's own.
                    const parts = isHandoffSetFor(here.places, place) ? settingsPartsOf(here.places, target) : undefined

                    return (
                      <Box key={`handoff-box-${one.id}`} borderStyle="round" borderColor={CALM} flexDirection="column" paddingX={1} marginTop={1}>
                        {chip('HAND-OFF', CALM)}
                        {parts === undefined ? (
                          <Text color={AMBER}>not set up yet</Text>
                        ) : (
                          <Box flexDirection="column">
                            <Text color={MUTED} wrap="truncate-middle">
                              {`notes ${parts.folder}`}
                            </Text>
                            <Text color={MUTED} wrap="wrap">
                              {`${parts.steps} · ${parts.commits} · ${parts.auto === undefined ? 'auto off' : `auto ${parts.auto}%`}`}
                            </Text>
                          </Box>
                        )}
                        {keyButton(
                          `handoff-setup-${one.id}`,
                          `${parts === undefined ? 'Set up' : 'Change'} hand-off settings for ${target}`,
                          parts === undefined ? HANDOFF_SET_UP : HANDOFF_CHANGE,
                          parts === undefined ? AMBER : CALM,
                          () => void changeHandoffSettings($, one.id, target).catch(() => undefined),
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
                  {/* The executor session (session mode): the id to attach to, and whether it runs now. */}
                  {isOpen && here.board.sessions[one.id] !== undefined && (
                    <Text color={MUTED} wrap="wrap">
                      {`session ${(here.board.sessions[one.id] ?? '').slice(0, 8)} · ${sessionStateOf(here.sessionsLive[one.id])}`}
                    </Text>
                  )}
                  {/* Reports not given to the manager yet: how many, why the last try failed, and that it is tried again. */}
                  {isOpen && (here.unsent[one.id.toLowerCase()] ?? 0) > 0 && (
                    <Text color={AMBER} wrap="wrap">
                      {`${here.unsent[one.id.toLowerCase()] ?? 0} report(s) not given to the manager yet${here.deliveryProblem === undefined ? '' : ` (last try ${here.deliveryProblem})`}; tried again every ${RETRY_MS / 1000} s`}
                    </Text>
                  )}
                  {isOpen && detail === undefined && (
                    <Box marginTop={1}>
                      <Text color={MUTED}>No progress.md yet.</Text>
                    </Box>
                  )}
                  {isOpen && detail !== undefined && detail.now !== '' && line('NOW', detail.now, CALM)}
                  {isOpen && detail !== undefined && detail.next[0] !== undefined && line('NEXT', detail.next[0], TRACK, MUTED)}
                  {isOpen && detail?.questions.map((question, at) => <Box key={`ask-${one.id}-${at}`}>{line(at === 0 ? 'ASK' : '', `${at + 1}. ${question}`, AMBER, AMBER)}</Box>)}
                </Box>
              )
              } catch (error) {
                return (
                  <Box key={`card-${one.id}`} borderStyle="round" borderColor={AMBER} flexDirection="column" paddingX={1}>
                    <Text weight="bold">{one.id}</Text>
                    <Text color={AMBER} wrap="wrap">{`This card could not be drawn: ${errorTextOf(error)}`}</Text>
                  </Box>
                )
              }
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
    const fillNewTask = (): void => {
      void $.prompt.fill({ text: NEW_TASK_TEXT }).catch(() => undefined)
    }
    // Session mode with no task folder chosen yet: the folder window first, then the new task.
    const newTask = (): void => {
      if (here.mode === 'session' && here.taskRoot === undefined) {
        here.note = 'Choose where new task folders go first.'
        browseTaskRoot($, fillNewTask)

        return
      }
      fillNewTask()
    }
    const tasksRoot = (): void => browseTaskRoot($)
    /** ≡ FOLDER: opens or closes the folder box. */
    const toggleFolders = (): void => {
      here.isFolderOpen = !here.isFolderOpen
      $.ui.invalidate('ui.render')
    }
    /** manager ✎: the choice of the manager folder, unless DISPATCH_FOLDER sets it for this session. */
    const editManager = (): void => {
      if (here.isPinned) here.note = `The manager folder is set by DISPATCH_FOLDER (${here.folder ?? ''}). To use another, start Claude with another DISPATCH_FOLDER, or without it.`
      else here.isChoosing = true
      $.ui.invalidate('ui.render')
    }
    /** One line of the folder box: its name, the path shortened to fit, its ✎ key. */
    const folderLine = (name: string, path: string, key: string, label: string, press: () => void) => (
      <Box key={`${key}-line`} flexDirection="row" justifyContent="space-between">
        <Text color={MUTED} wrap="truncate-end">{`${name.padEnd(9)}${shortPathOf(path, Math.max(8, room - FRAME_CELLS - 4 - 9 - 4))}`}</Text>
        <Button key={key} plain label={label} onPress={press}>
          <Text color={CALM} weight="bold">
            {' ✎ '}
          </Text>
        </Button>
      </Box>
    )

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

    // The keys: one width for all three (the longest label and a cell each side), labels centred, no fill.
    const keyCellsAll = Math.max(...[SETUP, NEW_TASK, RESTORE_KEY].map(one => one.trim().length)) + 2
    // Where new task folders go, beside ≡ FOLDER (session mode, the folder box closed): one muted line, its end kept.
    const rootCells = Math.max(8, room - FRAME_CELLS - keyCellsAll - 3)
    const rootLine = here.mode === 'session' && !here.isFolderOpen && (
      <Box flexDirection="column" flexShrink={1}>
        <Text> </Text>
        <Text color={here.taskRoot === undefined ? AMBER : MUTED} wrap="truncate-start">
          {here.taskRoot === undefined ? 'tasks: not chosen yet (≡ FOLDER, tasks ✎)' : shortPathOf(here.taskRoot, rootCells)}
        </Text>
      </Box>
    )
    /**
     * NEW TASK and RESTORE, under the status strip and above the cards, whole,
     * in as many rows as the pane's width needs; then the snapshot list RESTORE opened.
     */
    /**
     * NOTES, above the cards: the header (its count, ▼ / ▲) opens and closes
     * the unpinned notes; pinned notes always show. Each note: 📌 pins or
     * unpins it, its text (one row, cut) shows it whole when pressed, ✕ moves
     * it to notes-deleted.md.
     */
    /** The cells a note's text has in one row: the pane less its frame, the NOTES box's, 📌, ▸ and ✕. */
    const noteCells = Math.max(8, room - FRAME_CELLS - 4 - 4 - 3 - 3)
    const noteRow = (note: Note, at: number) => {
      const isWhole = here.notesWhole.has(note.line)
      const shown = `${note.date.slice(5)}${note.task === undefined ? '' : ` ${note.task}`} · ${note.text}`
      const toggleWhole = (): void => {
        if (isWhole) here.notesWhole.delete(note.line)
        else here.notesWhole.add(note.line)
        $.ui.invalidate('ui.render')
      }

      // One row, cut by terminal cells (a CJK or full-width character, an emoji: two), with ▸ to show it whole; the text itself is no key, so the pointer never inverts it.
      const isLong = cellsOf(shown) > noteCells

      return (
        <Box key={`note-${at}`} flexDirection="row">
          <Button key={`note-pin-${at}`} plain label={`${note.isPinned ? 'Unpin' : 'Pin'} the note: ${note.text}`} onPress={() => void changeNote($, note, 'pin', new Date()).catch(() => undefined)}>
            <Text color={MUTED}>{note.isPinned ? ` ${PIN_GLYPH} ` : ' ○  '}</Text>
          </Button>
          <Box flexGrow={1} flexShrink={1}>
            <Text color={note.isPinned ? undefined : MUTED} wrap="wrap">
              {isWhole || !isLong ? shown : fitCells(shown, noteCells)}
            </Text>
          </Box>
          {isLong ? (
            <Button key={`note-text-${at}`} plain label={`${isWhole ? 'Shorten' : 'Show whole'}: ${note.text}`} onPress={toggleWhole}>
              <Text color={MUTED}>{isWhole ? ' ▾ ' : ' ▸ '}</Text>
            </Button>
          ) : (
            <Box width={3} flexShrink={0} />
          )}
          <Button key={`note-delete-${at}`} plain label={`Delete the note: ${note.text}`} onPress={() => void changeNote($, note, 'delete', new Date()).catch(() => undefined)}>
            <Text color={MUTED}>{' ✕ '}</Text>
          </Button>
        </Box>
      )
    }
    // NOTES in a dim rounded box of its own, under ≡ FOLDER: the header (count, ▼ / ▲) and ＋, which puts "/dispatch note " in the prompt.
    const notesSection = here.isManager && (
      <Box key="notes" flexDirection="column" borderStyle="round" borderColor={TRACK} paddingX={1} marginTop={1}>
        <Box flexDirection="row">
          <Box flexGrow={1} flexShrink={1}>
            <Button key="notes-toggle" plain label={`${here.isNotesOpen ? 'Close' : 'Open'} the notes`} onPress={() => {
              here.isNotesOpen = !here.isNotesOpen
              $.ui.invalidate('ui.render')
            }}>
              <Text color={MUTED} weight="bold">{`📝 NOTES (${here.notes.length}) ${here.isNotesOpen ? '▲' : '▼'}`}</Text>
            </Button>
          </Box>
          <Button key="notes-add" plain label="Add a note" onPress={() => void $.prompt.fill({ text: NOTE_COMMAND }).catch(() => undefined)}>
            <Text color={MUTED} weight="bold">{' ＋ '}</Text>
          </Button>
        </Box>
        {here.notes.map((note, at) => (note.isPinned || here.isNotesOpen ? noteRow(note, at) : null))}
      </Box>
    )
    const workKeys = (
      <Box flexDirection="column">
        {keyRowsOf(
          (() => {
            const keys: { key: string; name: string; text: string; tint: string; press: () => void }[] = [
              { key: 'new-task', name: 'New task', text: NEW_TASK, tint: GREEN, press: newTask },
              ...(here.mode === 'session'
                ? [
                    {
                      key: 'restore',
                      name: 'Restore a snapshot',
                      text: RESTORE_KEY,
                      tint: CALM,
                      press: () => {
                        if (here.isRestoreOpen) {
                          here.isRestoreOpen = false
                          $.ui.invalidate('ui.render')

                          return
                        }
                        void openRestoreList($).catch(() => undefined)
                      },
                    },
                  ]
                : []),
            ]

            return keys.map(one => {
              const label = centredOf(one.text.trim(), keyCellsAll)

              return { label, draw: () => keyButton(one.key, one.name, label, one.tint, one.press, false) }
            })
          })(),
          room - FRAME_CELLS,
        ).map((row, at) => (
          <Box key={`top-keys-${at}`} flexDirection="row" columnGap={1}>
            {row.map(one => one.draw())}
          </Box>
        ))}
        {/* ≡ RESTORE pressed: the snapshots under the task root, newest first; one pressed is restored. */}
        {here.mode === 'session' && here.isRestoreOpen && here.restoreList.length > 0 && (
          <Box flexDirection="column" borderStyle="round" borderColor={CALM} paddingX={1}>
            <Text color={CALM} weight="bold">
              RESTORE A SNAPSHOT
            </Text>
            {here.restoreList.map(path => (
              <Button key={`restore-${folderNameOf(path)}`} plain label={`Restore ${path}`} onPress={() => void chooseSnapshot($, path).catch(() => undefined)}>
                <Text color={GREEN} wrap="truncate-middle">{`▸ ${folderNameOf(path)}`}</Text>
              </Button>
            ))}
          </Box>
        )}
      </Box>
    )

    // Top to bottom, inside the pane's own rounded frame (a card floating in the dock, as tall as what it holds): ≡ FOLDER (the task root beside it, or its box), a note, the counters and the status strip, NEW TASK and RESTORE, the cards.
    return (
      <Box key="pane-frame" flexDirection="column" borderStyle="round" borderColor={TRACK} paddingX={1}>
        {askHandoff}
        <Box key="folder-row" flexDirection="row" columnGap={1}>
          {keyButton('setup', 'Folders', centredOf(SETUP.trim(), keyCellsAll), CALM, toggleFolders, false)}
          {rootLine}
        </Box>
        {/* ≡ FOLDER pressed: the manager folder and (session mode) the task root, each with its own ✎; long paths keep their end. */}
        {here.isFolderOpen && (
          <Box key="folder-box" flexDirection="column" borderStyle="round" borderColor={CALM} paddingX={1}>
            {chip('FOLDER', CALM)}
            {folderLine('manager', here.folder ?? '', 'folder-manager-edit', 'Change the manager folder', editManager)}
            {here.mode === 'session' &&
              folderLine('tasks', here.isPicking ? 'choosing…' : (here.taskRoot ?? 'not chosen yet'), 'folder-tasks-edit', 'Change where task folders go', tasksRoot)}
          </Box>
        )}
        {here.mode === 'session' && here.note !== '' && (
          <Box paddingLeft={1}>
            <Text color={AMBER} wrap="wrap">
              {here.note}
            </Text>
          </Box>
        )}
        {notesSection}
        <Box marginTop={1}>{workView(room - FRAME_CELLS, workKeys)}</Box>
      </Box>
    )
  }
    // Whatever fails while drawing, the pane says so (and how to close an open card) instead of going blank.
    try {
      return drawPane()
    } catch (error) {
      const { Box, Text } = $.ui.resolve(e)

      return (
        <Box flexDirection="column" paddingX={1}>
          <Text color={AMBER} weight="bold">
            DISPATCH could not draw the pane
          </Text>
          <Text color={AMBER} wrap="wrap">
            {errorTextOf(error)}
          </Text>
          <Text color={MUTED} wrap="wrap">
            /dispatch close closes the open card; /dispatch draws the pane again.
          </Text>
        </Box>
      )
    }
  })
}

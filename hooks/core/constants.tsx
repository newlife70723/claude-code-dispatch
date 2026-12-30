import type { Board, ExecutorMode, ExecutorModel, GitState, Growth, Listed, Note, Pending } from './types'

export const PANE = 'dispatch'

export const TITLE = 'DISPATCH'

/** The dock columns the pane asks for: room for a card row with », 📸, ✓, ↑ and 🗑 inside the pane's own frame (a width the person dragged wins). */
export const WIDTH = 53

// The colors of the dashboard mod, so the two read as one set.
export const GREEN = '#4ec98a'

export const AMBER = '#e0af4f'

export const MUTED = '#8b93a5'

/** A task that only waits for someone else (blocked): a calm grey-blue, so it is not taken for a fault (red) or for done (grey). */
export const WAITING = '#6f8db5'

/**
 * The report inbox on a task card, left of » (its key draws MAIL_KEY_GLYPH: '●3 ', amber), shown only
 * while the task has reports held: an executor's report is kept on its card,
 * the manager gets one line; pressing it gives the manager the held reports.
 */
export const MAIL_GLYPH = '✉'

/** The report inbox key on a card row: a dot and the count of held reports (`●3`, amber; `!3`, red, where one holds a WARNING line): one cell each, where ✉ (an emoji in Windows Terminal) spilt into the next cell. ✉ stays in the text tasks.md and the rules carry. */
export const MAIL_KEY_GLYPH = '●'

/** At most this many reports are held per task: a newer one drops the oldest (it stays in reports.jsonl). */
export const HELD_CAP = 3

/** The $.store key: per task (id in lower case), the line numbers of reports.jsonl held for the ✉ key, oldest first. */
export const HELD = 'held-reports'
/** 0.1.58: the store's key for the held-report lines the manager has not been told yet (the hidden context of the person's next prompt). */
export const UNTOLD = 'untold-held-reports'
/** 0.1.58: how long warnings gather before one prompt gives them all: the next 5-second look after the first (a second's slack). */
export const WARN_GATHER_MS = 4_000

/** The $.store key: per task (id in lower case), what its newest report given at once still asks of the person (core/pending.tsx). */
export const PENDING = 'pending-reports'

/** The $.store key of the model executors run on (`/dispatch model <name>`); unset: DEFAULT_MODEL. */
export const MODEL_CHOICE = 'model'

/** The $.store key of the executor mode. */
export const MODE_CHOICE = 'executor-mode'

/** The $.store keys of the reference numbers: the last number given; executors' agent ids to their tasks, as the Agent results gave them. */
export const REF_COUNTER = 'ref-counter'
/** The person's PROXY setting kept over a reload (0.1.50): written only after their presses in the PROXY panel. */
export const PROXY_KEPT = 'proxy-kept'
export const REF_AGENTS = 'ref-agents'

/** What `/dispatch model` takes: the Agent tool's aliases, or `inherit` (the manager's own model). */
export const EXECUTOR_MODELS = ['opus', 'sonnet', 'haiku', 'fable', 'inherit'] as const

export const DEFAULT_MODEL: ExecutorModel = 'opus'

// The module's own state: rebuilt on reload from the files.
export const here = {
  folder: undefined as string | undefined,
  /** Where this session started: what "Use this folder" assigns. */
  root: '',
  isManager: false,
  /** The pane shows the choice (not yet assigned, or /dispatch setup). */
  isChoosing: false,
  /** Which view the DISPATCH pane shows: the work, SETTINGS (0.1.22), or (0.1.25, the pane the only one) NETWORK over the whole window and MOUSE TEST. */
  view: 'dispatch' as 'dispatch' | 'settings' | 'network' | 'mousetest',
  isPicking: false,
  /** What the pane says under the choice: the folder window failed, and so on. */
  note: '',
  /** The manager folder comes from DISPATCH_FOLDER for this session: manager ✎ cannot change it. */
  isPinned: false,
  board: { tasks: [], repos: {}, lastCtx: {}, executors: {}, agentIds: {}, sessions: {}, dirs: {} } as Board,
  /** Each task's colour from the pool (colours.json in the manager folder), by lower-case id: edgeColourOf reads it. */
  colours: {} as Record<string, string>,
  /** Where new task folders go (dispatch.json's taskRoot), and the roots used before. */
  taskRoot: undefined as string | undefined,
  taskRoots: [] as string[],
  /** How executors run: as Claude sessions of their own (the default) or as subagents of the manager (kept in $.store). */
  mode: 'session' as ExecutorMode,
  /** The live executor sessions by task id, as `claude agents --json` last listed them (manager, session mode). */
  sessionsLive: {} as Record<string, Listed>,
  /** Tasks whose row says running while their executor session is not working (stopped, or live and idle) for longer than STALE_MS, or works while its conversation has not grown (STUCK_MS, STUCK_TOOL_MS): drawn red, "stopped?" / "idle?" / "stuck?". */
  stale: {} as Record<string, 'stopped' | 'idle' | 'stuck'>,
  /** A busy executor session's conversation file as last seen: its size and time, since when (ms) it has not changed, and, once looked at, whether its last turn entry is a tool call with no result yet. */
  growth: {} as Record<string, Growth>,
  /** Since when (ms) a running task's session was first seen not working, until it works again. */
  quietSince: {} as Record<string, number>,
  /** When the mod last gave a task's executor a message (send/start) or a report restarted it: the stale check waits STALE_MS from then. */
  sentAt: {} as Record<string, number>,
  /** This session as an executor: its task, for the session id it was found under; task '' where it is none. */
  self: undefined as { sessionId: string; task: string } | undefined,
  /** The fill an executor session last wrote to its ctx.json. */
  selfCtx: undefined as number | undefined,
  /** True while reports are being passed into the manager (one pass at a time). */
  isDelivering: false,
  /** The notes in the manager folder's notes.md, as last read. */
  /** The session list as recentSessions last read it, with when; a claude command that may change the sessions clears it. */
  sessionsRead: undefined as { at: number; listed: Listed[] } | undefined,
  /** Per task (id in lower case): the outcome of the last ✓ / ↑ press, shown on its card for GIT_MARK_MS; `why`: a failure's reason, shown in the open card. */
  gitMarks: {} as Record<string, { text: string; isOk: boolean; at: number; why?: string }>,
  /** Tasks whose waiting plans proxy mode leaves for the person, and why (a module sets them: 0.1.49), by lower-case id. */
  proxyLeaves: {} as Record<string, string>,
  notes: [] as Note[],
  /** The NOTES header pressed open: the unpinned notes show too. */
  isNotesOpen: false,
  /** Notes shown whole (by their line), not cut to one row. */
  notesWhole: new Set<string>(),
  /** Per task (id in lower case): reports written in reports.jsonl and not given to the manager yet, as the last pass counted. */
  unsent: {} as Record<string, number>,
  /** Per task (id in lower case): the repo (--add-dir) Claude named as not trusted at the last start or wake; open_trust_window opens there. */
  untrusted: {} as Record<string, string>,
  /** Per task (id in lower case): the reports.jsonl line numbers held for the card's ✉ key, as the last pass read them. */
  held: {} as Record<string, number[]>,
  /** The tasks whose held reports hold a WARNING line (their ✉ is red, with a "!"), by id in lower case, as the last pass read them. */
  heldWarned: {} as Record<string, boolean>,
  /** 0.1.58, HOLD: held reports with a WARNING not given yet ("<task>:<line>"): when this run first saw each, and which were toasted. */
  warnSeenAt: {} as Record<string, number>,
  warnToasted: new Set<string>(),
  /** 0.1.58: tasks whose warned report waits to be given (gathering): their card and messages are locked as if held. */
  gathering: {} as Record<string, boolean>,
  /** 0.1.58: the held-report lines not told to the manager yet (kept in the store under UNTOLD too). */
  untold: [] as { key: string; line: number; text: string }[],
  isUntoldRead: false,
  /** Per task (id in lower case): what its newest report given at once still asks of the person (core/pending.tsx). */
  pending: {} as Record<string, Pending>,
  /** The kept pending reports were read from the store in this run. */
  isPendingRead: false,
  /** The tasks whose ✉ was pressed: the next pass gives their held reports to the manager. */
  releasing: new Set<string>(),
  /** A pass was asked for while one ran: one more runs after it. */
  isDeliverAgain: false,
  /** Per task: the count given in this run, a floor where the store and reports-given.json could not be written. */
  givenFloor: {} as Record<string, number>,
  /** Why the last hand-over failed (a hook dropped the prompt, or the submit failed); undefined once one goes through. */
  deliveryProblem: undefined as string | undefined,
  /** After a failed hand-over, no new try before this time (ms), so a hook that drops it is not asked every few seconds. */
  retryAt: 0,
  chosen: undefined as string | undefined,
  /** The task whose card is open (its chevron pressed); none at the start: every card shows its label and status only. */
  expanded: undefined as string | undefined,
  /** The tab each card's panel shows (TASK or a module's), kept while the pane runs; none: TASK. */
  panelTabs: {} as Record<string, string>,
  /** The tab each card's progress panel shows (NOW, NEXT or ASK), kept while the pane runs; none: NOW. */
  progressTabs: {} as Record<string, 'now' | 'next' | 'ask'>,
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
}

/**
 * Where the manager's rules are kept, inside the manager folder, and the line
 * of its CLAUDE.md that imports them. Claude Code reads CLAUDE.md itself as a
 * session starts there, so no other plugin's prompt hook can drop the rules.
 */
export const RULES_FILE = ['.dispatch', 'manager.md'] as const

/** The $.store key: the person closed the pane while nothing was assigned; it opens by itself no more. */
export const DISMISSED = 'unassigned-pane-closed'

export const REF_SENT = 'ref-sent'

/** The number the manager wrote in front of a message to an executor. */
export const SENT_REF_NUMBER = /^\s*\[#(\d+)\]/

/**
 * The file beside a task's progress.md that keeps its executor's context fill
 * as it last reported: `{ "ctx": 45, "at": "<ISO time>" }`. The only file the
 * pane writes in a task folder; it outlives the executor and a restart.
 */
export const CTX_FILE = 'ctx.json'

/** The brief.md line the mod keeps for an executor session. */
export const SESSION_LINE = '- Session: '

/** The $.store key: how many lines of each task's reports.jsonl the manager has been given. */
export const DELIVERED = 'delivered-reports'

/**
 * The same count, kept beside reports.jsonl too: a store belongs to one copy
 * of the mod (a new install starts with an empty one), the task folder does not.
 */
export const GIVEN_FILE = 'reports-given.json'

/** The executor's rules and permissions, written in the manager folder, read by each session at its start. */
export const EXECUTOR_RULES_FILE = ['.dispatch', 'executor.md'] as const

export const EXECUTOR_SETTINGS_FILE = ['.dispatch', 'executor-settings.json'] as const

/** The tools the manager calls are mcp__dispatch__<name>. */
export const TOOL_PREFIX = 'mcp__dispatch__'

/** The $.store key: whether executor sessions read their repos' CLAUDE.md (through --add-dir); on unless the person turned it off. */
export const REPO_MD_CHOICE = 'repo-claude-md'

/** The setting that makes a session read the CLAUDE.md of the folders added with --add-dir. */
export const REPO_MD_ENV = 'CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD'

/** The person's own rules, in the manager folder: the manager's CLAUDE.md imports them, and the task root's CLAUDE.md is a copy. */
export const SHARED_RULES = 'my-rules.md'

// ---- notes ---------------------------------------------------------------------
//
// The person's notes, in the manager folder's notes.md, one per line:
// `- yyyy-MM-dd [task] 📌 text` (the task and 📌, pinned, optional). The pane
// shows them above the cards: pinned ones always, the rest under the NOTES
// header. ✕ moves a note to notes-deleted.md with the time it was deleted,
// never shown, so the manager can put it back on request.

export const NOTES_FILE = 'notes.md'

export const NOTES_DELETED_FILE = 'notes-deleted.md'

export const PIN_GLYPH = '📌'


// NOTES as a blackboard (0.1.23): a dark slate-green board in a wooden frame (two tones), chalk text, faint smudges,
// a chalk tray with a stick of chalk and an eraser.
export const BOARD = '#1e2a24'
export const WOOD_LIGHT = '#8a5a36'
export const WOOD_DARK = '#5a3820'
export const SMUDGE = '#33433a'
export const CHALK_STICK = '#f0efe6'
export const ERASER = '#77716a'
export const CHALK = '#e2e6de'
export const CHALK_DIM = '#98a39a'
/**
 * Each note's pushpin: ● (U+25CF), one cell in Windows Terminal, conhost, Terminal.app and Ghostty alike (the
 * same kind of glyph as the ◆ / ◇ the notes had before); 📌 stays only in notes.md's text, where it marks a pinned line:
 * as an emoji it is two cells on some terminals and one on others.
 * Red while pinned, chalk-gray when not.
 */
export const NOTE_PIN_GLYPH = '●'
export const PIN_RED = '#d9584a'

// ---- commit and push, run by the mod on the person's press ----------------
//
// An executor never commits or pushes: on "Commit <id>" / "Push <id>" it
// writes a plan into its task folder. The card's ✓ / ↑ key, with a plan
// there, shows it in the question dialog; on the person's yes the mod runs git
// itself (no model between the yes and git). A used plan is marked done.

export const COMMIT_PLAN_FILE = 'commit-plan.json'

export const PUSH_PLAN_FILE = 'push-plan.json'

/** After a failed hand-over, the wait before the next try. */
export const RETRY_MS = 30_000

/** The gap round the pane's content: two cells each side (where its frame line and padding once were; the line is no longer drawn). */
export const FRAME_CELLS = 4

export const CALM = '#7aa2f7'

export const TRACK = '#4a5060'

/** The width of the detail's label column (NOW, NEXT, ASK). */
export const LABEL_CELLS = 6

/** The ink on a colored chip, and the fill under the chosen task's row. */
export const INK = '#1b1f27'

/** The keys' labels, padded as the dashboard's tabs are. */
export const USE_THIS = ' USE THIS FOLDER '

export const CHOOSE = ' CHOOSE FOLDER… '

export const CHOOSING = ' CHOOSING… '

export const NEW_TASK = ' + NEW TASK '
/** The manager's PROXY key: opens proxy mode's panel (README, Proxy mode). */
export const PROXY_KEY = ' PROXY '
/** The open card's own action rows: archive (a done task) and delete (once 🗑 on the row); a module's rows come first. */
export const ARCHIVE_KEY = ' ARCHIVE '
export const DELETE_KEY = ' DELETE '
/** The glyphs at the right end of the open card's action rows (README, Design: action rows): one cell each, text glyphs (no emoji form). */
export const ARCHIVE_GLYPH = '▤'
export const DELETE_GLYPH = '✕'

/** What NEW TASK puts in the prompt: the person writes the rest and sends it. */
export const NEW_TASK_TEXT = 'New task: '

/**
 * The two git keys on a task card, after its chevron, each one glyph kept
 * here to swap at one place: COMMIT commits the task's work, PUSH pushes it.
 */
export const COMMIT_GLYPH = '✓'

export const PUSH_GLYPH = '↑'

/** A task prefix already in front of the draft (`[x] `), replaced where the person picks another task. */
export const PREFIX = /^\[[^\]\s]+\]\s*/

/** What ＋ on the NOTES header puts in the prompt: the person types the note and sends it. */
export const NOTE_COMMAND = '/dispatch note '

/** What an icon of a tab not chosen is dimmed toward: the dark of the pane. */
export const PANE_DIM = '#1a1b26'

/** Cells between two tab icons. */
export const TAB_GAP = 3

/**
 * One step of a tab icon's busy snake: the pane is drawn again this often,
 * only while a tab's work runs (4 redraws a second; the engine takes up to
 * 30 for a shown pane). A lap of the secretary's 30-pixel outline: 7.5 s.
 */
export const SNAKE_STEP_MS = 250

/** The snake's lit pixels: a pale mint, bright on the secretary, never dimmed. */
export const SNAKE_COLOUR = '#c8f7dc'

/** How long the outcome of a ✓ / ↑ press stays on the card. */
export const GIT_MARK_MS = 180_000

/** The open card's NOW: at most this many characters (its first lines). */
export const NOW_CAP = 600
/** The open card's NEXT, and each ASK question: at most this many characters. */
export const LINE_CAP = 300
/** The open card's ASK: at most this many questions. */
export const ASK_CAP = 5

/**
 * The writing rule every manager, executor and the secretary follow (0.1.35; 0.1.30 had tables for short cells only):
 * Claude Code draws no line between a Markdown table's rows, so a wrapped cell blurs into the next row. In chat a table
 * is drawn with box characters in a code block, a line between every row; files for the person keep plain tables for
 * short cells.
 */
export const TABLE_RULE =
  'Markdown tables are not used in chat: Claude Code draws no line between rows, so a wrapped cell blurs into the next row. Where a table helps, draw it inside a code block with box characters and a line between every row (┌─┬─┐ │ ├─┼─┤ └─┴─┘, ═ under the header: ╞═╪═╡), each column padded by display width (a CJK character counts 2), at most about 80 columns wide. Where it would be wider, or any cell is longer than a short phrase, use a numbered or bulleted list instead: a bold heading line per item, the details under it. Files for the person (reports, details files) may keep plain Markdown tables, only for short cells (names, states, numbers, paths, yes/no); anything a sentence long there goes in such a list too.'

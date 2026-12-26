import type { ToolSpec } from 'claude-code'
import type { PixelIcon } from '../core/draw'
import type { ExecutorMode } from '../core/types'

// ---- the module contract ------------------------------------------------------------
//
// Every module of the mod (a tab of the pane, or a part with no tab of its
// own) is described by one ModuleContract, and the shell and the core talk to
// a module only through it:
//
// - Data and plain functions (no $) sit in the contract itself: its identity,
//   when it is on, its settings and store keys, its card keys and tabs, its
//   tools, commands and rule text.
// - What needs $ (drawing, refreshing, answering a command, an event) is a
//   hook. The engine follows $ only into functions called by name, never
//   through a property, so a module names the hooks it has in `hooks`, and
//   hooks/shell/bindings.tsx (the one file that names the modules' files) calls
//   each by name. The registry (hooks/shell/registry.tsx) decides when.
//
// The shell guarantees:
// - Order: modules are asked in their `order`, smallest first.
// - Off: a module that is off (the settings, or a module it `requires` is off)
//   is never asked anything: no rules, keys, tabs, commands, tools or events.
//   Its tools stay registered until a restart (the engine cannot unregister),
//   and a call of one is refused in one line; a /dispatch word it declares in
//   `commands` says it is off. One exception: `taskGone`, so it can clear what
//   it made for a task even while off.
// - Errors: a hook that throws or rejects is cut off from the rest: its part
//   is left out (nothing drawn, nothing added), every other module and the
//   pane go on, and the error is kept in moduleErrors (hooks/shell/state.tsx).
// - Storage: a module keeps only the $.store keys it declares in `state`, and
//   its files under the manager folder's modules\<id>\ (scripts/check-line.mjs
//   and the tests check the keys).
// - Between modules: a module never imports another module's files; a part
//   that needs another module is a `feature` that `requires` it.

/** A module's mark after a card's status word: one glyph, its colour, and what it means (kept for a reader of the card; not drawn). */
export type StatusMark = { glyph: string; color: string; label: string }

/** A part of a module that needs another module (a feature with an empty `requires` needs nothing). */
export type ModuleFeature = { id: string; title: string; requires: string[] }

/** What a card key or tab is told about its card: plain data. */
export type CardContext = { id: string; isLocked: boolean }

/** What a module's card key, card tab or card action is told when it is drawn: its card, whether the task has an executor, the panel's inner cells and the action rows' chip width. */
export type CardDrawContext = CardContext & { hasExecutor: boolean; cells: number; actionChipCells: number }

/** A framed key a module puts beside NEW TASK: drawn by the Manager as its own keys are. */
export type TopKey = { key: string; name: string; text: string; tint: string; press: () => void }

/**
 * A key a module adds to a task card's row, after the chevron and before ✓ ↑,
 * smallest `order` first. `cells`: its slot, kept on every card so no row
 * shifts when the key comes or goes (0: no slot now). `whenLocked`: while the
 * card is locked (reports held behind ✉), 'live' is drawn as always, 'blank'
 * becomes a blank of its slot (an emoji cannot be drawn dim).
 */
export type CardKey = { id: string; order: number; cells: () => number; whenLocked: 'live' | 'blank' }

/**
 * A tab a module adds to the panel of a task's open card, after TASK,
 * smallest `order` first, on the cards where `isShown`; `name`: the label of
 * its press.
 */
export type CardTab = { id: string; title: string; order: number; name: (taskId: string) => string; isShown: (card: CardContext) => boolean }

/** A tool a module registers for the manager session (session mode): the engine's own ToolSpec. */
export type ModuleTool = ToolSpec

/** A word after /dispatch that a module answers (its `command` hook), how it is used, and its few words in the command's description. */
export type ModuleCommand = { word: string; usage: string; help?: string }

/**
 * A STATUS word a module adds to an executor's report: `when` it is used (in
 * the report format), what its `details` line is instead, what the manager's
 * rules say of it (`managerNote`), whether it is given to the manager whole at
 * once while nothing else is held (`isQuiet`), and whether the session
 * restarts after it (`restarts`: no stale alarm meanwhile).
 */
export type ReportStatus = { word: string; when: string; details: string; managerNote: string; isQuiet: boolean; restarts: boolean }

/**
 * A background session a module runs of its own (no task): its `id` (its
 * session is named dispatch-<id>, and the manager names it so where a tool
 * takes a task), the `folder` it runs in (known by it even when renamed;
 * its reports.jsonl is read there), and what the manager is told after the
 * person trusted that folder (`afterTrust`). Its reports reach the manager
 * through its module (routed by owner: the module that declares it), never
 * held, with no NEXT or Details line asked.
 */
export type ModuleSession = { id: string; folder: string; afterTrust: string }

/** A tool call in a module's own session, after it ran (or was answered by the module): what its sessionToolDone hook is told. */
export type SessionToolCall = { tool: string; call: Record<string, unknown>; result: string; deny?: string }

/** What a module's toolNote hook is asked about: a subagent executor's tool call in the manager (`agentId`), or an executor session's own (`task`). */
export type ToolCallAbout = { agentId: string; task?: undefined } | { task: string; agentId?: undefined }

/**
 * The hooks a module may have (each one needs $, so it is called by name in
 * hooks/shell/bindings.tsx; the module lists the ones it has in `hooks`):
 *
 * - refresh($, isTick): read what it shows; `isTick` on the pane's tick or /dispatch, where it may also act.
 * - draw($, e, room): its tab's view under the tab row.
 * - notices($, e): what it shows above the Manager's FOLDER panel.
 * - cardKey($, e, key, card): one of its `cardKeys` on a card's row.
 * - cardTab($, e, tab, card): the rows of one of its `cardTabs`.
 * - cardActions($, e, card): its action rows in an open card's TASK tab, before ARCHIVE and DELETE.
 * - topKeys($): its framed keys beside NEW TASK.
 * - topLists($, e): what its top keys opened, under the keys.
 * - command($, word, rest): the answer to /dispatch <word> <rest>, for a word in its `commands`.
 * - taskStarted($, dir, repo): an executor's session starts in a task folder.
 * - taskGone($, dir): a task's folder leaves (DELETE, ARCHIVE); asked on or off.
 * - tool($, name, call): the answer to a call of one of its `tools`.
 * - toolNote($, about): a line to add after a tool call's result (a subagent executor's in the manager, or an executor session's own); undefined: none.
 * - ownReport($, task, answer): an executor session's own report was written (in that session).
 * - paneClosed($, id): a pane closed (the module looks whether it was its own).
 * - sessionStarted($, id): one of its `sessions` started (in that session).
 * - sessionPrompt($, id, text): a prompt in one of its sessions: the context lines to add.
 * - sessionTool($, id, tool, call): a tool call in one of its sessions, before it runs: its answer for its own tool; undefined: the call runs.
 * - sessionToolDone($, id, done): that call's result (its log).
 * - sessionReport($, id, answer): a report of one of its sessions, routed to it by owner: what the manager reads (its heading and text; never held, as it has no card).
 * - sessionReported($, id, answer): that report reached the manager (what follows it: the next request, say).
 * - trustOpened($, id): the manager opened a trust window for one of its sessions' folders.
 */
export const MODULE_HOOKS = ['refresh', 'draw', 'notices', 'cardKey', 'cardTab', 'cardActions', 'topKeys', 'topLists', 'command', 'taskStarted', 'taskGone', 'tool', 'toolNote', 'ownReport', 'paneClosed', 'sessionStarted', 'sessionPrompt', 'sessionTool', 'sessionToolDone', 'sessionReport', 'sessionReported', 'trustOpened'] as const
export type ModuleHook = (typeof MODULE_HOOKS)[number]

/**
 * What a module is, for the shell. The first fields place it in the tab
 * strip; `order`, `isDefaultOn` and `requires` decide whether it is on; the
 * rest are optional.
 */
export type ModuleContract = {
  /** Stable: kept in the store as the chosen tab, used in key names and in the settings. */
  id: string
  /** One glyph or emoji: the tab where the pane is too narrow for the pixel icons. */
  icon: string
  /** The tab's icon: 10 pixels high (5 rows of half blocks; no label is drawn under it), its column as wide as the label would be, drawn by hand. */
  pixels?: PixelIcon
  /** The icon under the pointer (0.1.26): the same figure with one hand raised; absent, the icon at full strength. Same size as `pixels`. */
  raised?: PixelIcon
  /** The English word for the tab (no longer drawn under the icon: its row went to the picture; it keeps the tab's column as wide as before), and the module's name where the shell speaks of it ("The <label> module is off"). */
  label: string
  /** Shown under the tab row, and as the tab's label. */
  title: string
  /** Its place in the tab strip and the order it is asked in, smallest first. */
  order: number
  /** False: a module with no tab of its own (its keys and tabs are on the Manager's cards); never in the tab strip, never chosen. */
  hasTab?: boolean
  /** On where the settings do not say. */
  isDefaultOn: boolean
  /** The modules it needs (their ids): with one of them off, it is off too, and the tab strip says why. */
  requires?: string[]
  /** Parts of it that need another module, while the rest works without. */
  features?: ModuleFeature[]
  /** The hooks it has (see MODULE_HOOKS); each is called by name in hooks/shell/bindings.tsx. */
  hooks?: readonly ModuleHook[]
  /** Lines added to the session's rules (.dispatch/manager.md), in the Manager's list of what it does. */
  rules?: (folder: string) => string[]
  /** Whole sections (a heading and its lines) added to the session's rules, after the Manager's "Commit, push" (or alone where the Manager is off); `mode`: how executors run. */
  ruleSections?: (folder: string, mode: ExecutorMode) => string[]
  /** Its sections in the executor's rules (after Commit, push), and its lines for an executor that runs as a session of its own. */
  executorRuleSections?: (folder: string) => string[]
  executorSessionLines?: () => string[]
  /** How many things wait for the person in this tab: a badge on the icon's top-right corner (none at 0). */
  badge?: () => number
  /** A mark it puts right after a task card's status word (one glyph; `label`: what it means), or undefined: none on that card. The first module on with one wins its card. */
  statusMark?: (taskId: string) => StatusMark | undefined
  /** The icon's outline as pixels (x, y) in order round it: a lit "snake" runs along it while busy() says the tab's work runs. */
  outline?: readonly (readonly [number, number])[]
  busy?: () => boolean
  /** Keys it adds to a task card's row (drawn by its cardKey hook). */
  cardKeys?: readonly CardKey[]
  /** Tabs it adds to the panel of a task's open card (drawn by its cardTab hook). */
  cardTabs?: readonly CardTab[]
  /** Words after /dispatch it answers (its command hook); while it is off, the shell says so for them. */
  commands?: readonly ModuleCommand[]
  /** Tools it registers in the manager session (session mode), while it is on; a call of one while it is off is refused (the engine cannot unregister). */
  tools?: ModuleTool[]
  /** Its own settings and their defaults: dispatch.json "settings": { "<id>": { ... } } overrides each, read through moduleSettingOf (a value of another type than its default is ignored). */
  settings?: Record<string, unknown>
  /** The $.store keys it keeps: its own, named once in all the contracts and the shell's SHELL_STORE_KEYS (scripts/check-line.mjs and a test check every key the mod uses). */
  state?: readonly string[]
  /** The labels of its action rows in an open card (its cardActions hook): the rows' chip is as wide as the longest label of the modules on. */
  cardActionLabels?: readonly string[]
  /** STATUS words it adds to an executor's report. */
  reportStatuses?: readonly ReportStatus[]
  /** What it adds to an executor's start: what to read beside the references the brief names (each a phrase), and what a task folder holds and is read first there (its CLAUDE.md). */
  executorStartReads?: readonly string[]
  taskFolderHolds?: readonly string[]
  taskFirstReads?: readonly string[]
  /** What else is always the executor's, beside commit and push (the manager's "Admin work and task work"). */
  executorOwns?: readonly string[]
  /** How the manager brings a woken session onto new start options (the wake's note); the last module on that says one wins. */
  restartAdvice?: string
  /** What DELETE and ARCHIVE clear of its own for the task, and what they never touch of its (each a phrase). */
  taskGoneClears?: readonly string[]
  taskGoneKeeps?: readonly string[]
  /** Background sessions it runs of its own (no task), in the manager folder `folder`. */
  sessions?: (folder: string) => readonly ModuleSession[]
  /** Words that are its alone (besides its id and tool names): scripts/check-line.mjs keeps them out of the shell, the core and the Manager. */
  words?: readonly string[]
}


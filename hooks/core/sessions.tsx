import type { EngineInterface } from 'claude-code'
import { presetFileOf, writePreset } from './permissions'
import type { ExecutorMode, Listed } from './types'
import { dirOf, isInManager, setTaskStatus, withoutMailOf } from './board'
import { clearPending } from './pending'
import { isHoldingReports } from './proxy'
import { envFolder, readText } from './config'
import { EXECUTOR_RULES_FILE, EXECUTOR_SETTINGS_FILE, REPO_MD_CHOICE, SESSION_LINE, SHARED_RULES, TOOL_PREFIX, here } from './constants'
import { trustDirOf } from './delete'
import { moduleRestartAdvice, moduleTaskFirstReads, moduleTaskFolderHolds, moduleTaskStarted } from '../shell/registry'
import { isWindowsPath, join, listOf } from './util'
import { sessionZeroOf } from './desktop'

const EXECUTOR_MODES: readonly ExecutorMode[] = ['session', 'subagent']

export const isExecutorMode = (value: unknown): value is ExecutorMode => typeof value === 'string' && (EXECUTOR_MODES as readonly string[]).includes(value)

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

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi

/**
 * How often the list is read while a started or woken session is awaited
 * (each read takes a fraction of a second). Read again at once, not after a
 * $.clock wait: a hook's budget counts clock waits, never its $ calls.
 */
const LIST_TRIES = 40

/** The name an executor session runs under: what messages are addressed to. */
export const sessionNameOf = (id: string): string => `dispatch-${id}`

/** The sessions in `claude agents --json`'s output; undefined where it is not that list. */
export function listedOf(text: string): Listed[] | undefined {
  try {
    const value: unknown = JSON.parse(text)

    return Array.isArray(value) ? (value.filter(one => one !== null && typeof one === 'object') as Listed[]) : undefined
  } catch {
    return undefined
  }
}

export async function claude($: EngineInterface, args: readonly string[], cwd?: string, timeoutMs = 30_000): Promise<{ exitCode: number; out: string } | undefined> {
  // Anything but a read of the list may start, wake or stop a session: the shared list is read again next time.
  const isChange = args[0] !== 'agents'
  if (isChange) forgetSessions()
  const ran = await $.process.run(['claude', ...args], { ...(cwd === undefined ? {} : { cwd }), timeoutMs }).catch(() => undefined)
  // Again once it ran: a read that started before it ended may hold the list from before.
  if (isChange) forgetSessions()

  return ran === undefined ? undefined : { exitCode: ran.exitCode, out: `${ran.stdout}\n${ran.stderr}` }
}

/** The sessions running on this machine (and, with `isAll`, the stopped ones); undefined where the list cannot be had. */
export async function listSessions($: EngineInterface, isAll = false): Promise<Listed[] | undefined> {
  const ran = await claude($, ['agents', '--json', ...(isAll ? ['--all'] : [])], undefined, 15_000)

  return ran === undefined || ran.exitCode !== 0 ? undefined : listedOf(ran.out.trim())
}

/** The longest one read of the session list is shared; each look (a refresh, /dispatch, a tab chosen) starts with a fresh read anyway. */
const LIST_REUSE_MS = 2_000

/**
 * The running sessions, read once per look (a refresh, /dispatch, a tab
 * chosen, each of which clears the shared list first) and shared by what it
 * shows: the cards' sessions and the modules' tabs; never older than
 * LIST_REUSE_MS. Starting, waking and stopping read the list fresh
 * (listSessions), and any other claude command clears the shared one.
 */
/** Counts the times the shared list was dropped for a claude command that may change the sessions. */
let sessionsEpoch = 0

/** Drops the shared list: a session may have been started, woken or stopped; a read in flight then is not kept. */
function forgetSessions(): void {
  here.sessionsRead = undefined
  sessionsEpoch += 1
}

export async function recentSessions($: EngineInterface): Promise<Listed[] | undefined> {
  const kept = here.sessionsRead
  if (kept !== undefined && Date.now() - kept.at < LIST_REUSE_MS) return kept.listed
  const epoch = sessionsEpoch
  const listed = await listSessions($)
  // Kept for the next look only where no start, wake or stop ran meanwhile (its list could be from before it).
  if (epoch === sessionsEpoch) here.sessionsRead = listed === undefined ? undefined : { at: Date.now(), listed }

  return listed
}

/** The task's executor session, while it runs. */
export const liveOf = (listed: readonly Listed[] | undefined, id: string): Listed | undefined =>
  listed?.find(one => one.pid !== undefined && (one.name ?? '').toLowerCase() === sessionNameOf(id).toLowerCase())

/** Reads the list until `isIt` finds a running session in it (LIST_TRIES reads at most). */
export async function waitListed($: EngineInterface, isIt: (one: Listed) => boolean): Promise<Listed | undefined> {
  for (let tries = 0; tries < LIST_TRIES; tries++) {
    const found = (await listSessions($))?.find(one => one.pid !== undefined && isIt(one))
    if (found !== undefined) return found
  }

  return undefined
}

/**
 * A brief's "- Session:" line: the id the session is woken by (its first
 * conversation's), then its conversations, the newest first (a restart in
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

/** The home folder (USERPROFILE, else HOME), where Claude keeps conversations and background jobs. */
export async function homeOf($: EngineInterface): Promise<string | undefined> {
  return (await $.env.get('USERPROFILE').catch(() => undefined)) ?? (await $.env.get('HOME').catch(() => undefined))
}

/** Where Claude keeps a session's conversation: <home>\.claude\projects\<its folder, each sign but letters and digits as ->\<id>.jsonl. */
export const conversationPathOf = (home: string, dir: string, sessionId: string): string => join(home, '.claude', 'projects', dir.replace(/[^A-Za-z0-9]/g, '-'), `${sessionId.toLowerCase()}.jsonl`)

export const taskFolderOf = (id: string): string => dirOf(id)

async function briefOf($: EngineInterface, id: string): Promise<string> {
  return (await readText($, join(taskFolderOf(id), 'brief.md'))) ?? ''
}

/** Puts `conversation` first on the task's Session line (and `resume` as the id to wake it by, where given). */
export async function keepConversation($: EngineInterface, id: string, conversation: string, resume?: string): Promise<void> {
  const brief = await briefOf($, id)
  if (brief === '') return
  const kept = sessionOf(brief)
  const newest = conversation.toLowerCase()
  if (resume === undefined && kept?.conversations[0] === newest) return
  const conversations = [newest, ...(kept?.conversations ?? []).filter(one => one !== newest)]
  await $.fs.write(join(taskFolderOf(id), 'brief.md'), withSessionLine(brief, sessionLineOf((resume ?? kept?.resume ?? newest).toLowerCase(), conversations)))
}

/** The folder Claude names where one given with --add-dir is not trusted ("Added folder not trusted: <path>. Leave out its --add-dir …"); undefined where it names none. */
export const addedFolderOf = (out: string): string | undefined => /added folder not trusted:\s*(.+?)\.\s+Leave out\b/i.exec(out)?.[1]

/** What start and wake answer where Claude refused for trust: the added folder it names (kept for open_trust_window), else the folder to trust for `cwd`. */
function refusedForTrust(id: string, cwd: string, out: string): string {
  const added = addedFolderOf(out)
  if (added === undefined) delete here.untrusted[id.toLowerCase()]
  else here.untrusted[id.toLowerCase()] = added

  return untrustedText(id, added ?? trustDirOf(cwd))
}

/** What the tools answer where the folder Claude must run in is not trusted. */
const untrustedText = (id: string, cwd: string): string =>
  `Not started: Claude does not trust ${cwd} yet, and a background session cannot ask. Ask the person whether to trust it; on their yes call ${TOOL_PREFIX}open_trust_window with task "${id}": a window opens there with Claude's own trust question. Tell them to accept it and then type /exit there, and try again once they say it is done.`

/**
 * Every repo a brief names, in order: the full paths on its "Repo / worktree:"
 * line (one path, or several with commas: `E:\wt\a, E:\wt\b`), then those of
 * the list under it, numbered or bulleted and indented
 * (`  1. E:\wt\a` / `  2. E:\wt\b`); the words around them left out, each repo
 * once; none for a placeholder or "none".
 */
export function reposOf(brief: string): string[] {
  const lines = brief.split(/\r?\n/)
  const at = lines.findIndex(line => /^[ \t]*[-*]?[ \t]*Repo(?:[ \t]*\/[ \t]*worktree)?[ \t]*:/i.test(line))
  if (at < 0) return []
  const pathsIn = (text: string): string[] => [...text.replace(/`/g, '').matchAll(/(?:[A-Za-z]:[\\/]|\/)[^\s()<>,;`]*/g)].map(one => one[0].replace(/[.\\/]+$/, '')).filter(one => one !== '')
  const found = pathsIn((lines[at] ?? '').replace(/^[^:]*:/, ''))
  // The list under the line: indented items ("1." "2)" "-" "*"), up to the first line that is not one.
  for (const line of lines.slice(at + 1)) {
    if (!/^[ \t]+(?:\d+[.)]|[-*])[ \t]+\S/.test(line)) break
    found.push(...pathsIn(line.replace(/^[ \t]+(?:\d+[.)]|[-*])[ \t]+/, '')))
  }

  return found.filter((one, index) => found.findIndex(other => other.toLowerCase().replace(/\//g, '\\') === one.toLowerCase().replace(/\//g, '\\')) === index)
}

/**
 * Where a task's executor session runs, and the repos it is given with
 * --add-dir. A task folder outside the manager folder (under the task root):
 * the session starts there, the brief's repos added. An older task folder,
 * inside the manager folder (a session there would read the manager's
 * CLAUDE.md): the session starts in the first repo, as before.
 */
export async function placeOf($: EngineInterface, id: string): Promise<{ cwd: string; addDirs: string[]; isTaskDir: boolean } | undefined> {
  const dir = dirOf(id)
  const repos = reposOf(await briefOf($, id))
  if (!isInManager(dir)) return { cwd: dir, addDirs: repos, isTaskDir: true }
  const [first, ...rest] = repos

  return first === undefined ? undefined : { cwd: first, addDirs: rest, isTaskDir: false }
}

/** Each repo as `--add-dir <repo>`, one flag each: the option takes several values, so a value after it must never be the prompt. */
export const addDirArgs = (dirs: readonly string[]): string[] => dirs.flatMap(dir => ['--add-dir', dir])

/** A task folder's CLAUDE.md: the task, and what to read first. Loaded at every start and after every /clear. */
export function taskClaudeMdOf(id: string, repos: readonly string[], isRepoMdOn: boolean): string {
  return [
    `# Task ${id}`,
    '',
    '(Written by the dispatch mod each time the executor starts; changes here are not kept.)',
    '',
    `You are the executor of task ${id}. This folder is its task folder: ${listOf(['brief.md', 'progress.md', ...moduleTaskFolderHolds(), 'reports'])}.`,
    '',
    `Before anything else, read brief.md and progress.md in this folder${moduleTaskFirstReads().map(one => `, and ${one}`).join('')}.`,
    ...(repos.length > 0 ? ['', `The task's repo${repos.length > 1 ? 's' : ''}, added to this session: ${repos.join(', ')}. Work there.`] : []),
    ...(repos.length > 0 && !isRepoMdOn ? [`Read the CLAUDE.md of ${repos.length > 1 ? 'each repo' : 'the repo'} too, where there is one.`] : []),
    '',
  ].join('\n')
}

/** The task root's CLAUDE.md: a copy of the person's rules (a session in a task folder reads it as its parent's). */
export const rootClaudeMdOf = (rulesPath: string, rules: string): string =>
  `<!-- Written by the dispatch mod: a copy of ${rulesPath}. Change that file, not this one. -->\n\n${rules.replace(/\s*$/, '')}\n`

/** Keeps the task root's CLAUDE.md a copy of the person's rules (manager, session mode). */
export async function keepRootRules($: EngineInterface): Promise<void> {
  if (!here.isManager || here.mode !== 'session' || here.folder === undefined || here.taskRoot === undefined) return
  const rulesPath = join(here.folder, SHARED_RULES)
  const rules = await readText($, rulesPath)
  if (rules === undefined) return
  const path = join(here.taskRoot, 'CLAUDE.md')
  const text = rootClaudeMdOf(rulesPath, rules)
  if ((await readText($, path)) !== text) await $.fs.write(path, text)
}

/** With DISPATCH_FOLDER set (a manager run with --plugin-dir), executors load this same copy of the mod; else nothing. */
async function pluginDirArgs($: EngineInterface): Promise<string[]> {
  if ((await envFolder($)) === undefined) return []
  const root: unknown = $.plugin.root
  if (typeof root !== 'string' || root === '') return []

  return ['--plugin-dir', isWindowsPath(root) ? root.replace(/\//g, '\\') : root]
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

/**
 * The options an executor session is started with, kept in its task folder
 * (hidden, so a copy of the folder may leave it out): a woken session keeps these (a wake
 * passes no flag, or it would start a copy), so a wake compares them with
 * the options in force now.
 */
export const START_FILE = '.dispatch-start.json'

export type StartOptions = { mode: string; model: string; pluginDir: string; settings?: string }

/** The options a session started now gets: the permission mode, the model ('inherit': the CLI's own), the plugin folder ('' none), the task's settings file (its preset). */
export async function startOptionsOf($: EngineInterface, id?: string): Promise<StartOptions> {
  const mode = permissionModeOf(here.folder === undefined ? undefined : await readText($, join(here.folder, ...EXECUTOR_SETTINGS_FILE)))

  return { mode, model: here.model, pluginDir: (await pluginDirArgs($))[1] ?? '', ...(id === undefined || here.folder === undefined ? {} : { settings: presetFileOf(here.folder, id) }) }
}

/** What differs between the options a session was started with and those in force now, in words; '' where nothing does (or nothing was kept). */
export function startDifferenceOf(kept: Partial<StartOptions> | undefined, now: StartOptions): string {
  if (kept === undefined) return ''
  const changes = [
    kept.mode !== undefined && kept.mode !== now.mode ? `permission mode ${kept.mode} (now ${now.mode})` : '',
    kept.model !== undefined && kept.model !== now.model ? `model ${kept.model} (now ${now.model})` : '',
    kept.pluginDir !== undefined && kept.pluginDir !== now.pluginDir ? `mod copy ${kept.pluginDir === '' ? 'the installed one' : kept.pluginDir} (now ${now.pluginDir === '' ? 'the installed one' : now.pluginDir})` : '',
    // Started before 0.1.13 (no settings file of its own): its permission preset is not in force.
    now.settings !== undefined && kept.settings !== now.settings ? `no permission preset in force (it was started ${kept.settings === undefined ? 'before 0.1.13' : `with ${kept.settings}`})` : '',
  ].filter(one => one !== '')

  return changes.join(', ')
}

/** The start options kept in the task folder; undefined where none (a session started before they were kept) or unreadable. */
async function keptStartOf($: EngineInterface, id: string): Promise<Partial<StartOptions> | undefined> {
  try {
    const kept: unknown = JSON.parse((await readText($, join(dirOf(id), START_FILE))) ?? '')

    return kept !== null && typeof kept === 'object' ? (kept as Partial<StartOptions>) : undefined
  } catch {
    return undefined
  }
}

/** The first message an executor session gets: the manager's, with the task folder. */
export const firstMessageOf = (message: string, taskFolder: string): string => `${message.trim()}\n\nTask folder: ${taskFolder}`

/** start_executor: a new background session for the task, its Session line kept, the message sent to it. */
export async function startExecutor($: EngineInterface, id: string, message: string): Promise<string> {
  if (here.folder === undefined) return 'No manager folder.'
  if (!(await $.fs.exists(join(dirOf(id), 'brief.md')).catch(() => false))) return `Not started: ${id} has no brief.md in ${dirOf(id)} yet. Write the brief there first.`
  const place = await placeOf($, id)
  if (place === undefined) return `Not started: ${id}'s brief.md names no "Repo / worktree:" path, and its folder is inside the manager folder, so the executor runs in the repo. Add it first.`
  const { cwd, addDirs } = place
  const name = sessionNameOf(id)
  if (liveOf(await listSessions($), id) !== undefined) return `${name} is already running: send it the message with ${TOOL_PREFIX}send_executor.`
  // Windows: never a start that would land in session 0 (hooks/core/desktop.tsx).
  const zero = isWindowsPath(here.folder) ? await sessionZeroOf($) : undefined
  if (zero !== undefined) {
    $.ui.toast(`${id}: not started, session 0`)

    return `Not started: ${zero}`
  }
  // The brief's permission preset, into the task's settings file, given with --settings (every start and wake). Not written: no start.
  const preset = await writePreset($, here.folder, id, dirOf(id), place.isTaskDir ? addDirs : [cwd, ...addDirs], await briefOf($, id))
  if (!preset.isApplied) {
    $.ui.toast(`${id}: not started, ${preset.said}`)

    return `Not started: ${name} would run without its permission preset: ${preset.said}. Fix that first (the card says it too); nothing was started.`
  }
  const permissions = preset.said
  if (place.isTaskDir) {
    const isRepoMdOn = (await $.store.get(REPO_MD_CHOICE).catch(() => undefined)) !== 'off'
    await $.fs.write(join(cwd, 'CLAUDE.md'), taskClaudeMdOf(id, addDirs, isRepoMdOn)).catch(() => undefined)
    // The modules on do their part for a task folder.
    await moduleTaskStarted($, cwd, addDirs[0]).catch(() => undefined)
    await keepRootRules($).catch(() => undefined)
  }
  const ran = await claude(
    $,
    [
      '--bg',
      // First, one flag per repo: --add-dir takes several values, and the next flag ends them. A task folder inside the
      // manager folder (the session runs in the repo) is added too: the file tools write only in the working directories.
      ...addDirArgs(place.isTaskDir ? addDirs : [...addDirs, dirOf(id)]),
      '--name',
      name,
      '--permission-mode',
      permissionModeOf(await readText($, join(here.folder, ...EXECUTOR_SETTINGS_FILE))),
      ...(await pluginDirArgs($)),
      // The person's executor-settings.json with the preset's rules (writePreset).
      '--settings',
      preset.file,
      '--append-system-prompt-file',
      join(here.folder, ...EXECUTOR_RULES_FILE),
      ...modelArgs(),
    ],
    cwd,
    60_000,
  )
  if (ran === undefined) return 'Not started: the claude command could not be run.'
  if (/not trusted/i.test(ran.out)) return refusedForTrust(id, cwd, ran.out)
  delete here.untrusted[id.toLowerCase()]
  const short = /backgrounded\s*·\s*([0-9a-f]{8})/i.exec(ran.out)?.[1]
  if (short === undefined) return `Not started: claude answered "${ran.out.trim().slice(0, 300)}".`
  const listed = await waitListed($, one => one.id === short)
  const sessionId = listed?.sessionId?.toLowerCase()
  if (sessionId === undefined) return `${name} started (${short}) but does not show in the session list yet; try ${TOOL_PREFIX}send_executor in a moment.`
  await keepConversation($, id, sessionId, sessionId)
  await $.fs.write(join(dirOf(id), START_FILE), `${JSON.stringify({ ...(await startOptionsOf($, id)), at: new Date().toISOString() }, null, 2)}\n`).catch(() => undefined)
  const sent = await $.session.send({ to: name, text: firstMessageOf(message, taskFolderOf(id)) }).catch((error: unknown) => ({ isDelivered: false as const, reason: String(error) }))
  if (sent.isDelivered) await markRunning($, id)

  return sent.isDelivered
    ? `Started ${name} (session ${sessionId}, in ${cwd}${addDirs.length > 0 ? `, with ${addDirs.join(', ')}` : ''}; ${permissions}) and gave it the message. ${isHoldingReports() ? `Its report is held on the card (✉; you get one line) and comes here as "[dispatch] Report from ${id}" when the person presses ● (the report inbox).` : `Its report comes here as "[dispatch] Report from ${id}" when its turn ends.`} The brief's Session line keeps the session.`
    : `Started ${name} (session ${sessionId}, in ${cwd}), but the message was not delivered: ${sent.reason}`
}

/** A message delivered to a task's executor: its row says running (the mod writes it; the ✉ part of Waiting on goes), and the stale check waits from now. */
async function markRunning($: EngineInterface, id: string): Promise<void> {
  here.sentAt[id] = Date.now()
  delete here.stale[id]
  await setTaskStatus($, id, 'running', withoutMailOf).catch(() => undefined)
  // Its newest report's mark goes: the manager has answered it.
  await clearPending($, id).catch(() => undefined)
}

/** send_executor: the message to the task's executor session, woken from its saved session first where it is not running. */
export async function sendExecutor($: EngineInterface, id: string, message: string): Promise<string> {
  const name = sessionNameOf(id)
  let woke = ''
  let presetWarning = ''
  if (liveOf(await listSessions($), id) === undefined) {
    const kept = sessionOf(await briefOf($, id))
    if (kept === undefined) return `${id} has no executor session yet: start one with ${TOOL_PREFIX}start_executor.`
    const zero = here.folder !== undefined && isWindowsPath(here.folder) ? await sessionZeroOf($) : undefined
    if (zero !== undefined) return `Not delivered: ${name} is stopped, and waking it now would put it in Windows session 0: ${zero}`
    const place = await placeOf($, id)
    const cwd = place?.cwd ?? here.folder
    // The settings file again (a woken session reads the file it was started with): a failure is said with the delivery.
    const preset = place === undefined || here.folder === undefined ? undefined : await writePreset($, here.folder, id, dirOf(id), place.isTaskDir ? place.addDirs : [place.cwd, ...place.addDirs], await briefOf($, id), true)
    if (preset !== undefined && !preset.isApplied) {
      $.ui.toast(`${id}: ${preset.said}`)
      presetWarning = `. WARNING: ${preset.said}; it runs with the settings file as it was`
    }
    if (preset?.loosened !== undefined) {
      $.ui.toast(`${id}: the brief asks for more than the last start applied; kept as it was`)
      presetWarning = `. WARNING: its brief asks for more permissions than its last start applied (${preset.loosened.join('; ')}); the wake kept the earlier ones. If the manager or the person made that change, stop the executor and start it again; if not, the executor changed its own brief: tell the person`
    }
    // Its full first id and no other flag: the same session, with its saved options (a short id or any flag starts a copy).
    const ran = await claude($, ['--bg', '--resume', kept.resume], cwd, 60_000)
    if (ran !== undefined && /not trusted/i.test(ran.out)) return refusedForTrust(id, cwd ?? '', ran.out)
    delete here.untrusted[id.toLowerCase()]
    if ((await waitListed($, one => (one.name ?? '').toLowerCase() === name.toLowerCase())) === undefined)
      return `Not delivered: ${name} could not be woken (claude answered "${(ran?.out ?? '').trim().slice(0, 300)}").`
    woke = ` (woken from its saved session first)${presetWarning}`
    const differs = startDifferenceOf(await keptStartOf($, id), await startOptionsOf($, id))
    if (differs !== '')
      woke += `. It still runs with the options it was started with: ${differs}. A wake cannot change them; to use the new ones, ${moduleRestartAdvice() ?? 'stop it and start a new executor'}`
  }
  const sent = await $.session.send({ to: name, text: message }).catch((error: unknown) => ({ isDelivered: false as const, reason: String(error) }))
  if (sent.isDelivered) await markRunning($, id)

  return sent.isDelivered ? `Delivered to ${name}${woke}. ${isHoldingReports() ? `Its report is held on the card (✉; you get one line) and comes here as "[dispatch] Report from ${id}" when the person presses ● (the report inbox).` : `Its report comes here as "[dispatch] Report from ${id}" when its turn ends.`}` : `Not delivered to ${name}: ${sent.reason}`
}

/** stop_executor: ends the task's executor session; its conversation is kept, and send_executor wakes it. */
export async function stopExecutor($: EngineInterface, id: string): Promise<string> {
  const live = liveOf(await listSessions($), id)
  if (live?.id === undefined) return `${sessionNameOf(id)} is not running.`
  const ran = await claude($, ['stop', live.id])

  return ran?.exitCode === 0 ? `Stopped ${sessionNameOf(id)}; ${TOOL_PREFIX}send_executor wakes it again.` : `Could not stop ${sessionNameOf(id)}: ${(ran?.out ?? '').trim().slice(0, 300)}`
}

import type { EngineInterface, UiPressArgument } from 'claude-code'
import type { Task } from './types'
import { isGitReady } from './board'
import { readConfig, readText, writeConfig } from './config'
import { COMMIT_PLAN_FILE, PROXY_KEPT, PUSH_PLAN_FILE, here } from './constants'
import { commitByPlan, pushByPlan, remoteOwnerOf } from './plans'
import type { AutoPart } from './plans'
import { heldCountOf, isGatheringOf } from './reports'
import { archiveRefusalOf, archiveTask, briefValueOf } from './delete'
import { taskFolderOf } from './sessions'
import { isWindowsPath, join, keyOf } from './util'
import { MANAGER_ID, moduleSettingOf } from '../shell/registry'
import { companyReposOfRoles, isSelfCompany } from './roles'
import { shell } from '../shell/state'
import type { ProxyStop } from './pending'
import { isGuarded } from './pending'

/**
 * Proxy mode (README, Proxy mode), as switches (0.1.43): commit, push and
 * archive, each on or off by itself. A switch that is on lets that one thing
 * run by itself for every task on the board (later ones too) when the
 * executor's plan waits, through the same checks as a press, with no
 * question. Only the switch's own press, in the PROXY panel of the pane,
 * turns it on; it stays on until the person turns it off (or ALL OFF, or
 * /dispatch proxy off) or the mod reloads: no time limit (0.1.44). The
 * panel's stop row (0.1.44) says when the loop stops for the person: HOLD
 * (every report waits behind ✉, the default), ASK or FLOW (core/pending.tsx);
 * it too is set only by its own press, kept only here, HOLD after a reload.
 *
 * Why a Claude session cannot turn one on: the state is this module's own
 * variable (`active`), set by flipProxy, which a switch's press calls with
 * its `ui.press` argument (its element must be that switch), and at a reload
 * by restoreKept. It is never read from a file or $.state; no command, tool
 * or prompt text sets it (/dispatch proxy off only turns it off). Files may
 * only make it stricter (a repo marked as company). Its limits: README, Proxy mode.
 *
 * Kept over a reload (0.1.50, the person's own confirmation in the executor's
 * session, 2026-12-25): after each press (a switch, the stop row, ALL OFF)
 * the whole setting is written to the mod's store under PROXY_KEPT (keepSetting,
 * called only from those presses and /dispatch proxy off); at the mod's start
 * restoreKept sets it again and says so in proxy.log and a toast. The store is
 * the engine's, for this mod: no tool, command or file of the manager folder
 * reaches it. A value missing, of another shape, or on the company PC is not
 * used: every switch off, the stop row HOLD (as before 0.1.50). ALL OFF and
 * /dispatch proxy off forget it. The company PC never keeps one.
 */

/** The switches, in the panel's order. */
export type ProxySwitch = 'commit' | 'push' | 'archive'
export const PROXY_SWITCHES: readonly ProxySwitch[] = ['commit', 'push', 'archive']
/** A switch's key in the pane, the one press that flips it. */
export const proxySwitchKeyOf = (which: ProxySwitch): string => `proxy-switch-${which}`

/** What is on: the switches, for every task on the board (later ones too). */
export type ProxyScope = {
  /** ✓ runs by itself when a commit plan waits. */
  isCommitting: boolean
  /** ↑ runs by itself when a push plan waits (own repos only; never past a commit left for the person). */
  isPushing: boolean
  /** Done tasks are archived (as ARCHIVE does, with no question). */
  isArchiving: boolean
  /** Repos (keyOf) counted as company for this switch-on: commit only, never pushed. */
  company: readonly string[]
  /** Repos counted as own for this switch-on only (unmarked in the panel; files cannot unmark one). */
  own: readonly string[]
  startedAt: number
  /** Which switch-on this is (a plan left for the person is tried again after a switch goes on again). */
  serial: number
}

/** The panel's choice made while every switch is off: the repos counted as own. */
export type ProxyDraft = { own: string[] }

/** The stop row's positions, in the panel's order: their words, lamps and what each does. */
export const PROXY_STOPS: readonly { stop: ProxyStop; word: string; lamp: string; says: string }[] = [
  { stop: 'hold', word: 'HOLD', lamp: '#E5534B', says: 'every report waits for you behind ✉, as before' },
  { stop: 'ask', word: 'ASK', lamp: '#E0AF4F', says: 'reports go to the manager at once; it stops for every question for you and for any warning' },
  { stop: 'flow', word: 'FLOW', lamp: '#4EC98A', says: 'reports go to the manager at once; it stops only for warnings and [person!] questions; it answers [person] questions by their recommendation and tells you' },
]
/** A stop position's key in the pane, the one press that chooses it. */
export const proxyStopKeyOf = (which: ProxyStop): string => `proxy-stop-${which}`
/** At most this many files in a commit proxy mode makes; a larger plan is left for the person. */
export const PROXY_MAX_FILES = 50
/** The log of what proxy mode did, in the manager folder: one line each, read by people only. */
export const PROXY_LOG_FILE = ['.dispatch', 'proxy.log'] as const

// The state: in this module's memory only (see above).
let active: ProxyScope | undefined
/** When the loop stops for the person (the stop row): HOLD until the person chooses another, and after a reload. */
let stop: ProxyStop = 'hold'
/** The panel, open with its draft; undefined: closed. */
let draft: ProxyDraft | undefined
/** The time last seen (the engine's clock), for the log. */
let seenNow = 0
/** How many times a switch went on in this module's life. */
let starts = 0
/** A run in progress (one at a time). */
let isRunning = false
/** Plans tried already, by kind, task and the plan file's text: one failure is not tried again; a new plan is. */
const tried = new Set<string>()
/** What it did lately, newest last (the pane shows them under its row). */
let recent: string[] = []

/** What proxy mode did lately, newest last. */
export const proxyRecent = (): readonly string[] => recent

const keepRecent = (text: string): void => {
  recent = [...recent, text].slice(-3)
}

async function nowOf($: EngineInterface): Promise<number> {
  const told = await $.clock.now().catch(() => undefined)
  const now = typeof told === 'number' && Number.isFinite(told) ? told : Date.now()
  seenNow = now

  return now
}

/** Proxy mode: undefined where every switch is off. No time limit (0.1.44): on until turned off, or the mod reloads. */
export const proxyNow = (): ProxyScope | undefined => active

/** When the loop stops for the person: the stop row's position. */
export const proxyStop = (): ProxyStop => stop

/** Whether every report waits behind ✉ (the stop row on HOLD): the report inbox as before. */
export const isHoldingReports = (): boolean => stop === 'hold'

/**
 * A press on the stop row: chooses that position. Only a press whose element
 * is that position's own key, with the panel open, does anything (as a
 * switch). Answers the position after the press.
 */
export async function chooseStop($: EngineInterface, press: UiPressArgument | undefined, which: ProxyStop): Promise<ProxyStop> {
  if (press === undefined || press.element !== proxyStopKeyOf(which) || draft === undefined || which === stop) return stop
  await nowOf($)
  stop = which
  await logLine($, `stop: ${which.toUpperCase()}`)
  await keepSetting($)

  return stop
}

/** The open panel's draft; undefined where it is closed. */
export const proxyDraft = (): ProxyDraft | undefined => draft

/** The PROXY key: opens the panel (every switch as it is; off unless the person flipped it). */
export function openProxyPanel(): void {
  draft = { own: [...(active?.own ?? [])] }
}

export function closeProxyPanel(): void {
  draft = undefined
}

/** A choice in the panel. */
export function changeDraft(change: Partial<ProxyDraft>): void {
  if (draft !== undefined) draft = { ...draft, ...change }
}

/** The Manager's settings proxy mode reads (dispatch.json "settings": { "manager": { ... } }); each can only make it stricter. */
const settingList = (key: string): string[] => {
  const value = moduleSettingOf(MANAGER_ID, key)

  return Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string' && one.trim() !== '') : []
}

/** The repos marked as company, by keyOf: in dispatch.json (companyRepos, the panel's marks) and in the roles file in force (network.json companyRepos). */
export const markedCompanyOf = (): string[] => [...new Set([...settingList('companyRepos').map(keyOf), ...companyReposOfRoles()])]

/** The old rule, where no roles file lists this machine: a Windows manager folder is the company PC's. */
export const isOldCompanyMachine = (): boolean => here.folder !== undefined && isWindowsPath(here.folder)

/**
 * Whether this machine counts every repo as company: the company PC. The
 * roles in force say (network.json, its machine "company": true, found by
 * host name; hooks/core/roles.tsx); where they do not list this machine, the
 * old rule. The setting companyMachine true makes any machine one. Only the
 * person's ACCEPT lets a file make a company machine not one.
 */
export const isCompanyMachine = (): boolean => moduleSettingOf(MANAGER_ID, 'companyMachine') === true || (isSelfCompany() ?? isOldCompanyMachine())

/** Whether a repo counts as company before the panel's unmarking: marked, or on the company PC. */
export const isCompanyByDefault = (repo: string): boolean => isCompanyMachine() || markedCompanyOf().includes(keyOf(repo))

/** The repos of the tasks on the board, each once, in board order. */
export function boardReposOf(tasks: readonly Task[] = here.board.tasks): string[] {
  const seen = new Map<string, string>()
  for (const one of tasks) {
    const repos = here.board.repoLists?.[one.id] ?? (here.board.repos[one.id] === undefined ? [] : [here.board.repos[one.id] as string])
    for (const repo of repos) if (!seen.has(keyOf(repo))) seen.set(keyOf(repo), repo)
  }

  return [...seen.values()]
}

/** Marks a repo as company in dispatch.json (kept; only ever added there). */
export async function markCompany($: EngineInterface, repo: string): Promise<void> {
  const config = await readConfig($)
  const settings = config.settings ?? {}
  const manager = settings[MANAGER_ID] ?? {}
  const kept = Array.isArray(manager.companyRepos) ? (manager.companyRepos as unknown[]).filter((one): one is string => typeof one === 'string') : []
  if (kept.some(one => keyOf(one) === keyOf(repo))) return
  await writeConfig($, { settings: { ...settings, [MANAGER_ID]: { ...manager, companyRepos: [...kept, repo] } } })
  if (draft !== undefined) draft = { ...draft, own: draft.own.filter(one => one !== keyOf(repo)) }
  // The settings as the mod reads them: the mark counts at once.
  shell.settings = { ...shell.settings, [MANAGER_ID]: { ...(shell.settings[MANAGER_ID] ?? {}), companyRepos: [...kept, repo] } }
}

/** Whether a switch is on in this scope. */
export const isSwitchOn = (scope: ProxyScope | undefined, which: ProxySwitch): boolean =>
  scope !== undefined && (which === 'commit' ? scope.isCommitting : which === 'push' ? scope.isPushing : scope.isArchiving)

/**
 * A switch's press in the PROXY panel: flips that one switch. Only a press
 * whose element is that switch's key, with the panel open, does anything.
 * The first switch on takes the company choice from the panel; one flipped
 * on later joins it; the last one off turns proxy mode off. No time limit:
 * it stays on until then, ALL OFF, or a reload. Answers what is on after the press.
 */
export async function flipProxy($: EngineInterface, press: UiPressArgument | undefined, which: ProxySwitch): Promise<ProxyScope | undefined> {
  if (press === undefined || press.element !== proxySwitchKeyOf(which) || draft === undefined) return proxyNow()
  const now = await nowOf($)
  const was = active
  const isOn = !isSwitchOn(was, which)
  const flags = {
    isCommitting: which === 'commit' ? isOn : (was?.isCommitting ?? false),
    isPushing: which === 'push' ? isOn : (was?.isPushing ?? false),
    isArchiving: which === 'archive' ? isOn : (was?.isArchiving ?? false),
  }
  if (!flags.isCommitting && !flags.isPushing && !flags.isArchiving) {
    if (was !== undefined) await stopProxy($, `${which} switched off, no switch on`, false)
    await keepSetting($)

    return undefined
  }
  if (was === undefined) {
    const chosen = draft
    const repos = boardReposOf()
    active = {
      ...flags,
      company: repos.filter(isCompanyByDefault).map(keyOf).filter(one => !chosen.own.includes(one)),
      own: [...chosen.own],
      startedAt: now,
      serial: ++starts,
    }
  } else active = { ...was, ...flags, serial: isOn ? ++starts : was.serial }
  await logLine($, `on: ${scopeTextOf(active)}`)
  await keepSetting($)

  return active
}

/**
 * ALL OFF in the pane, the last switch off, or /dispatch proxy off: always
 * allowed (it only takes power away). ALL OFF and /dispatch proxy off
 * (`isForgetting`) also forget the kept setting (0.1.50); the stop row on
 * screen stays as it is until its own press.
 */
export async function stopProxy($: EngineInterface, why: string, isForgetting = true): Promise<boolean> {
  if (isForgetting) await forgetSetting($)
  if (active === undefined) return false
  active = undefined
  await logLine($, `off: ${why}`)

  return true
}

/** What is kept over a reload (0.1.50): the switches, the stop row, the repos counted as own, and when. */
export type ProxyKept = { version: 1; commit: boolean; push: boolean; archive: boolean; stop: ProxyStop; own: string[]; at: number }

/** The kept setting as the pane shows it ("commit, push, ASK"); undefined where nothing is kept. */
let keptNow: ProxyKept | undefined

/** What the panel's "kept" line names; undefined: nothing kept. */
export const proxyKept = (): ProxyKept | undefined => keptNow

/** A kept value read back: only the shape keepSetting writes; anything else is no setting (its reason). */
export function keptOf(value: unknown): { kept?: ProxyKept; problem?: string } {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) return { problem: 'not a setting the mod wrote' }
  const one = value as Record<string, unknown>
  const isBool = (x: unknown): x is boolean => typeof x === 'boolean'
  const isStop = (x: unknown): x is ProxyStop => x === 'hold' || x === 'ask' || x === 'flow'
  const own = one.own
  const keys = Object.keys(one).sort().join(',')
  if (keys !== 'archive,at,commit,own,push,stop,version' || one.version !== 1 || !isBool(one.commit) || !isBool(one.push) || !isBool(one.archive) || !isStop(one.stop) || typeof one.at !== 'number' || !Number.isFinite(one.at) || !Array.isArray(own) || !own.every(x => typeof x === 'string')) {
    return { problem: 'not a setting the mod wrote' }
  }

  return { kept: { version: 1, commit: one.commit, push: one.push, archive: one.archive, stop: one.stop, own: [...(own as string[])], at: one.at } }
}

/** The kept setting in words: "commit, push on; stop ASK". */
export function keptTextOf(kept: ProxyKept): string {
  const on = PROXY_SWITCHES.filter(which => kept[which])

  return `${on.length === 0 ? 'every switch off' : `${on.join(', ')} on`}; stop ${kept.stop.toUpperCase()}`
}

/**
 * Writes the whole setting after a press of the person's (a switch, the stop
 * row): the only writer of PROXY_KEPT besides forgetSetting. Nothing on the
 * company PC; nothing kept where every switch is off and the stop row on HOLD.
 */
async function keepSetting($: EngineInterface): Promise<void> {
  if (isCompanyMachine()) return
  const scope = active
  const kept: ProxyKept = { version: 1, commit: scope?.isCommitting ?? false, push: scope?.isPushing ?? false, archive: scope?.isArchiving ?? false, stop, own: [...(scope?.own ?? draft?.own ?? [])], at: seenNow || Date.now() }
  if (!kept.commit && !kept.push && !kept.archive && kept.stop === 'hold') {
    await forgetSetting($)

    return
  }
  keptNow = kept
  await storeKept($, kept)
}

/** ALL OFF, /dispatch proxy off, or nothing left on: no setting kept. */
async function forgetSetting($: EngineInterface): Promise<void> {
  keptNow = undefined
  await storeKept($, null)
}

/** The one write of PROXY_KEPT (a $ with no store, as in a pure test, writes nothing). */
async function storeKept($: EngineInterface, value: ProxyKept | null): Promise<void> {
  try {
    await $.store.set(PROXY_KEPT, value)
  } catch {
    // no store: nothing kept
  }
}

/**
 * At the mod's start in the manager (0.1.50): the person's kept setting is set
 * again, and said in proxy.log and a toast. Not on the company PC, and not a
 * value of another shape (an edit, another version): every switch off and
 * HOLD, said the same way. Answers what was said; undefined: nothing kept.
 */
export async function restoreKept($: EngineInterface): Promise<string | undefined> {
  if (!here.isManager || here.folder === undefined || active !== undefined) return undefined
  const read = keptOf(await $.store.get(PROXY_KEPT).catch(() => undefined))
  if (read.kept === undefined && read.problem === undefined) return undefined
  const now = await nowOf($)
  const why = read.problem ?? (isCompanyMachine() ? 'this is the company PC' : undefined)
  if (why !== undefined || read.kept === undefined) {
    await forgetSetting($)
    const said = `off: your kept setting was not used (${why ?? 'not a setting the mod wrote'}); every switch off, stop HOLD`
    await logLine($, said)
    $.ui.toast(`proxy: your kept setting was not used (${why ?? 'not a setting the mod wrote'}); every switch off, stop HOLD`)

    return said
  }
  const kept = read.kept
  keptNow = kept
  stop = kept.stop
  if (kept.commit || kept.push || kept.archive) {
    active = {
      isCommitting: kept.commit,
      isPushing: kept.push,
      isArchiving: kept.archive,
      company: boardReposOf().filter(isCompanyByDefault).map(keyOf).filter(one => !kept.own.includes(one)),
      own: [...kept.own],
      startedAt: now,
      serial: ++starts,
    }
  }
  const set = new Date(kept.at).toISOString()
  const said = `${active === undefined ? 'stop' : 'on'}: restored from your last setting (${keptTextOf(kept)}; set ${set})`
  await logLine($, active === undefined ? `stop: ${kept.stop.toUpperCase()} (restored from your last setting, set ${set})` : `on: ${scopeTextOf(active)} (restored from your last setting: ${keptTextOf(kept)}; set ${set})`)
  $.ui.toast(`proxy: restored from your last setting: ${keptTextOf(kept)}. ALL OFF in PROXY turns them off.`)

  return said
}

/** The switches that are on, in words ("commit push"), for the PROXY key. */
export const switchesTextOf = (scope: ProxyScope): string => PROXY_SWITCHES.filter(which => isSwitchOn(scope, which)).join(' ')

/** What is on in words, for the pane's row, the log and the reload notice. */
export function scopeTextOf(scope: ProxyScope): string {
  const company = scope.isPushing && scope.company.length > 0 ? ` (${scope.company.length} company repo${scope.company.length === 1 ? '' : 's'}: never pushed)` : ''

  return `${switchesTextOf(scope)}${company} · every task, also new ones`
}

/** Whether a repo counts as company under this scope: chosen when the first switch went on, or marked since (a mark only ever adds). */
export const isCompanyIn = (scope: ProxyScope, repo: string): boolean => scope.company.includes(keyOf(repo)) || (!scope.own.includes(keyOf(repo)) && isCompanyByDefault(repo))

/** Whether proxy mode would run this key now (the pane tints it): its switch on; a push, no company repo. */
export function proxyCovers(_id: string, kind: 'commit' | 'push', repos: readonly string[]): boolean {
  const scope = proxyNow()
  if (scope === undefined) return false
  if (kind === 'commit') return scope.isCommitting

  return scope.isPushing && !repos.some(repo => isCompanyIn(scope, repo))
}

/** A path proxy mode never commits by itself: a .git* name, CI, or a secrets path. */
export function proxyPathProblemOf(path: string): string | undefined {
  const parts = path.split(/[\\/]+/).filter(one => one !== '')
  const name = (parts.at(-1) ?? '').toLowerCase()
  const lower = parts.map(one => one.toLowerCase())
  if (lower.some(one => one.startsWith('.git'))) return `${path}: a .git* path`
  const ciDirs = ['.circleci', '.buildkite', '.azure-pipelines', '.azuredevops', 'ci', '.ci', '.pipelines']
  const ciFiles = /^(jenkinsfile|azure-pipelines.*\.ya?ml|\.travis\.ya?ml|bitbucket-pipelines\.ya?ml|appveyor\.ya?ml|\.drone\.ya?ml|\.gitlab-ci\.ya?ml)$/
  if (lower.slice(0, -1).some(one => ciDirs.includes(one)) || ciFiles.test(name)) return `${path}: a CI path`
  const secretDirs = ['.ssh', '.aws', '.azure', '.gnupg', '.kube', '.docker', 'secrets', 'secret', 'credentials']
  const isSecretName = /secret|credential|password|passwd|token/.test(name) || /^\.env/.test(name) || /\.(pem|key|p12|pfx|jks|keystore|kdbx|ovpn|ppk|asc|gpg)$/.test(name) || /^id_(rsa|dsa|ecdsa|ed25519)/.test(name) || ['.npmrc', '.pypirc', '.netrc', '.git-credentials', 'nuget.config'].includes(name)
  if (lower.slice(0, -1).some(one => secretDirs.includes(one)) || isSecretName) return `${path}: a secrets path`

  return undefined
}

/** Why proxy mode leaves a commit for the person (deleted files, too many files, a .git*, CI or secrets path); undefined: it may run. */
export function commitRefusalOf(parts: readonly AutoPart[]): string | undefined {
  const deleted = parts.flatMap(one => one.deleted ?? [])
  if (deleted.length > 0) return `it deletes files (${deleted.join(', ')})`
  const count = parts.reduce((sum, one) => sum + (one.files?.length ?? 0), 0)
  if (count > PROXY_MAX_FILES) return `${count} files, more than ${PROXY_MAX_FILES}`
  const paths = parts.flatMap(one => one.files ?? []).map(proxyPathProblemOf).filter((one): one is string => one !== undefined)
  if (paths.length > 0) return paths.join('; ')

  return undefined
}

/** Why proxy mode leaves a push for the person: the push switch is off, or a repo is company (marked, the company PC, or its remote's owner not one of ownOwners where set). */
export function pushRefusalOf(scope: ProxyScope, parts: readonly AutoPart[]): string | undefined {
  if (!scope.isPushing) return 'the push switch is off'
  const owners = settingList('ownOwners').map(one => one.toLowerCase())
  for (const one of parts) {
    if (isCompanyIn(scope, one.repo)) return `${one.repo} is a company repo: commit only`
    const owner = one.url === undefined ? undefined : remoteOwnerOf(one.url)?.toLowerCase()
    if (owners.length > 0 && (owner === undefined || !owners.includes(owner))) return `${one.repo}: its remote's owner (${owner ?? 'not found'}) is not one of ownOwners: commit only`
  }

  return undefined
}

/**
 * At the mod's start in the manager: where proxy.log's last on / off line is an
 * "on" (an older one with "; until <time>" only while that time is ahead),
 * proxy mode was on when the mod reloaded (a plugin update, /reload, a
 * restart), and a reload turns it off (its state lives in this module's memory
 * only). The same for the stop row: a last "stop:" line other than HOLD means
 * it is back to HOLD. Says so, in the log and a toast, so the person knows to
 * turn them on again. Only told: the log never turns anything on.
 */
export async function noticeReload($: EngineInterface): Promise<string | undefined> {
  if (!here.isManager || here.folder === undefined || active !== undefined) return undefined
  // 0.1.50: the person's kept setting comes first; the old notice only where none is kept (the company PC, a first start after 0.1.49).
  const restored = await restoreKept($)
  if (restored !== undefined) return restored
  const lines = ((await readText($, join(here.folder, ...PROXY_LOG_FILE))) ?? '').split(/\r?\n/)
  const last = lines.filter(line => /^\S+ (on|off): /.test(line)).at(-1)
  const on = last === undefined ? null : /^\S+ on: (.*?)(?:; until (\S+))?\s*$/.exec(last)
  const now = await nowOf($)
  const until = on?.[2]
  const isWasOn = on !== null && (until === undefined || (Number.isFinite(Date.parse(until)) && Date.parse(until) > now))
  // Which switches were on: the words before " (" or " · " (an older line, "commit + push · …", is said as written).
  const what = isWasOn ? ((on?.[1] ?? '').split(/ \(| · /)[0] ?? '') : ''
  const lastStop = /^\S+ stop: (\S+)\s*$/.exec(lines.filter(line => /^\S+ stop: /.test(line)).at(-1) ?? '')?.[1]
  const wasStop = lastStop !== undefined && lastStop !== 'HOLD' ? lastStop : undefined
  if (!isWasOn && wasStop === undefined) return undefined
  const parts = [...(isWasOn ? [`${what} was on`] : []), ...(wasStop === undefined ? [] : [`the stop row was ${wasStop}`])]
  const said = `off: the mod reloaded (${parts.join('; ')})`
  await logLine($, said)
  if (wasStop !== undefined) await logLine($, 'stop: HOLD')
  $.ui.toast(`proxy: a reload of the mod turned ${isWasOn ? 'every switch off' : ''}${isWasOn && wasStop !== undefined ? ' and ' : ''}${wasStop === undefined ? '' : 'the stop row back to HOLD'} (${parts.join('; ')}); set them again in PROXY`)

  return said
}

/** One line in the manager folder's proxy.log (time, what); never read by the mod to decide anything (noticeReload only tells). */
async function logLine($: EngineInterface, text: string): Promise<void> {
  if (here.folder === undefined) return
  const path = join(here.folder, ...PROXY_LOG_FILE)
  const was = (await readText($, path)) ?? ''
  await $.fs.write(path, `${was}${new Date(seenNow || Date.now()).toISOString()} ${text}\n`).catch(() => undefined)
}

/** What proxy mode tells the manager, waiting to be submitted (a command that runs holds the turn: given at the next look). */
let toTell: string[] = []

/** Tells the manager what proxy mode did, as a ✓ / ↑ press would have through the prompt (submitted: nobody pressed Enter). */
async function tell(text: string): Promise<void> {
  toTell = [...toTell, text]
}

/** Gives the manager what waits to be told, in order; one that fails stays for the next look. */
export async function flushTells($: EngineInterface): Promise<void> {
  // One at a time, in order: each text leaves the list before its submit, so none is given twice.
  while (toTell.length > 0) {
    const text = toTell[0] as string
    toTell = toTell.slice(1)
    const isGiven = await $.prompt.submit({ text }).then(() => true, () => false)
    if (!isGiven) {
      toTell = [text, ...toTell]
      return
    }
  }
}

/**
 * One kind (commit or push) for one task, by proxy: the plan through
 * commitByPlan / pushByPlan, every check of a press, the question replaced by
 * the proxy rules. The card says the outcome; the log keeps it.
 */
async function runOne($: EngineInterface, scope: ProxyScope, one: Task, kind: 'commit' | 'push', repos: readonly string[]): Promise<boolean> {
  const name = `${kind}-${one.id}`
  if (here.checking.has(name)) return false
  const planPath = join(taskFolderOf(one.id), kind === 'commit' ? COMMIT_PLAN_FILE : PUSH_PLAN_FILE)
  const text = (await readText($, planPath)) ?? ''
  // Once per plan and switch-on: a plan left for the person is tried again only after a switch goes on again.
  // A push plan names no commit (the same text each time): the HEAD of each of its repos is part of it (0.1.47), so new commits under an old text are tried.
  const heads = kind === 'push' ? await headsOf($, text) : ''
  const key = `${scope.serial}\n${kind}\n${one.id.toLowerCase()}\n${text}\n${heads}`
  if (tried.has(key)) return false
  tried.add(key)
  here.checking.add(name)
  $.ui.invalidate('ui.render')
  // Said at the start (0.1.47): a commit's checks can take minutes, and the log showed nothing meanwhile.
  await logLine($, `${kind} ${one.id}: started (plan ${planPath})`)
  const auto = { refusal: (parts: readonly AutoPart[]) => (kind === 'commit' ? commitRefusalOf(parts) : pushRefusalOf(scope, parts)), say: (said: string) => tell(said) }
  const done = await (kind === 'commit' ? commitByPlan($, one.id, repos, auto) : pushByPlan($, one.id, repos, auto)).catch(error => `${one.id}: ${kind} stopped: ${String(error)}`)
  here.checking.delete(name)
  if (done === undefined) return false
  const isOk = /^[^:]+: (committed|pushed) /.test(done)
  here.gitMarks[one.id.toLowerCase()] = { text: `${isOk ? '✓' : '✗'} auto ${kind === 'commit' ? '✓' : '↑'}`, isOk, at: Date.now(), ...(isOk ? {} : { why: done.replace(`${one.id}: `, '') }) }
  $.ui.toast(`proxy: ${done}`)
  // The time it ended, not the time the pass began (0.1.47).
  await nowOf($)
  keepRecent(`${new Date(seenNow || Date.now()).toISOString().slice(11, 16)} ${done}`)
  await logLine($, `${kind} ${one.id}: ${done.replace(`${one.id}: `, '')} (plan ${planPath})`)
  $.ui.invalidate('ui.render')

  return isOk
}

/** Says once per task and reason that proxy mode leaves a waiting plan to the person (the log and a toast). */
const leftSaid = new Set<string>()
async function leaveOnce($: EngineInterface, id: string, why: string): Promise<void> {
  const key = `${active?.serial ?? 0}\n${id.toLowerCase()}\n${why}`
  if (leftSaid.has(key)) return
  leftSaid.add(key)
  $.ui.toast(`proxy: ${id}: left for you: ${why}`)
  await logLine($, `left ${id}: ${why}`)
}

/** Each repo's HEAD named by a push plan's text (one plan or a list), in order; '' where the text names none. */
export async function headsOf($: EngineInterface, text: string): Promise<string> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return ''
  }
  const repos = (Array.isArray(parsed) ? parsed : [parsed]).map(one => (typeof one === 'object' && one !== null && typeof (one as { repo?: unknown }).repo === 'string' ? (one as { repo: string }).repo : undefined)).filter((one): one is string => one !== undefined)
  const heads: string[] = []
  for (const repo of repos) {
    const ran = await $.process.run(['git', 'rev-parse', 'HEAD'], { cwd: repo }).catch(() => undefined)
    heads.push(ran !== undefined && ran.exitCode === 0 ? ran.stdout.trim() : '?')
  }

  return heads.join(' ')
}

/**
 * Proxy mode's pass, after each look at the files (refresh, /dispatch): for
 * each task in the scope whose card would light ✓ or ↑ for a waiting plan
 * (done or needs the person, no reports held), the commit, then the push.
 * Proxy mode turned off meanwhile: nothing new starts.
 */
export async function runProxy($: EngineInterface, canSubmit = true): Promise<void> {
  if (!here.isManager || here.folder === undefined) return
  try {
    if (!isRunning) await passOf($)
  } finally {
    // From /dispatch (a command holds the turn) the manager is told at the next look.
    if (canSubmit) await flushTells($)
  }
}

async function passOf($: EngineInterface): Promise<void> {
  const isOn = async (): Promise<ProxyScope | undefined> => {
    await nowOf($)

    return active
  }
  if ((await isOn()) === undefined) return
  isRunning = true
  try {
    for (const one of [...here.board.tasks]) {
      const scope = await isOn()
      if (scope === undefined) return
      // Not while reports wait behind ✉, nor while the newest report given at once stops for the person (a warning or a question not answered).
      if (!isGitReady(one) || heldCountOf(one.id) > 0 || isGatheringOf(one.id) || isGuarded(here.pending[one.id.toLowerCase()], stop)) continue
      // A module leaves this task's plans to the person (0.1.49): said once in the log, then skipped.
      const leave = here.proxyLeaves[one.id.toLowerCase()]
      if (leave !== undefined) {
        if (here.board.plans?.[one.id] !== undefined) await leaveOnce($, one.id, leave)
        continue
      }
      if (scope.isArchiving && (await archiveByProxy($, one))) continue
      const plans = here.board.plans?.[one.id]
      if (plans === undefined) continue
      const repos = here.board.repoLists?.[one.id] ?? (here.board.repos[one.id] === undefined ? [] : [here.board.repos[one.id] as string])
      if (repos.length === 0) continue
      let isCommitted = false
      if (plans.commit && scope.isCommitting) isCommitted = await runOne($, scope, one, 'commit', repos)
      // A push only where no commit plan waits, or its commit just ran: never past a commit left for the person.
      const after = await isOn()
      if (after === undefined) return
      if (plans.push && after.isPushing && (!plans.commit || isCommitted)) await runOne($, after, one, 'push', repos)
    }
  } finally {
    isRunning = false
  }
}

/**
 * A task done, archived as ARCHIVE does it but with no question: only where
 * its row says done, ARCHIVE itself would take it (no executor working, no
 * plan waiting, no report held or unsent) and its brief has an Outcome line.
 * The repo is left as it is. True where it was archived.
 */
async function archiveByProxy($: EngineInterface, one: Task): Promise<boolean> {
  if (!/^done/i.test(one.status.trim())) return false
  if (archiveRefusalOf(one.id, one.status, here.sessionsLive[one.id]) !== undefined) return false
  const dir = here.board.dirs[one.id] ?? taskFolderOf(one.id)
  const brief = (await readText($, join(dir, 'brief.md'))) ?? ''
  if (briefValueOf(brief, 'Outcome') === undefined) return false
  const key = `${active?.serial ?? 0}\narchive\n${one.id.toLowerCase()}\n${brief}`
  if (tried.has(key)) return false
  tried.add(key)
  const done = await archiveTask($, one.id, { say: said => tell(said) }).catch(error => `${one.id}: archive stopped: ${String(error)}`)
  $.ui.toast(`proxy: ${done}`)
  keepRecent(`${new Date(seenNow || Date.now()).toISOString().slice(11, 16)} ${done}`)
  await logLine($, `archive ${one.id}: ${done.replace(`${one.id}: `, '')}`)
  $.ui.invalidate('ui.render')

  return /^[^:]+: archived/.test(done)
}

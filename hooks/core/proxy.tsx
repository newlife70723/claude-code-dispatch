import type { EngineInterface, UiPressArgument } from 'claude-code'
import type { Task } from './types'
import { isGitReady } from './board'
import { readConfig, readText, writeConfig } from './config'
import { COMMIT_PLAN_FILE, PUSH_PLAN_FILE, here } from './constants'
import { commitByPlan, pushByPlan, remoteOwnerOf } from './plans'
import type { AutoPart } from './plans'
import { heldCountOf } from './reports'
import { archiveRefusalOf, archiveTask, briefValueOf } from './delete'
import { taskFolderOf } from './sessions'
import { isWindowsPath, join, keyOf } from './util'
import { MANAGER_ID, moduleSettingOf } from '../shell/registry'
import { companyReposOfRoles, isSelfCompany } from './roles'
import { shell } from '../shell/state'

/**
 * Proxy mode (README, Proxy mode): while it is on, ✓ and ↑ of the tasks in
 * its scope run by themselves when the executor's plan waits, through the
 * same checks as a press, with no question. Only the PROXY panel's START,
 * pressed in the pane, turns it on.
 *
 * Why a Claude session cannot turn it on: the state is this module's own
 * variable (`active`), set in one place, startProxy, which the START key's
 * press calls with its `ui.press` argument. It is never written to or read
 * from a file, $.store or $.state, so nothing a session writes (dispatch.json,
 * a task folder, a report, the store) can set it; no command, tool or prompt
 * text sets it either (/dispatch proxy off only turns it off). A reload of
 * the mod or a restart of Claude Code starts it over: off. Files may only make
 * it stricter (a repo marked as company). Its limits: README, Proxy mode.
 */

/** How far proxy mode goes: commits only, or commits and then pushes. */
export type ProxyLevel = 'commit' | 'push'

/** What START turned on: the scope, chosen in the panel. */
export type ProxyScope = {
  /** The tasks it runs for, ids in lower case; undefined: every task, also those made after START. */
  tasks: readonly string[] | undefined
  level: ProxyLevel
  /** Whether it archives tasks that are done (as ARCHIVE does, with no question). */
  isArchiving: boolean
  /** Repos (keyOf) counted as company for this switch-on: commit only, never pushed. */
  company: readonly string[]
  /** Repos counted as own for this switch-on only (unmarked in the panel; files cannot unmark one). */
  own: readonly string[]
  hours: number
  startedAt: number
  until: number
  /** Which switch-on this is (a plan left for the person is tried again after a new START). */
  serial: number
}

/** The panel's choice before START. */
export type ProxyDraft = { isAllNew: boolean; level: ProxyLevel; isArchiving: boolean; hours: number; own: string[] }

/** The time limits the panel offers; 8 h the default. */
export const PROXY_HOURS: readonly number[] = [2, 8, 24]
export const PROXY_DEFAULT_HOURS = 8
/** At most this many files in a commit proxy mode makes; a larger plan is left for the person. */
export const PROXY_MAX_FILES = 50
/** The key that turns it on, the one place startProxy is called from. */
export const PROXY_START_KEY = 'proxy-start'
/** The log of what proxy mode did, in the manager folder: one line each, read by people only. */
export const PROXY_LOG_FILE = ['.dispatch', 'proxy.log'] as const

// The state: in this module's memory only (see above).
let active: ProxyScope | undefined
/** The panel, open with its draft; undefined: closed. */
let draft: ProxyDraft | undefined
/** The time last seen (the engine's clock), for the pane's "left". */
let seenNow = 0
/** It turned itself off at its time limit, not written to the log yet. */
let isOffUnlogged = false
/** How many times START was pressed in this module's life. */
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

/** Proxy mode as it is at `now`: undefined where it is off; past its time limit it turns itself off. */
export function proxyAt(now: number): ProxyScope | undefined {
  if (active !== undefined && now >= active.until) {
    active = undefined
    isOffUnlogged = true
  }

  return active
}

/** Proxy mode as last seen (for drawing). */
export const proxyNow = (): ProxyScope | undefined => proxyAt(seenNow === 0 ? Date.now() : seenNow)

/** The time as last seen (the engine's clock), for words like "7h 42m left". */
export const proxySeenNow = (): number => (seenNow === 0 ? Date.now() : seenNow)

/** The open panel's draft; undefined where it is closed. */
export const proxyDraft = (): ProxyDraft | undefined => draft

/** The PROXY key: opens the panel with the defaults (nothing is on yet). */
export function openProxyPanel(): void {
  draft = { isAllNew: false, level: 'push', isArchiving: true, hours: PROXY_DEFAULT_HOURS, own: [] }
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

/**
 * START, pressed in the PROXY panel: the one way proxy mode turns on. Only
 * from that key's own press (its `ui.press` argument names it); anything
 * else is refused. The scope: the draft's.
 */
export async function startProxy($: EngineInterface, press: UiPressArgument | undefined): Promise<ProxyScope | undefined> {
  if (press === undefined || press.element !== PROXY_START_KEY || draft === undefined) return undefined
  const now = await nowOf($)
  const chosen = draft
  const repos = boardReposOf()
  active = {
    tasks: chosen.isAllNew ? undefined : here.board.tasks.map(one => one.id.toLowerCase()),
    level: chosen.level,
    isArchiving: chosen.isArchiving,
    company: repos.filter(isCompanyByDefault).map(keyOf).filter(one => !chosen.own.includes(one)),
    own: [...chosen.own],
    hours: chosen.hours,
    startedAt: now,
    until: now + chosen.hours * 3_600_000,
    serial: ++starts,
  }
  draft = undefined
  await logLine($, `on: ${scopeTextOf(active)}; until ${new Date(active.until).toISOString()}`)

  return active
}

/** OFF in the pane, or /dispatch proxy off: always allowed (it only takes power away). */
export async function stopProxy($: EngineInterface, why: string): Promise<boolean> {
  if (active === undefined) return false
  active = undefined
  await logLine($, `off: ${why}`)

  return true
}

/** The scope in words, for the pane's row and the log. */
export function scopeTextOf(scope: ProxyScope): string {
  const tasks = scope.tasks === undefined ? 'all tasks, also new ones' : `${scope.tasks.length} task${scope.tasks.length === 1 ? '' : 's'}`
  const level = scope.level === 'push' ? 'commit + push' : 'commit only'
  const company = scope.level === 'push' && scope.company.length > 0 ? ` (${scope.company.length} company repo${scope.company.length === 1 ? '' : 's'}: commit only)` : ''

  return `${level}${company}${scope.isArchiving ? ' · archive done' : ''} · ${tasks}`
}

/** The time left, as the pane says it ("7h 42m"). */
export function leftTextOf(scope: ProxyScope, now: number): string {
  const minutes = Math.max(0, Math.ceil((scope.until - now) / 60_000))

  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

/** Whether a task is in the scope. */
export const isInScope = (scope: ProxyScope, id: string): boolean => scope.tasks === undefined || scope.tasks.includes(id.toLowerCase())

/** Whether a repo counts as company under this scope: chosen at START, or marked since (a mark only ever adds). */
export const isCompanyIn = (scope: ProxyScope, repo: string): boolean => scope.company.includes(keyOf(repo)) || (!scope.own.includes(keyOf(repo)) && isCompanyByDefault(repo))

/** Whether proxy mode would run this key of this task now (the pane tints it). */
export function proxyCovers(id: string, kind: 'commit' | 'push', repos: readonly string[]): boolean {
  const scope = proxyNow()
  if (scope === undefined || !isInScope(scope, id)) return false
  if (kind === 'commit') return true

  return scope.level === 'push' && !repos.some(repo => isCompanyIn(scope, repo))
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

/** Why proxy mode leaves a push for the person: the level is commit only, or a repo is company (marked, the company PC, or its remote's owner not one of ownOwners where set). */
export function pushRefusalOf(scope: ProxyScope, parts: readonly AutoPart[]): string | undefined {
  if (scope.level !== 'push') return 'proxy mode is on for commits only'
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
 * "on" still within its time, proxy mode was on when the mod reloaded (a plugin
 * update, /reload, a restart), and a reload turns it off (its state lives in
 * this module's memory only). Says so, in the log and a toast, so the person
 * knows to press START again. Only told: the log never turns proxy mode on.
 */
export async function noticeReload($: EngineInterface): Promise<string | undefined> {
  if (!here.isManager || here.folder === undefined || active !== undefined) return undefined
  const text = (await readText($, join(here.folder, ...PROXY_LOG_FILE))) ?? ''
  const last = text
    .split(/\r?\n/)
    .filter(line => /^\S+ (on|off): /.test(line))
    .at(-1)
  const until = last === undefined ? undefined : /^\S+ on: .*; until (\S+)\s*$/.exec(last)?.[1]
  if (until === undefined) return undefined
  const end = Date.parse(until)
  const now = await nowOf($)
  if (!Number.isFinite(end) || end <= now) return undefined
  const said = `off: the mod reloaded (was on until ${until})`
  await logLine($, said)
  $.ui.toast('proxy: a reload of the mod turned proxy mode off; press PROXY and START to turn it on again')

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
  // Once per plan and switch-on: a plan left for the person is tried again only after a new START (its scope may differ).
  const key = `${scope.serial}\n${kind}\n${one.id.toLowerCase()}\n${text}`
  if (tried.has(key)) return false
  tried.add(key)
  here.checking.add(name)
  $.ui.invalidate('ui.render')
  const auto = { refusal: (parts: readonly AutoPart[]) => (kind === 'commit' ? commitRefusalOf(parts) : pushRefusalOf(scope, parts)), say: (said: string) => tell(said) }
  const done = await (kind === 'commit' ? commitByPlan($, one.id, repos, auto) : pushByPlan($, one.id, repos, auto)).catch(error => `${one.id}: ${kind} stopped: ${String(error)}`)
  here.checking.delete(name)
  if (done === undefined) return false
  const isOk = /^[^:]+: (committed|pushed) /.test(done)
  here.gitMarks[one.id.toLowerCase()] = { text: `${isOk ? '✓' : '✗'} auto ${kind === 'commit' ? '✓' : '↑'}`, isOk, at: Date.now(), ...(isOk ? {} : { why: done.replace(`${one.id}: `, '') }) }
  $.ui.toast(`proxy: ${done}`)
  keepRecent(`${new Date(seenNow || Date.now()).toISOString().slice(11, 16)} ${done}`)
  await logLine($, `${kind} ${one.id}: ${done.replace(`${one.id}: `, '')} (plan ${planPath})`)
  $.ui.invalidate('ui.render')

  return isOk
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
    const scope = proxyAt(await nowOf($))
    if (isOffUnlogged) {
      isOffUnlogged = false
      await logLine($, 'off: time limit reached')
    }

    return scope
  }
  if ((await isOn()) === undefined) return
  isRunning = true
  try {
    for (const one of [...here.board.tasks]) {
      const scope = await isOn()
      if (scope === undefined) return
      if (!isInScope(scope, one.id) || !isGitReady(one) || heldCountOf(one.id) > 0) continue
      if (scope.isArchiving && (await archiveByProxy($, one))) continue
      const plans = here.board.plans?.[one.id]
      if (plans === undefined) continue
      const repos = here.board.repoLists?.[one.id] ?? (here.board.repos[one.id] === undefined ? [] : [here.board.repos[one.id] as string])
      if (repos.length === 0) continue
      let isCommitted = false
      if (plans.commit) isCommitted = await runOne($, scope, one, 'commit', repos)
      // A push only where no commit plan waits, or its commit just ran: never past a commit left for the person.
      const after = await isOn()
      if (after === undefined) return
      if (plans.push && (!plans.commit || isCommitted)) await runOne($, after, one, 'push', repos)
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

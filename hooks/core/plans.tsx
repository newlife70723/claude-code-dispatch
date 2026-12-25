import type { EngineInterface } from 'claude-code'
import type { CommitPlan, PlanRead, PlansRead, PushPlan } from './types'
import { readText } from './config'
import { COMMIT_PLAN_FILE, PUSH_PLAN_FILE, here } from './constants'
import { taskFolderOf } from './sessions'
import { gitLine } from './git'
import { isFullPath, join, keyOf } from './util'
import type { CheckRun } from './checks'
import { CHECK_TIMEOUT_MAX_S, checkLogOf, checkLogPathOf, checksFor, failureOf, headOf, runCheck } from './checks'

const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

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

const COMMIT_PLAN_KEYS = new Set(['repo', 'branch', 'head', 'files', 'hashes', 'message', 'author', 'committer', 'checks', 'checksTimeoutS'])

/** How a plan pins its files, said where "hashes" is missing or wrong. */
const HASHES_HOW = '{"<path>": "<its git hash-object sha>" or null for a deleted file}, one entry for each changed file'

/** The "hashes" of a plan: path → blob sha (lower case) or null; undefined where it is not that shape. */
function hashesOf(value: unknown): Record<string, string | null> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length === 0) return undefined
  const hashes: Record<string, string | null> = {}
  for (const [path, hash] of entries) {
    if (path.trim() === '') return undefined
    if (hash === null) hashes[path] = null
    else if (typeof hash === 'string' && /^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(hash.trim())) hashes[path] = hash.trim().toLowerCase()
    else return undefined
  }

  return hashes
}

const PUSH_PLAN_KEYS = new Set(['repo', 'branch', 'remote', 'into'])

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
  // null: the repo has no commit yet (its first commit); ✓ then checks that it still has none.
  const head = plan.head === null ? null : textOf(plan.head)
  if (plan.head === undefined) problems.push('"head" missing')
  else if (head !== null && (head === undefined || !/^[0-9a-f]{7,40}$/i.test(head))) problems.push(`"head" is not a commit sha (7 to 40 hex digits), nor null for a repo with no commit yet: ${JSON.stringify(plan.head)}`)
  const files = Array.isArray(plan.files) ? plan.files.map(textOf) : undefined
  if (plan.files === undefined) problems.push('"files" missing')
  else if (files === undefined || files.length === 0) problems.push('"files" is not a list of paths')
  else if (files.some(one => one === undefined)) problems.push('"files" holds an entry that is not a path')
  const hashes = hashesOf(plan.hashes)
  if (plan.hashes === undefined) problems.push(`"hashes" missing (${HASHES_HOW}; ✓ refuses a file changed since)`)
  else if (hashes === undefined) problems.push(`"hashes" is not ${HASHES_HOW}`)
  const author = personOf(plan.author)
  if (plan.author === undefined) problems.push('"author" missing')
  else if (author === undefined) problems.push('"author" is neither {"name": "...", "email": "..."} nor "Name <email>"')
  if (plan.committer !== undefined) {
    const committer = personOf(plan.committer)
    if (committer === undefined) problems.push('"committer" is neither {"name": "...", "email": "..."} nor "Name <email>"')
    else if (author !== undefined && (committer.name !== author.name || committer.email.toLowerCase() !== author.email.toLowerCase())) problems.push('"committer" differs from "author" (the mod commits with the author as committer too)')
  }
  // The plan's own checks (added to the brief's "- Checks:"), and how long each may run.
  const checks = Array.isArray(plan.checks) ? plan.checks.map(textOf) : undefined
  if (plan.checks !== undefined && (checks === undefined || checks.some(one => one === undefined))) problems.push('"checks" is not a list of command lines')
  const timeoutS = plan.checksTimeoutS
  if (timeoutS !== undefined && (typeof timeoutS !== 'number' || !Number.isInteger(timeoutS) || timeoutS < 1 || timeoutS > CHECK_TIMEOUT_MAX_S)) problems.push(`"checksTimeoutS" is not a whole number of seconds from 1 to ${CHECK_TIMEOUT_MAX_S}`)
  if (problems.length > 0 || author === undefined || head === undefined || files === undefined || hashes === undefined) return { problems }

  return {
    plan: {
      repo: textOf(plan.repo) as string,
      branch: textOf(plan.branch) as string,
      head: head === null ? null : head.toLowerCase(),
      files: files as string[],
      hashes,
      message: textOf(plan.message) as string,
      author,
      ...(checks === undefined || checks.length === 0 ? {} : { checks: checks as string[] }),
      ...(typeof timeoutS === 'number' ? { checksTimeoutS: timeoutS } : {}),
    },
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
  if (plan.into !== undefined && !/^[\w][\w./-]*$/.test(textOf(plan.into) ?? '')) problems.push('"into" is not a branch name (the remote\'s branch a worktree\'s HEAD goes to, e.g. "main")')
  if (problems.length > 0) return { problems }
  const into = textOf(plan.into)

  return { plan: { repo: textOf(plan.repo) as string, branch: textOf(plan.branch) as string, remote: textOf(plan.remote) ?? 'origin', ...(into === undefined ? {} : { into }) }, notes: unusedKeysNote(plan, PUSH_PLAN_KEYS, 'the mod pushes that branch to that remote only') }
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

/**
 * The .env templates that may be committed, by name (case ignored, in any
 * folder): a fixed list, never a pattern, so .env, .env.local,
 * .env.production and the like stay local-only. Their content is checked:
 * names only (envTemplateProblemOf).
 */
export const ENV_TEMPLATES: readonly string[] = ['.env.example', '.env.sample', '.env.template', '.env.dist']

/** Whether a path is a .env file (.env or .env.<anything>). */
const isEnvFile = (file: string): boolean => /(^|[\\/])\.env(\.[^\\/]*)?$/i.test(file)

/** Whether a path is one of the .env templates a plan may commit. */
export const isEnvTemplate = (file: string): boolean => ENV_TEMPLATES.includes((file.split(/[\\/]/).pop() ?? '').toLowerCase())

/** Why a planned file may not be committed: not a path inside the repo, or a local-only kind (.env…; a template of ENV_TEMPLATES is let through here, its content checked later). */
export function planFileProblemOf(file: string): string | undefined {
  if (isFullPath(file) || /^[A-Za-z]:/.test(file)) return `${file}: a full path (the plan names files relative to the repo)`
  if (file.split(/[\\/]/).some(part => part === '..')) return `${file}: outside the repo`
  if (file.startsWith('-')) return `${file}: not a file name`
  if (isEnvFile(file) && !isEnvTemplate(file)) return `${file}: a local-only file (.env)`

  return undefined
}

/** A .env line's NAME (letters, digits, _ . -), with or without "export ", and what follows its "=". */
const ENV_ASSIGNMENT = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=(.*)$/

/** The value of an assignment's rest: a trailing " # comment" and an empty pair of quotes are no value. */
function envValueOf(rest: string): string {
  const bare = rest.trim().startsWith('#') ? '' : rest.replace(/\s+#.*$/, '').trim()

  return bare === '""' || bare === "''" ? '' : bare
}

/**
 * Why a .env template may not be committed: a line that carries a value (a
 * commented-out one too), or a line that is neither blank, a comment nor
 * NAME=. Names the line and its NAME, never the value. Undefined: names only.
 */
export function envTemplateProblemOf(file: string, text: string): string | undefined {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  for (const [at, raw] of lines.entries()) {
    const line = raw.trim()
    if (line === '') continue
    if (line.startsWith('#')) {
      const inner = ENV_ASSIGNMENT.exec(line.replace(/^#+\s*/, ''))
      if (inner !== null && envValueOf(inner[2] ?? '') !== '') return `${file}: line ${at + 1} (${inner[1]}, in a comment) has a value; a template may hold names only`
      continue
    }
    const assignment = ENV_ASSIGNMENT.exec(line)
    if (assignment === null) return `${file}: line ${at + 1} is not NAME= (a template may hold names only)`
    if (envValueOf(assignment[2] ?? '') !== '') return `${file}: line ${at + 1} (${assignment[1]}) has a value; a template may hold names only`
  }

  return undefined
}

/** The owner in a GitHub-like remote URL (https://host/<owner>/… or git@host:<owner>/…), undefined where none. */
export function remoteOwnerOf(url: string): string | undefined {
  return /^(?:[a-z+]+:\/\/(?:[^@/]+@)?[^/]+\/|[^@\s]+@[^:]+:)([^/]+)\//i.exec(url.trim())?.[1]
}

/** The repo of the brief's Repo line a plan names (matched ignoring case, slash direction and a trailing slash), as the line writes it. */
export const repoOnLineOf = (planned: string, repos: readonly string[]): string | undefined => repos.find(one => keyOf(one) === keyOf(planned))

/** The folder under a repo where its executors' git worktrees go. */
export const WORKTREES_DIR = ['.claude', 'worktrees'] as const

/** The repo on the brief's line whose worktrees folder holds a planned path (a folder of its own there, not the folder itself); undefined: none. */
export const worktreeBaseOf = (planned: string, repos: readonly string[]): string | undefined =>
  repos.find(one => {
    const [path, under] = [keyOf(planned), `${keyOf(one)}/${WORKTREES_DIR.join('/')}/`]

    return path.startsWith(under) && path.length > under.length
  })

/**
 * Where a plan's repo is: a repo on the brief's Repo line itself, or an
 * executor's git worktree of one (`isWorktree`): a folder under that repo's
 * .claude/worktrees/ that is a worktree's top folder and shares the repo's
 * git store (git rev-parse --git-common-dir names the same folder). `base`:
 * the brief's repo (its checks, its proxy scope). Else why not.
 */
export type PlanPlace = { repo: string; base: string; isWorktree: boolean }

export async function placeOf($: EngineInterface, planned: string, repos: readonly string[]): Promise<PlanPlace | { why: string }> {
  const onLine = repoOnLineOf(planned, repos)
  if (onLine !== undefined) return { repo: onLine, base: onLine, isWorktree: false }
  const base = worktreeBaseOf(planned, repos)
  const line = `the brief's Repo line (${repos.join(', ') || 'none'})`
  if (base === undefined) return { why: `the plan names ${planned}, which is not on ${line}, nor a worktree under one of its repos' ${WORKTREES_DIR.join('/')} folder` }
  const commonOf = async (repo: string): Promise<string | undefined> => gitLine($, repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const [top, own, theirs] = [await gitLine($, planned, ['rev-parse', '--show-toplevel']), await commonOf(planned), await commonOf(base)]
  if (top === undefined || own === undefined) return { why: `${planned} is not a git worktree (git could not read it)` }
  if (keyOf(top) !== keyOf(planned)) return { why: `${planned} is not a worktree's top folder (that is ${top})` }
  if (theirs === undefined || keyOf(own) !== keyOf(theirs)) return { why: `${planned} is a worktree of another repo (its git store ${own}, not ${theirs ?? `${base}'s (unreadable)`}): refused` }

  return { repo: planned, base, isWorktree: true }
}

/** How a question names a plan's repo: a worktree with its branch and the brief's repo it belongs to. */
const placeTextOf = (one: { repo: string; base: string; isWorktree: boolean }, branch: string): string => (one.isWorktree ? `the worktree ${one.repo} (branch ${branch}) of ${one.base}` : `${one.repo} (${branch})`)

/** A git run: its answer, or `refused`: why it did not run at all (Claude Code refused the process, or it could not start). */
type GitRun = { code: number; out: string; err: string } | { refused: string }

/** git in `repo`: its answer, or why it did not run (never swallowed: see gitFailureOf). */
async function gitRun($: EngineInterface, repo: string, args: string[], stdin?: string): Promise<GitRun> {
  try {
    const ran = await $.process.run(['git', ...args], { cwd: repo, timeoutMs: 60_000, ...(stdin === undefined ? {} : { stdin }) })

    return { code: ran.exitCode, out: ran.stdout, err: ran.stderr }
  } catch (error) {
    return { refused: firstLineOf(error instanceof Error ? error.message : String(error)) || 'no reason given' }
  }
}

/** git in `repo`: its answer, or undefined where it could not run. */
async function git($: EngineInterface, repo: string, args: string[], stdin?: string): Promise<{ code: number; out: string; err: string } | undefined> {
  const ran = await gitRun($, repo, args, stdin)

  return 'refused' in ran ? undefined : ran
}

/** How many lines of git's own output a failure puts in the prompt. */
const GIT_LINES = 12

/**
 * Why a git step failed, never empty: `line` for the toast and the card (the
 * engine's refusal, else git's first line of stderr, else of stdout, else the
 * exit code), `detail` for the prompt (git's stderr and stdout, first lines).
 */
export function gitFailureOf(step: string, ran: GitRun): { line: string; detail: string } {
  if ('refused' in ran) return { line: `${step} was not run: Claude Code refused it: ${ran.refused}`, detail: '' }
  const lines = `${ran.err}\n${ran.out}`.split(/\r?\n/).map(one => one.trimEnd()).filter(one => one.trim() !== '')
  const first = lines[0]?.trim()

  return { line: `${step} failed (exit ${ran.code}): ${first ?? 'no output from git'}`, detail: lines.slice(0, GIT_LINES).join('\n') }
}

/**
 * A Claude Code settings file path: Claude Code refuses a plugin's process
 * whose input names one ("a Claude Code settings file is not for plugins
 * outside policy to write"), so git commit with such a message never starts.
 */
const SETTINGS_PATH = /\.claude[\\/]+[\w.-]*settings/i

/**
 * Why Claude Code would refuse the git commit of a plan, found before any
 * check runs: its message (given on stdin), or its author (given in argv),
 * names a Claude Code settings file. The path itself is not repeated (that
 * text would be refused wherever it is passed on); the line is named.
 */
export function engineRefusalOf(plan: CommitPlan): string | undefined {
  const at = plan.message.split(/\r?\n/).findIndex(line => SETTINGS_PATH.test(line))
  if (at >= 0) return `line ${at + 1} of the message names a Claude Code settings file (a settings file in a .claude folder); Claude Code refuses a plugin's git commit whose message holds such a path. Ask the executor to reword it (say "the settings file" in words, no path).`
  if (SETTINGS_PATH.test(`${plan.author.name} ${plan.author.email}`)) return 'the author names a Claude Code settings file; Claude Code refuses a plugin\'s git process that holds such a path. Ask the executor for a new plan.'

  return undefined
}

export const firstLineOf = (text: string): string => text.trim().split(/\r?\n/)[0]?.trim() ?? ''

/** Asks the person; true only on the yes label (a dismissed dialog is a no). */
export async function personSaysYes($: EngineInterface, question: string, yes: string, header: string): Promise<boolean> {
  const answer = await $.ui.ask(question, { options: [yes, 'Not now'], header }).catch(() => undefined)

  return answer === yes
}

/** git status as ✓ reads it: -z, so a path comes as it is (UTF-8, never quoted or escaped, whatever core.quotePath says). */
export const STATUS_ARGS = ['status', '--porcelain=v1', '-z', '--untracked-files=all']

/**
 * The entries of `git status --porcelain=v1 -z`: the two status letters and the path, as
 * written (a name in Chinese stays as it is, not git's octal escapes). A rename or copy
 * gives its new path; the old path that follows it is skipped.
 */
export function statusEntriesOf(out: string): { xy: string; path: string }[] {
  const parts = out.split('\0')
  const entries: { xy: string; path: string }[] = []
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index] ?? ''
    if (part.length < 4) continue
    const xy = part.slice(0, 2)
    entries.push({ xy, path: part.slice(3) })
    if (/[RC]/.test(xy)) index += 1
  }

  return entries
}

const isDeletedIn = (xy: string): boolean => xy[0] === 'D' || xy[1] === 'D'

/**
 * The plan's pinned files against the repo now: changed, a pinned file whose
 * git hash-object differs from the plan (null: the file must be gone);
 * unpinned, a file git lists as changed that "hashes" does not name. Paths
 * matched ignoring case and slash direction. Undefined where git cannot run.
 */
async function filesChangedSince($: EngineInterface, repo: string, hashes: Record<string, string | null>, status: string): Promise<{ changed: string[]; unpinned: string[] } | undefined> {
  const pinned = new Set(Object.keys(hashes).map(path => gitPathOf(path).toLowerCase()))
  const listed = statusEntriesOf(status).map(entry => entry.path)
  const unpinned = listed.filter(path => !pinned.has(gitPathOf(path).toLowerCase()))
  const changed: string[] = []
  for (const [path, hash] of Object.entries(hashes)) {
    const now = await git($, repo, ['hash-object', '--', gitPathOf(path)])
    if (now === undefined) return undefined
    // A file that is not there (deleted) cannot be hashed: git answers with an error.
    const current = now.code === 0 ? firstLineOf(now.out).toLowerCase() : null
    if (current !== hash) changed.push(path)
  }

  return { changed, unpinned }
}

/**
 * The plans of a plan file: one plan object, or a list of them, one per repo
 * (a task with several repos commits or pushes them as one unit). Undefined
 * where there is none or it is done; problems name the entry ("repo 2: …").
 */
function plansOf<T>(text: string | undefined, readOne: (text: string) => PlanRead<T>, repoOfPlan: (plan: T) => string): PlansRead<T> {
  if (text === undefined || text.trim() === '') return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return { problems: [`not valid JSON (${firstLineOf(error instanceof Error ? error.message : String(error))})`] }
  }
  if (!Array.isArray(parsed)) {
    const one = readOne(text)
    if (one === undefined) return undefined

    return 'problems' in one ? one : { plans: [one], isList: false }
  }
  if (parsed.length === 0) return { problems: ['an empty list (one plan per repo)'] }
  const plans: { plan: T; notes: string[] }[] = []
  const problems: string[] = []
  parsed.forEach((entry, at) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push(`repo ${at + 1}: not a JSON object`)

      return
    }
    const one = readOne(JSON.stringify(entry))
    if (one === undefined) problems.push(`repo ${at + 1}: marked done`)
    else if ('problems' in one) problems.push(...one.problems.map(problem => `repo ${at + 1}: ${problem}`))
    else plans.push(one)
  })
  const keys = plans.map(one => keyOf(repoOfPlan(one.plan)))
  const twice = plans.filter((one, at) => keys.indexOf(keys[at] as string) !== at).map(one => repoOfPlan(one.plan))
  if (twice.length > 0) problems.push(`a repo named twice: ${twice.join(', ')} (one entry per repo)`)

  return problems.length > 0 ? { problems } : { plans, isList: true }
}

/** A commit plan file read: one plan, or a list of them (one per repo). */
export const readCommitPlans = (text: string | undefined): PlansRead<CommitPlan> => plansOf(text, readCommitPlan, plan => plan.repo)

/** A push plan file read: one plan, or a list of them (one per repo). */
export const readPushPlans = (text: string | undefined): PlansRead<PushPlan> => plansOf(text, readPushPlan, plan => plan.repo)

/**
 * A plan's part as proxy mode judges it (core/proxy.tsx): its repo, the files
 * a commit takes and those it deletes, a push's remote URL.
 */
export type AutoPart = { repo: string; files?: readonly string[]; deleted?: readonly string[]; url?: string }

/**
 * Proxy mode's run of a plan: no question; `refusal` says why the plan is
 * left for the person (undefined: it runs); what a press puts in the prompt
 * goes to `say` instead, marked "by proxy".
 */
export type AutoRun = { refusal: (parts: readonly AutoPart[]) => string | undefined; say: (text: string) => Promise<void> }

/** A commit checked against its repo and ready to run, or why not (`isNothing`: no change in its files). */
type CommitReady = { plan: CommitPlan; notes: string[]; repo: string; base: string; isWorktree: boolean; head: string | null; status: string; toAdd: string[] }

async function readyCommitOf($: EngineInterface, plan: CommitPlan, notes: string[], repos: readonly string[]): Promise<CommitReady | { why: string; isNothing?: true }> {
  const place = await placeOf($, plan.repo, repos)
  if ('why' in place) return place
  const { repo, base, isWorktree } = place
  // What Claude Code would refuse to run: said now, before the checks take their minutes.
  const refusal = engineRefusalOf(plan)
  if (refusal !== undefined) return { why: refusal }
  // A repo with no commit yet: its branch is HEAD's symbolic ref, and HEAD names no commit.
  const head = await gitLine($, repo, ['rev-parse', 'HEAD'])
  // No HEAD read: taken as "no commit yet" only where git says so (verify --quiet: exit 1, nothing printed); else git could not read the repo.
  const unborn = head === undefined ? await gitRun($, repo, ['rev-parse', '--verify', '--quiet', 'HEAD']) : undefined
  if (unborn !== undefined && ('refused' in unborn || unborn.code !== 1 || unborn.out.trim() !== '')) return { why: `git could not read ${repo} (${'refused' in unborn ? gitFailureOf('git rev-parse', unborn).line : 'HEAD unreadable'})` }
  const branch = head === undefined ? await gitLine($, repo, ['symbolic-ref', '--short', 'HEAD']) : await gitLine($, repo, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const said = (sha: string | null | undefined): string => (sha === null || sha === undefined ? 'no commit yet' : sha.slice(0, 8))
  // A shortened head is taken where it starts the repo's HEAD; a plan's null head only where the repo still has no commit.
  const isSame = plan.head === null ? head === undefined : head !== undefined && head.toLowerCase().startsWith(plan.head)
  if (branch !== plan.branch || !isSame) return { why: `the repo moved since the plan (plan ${plan.branch} at ${said(plan.head)}, repo ${branch ?? '?'} at ${said(head)}). Ask the executor for a new plan.` }
  const problems = plan.files.map(planFileProblemOf).filter((one): one is string => one !== undefined)
  if (problems.length > 0) return { why: problems.join('; ') }
  const status = await git($, repo, [...STATUS_ARGS, '--', ...plan.files])
  if (status === undefined || status.code !== 0) return { why: `git could not read ${repo}` }
  /**
   * Where each planned path is: in the index or the working tree (git add
   * takes it, a removal on disk included), else only in HEAD (a deletion
   * staged by git rm: git add would fail on it, commit --only takes it from
   * HEAD), else nowhere (refused). A path with wildcards is left to git.
   */
  const present = await git($, repo, ['ls-files', '-z', '--cached', '--others', '--', ...plan.files])
  const committed = head === undefined ? { code: 0, out: '', err: '' } : await git($, repo, ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', ...plan.files])
  if (present === undefined || present.code !== 0 || committed === undefined || committed.code !== 0) return { why: `git could not read ${repo}` }
  const listOf = (out: string): string[] => out.split('\0').filter(one => one !== '')
  const [here, inHead] = [listOf(present.out), listOf(committed.out)]
  const isPattern = (file: string): boolean => /[*?[]/.test(file)
  const toAdd = plan.files.filter(file => isPattern(file) || here.some(path => isUnder(path, file)))
  const nowhere = plan.files.filter(file => !toAdd.includes(file) && !inHead.some(path => isUnder(path, file)))
  if (nowhere.length > 0) return { why: `not in HEAD, the index or the working tree: ${nowhere.join(', ')}` }
  if (statusEntriesOf(status.out).length === 0) return { why: 'nothing to commit in the planned files', isNothing: true }
  const changedSince = await filesChangedSince($, repo, plan.hashes, status.out)
  if (changedSince === undefined) return { why: `git could not read ${repo}` }
  if (changedSince.unpinned.length > 0) return { why: `not in the plan's "hashes": ${changedSince.unpinned.join(', ')}. Ask the executor for a new plan.` }
  if (changedSince.changed.length > 0) return { why: `changed since the plan: ${changedSince.changed.join(', ')}. Ask the executor for a new plan.` }
  // Every file the commit takes (a planned folder or pattern too): a .env file only where it is a template, holding names only; a deleted one may go.
  const envProblems: string[] = []
  for (const { xy, path } of statusEntriesOf(status.out)) {
    if (!isEnvFile(path)) continue
    if (!isEnvTemplate(path)) {
      envProblems.push(`${path}: a local-only file (.env)`)
      continue
    }
    if (isDeletedIn(xy)) continue
    // The file as pinned: its hash was just checked against the plan's.
    const text = await readText($, join(repo, ...gitPathOf(path).split('/')))
    const problem = text === undefined ? `${path}: could not be read` : envTemplateProblemOf(path, text)
    if (problem !== undefined) envProblems.push(problem)
  }
  if (envProblems.length > 0) return { why: envProblems.join('; ') }

  return { plan, notes, repo, base, isWorktree, head: head ?? null, status: status.out, toAdd }
}

/**
 * Runs the checks of every repo of a press, in repo order, before the
 * question (see core/checks.tsx); all output goes to one log in the task
 * folder. Then the planned files are hashed again: a check that changed one
 * (a formatter) refuses the commit. Answers the question's line, or why not.
 */
async function runChecks($: EngineInterface, id: string, readies: readonly CommitReady[], repos: readonly string[], by = 'by ✓'): Promise<{ line: string } | { why: string; fill: string }> {
  const brief = await readText($, join(taskFolderOf(id), 'brief.md'))
  const planned = readies.map(one => ({ one, checks: checksFor(one.base, repos, brief, one.plan.checks, one.plan.checksTimeoutS) }))
  const count = planned.reduce((sum, each) => sum + each.checks.length, 0)
  if (count === 0) return { line: 'Checks: none set (the brief has no "- Checks:" line and the plan no "checks")' }
  $.ui.toast(`dispatch: running ${count} check(s) for ${id}…`)
  const at = new Date()
  const logPath = checkLogPathOf(taskFolderOf(id), at)
  const runs: CheckRun[] = []
  let failed: CheckRun | undefined
  for (const { one, checks } of planned) {
    for (const check of checks) {
      const run = await runCheck($, one.repo, check)
      runs.push(run)
      if (failureOf(run) !== undefined) {
        failed = run
        break
      }
    }
    if (failed !== undefined) break
  }
  const isLogged = await $.fs.write(logPath, `${checkLogOf(runs, at, by)}\n`).then(() => true, () => false)
  const where = isLogged ? `output in ${logPath}` : 'the log could not be written'
  if (failed !== undefined) {
    const why = `check failed${readies.length > 1 ? ` in ${failed.repo}` : ''}: ${failureOf(failed)}; ${where}`
    const head = headOf(failed)

    return { why, fill: `[${id}] not committed: ${why} (${by})${head === '' ? '' : `\n${head}`}` }
  }
  for (const one of readies) {
    const status = await git($, one.repo, [...STATUS_ARGS, '--', ...one.plan.files])
    const after = status === undefined ? undefined : await filesChangedSince($, one.repo, one.plan.hashes, status.out)
    if (after === undefined) return { why: `git could not read ${one.repo} after the checks`, fill: `[${id}] not committed: git could not read ${one.repo} after the checks (${by})` }
    const touched = [...after.changed, ...after.unpinned]
    if (touched.length > 0) {
      const why = `a check changed ${touched.join(', ')} in ${one.repo}; ${where}. Ask the executor for a new plan.`

      return { why, fill: `[${id}] not committed: ${why} (${by})` }
    }
  }

  return { line: `Checks: passed: ${runs.map(run => `${run.check.command} (${run.seconds} s)`).join('; ')}; ${where}` }
}

/** The paths a checked commit takes, as git status lists them (a planned folder's files each). */
const changedPathsOf = (one: CommitReady): string[] => statusEntriesOf(one.status).map(entry => entry.path)

/** The paths a checked commit deletes: null in the plan's hashes, or deleted in git status. */
const deletedPathsOf = (one: CommitReady): string[] => [
  ...new Set([
    ...Object.entries(one.plan.hashes).filter(([, hash]) => hash === null).map(([path]) => path),
    ...statusEntriesOf(one.status).filter(entry => isDeletedIn(entry.xy)).map(entry => entry.path),
  ]),
]

/** The question's part for one commit. */
function commitPartOf(one: CommitReady): string[] {
  return [
    'Files:',
    ...statusEntriesOf(one.status).map(entry => `  ${entry.xy} ${entry.path}`),
    '',
    'Message:',
    ...one.plan.message.trim().split(/\r?\n/).map(line => `  ${line}`),
    '',
    `Author and committer: ${one.plan.author.name} <${one.plan.author.email}>`,
    `Contents: as planned (${Object.keys(one.plan.hashes).length} checked by git hash-object)`,
  ]
}

/** Runs one checked commit: git add, then git commit --only those files; its sha, or why it failed (never empty) and git's own lines. */
async function runCommit($: EngineInterface, one: CommitReady): Promise<{ sha: string } | { why: string; detail: string }> {
  if (one.toAdd.length > 0) {
    const added = await gitRun($, one.repo, ['add', '--', ...one.toAdd])
    if ('refused' in added || added.code !== 0) {
      const failed = gitFailureOf('git add', added)

      return { why: failed.line, detail: failed.detail }
    }
  }
  const identity = ['-c', `user.name=${one.plan.author.name}`, '-c', `user.email=${one.plan.author.email}`]
  const made = await gitRun($, one.repo, [...identity, 'commit', '--only', '-F', '-', '--', ...one.plan.files], `${one.plan.message.trim()}\n`)
  if ('refused' in made || made.code !== 0) {
    const failed = gitFailureOf('git commit', made)

    return { why: failed.line, detail: failed.detail }
  }

  return { sha: (await gitLine($, one.repo, ['rev-parse', 'HEAD'])) ?? '?' }
}

/**
 * Takes back the commits this press made, newest first, so a plan of several
 * repos is all or nothing: each repo is reset (git reset --soft) to the head
 * the plan was checked at, its files kept changed and staged, but only while
 * its HEAD is still this press's commit; else it is left as it is and said.
 */
async function undoCommits($: EngineInterface, made: { one: CommitReady; sha: string }[]): Promise<string[]> {
  const said: string[] = []
  for (const { one, sha } of [...made].reverse()) {
    const now = await gitLine($, one.repo, ['rev-parse', 'HEAD'])
    if (now === undefined || now.toLowerCase() !== sha.toLowerCase()) {
      said.push(`${one.repo}: commit ${sha.slice(0, 7)} kept (its HEAD is ${(now ?? '?').slice(0, 7)} now, not this press's commit; not reset)`)
      continue
    }
    // A first commit: the branch goes back to having none (its ref deleted while it still names this commit); the index is kept.
    const reset = one.head === null ? await gitRun($, one.repo, ['update-ref', '-d', `refs/heads/${one.plan.branch}`, sha]) : await gitRun($, one.repo, ['reset', '--soft', one.head])
    const to = one.head === null ? 'no commit again' : `reset --soft to ${one.head.slice(0, 7)}`
    said.push(!('refused' in reset) && reset.code === 0 ? `${one.repo}: commit ${sha.slice(0, 7)} undone (${to}; its files stay changed, staged)` : `${one.repo}: undo failed (${gitFailureOf('git', reset).line}); commit ${sha.slice(0, 7)} stays`)
  }

  return said
}

/**
 * ✓ with a commit plan: checks it against the repo, shows it, and on the
 * person's yes commits exactly those files with that message and author.
 * A plan listing several repos (one entry each) is one unit: every entry is
 * checked first and nothing runs where one fails; the commits run in order,
 * and where one fails, those this press made are undone (see undoCommits).
 * Answers what to tell the person (a toast); undefined where there is no plan.
 */
export async function commitByPlan($: EngineInterface, id: string, repos: readonly string[], auto?: AutoRun): Promise<string | undefined> {
  const by = auto === undefined ? 'by ✓' : 'by proxy'
  const tell = (text: string): Promise<unknown> => (auto === undefined ? $.prompt.fill({ text }) : auto.say(text))
  const planPath = join(taskFolderOf(id), COMMIT_PLAN_FILE)
  const read = readCommitPlans(await readText($, planPath))
  if (read === undefined) return undefined
  if ('problems' in read) return `${id}: not committed: ${COMMIT_PLAN_FILE} is wrong: ${read.problems.join('; ')}. Ask the executor for a new plan.`
  const readies: CommitReady[] = []
  for (const { plan, notes } of read.plans) {
    const ready = await readyCommitOf($, plan, notes, repos)
    if ('why' in ready) {
      if (!read.isList) return ready.isNothing === true ? `${id}: nothing to commit in the planned files` : `${id}: not committed: ${ready.why}`

      return `${id}: not committed (in no repo; the plan's repos are one unit): ${plan.repo}: ${ready.why}`
    }
    readies.push(ready)
  }
  // Proxy mode: its own rules first (README, Proxy mode); a plan they refuse is left for the person, no check run.
  if (auto !== undefined) {
    const refused = auto.refusal(readies.map(one => ({ repo: one.base, files: changedPathsOf(one), deleted: deletedPathsOf(one) })))
    if (refused !== undefined) return `${id}: not committed by proxy (left for you): ${refused}`
  }
  // The checks (the brief's and the plan's), every repo's, before anything is asked; one failing: nothing asked, nothing committed.
  const checked = await runChecks($, id, readies, repos, by)
  if ('why' in checked) {
    await tell(checked.fill).catch(() => undefined)

    return `${id}: not committed: ${checked.why}`
  }
  const notes = [...new Set(readies.flatMap(one => one.notes))]
  const first = readies[0] as CommitReady
  const question = read.isList
    ? [
        `Commit in ${readies.length} repos, as one unit (all or none)?`,
        ...readies.flatMap((one, at) => ['', `Repo ${at + 1}: ${placeTextOf(one, one.plan.branch)}`, ...commitPartOf(one)]),
        '',
        checked.line,
        ...notes,
        'Committed in this order; where one fails, the commits already made by this press are undone (git reset --soft, files kept).',
        'Nothing is pushed.',
      ].join('\n')
    : [`Commit in ${placeTextOf(first, first.plan.branch)}?`, '', ...commitPartOf(first), checked.line, ...notes, 'Nothing is pushed.'].join('\n')
  if (auto === undefined && !(await personSaysYes($, question, 'Commit', 'Commit'))) return `${id}: not committed (your answer)`
  const made: { one: CommitReady; sha: string }[] = []
  for (const one of readies) {
    const ran = await runCommit($, one)
    if ('why' in ran) {
      const undone = read.isList ? await undoCommits($, made) : []
      const said = `${id}: not committed: ${ran.why}${read.isList ? ` in ${one.repo}` : ''}${undone.length === 0 ? '' : `; ${undone.join('; ')}`}`
      // The prompt line holds git's own output too (stderr first), so the person sees the real reason.
      await tell(`[${id}] ${said.replace(`${id}: `, '')} (${by})${ran.detail === '' ? '' : `\n${ran.detail}`}`).catch(() => undefined)

      return said
    }
    made.push({ one, sha: ran.sha })
  }
  const record = read.isList ? { done: made.map(one => one.sha), at: new Date().toISOString(), plans: readies.map(one => one.plan) } : { done: made[0]?.sha ?? '?', at: new Date().toISOString(), plan: first.plan }
  await $.fs.write(planPath, `${JSON.stringify(record, null, 2)}\n`).catch(() => undefined)
  const shas = made.map(one => (read.isList ? `${one.sha.slice(0, 7)} in ${one.one.repo}` : one.sha.slice(0, 7))).join(', ')
  await tell(`[${id}] committed ${shas} "${firstLineOf(first.plan.message)}" (${by}, not pushed)`).catch(() => undefined)

  return `${id}: committed ${shas}`
}

/** A push checked against its repo, or why not (`isNothing`: no commit to push). */
type PushReady = { plan: PushPlan; notes: string[]; repo: string; base: string; isWorktree: boolean; head: string; url: string; tracked: string | undefined; commits: string; account: string | undefined }

async function readyPushOf($: EngineInterface, plan: PushPlan, notes: string[], repos: readonly string[]): Promise<PushReady | { why: string; isNothing?: true }> {
  const place = await placeOf($, plan.repo, repos)
  if ('why' in place) return place
  const { repo, base, isWorktree } = place
  const branch = await gitLine($, repo, ['rev-parse', '--abbrev-ref', 'HEAD'])
  if (branch !== plan.branch) return { why: `the plan pushes ${plan.branch}, the repo is on ${branch ?? '?'}` }
  const url = await gitLine($, repo, ['remote', 'get-url', plan.remote])
  if (url === undefined) return { why: `no remote ${plan.remote} in ${repo}` }
  const head = (await gitLine($, repo, ['rev-parse', 'HEAD'])) ?? ''
  if (plan.into !== undefined) {
    // A worktree's HEAD into the remote's branch (main): only from a worktree, only on top of what that branch is known to hold.
    if (!isWorktree) return { why: `"into" is for a worktree's plan (under ${WORKTREES_DIR.join('/')} of a brief's repo); ${repo} is the repo itself: push its branch without "into"` }
    if (!/^[0-9a-f]{40,64}$/i.test(head)) return { why: `git could not read HEAD in ${repo}` }
    const known = await gitLine($, repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/${plan.remote}/${plan.into}`])
    if (known === undefined) return { why: `${plan.remote}/${plan.into} is not known in ${repo} (git fetch ${plan.remote} first)` }
    const onTop = await gitRun($, repo, ['merge-base', '--is-ancestor', `refs/remotes/${plan.remote}/${plan.into}`, 'HEAD'])
    if ('refused' in onTop || (onTop.code !== 0 && onTop.code !== 1)) return { why: `git could not compare ${plan.remote}/${plan.into} with HEAD in ${repo}` }
    if (onTop.code === 1) return { why: `${plan.remote}/${plan.into} (${known.slice(0, 7)}) moved past this worktree's base: rebase the worktree onto ${plan.remote}/${plan.into} first, then ask the executor for new plans` }
    const log = await git($, repo, ['log', '--oneline', '-20', `refs/remotes/${plan.remote}/${plan.into}..HEAD`])
    const commits = (log?.out ?? '').trim()
    if (commits === '') return { why: 'nothing to push', isNothing: true }
    const account = await gitLine($, repo, ['config', '--get-urlmatch', 'credential.username', url])

    return { plan, notes, repo, base, isWorktree, head, url, tracked: known, commits, account }
  }
  const tracked = await gitLine($, repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/${plan.remote}/${plan.branch}`])
  const log = await git($, repo, ['log', '--oneline', '-20', tracked === undefined ? 'HEAD' : `${plan.remote}/${plan.branch}..HEAD`])
  const commits = (log?.out ?? '').trim()
  if (tracked !== undefined && commits === '') return { why: 'nothing to push', isNothing: true }
  const account = await gitLine($, repo, ['config', '--get-urlmatch', 'credential.username', url])

  return { plan, notes, repo, base, isWorktree, head, url, tracked, commits, account }
}

/**
 * The refspec ↑ pushes: the plan's branch to the remote's branch of the same
 * name, written out whole, so neither the branch's upstream nor a
 * `remote.<name>.push` setting can send it anywhere else.
 */
export const refspecOf = (branch: string): string => `refs/heads/${branch}:refs/heads/${branch}`

/** What ↑ pushes for a plan: its branch to the same name, or, with "into", the worktree's HEAD as checked (its sha) to the remote's branch `into`. */
const pushSpecOf = (one: PushReady): string => (one.plan.into === undefined ? refspecOf(one.plan.branch) : `${one.head}:refs/heads/${one.plan.into}`)

/**
 * After a worktree's HEAD went into the remote's branch: the brief's repo
 * (the main checkout) is fast-forwarded to it with git merge --ff-only, only
 * where it is on that branch and has no uncommitted changes in tracked files
 * (an untracked file git would overwrite makes git refuse); else it is left
 * as it is and said. Never anything but a fast-forward. The note for the
 * "pushed" line.
 */
async function mainAfterPush($: EngineInterface, one: PushReady): Promise<string> {
  const into = one.plan.into as string
  const short = one.head.slice(0, 7)
  const later = `fast-forward it yourself (git merge --ff-only ${short})`
  const branch = await gitLine($, one.base, ['rev-parse', '--abbrev-ref', 'HEAD'])
  if (branch !== into) return `; the main checkout ${one.base} is on ${branch ?? '?'}, not ${into}: left as it is`
  const status = await git($, one.base, ['status', '--porcelain', '--untracked-files=no'])
  if (status === undefined || status.code !== 0) return `; the main checkout ${one.base} could not be read: left as it is; ${later}`
  if (status.out.trim() !== '') return `; the main checkout ${one.base} has uncommitted changes: left as it is (nothing overwritten); once they are committed or put aside, ${later}`
  const merged = await gitRun($, one.base, ['merge', '--ff-only', one.head])
  if ('refused' in merged || merged.code !== 0) return `; the main checkout ${one.base} was not fast-forwarded (${gitFailureOf('git merge --ff-only', merged).line}): left as it is`

  return `; the main checkout ${one.base} fast-forwarded to ${short}`
}

/** git's answer to a push of a worktree into a branch that moved: the way out. */
const pushAdviceOf = (one: PushReady, why: string): string => (one.plan.into !== undefined && /non-fast-forward|fetch first|rejected/i.test(why) ? `${why}. ${one.plan.remote}/${one.plan.into} moved: rebase the worktree onto it first, then ask the executor for new plans` : why)

/** How a push names what it sends: a branch, or a worktree's HEAD into a branch. */
const pushedTextOf = (one: PushReady, isList: boolean): string =>
  one.plan.into === undefined
    ? isList ? `${one.plan.branch} of ${one.repo} to ${one.plan.remote}` : `${one.plan.branch} to ${one.plan.remote}`
    : `${one.head.slice(0, 7)} of the worktree ${one.repo} (branch ${one.plan.branch}) to ${one.plan.remote} ${one.plan.into}`

/**
 * After a push that worked: the branch's upstream becomes <remote>/<branch>
 * where it had none or tracked another branch (a branch made from
 * origin/staging-master kept tracking it, so other tools counted its commits
 * as not pushed). Never called after a failed push. The note for the
 * "pushed" line, '' where the upstream was right already.
 */
async function upstreamAfterPush($: EngineInterface, one: PushReady): Promise<string> {
  const wanted = `${one.plan.remote}/${one.plan.branch}`
  const was = await gitLine($, one.repo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${one.plan.branch}@{upstream}`])
  if (was === wanted) return ''
  const set = await git($, one.repo, ['branch', `--set-upstream-to=${wanted}`, one.plan.branch])
  if (set === undefined || set.code !== 0) return ` (upstream not set: ${firstLineOf(set?.err || set?.out || '') || 'git failed'})`

  return ` (upstream now ${wanted}, was ${was ?? 'none'})`
}

/** The question's part for one push. */
function pushPartOf(one: PushReady): string[] {
  return [
    ...(one.plan.into === undefined ? [] : [`Into: ${one.plan.remote} ${one.plan.into} (the worktree's HEAD ${one.head.slice(0, 7)}, on top of ${one.plan.remote}/${one.plan.into}; never forced). Then the main checkout ${one.base} is fast-forwarded to it (git merge --ff-only), only where it is on ${one.plan.into} with no uncommitted changes.`]),
    `Remote: ${one.plan.remote} ${one.url}`,
    `Owner: ${remoteOwnerOf(one.url) ?? '(not found in the URL)'}`,
    `Account (git config): ${one.account ?? '(none set; the credential helper decides)'}`,
    '',
    one.tracked === undefined ? 'New on the remote; its last commits:' : one.plan.into === undefined ? 'Commits not on the remote yet:' : `Commits not on ${one.plan.remote}/${one.plan.into} yet:`,
    ...one.commits.split(/\r?\n/).map(line => `  ${line}`),
  ]
}

/**
 * ↑ with a push plan: checks the branch, shows the remote, its owner, the
 * account git would use and the commits, and on the person's yes pushes that
 * branch to that remote's branch of the same name (never forced), then sets
 * its upstream to it where it had none or tracked another (upstreamAfterPush). A plan listing several repos: a repo
 * already on its remote is skipped; the others are each tried with
 * `git push --dry-run` first (one failing: nothing is pushed), then pushed in
 * order; a push failing part-way stops there, and pushes already made stay
 * (a push is not taken back without forcing). Undefined where there is no plan.
 */
export async function pushByPlan($: EngineInterface, id: string, repos: readonly string[], auto?: AutoRun): Promise<string | undefined> {
  const by = auto === undefined ? 'by ↑' : 'by proxy'
  const tell = (text: string): Promise<unknown> => (auto === undefined ? $.prompt.fill({ text }) : auto.say(text))
  const planPath = join(taskFolderOf(id), PUSH_PLAN_FILE)
  const read = readPushPlans(await readText($, planPath))
  if (read === undefined) return undefined
  if ('problems' in read) return `${id}: not pushed: ${PUSH_PLAN_FILE} is wrong: ${read.problems.join('; ')}. Ask the executor for a new plan.`
  const readies: PushReady[] = []
  const skipped: string[] = []
  for (const { plan, notes } of read.plans) {
    const ready = await readyPushOf($, plan, notes, repos)
    if ('why' in ready) {
      if (!read.isList) return ready.isNothing === true ? `${id}: nothing to push` : `${id}: not pushed: ${ready.why}`
      if (ready.isNothing === true) {
        skipped.push(plan.repo)
        continue
      }

      return `${id}: not pushed (in no repo; the plan's repos are one unit): ${plan.repo}: ${ready.why}`
    }
    readies.push(ready)
  }
  if (readies.length === 0) return `${id}: nothing to push`
  const notes = [...new Set(readies.flatMap(one => one.notes))]
  const first = readies[0] as PushReady
  const question = read.isList
    ? [
        `Push ${readies.length} repo${readies.length === 1 ? '' : 's'}, in order?`,
        ...readies.flatMap((one, at) => ['', `Repo ${at + 1}: ${one.plan.into === undefined ? `${one.plan.branch} of ${one.repo}` : placeTextOf(one, one.plan.branch)}`, ...pushPartOf(one)]),
        ...(skipped.length === 0 ? [] : ['', `Already on the remote, skipped: ${skipped.join(', ')}`]),
        '',
        ...notes,
        'Each is tried with git push --dry-run first; one failing, nothing is pushed. A push that fails part-way stops there; pushes already made stay (never forced).',
      ].join('\n')
    : [first.plan.into === undefined ? `Push ${first.plan.branch} of ${first.repo}?` : `Push ${placeTextOf(first, first.plan.branch)} into ${first.plan.remote} ${first.plan.into}?`, '', ...pushPartOf(first), '', ...notes, 'Not forced.'].join('\n')
  if (auto !== undefined) {
    const refused = auto.refusal(readies.map(one => ({ repo: one.base, url: one.url })))
    if (refused !== undefined) return `${id}: not pushed by proxy (left for you): ${refused}`
  }
  if (auto === undefined && !(await personSaysYes($, question, 'Push', 'Push'))) return `${id}: not pushed (your answer)`
  // A single repo by proxy is tried with --dry-run first too (a press shows the person what it pushes; proxy mode tries it).
  if (read.isList || auto !== undefined) {
    for (const one of readies) {
      const tried = await gitRun($, one.repo, ['push', '--dry-run', one.plan.remote, pushSpecOf(one)])
      if ('refused' in tried || tried.code !== 0) return `${id}: not pushed (in no repo): in ${one.repo}: ${pushAdviceOf(one, gitFailureOf('git push --dry-run', tried).line)}`
    }
  }
  const pushed: PushReady[] = []
  const upstreams: string[] = []
  for (const one of readies) {
    const ran = await gitRun($, one.repo, ['push', one.plan.remote, pushSpecOf(one)])
    if ('refused' in ran || ran.code !== 0) {
      const why = pushAdviceOf(one, gitFailureOf('git push', ran).line)
      if (!read.isList) return `${id}: not pushed: ${why}`
      const rest = readies.slice(pushed.length).map(other => other.repo)
      const said = `${id}: push stopped at ${one.repo}: ${why}. Pushed (stays; a push is not taken back without forcing): ${pushed.map((other, at) => `${other.repo}${upstreams[at] ?? ''}`).join(', ') || 'none'}. Not pushed: ${rest.join(', ')}`
      await tell(`[${id}] ${said.replace(`${id}: `, '')} (${by})`).catch(() => undefined)

      return said
    }
    pushed.push(one)
    // A branch gets its upstream; a worktree's HEAD sent into main moves the main checkout on instead (fast-forward only).
    upstreams.push(one.plan.into === undefined ? await upstreamAfterPush($, one) : await mainAfterPush($, one))
  }
  const record = read.isList ? { done: true, at: new Date().toISOString(), plans: readies.map(one => one.plan) } : { done: true, at: new Date().toISOString(), plan: first.plan }
  await $.fs.write(planPath, `${JSON.stringify(record, null, 2)}\n`).catch(() => undefined)
  const what = pushed.map((one, at) => `${pushedTextOf(one, read.isList)}${upstreams[at] ?? ''}`).join(', ')
  await tell(`[${id}] pushed ${what} (${by})`).catch(() => undefined)

  return `${id}: pushed ${what}`
}

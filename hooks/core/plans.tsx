import type { EngineInterface } from 'claude-code'
import type { CommitPlan, PlanRead, PushPlan } from './types'
import { readText } from './config'
import { COMMIT_PLAN_FILE, PUSH_PLAN_FILE, here } from './constants'
import { taskFolderOf } from './sessions'
import { gitLine, isFullPath } from './snapshots'
import { join, keyOf } from './util'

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

export const firstLineOf = (text: string): string => text.trim().split(/\r?\n/)[0]?.trim() ?? ''

/** Asks the person; true only on the yes label (a dismissed dialog is a no). */
export async function personSaysYes($: EngineInterface, question: string, yes: string, header: string): Promise<boolean> {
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

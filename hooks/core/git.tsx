import type { EngineInterface } from 'claude-code'
import type { GitState } from './types'
import { isGitReady } from './board'
import { here } from './constants'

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
export async function readGit($: EngineInterface, repo: string): Promise<GitState | undefined> {
  const ran = await $.process.run(['git', 'status', '--porcelain=v2', '--branch'], { cwd: repo }).catch(() => undefined)
  if (ran === undefined || ran.exitCode !== 0) return undefined
  const state = gitStateOf(ran.stdout)
  // No upstream set (a branch pushed with git push and no -u; ↑ sets one after its push): compare with origin's branch of the same name, where there is one.
  const head = /^# branch\.head (.+)$/m.exec(ran.stdout)?.[1]?.trim()
  const hasUpstream = /^# branch\.upstream /m.test(ran.stdout)
  if (!state.ahead || hasUpstream || head === undefined || head === '(detached)') return state
  const count = await $.process.run(['git', 'rev-list', '--count', `refs/remotes/origin/${head}..HEAD`], { cwd: repo }).catch(() => undefined)

  return count !== undefined && count.exitCode === 0 && /^\d+$/.test(count.stdout.trim()) ? { ...state, ahead: Number(count.stdout.trim()) > 0 } : state
}

/**
 * Reads the git state of the repos of the tasks done or waiting for the
 * person (only theirs: the keys of a running or blocked task are dim anyway), each at most every GIT_FRESH_MS unless `force`;
 * redraws where one changed. One pass at a time.
 */
export async function checkGit($: EngineInterface, force: boolean): Promise<void> {
  if (here.isCheckingGit) return
  here.isCheckingGit = true
  try {
    // Every repo of each such task (a task may list several), each read once.
    const repos = new Set(here.board.tasks.filter(isGitReady).flatMap(task => here.board.repoLists?.[task.id] ?? (here.board.repos[task.id] === undefined ? [] : [here.board.repos[task.id] as string])))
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

/** One line of git's answer in `repo`, or undefined where git failed there. */
export async function gitLine($: EngineInterface, repo: string, args: string[]): Promise<string | undefined> {
  const ran = await $.process.run(['git', ...args], { cwd: repo, timeoutMs: 30_000 }).catch(() => undefined)
  if (ran === undefined || ran.exitCode !== 0) return undefined
  const line = ran.stdout.trim().split(/\r?\n/)[0]?.trim() ?? ''

  return line === '' ? undefined : line
}

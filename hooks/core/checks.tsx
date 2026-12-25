import type { EngineInterface } from 'claude-code'
import { join, keyOf } from './util'

// ---- checks inside ✓ ---------------------------------------------------------------
//
// The ✓ press runs a task's checks (a type check, a build, tests) before git
// commit, so the person does not paste them by hand. The commands come from
// the brief's "- Checks:" line (the person's and the manager's, kept for every
// commit) and from the commit plan's own "checks" (an executor can add one,
// never drop one of the brief's). Each runs in its repo through the shell
// (cmd on Windows, sh elsewhere), 5 minutes by default, 10 at most; all of a
// press's output goes to <task folder>\checks\<yyyy-MM-dd-HHmm>.log.

/** The brief's line of check commands. */
const CHECKS_LINE = /^\s*-\s*Checks:\s*(.*)$/im

/** How long a check may run, in seconds: by default, and at most (the engine runs a command for ten minutes at most). */
export const CHECK_TIMEOUT_S = 300
export const CHECK_TIMEOUT_MAX_S = 600

/** How many lines of a failed check's output go into the prompt (the log holds all of it). */
const CHECK_LINES = 15

/** One check: the command line, and how long it may run (seconds). */
export type Check = { command: string; timeoutS: number; isTimed?: true }

/** A check's timeout written after its command, "(timeout 600)", kept within the bounds; the command without it. */
function timedOf(text: string): Check {
  const timed = /\s*\(timeout\s+(\d+)\s*s?\)\s*$/i.exec(text)
  const seconds = timed === null ? CHECK_TIMEOUT_S : Number(timed[1])

  return { command: (timed === null ? text : text.slice(0, timed.index)).trim(), timeoutS: Math.min(CHECK_TIMEOUT_MAX_S, Math.max(1, seconds)), ...(timed === null ? {} : { isTimed: true as const }) }
}

/**
 * The brief's checks, by repo number (1: the first repo on its Repo line):
 * "- Checks: <command> ; 2: <command> (timeout 600)". Commands are parted by
 * " ; " (a space each side); a command with no "<n>: " is repo 1's.
 */
export function briefChecksOf(brief: string | undefined): { repo: number; check: Check }[] {
  const line = CHECKS_LINE.exec(brief ?? '')?.[1]?.trim() ?? ''
  if (line === '' || /^(none|-)$/i.test(line)) return []

  return line
    .split(/\s+;\s+/)
    .map(part => part.trim().replace(/^`|`$/g, ''))
    .filter(part => part !== '')
    .map(part => {
      const numbered = /^(\d+):\s*(.+)$/.exec(part)

      return numbered === null ? { repo: 1, check: timedOf(part) } : { repo: Number(numbered[1]), check: timedOf(numbered[2] ?? '') }
    })
    .filter(one => one.check.command !== '')
}

/** The checks for one repo: the brief's for its number, then the plan's own (not twice); the plan's timeout for each that names none of its own. */
export function checksFor(repo: string, repos: readonly string[], brief: string | undefined, planned: readonly string[] | undefined, timeoutS: number | undefined): Check[] {
  const number = repos.findIndex(one => keyOf(one) === keyOf(repo)) + 1
  const fromBrief = briefChecksOf(brief)
    .filter(one => one.repo === number)
    .map(one => one.check)
  const fromPlan = (planned ?? []).map(command => timedOf(command)).filter(one => !fromBrief.some(other => other.command === one.command))
  const bounded = timeoutS === undefined ? undefined : Math.min(CHECK_TIMEOUT_MAX_S, Math.max(1, timeoutS))

  return [...fromBrief, ...fromPlan].map(one => (bounded === undefined || one.isTimed === true ? one : { ...one, timeoutS: bounded }))
}

/** One check run: its exit code (undefined: it did not finish in time, or could not start), output and seconds taken. */
export type CheckRun = { repo: string; check: Check; code: number | undefined; out: string; err: string; seconds: number; why?: string }

/** The shell's argument vector for a command line: cmd on Windows (ComSpec set), else sh. */
async function shellOf($: EngineInterface, command: string): Promise<string[]> {
  const comspec = await $.env.get('ComSpec').catch(() => undefined)

  return typeof comspec === 'string' && comspec.trim() !== '' ? [comspec.trim(), '/d', '/s', '/c', command] : ['sh', '-c', command]
}

/** Runs one check in its repo. */
export async function runCheck($: EngineInterface, repo: string, check: Check): Promise<CheckRun> {
  const started = Date.now()
  const argv = await shellOf($, check.command)
  try {
    const ran = await $.process.run(argv, { cwd: repo, timeoutMs: check.timeoutS * 1000 })

    return { repo, check, code: ran.exitCode, out: ran.stdout, err: ran.stderr, seconds: Math.round((Date.now() - started) / 1000) }
  } catch (error) {
    const seconds = Math.round((Date.now() - started) / 1000)
    const why = seconds >= check.timeoutS ? `timed out after ${check.timeoutS} s` : `could not run: ${error instanceof Error ? error.message : String(error)}`

    return { repo, check, code: undefined, out: '', err: '', seconds, why }
  }
}

/**
 * The shell's own line for a program it cannot find, as sh (dash or bash) and
 * zsh print it on stderr: "sh: 1: npm: not found", "sh: npm: command not
 * found", "sh: line 1: npm: command not found", "zsh: command not found: npm".
 * Only a line that starts with the shell's name counts.
 */
const SHELL_NOT_FOUND = /^(?:\/(?:usr\/)?bin\/)?(?:sh|bash|dash|zsh):(?: line \d+:| \d+:)? (?:\S.*: (?:command )?not found|command not found: \S.*)$/i

/**
 * Whether the shell itself said the check's program was not found. Decided by
 * the exit code and the shell's own stderr line only, never by words
 * elsewhere in the output (a failing test run that prints a test titled
 * "… a command not found …" is no such sign):
 * - cmd: exit 9009 (its code for a name it cannot find, in any language);
 * - sh: exit 127 and a stderr line of SHELL_NOT_FOUND.
 */
export function isNotFound(run: CheckRun): boolean {
  if (run.code === 9009) return true

  return run.code === 127 && run.err.split(/\r?\n/).some(line => SHELL_NOT_FOUND.test(line.trim()))
}

/** Why a check failed, in one line; undefined where it passed. */
export function failureOf(run: CheckRun): string | undefined {
  if (run.code === 0) return undefined
  const base = run.why ?? `exit ${run.code}`

  return `${run.check.command} (${base})${run.code !== undefined && isNotFound(run) ? ' (the command was not found: is it installed, and on PATH for Claude?)' : ''}`
}

/** The log of a press's checks: each command, its repo, exit, time, and its whole output. */
export function checkLogOf(runs: readonly CheckRun[], at: Date, by = 'by ✓'): string {
  return [
    `# Checks run ${by} at ${at.toISOString()}`,
    '',
    ...runs.flatMap(run => [
      `## ${run.check.command}`,
      `repo: ${run.repo}`,
      `result: ${run.code === 0 ? 'passed' : (run.why ?? `exit ${run.code}`)} (${run.seconds} s, limit ${run.check.timeoutS} s)`,
      '',
      '### stdout',
      run.out.trimEnd() === '' ? '(none)' : run.out.trimEnd(),
      '',
      '### stderr',
      run.err.trimEnd() === '' ? '(none)' : run.err.trimEnd(),
      '',
    ]),
  ].join('\n')
}

/** The first lines of a failed check's output, for the prompt. */
export function headOf(run: CheckRun): string {
  const lines = `${run.out}\n${run.err}`.split(/\r?\n/).filter(line => line.trim() !== '')

  return lines.slice(0, CHECK_LINES).join('\n')
}

/** Where a press's check log goes: <task folder>\checks\<yyyy-MM-dd-HHmm>.log. */
export function checkLogPathOf(taskFolder: string, at: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}`

  return join(taskFolder, 'checks', `${stamp}.log`)
}

import type { EngineInterface } from 'claude-code'
import { readText } from './config'
import { isWindowsPath, join } from './util'
import { EXECUTOR_SETTINGS_FILE } from './constants'

// ---- executor permission presets --------------------------------------------------
//
// A brief picks `- Permissions: read-only` or `- Permissions: code` (none: code).
// On every start and wake the mod writes the task's settings file,
// <manager>\.dispatch\presets\<id>.json: the person's executor-settings.json
// with the preset's rules added, and the executor is started with
// --settings <that file>. Not in a .claude folder: Claude Code refuses a
// plugin's write to its settings files, which left every executor before
// 0.1.13 with no preset ("permissions not written"). A file that cannot be
// written, or reads back otherwise, stops the start, said in the answer, a
// toast and on the card. The NEVER list is denied in both presets, and so is
// any change to the manager's .dispatch folder (the presets themselves): a
// refused call goes back to the person through the manager. What was applied
// is noted beside the brief in .dispatch-permissions.json, for the card.
//
// Where an executor may write (0.1.15; rules alone left every other folder to
// the permission mode, and auto mode let a write to ~/Documents through):
// - the file tools (Write, Edit, NotebookEdit): permissions.
//   blockWritesOutsideWorkingDirectories, so they refuse every path outside
//   the session's working directories (its folder and each --add-dir) in
//   every permission mode;
// - Bash, on macOS and Linux: Claude Code's sandbox, so a command (and what
//   it starts) writes only in the working directories and the session's temp
//   folder; it must start (failIfUnavailable) and nothing is retried outside
//   it. Native Windows has no sandbox: there Bash and PowerShell writes are
//   not confined, and the card says so.
// A task that needs more (a command that must run unsandboxed, such as ssh to
// another machine) gets it from <manager>\.dispatch\task-settings\<id>.json, a
// settings fragment merged into its preset: the executor cannot write there.
// Write(path) rules are not used: Claude Code matches only Edit(path) rules
// for the file tools (Edit covers Write), and warns about each Write rule.

export type Preset = 'read-only' | 'code'
export const PERMISSIONS_RECORD = '.dispatch-permissions.json'

/** The preset a brief names; `code` where it names none (or something else). */
export function presetOf(brief: string): Preset {
  return /^- Permissions:\s*read-only\b/im.test(brief) ? 'read-only' : 'code'
}

/**
 * A folder as a permission rule's path, absolute: `E:\wt\x` → `//e/wt/x/**`, `/Users/me/x` → `//Users/me/x/**`. A rule
 * with one leading slash is read from the settings file's folder, so `/Users/…` matched nothing (tried 2026-12-21: such
 * a deny let Edit and Write through; with two slashes they were refused).
 */
export function ruleFileOf(file: string): string {
  return rulePathOf(file).replace(/\/\*\*$/, '')
}

/** The file the mod builds an executor's preset from (Permissions, Repo / worktree and Checks lines): no executor may change its own. */
export const BRIEF_FILE = 'brief.md'

export function rulePathOf(folder: string): string {
  const path = folder.replace(/\\/g, '/').replace(/\/+$/, '')
  const drive = /^([A-Za-z]):\/(.*)$/.exec(path)
  if (drive !== null) return `//${(drive[1] as string).toLowerCase()}/${drive[2] as string}/**`

  return path.startsWith('/') && !path.startsWith('//') ? `/${path}/**` : `${path}/**`
}

/** Read-only git, in the repo and with -C. */
const GIT_READS = ['status', 'diff', 'log', 'show', 'branch', 'grep', 'rev-parse', 'for-each-ref', 'stash list'].flatMap(cmd => [`Bash(git ${cmd}:*)`, `Bash(git -C * ${cmd}:*)`])

/** Never for an executor, in either preset: back to the person through the manager. */
export const NEVER_RULES = [
  ...['commit', 'push', 'reset', 'checkout', 'switch', 'rebase', 'merge', 'clean', 'stash pop', 'stash apply', 'stash drop'].flatMap(cmd => [`Bash(git ${cmd}:*)`, `Bash(git -C * ${cmd}:*)`]),
  'Bash(rm:*)',
  'Bash(Remove-Item:*)',
  'PowerShell(Remove-Item:*)',
  'Bash(az:*)',
  'Bash(curl:*)',
  'Bash(Invoke-WebRequest:*)',
  'Bash(npm install:*)',
  'Bash(npm ci:*)',
  'Bash(dotnet restore:*)',
  'Bash(kubectl:*)',
  'Bash(gh:*)',
  // The connectors' tools that write outside (issue trackers, wiki pages, mail): back to the person through the manager.
  ...['createJiraIssue', 'editJiraIssue', 'addCommentToJiraIssue', 'transitionJiraIssue', 'addWorklogToJiraIssue', 'createIssueLink', 'createConfluencePage', 'updateConfluencePage'].flatMap(tool => [
    `mcp__claude_ai_Atlassian_Rovo__${tool}`,
    `mcp__claude_ai_Atlassian_Rovo_2__${tool}`,
  ]),
  ...['send_message', 'reply', 'forward', 'create_draft'].map(tool => `mcp__claude_ai_Gmail__${tool}`),
]

/** A preset's rules for a task: its folder, its repos. */
export function presetRulesOf(preset: Preset, taskDir: string, repos: readonly string[]): { allow: string[]; deny: string[] } {
  const reads = ['//c/Users/**', '//e/**'].flatMap(path => [`Read(${path})`, `Grep(${path})`, `Glob(${path})`])
  const task = rulePathOf(taskDir)
  const allow = [...reads, `Edit(${task})`, ...GIT_READS, 'Bash(ls:*)', 'Bash(find:*)']
  // Its own brief: the inputs of this very preset (and of ✓'s checks), so an executor cannot loosen them; the manager writes it.
  const deny = [...NEVER_RULES, `Edit(${ruleFileOf(join(taskDir, BRIEF_FILE))})`]
  if (preset === 'code') {
    for (const repo of repos) allow.push(`Edit(${rulePathOf(repo)})`)
    allow.push('Bash(npm test:*)', 'Bash(npm run:*)', 'Bash(npx tsc:*)', 'Bash(npx eslint:*)', 'Bash(npx prettier --check:*)', 'Bash(node:*)', 'Bash(dotnet build:*)', 'Bash(dotnet test:*)', 'Bash(claude plugin test:*)', 'Bash(claude plugin validate:*)')
  } else {
    for (const repo of repos) deny.push(`Edit(${rulePathOf(repo)})`)
  }

  return { allow, deny }
}

/** Where the mod keeps a task's settings file (outside any .claude folder). */
export const PRESETS_DIR = ['.dispatch', 'presets'] as const
export const presetFileOf = (folder: string, id: string): string => join(folder, ...PRESETS_DIR, `${id}.json`)

/** Where the person's settings for one task go (merged into its preset; the executor cannot write there). */
export const TASK_SETTINGS_DIR = ['.dispatch', 'task-settings'] as const
export const taskSettingsFileOf = (folder: string, id: string): string => join(folder, ...TASK_SETTINGS_DIR, `${id}.json`)

/** How Bash writes are held: the sandbox, or why not. */
export type BashConfinement = 'sandboxed' | 'not confined: no sandbox on Windows' | 'not confined: sandbox off in the task settings'

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value)

/** `over` merged into `base`: objects key by key, lists joined (nothing twice), any other value from `over`. */
export function mergedOf(base: Json, over: Json): Json {
  const merged: Json = { ...base }
  for (const [key, value] of Object.entries(over)) {
    const was = merged[key]
    if (Array.isArray(was) && Array.isArray(value)) merged[key] = [...new Set([...was, ...value])]
    else if (isObject(was) && isObject(value)) merged[key] = mergedOf(was, value)
    else merged[key] = value
  }

  return merged
}

/** The sandbox an executor's Bash runs in where there is one: it must start, and nothing is retried outside it. */
export const EXECUTOR_SANDBOX = { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false } as const

/**
 * A task's settings: the person's executor-settings.json (every key kept), its permission rules first, then the
 * preset's and the guard's, nothing twice. Undefined where executor-settings.json is no JSON object.
 */
export function presetSettingsOf(base: string | undefined, rules: { allow: string[]; deny: string[] }, guard: readonly string[], place: { isWindows: boolean; task?: string; locked?: readonly string[] } = { isWindows: false }): { text: string; bash: BashConfinement } | undefined {
  const parsed = (text: string | undefined): Json | undefined => {
    try {
      const value: unknown = text === undefined || text.trim() === '' ? {} : JSON.parse(text)

      return isObject(value) ? value : undefined
    } catch {
      return undefined
    }
  }
  const person = parsed(base)
  const task = parsed(place.task)
  if (person === undefined || task === undefined) return undefined
  // The preset's sandbox first (where there is one), then the person's settings, then the task's: theirs may add to it or turn it off.
  const withSandbox = place.isWindows ? person : mergedOf({ sandbox: { ...EXECUTOR_SANDBOX } }, person)
  const settings = mergedOf(withSandbox, task)
  const permissions = isObject(settings.permissions) ? { ...settings.permissions } : {}
  const listed = (kind: 'allow' | 'deny'): string[] => (Array.isArray(permissions[kind]) ? (permissions[kind] as unknown[]).filter((rule): rule is string => typeof rule === 'string') : [])
  permissions.allow = [...new Set([...listed('allow'), ...rules.allow])]
  permissions.deny = [...new Set([...listed('deny'), ...rules.deny, ...guard])]
  // Never loosened by any settings: the file tools stay in the working directories.
  permissions.blockWritesOutsideWorkingDirectories = true
  const sandbox = isObject(settings.sandbox) ? settings.sandbox : undefined
  const bash: BashConfinement = place.isWindows ? 'not confined: no sandbox on Windows' : sandbox?.enabled === true ? 'sandboxed' : 'not confined: sandbox off in the task settings'
  // Where the sandbox is on, it is never left for a retry outside it, and a session without it does not start.
  // Files no shell command may write either (its brief): the sandbox's denyWrite, added to what the settings list.
  const filesystem = isObject(sandbox?.filesystem) ? sandbox.filesystem : {}
  const denyWrite = [...new Set([...(Array.isArray(filesystem.denyWrite) ? (filesystem.denyWrite as unknown[]).filter((one): one is string => typeof one === 'string') : []), ...(place.locked ?? [])])]
  const confined = bash === 'sandboxed' ? { sandbox: { ...sandbox, failIfUnavailable: true, allowUnsandboxedCommands: false, ...(denyWrite.length > 0 ? { filesystem: { ...filesystem, denyWrite } } : {}) } } : {}

  return { text: `${JSON.stringify({ ...settings, ...confined, permissions }, null, 2)}\n`, bash }
}

/** What writePreset did: the preset, its file, whether it is in force for the next start; said in a few words. */
export type PresetResult = { preset: Preset; file: string; isApplied: boolean; said: string; bash?: BashConfinement; loosened?: string[] }

/**
 * Writes a task's settings file (start and wake) and notes what was applied beside the brief. Answers whether it is in
 * force; never throws. A failure (no JSON in executor-settings.json, a write refused, a file that reads back otherwise)
 * leaves isApplied false with the reason.
 */
export async function writePreset($: EngineInterface, folder: string, id: string, taskDir: string, briefRepos: readonly string[], brief: string, isWake = false): Promise<PresetResult> {
  const file = presetFileOf(folder, id)
  // A wake never loosens what the last start applied (read-only to code, a repo more): the brief may have been changed
  // by the executor itself where nothing stops its shell (Windows). Only a start takes a looser brief.
  const inputsPath = inputsFileOf(folder, id)
  const asked = { preset: presetOf(brief), repos: [...briefRepos] }
  const kept = isWake ? inputsOf(await readText($, inputsPath)) : undefined
  const loosened = kept === undefined ? [] : looseningOf(kept, asked)
  const { preset, repos } = loosened.length > 0 && kept !== undefined ? kept : asked
  // Edit covers Write for the file tools; Bash cannot reach it either (outside the working directories, in the sandbox).
  const guard = [`Edit(${rulePathOf(join(folder, '.dispatch'))})`]
  const settingsPath = join(folder, ...EXECUTOR_SETTINGS_FILE)
  const taskPath = taskSettingsFileOf(folder, id)
  const made = presetSettingsOf(await readText($, settingsPath), presetRulesOf(preset, taskDir, repos), guard, { isWindows: isWindowsPath(folder), task: await readText($, taskPath), locked: [join(taskDir, BRIEF_FILE)] })
  const text = made?.text
  let reason = ''
  if (made === undefined) reason = `${settingsPath} or ${taskPath} is not a JSON object`
  else {
    try {
      await $.fs.write(file, text)
      if ((await readText($, file)) !== text) reason = `${file} reads back otherwise than written`
    } catch (error) {
      reason = `${file} could not be written: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  const isApplied = reason === ''
  if (isApplied && loosened.length === 0) await $.fs.write(inputsPath, `${JSON.stringify({ preset, repos }, null, 2)}\n`).catch(() => undefined)
  const bash = made?.bash
  await $.fs.write(join(taskDir, PERMISSIONS_RECORD), `${JSON.stringify({ preset, file, isApplied, ...(isApplied ? {} : { reason }), ...(bash === undefined ? {} : { bash }), ...(loosened.length > 0 ? { held: loosened } : {}), at: new Date().toISOString() }, null, 2)}\n`).catch(() => undefined)

  const held = loosened.length > 0 ? `; the brief now asks for more (${loosened.join('; ')}), not taken on a wake: if you meant it, stop the executor and start it again` : ''

  return { preset, file, isApplied, said: isApplied ? `permissions: ${preset}, writes only in its folders, Bash ${bash ?? '?'} (${file})${held}` : `permissions: ${preset} NOT APPLIED (${reason})`, ...(bash === undefined ? {} : { bash }), ...(loosened.length > 0 ? { loosened } : {}) }
}

/** Where the mod keeps what the last start or wake applied (preset and repos), beside the settings file. */
export const inputsFileOf = (folder: string, id: string): string => join(folder, ...PRESETS_DIR, `${id}.inputs.json`)

/** A kept record of the inputs, or undefined. */
function inputsOf(text: string | undefined): { preset: Preset; repos: string[] } | undefined {
  try {
    const kept = JSON.parse(text ?? '') as unknown
    if (!isObject(kept) || (kept.preset !== 'code' && kept.preset !== 'read-only') || !Array.isArray(kept.repos)) return undefined

    return { preset: kept.preset, repos: kept.repos.filter((one): one is string => typeof one === 'string') }
  } catch {
    return undefined
  }
}

/** What the brief asks for beyond what was applied: read-only become code, a repo not there before. */
export function looseningOf(kept: { preset: Preset; repos: readonly string[] }, asked: { preset: Preset; repos: readonly string[] }): string[] {
  const keys = new Set(kept.repos.map(one => one.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()))

  return [
    ...(kept.preset === 'read-only' && asked.preset === 'code' ? ['read-only became code'] : []),
    ...asked.repos.filter(one => !keys.has(one.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase())).map(one => `repo ${one} added`),
  ]
}

/** What the card says of a task's permissions, from its note beside the brief: in force, not applied (why), or none for a session started before 0.1.13. */
export function presetNoteOf(record: string | undefined, hasSession: boolean): { text: string; isBad: boolean } | undefined {
  try {
    const note = JSON.parse(record ?? '') as { preset?: unknown; isApplied?: unknown; reason?: unknown; bash?: unknown; held?: unknown }
    if (typeof note.isApplied === 'boolean' && typeof note.preset === 'string') {
      if (!note.isApplied) return { text: `${note.preset} · NOT APPLIED: ${typeof note.reason === 'string' ? note.reason : '?'}`, isBad: true }
      // Before 0.1.15 the note has no "bash": its writes outside its folders were not blocked.
      if (typeof note.bash !== 'string') return { text: `${note.preset} · writes outside its folders not blocked (set before 0.1.15): stop it; the next message wakes it with the new rules`, isBad: true }

      // The brief asked for more on a wake (kept as before): red, the person decides.
      if (Array.isArray(note.held) && note.held.length > 0) return { text: `${note.preset} · enforced · Bash ${note.bash} · the brief asks for more (${note.held.join('; ')}), not taken on a wake: stop it and start it again if that was meant`, isBad: true }
      // Red where a task's settings turned the sandbox off; on Windows there is none to turn on (said, not red).
      return { text: `${note.preset} · enforced · Bash ${note.bash}`, isBad: /sandbox off/.test(note.bash) }
    }
  } catch {
    // none, or from before 0.1.13
  }

  return hasSession ? { text: 'not enforced: started before 0.1.13; stop it and start it again', isBad: true } : undefined
}

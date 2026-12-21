import type { EngineInterface } from 'claude-code'
import { readText } from './config'
import { join } from './util'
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
  const allow = [...reads, `Write(${task})`, `Edit(${task})`, ...GIT_READS, 'Bash(ls:*)', 'Bash(find:*)']
  const deny = [...NEVER_RULES]
  if (preset === 'code') {
    for (const repo of repos) allow.push(`Write(${rulePathOf(repo)})`, `Edit(${rulePathOf(repo)})`)
    allow.push('Bash(npm test:*)', 'Bash(npm run:*)', 'Bash(npx tsc:*)', 'Bash(npx eslint:*)', 'Bash(npx prettier --check:*)', 'Bash(node:*)', 'Bash(dotnet build:*)', 'Bash(dotnet test:*)', 'Bash(claude plugin test:*)', 'Bash(claude plugin validate:*)')
  } else {
    for (const repo of repos) deny.push(`Write(${rulePathOf(repo)})`, `Edit(${rulePathOf(repo)})`)
  }

  return { allow, deny }
}

/** Where the mod keeps a task's settings file (outside any .claude folder). */
export const PRESETS_DIR = ['.dispatch', 'presets'] as const
export const presetFileOf = (folder: string, id: string): string => join(folder, ...PRESETS_DIR, `${id}.json`)

/**
 * A task's settings: the person's executor-settings.json (every key kept), its permission rules first, then the
 * preset's and the guard's, nothing twice. Undefined where executor-settings.json is no JSON object.
 */
export function presetSettingsOf(base: string | undefined, rules: { allow: string[]; deny: string[] }, guard: readonly string[]): string | undefined {
  let settings: Record<string, unknown>
  try {
    settings = base === undefined || base.trim() === '' ? {} : (JSON.parse(base) as Record<string, unknown>)
  } catch {
    return undefined
  }
  if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) return undefined
  const permissions = typeof settings.permissions === 'object' && settings.permissions !== null ? { ...(settings.permissions as Record<string, unknown>) } : {}
  const listed = (kind: 'allow' | 'deny'): string[] => (Array.isArray(permissions[kind]) ? (permissions[kind] as unknown[]).filter((rule): rule is string => typeof rule === 'string') : [])
  permissions.allow = [...new Set([...listed('allow'), ...rules.allow])]
  permissions.deny = [...new Set([...listed('deny'), ...rules.deny, ...guard])]

  return `${JSON.stringify({ ...settings, permissions }, null, 2)}\n`
}

/** What writePreset did: the preset, its file, whether it is in force for the next start; said in a few words. */
export type PresetResult = { preset: Preset; file: string; isApplied: boolean; said: string }

/**
 * Writes a task's settings file (start and wake) and notes what was applied beside the brief. Answers whether it is in
 * force; never throws. A failure (no JSON in executor-settings.json, a write refused, a file that reads back otherwise)
 * leaves isApplied false with the reason.
 */
export async function writePreset($: EngineInterface, folder: string, id: string, taskDir: string, repos: readonly string[], brief: string): Promise<PresetResult> {
  const preset = presetOf(brief)
  const file = presetFileOf(folder, id)
  const guard = [rulePathOf(join(folder, '.dispatch'))].flatMap(path => [`Write(${path})`, `Edit(${path})`])
  const settingsPath = join(folder, ...EXECUTOR_SETTINGS_FILE)
  const text = presetSettingsOf(await readText($, settingsPath), presetRulesOf(preset, taskDir, repos), guard)
  let reason = ''
  if (text === undefined) reason = `${settingsPath} is not a JSON object`
  else {
    try {
      await $.fs.write(file, text)
      if ((await readText($, file)) !== text) reason = `${file} reads back otherwise than written`
    } catch (error) {
      reason = `${file} could not be written: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  const isApplied = reason === ''
  await $.fs.write(join(taskDir, PERMISSIONS_RECORD), `${JSON.stringify({ preset, file, isApplied, ...(isApplied ? {} : { reason }), at: new Date().toISOString() }, null, 2)}\n`).catch(() => undefined)

  return { preset, file, isApplied, said: isApplied ? `permissions: ${preset} (${file})` : `permissions: ${preset} NOT APPLIED (${reason})` }
}

/** What the card says of a task's permissions, from its note beside the brief: in force, not applied (why), or none for a session started before 0.1.13. */
export function presetNoteOf(record: string | undefined, hasSession: boolean): { text: string; isBad: boolean } | undefined {
  try {
    const note = JSON.parse(record ?? '') as { preset?: unknown; isApplied?: unknown; reason?: unknown }
    if (typeof note.isApplied === 'boolean' && typeof note.preset === 'string')
      return note.isApplied ? { text: `${note.preset} · enforced`, isBad: false } : { text: `${note.preset} · NOT APPLIED: ${typeof note.reason === 'string' ? note.reason : '?'}`, isBad: true }
  } catch {
    // none, or from before 0.1.13
  }

  return hasSession ? { text: 'not enforced: started before 0.1.13; stop it and start it again', isBad: true } : undefined
}

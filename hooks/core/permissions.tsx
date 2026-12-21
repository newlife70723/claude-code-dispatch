import type { EngineInterface } from 'claude-code'
import { readText } from './config'
import { join } from './util'

// ---- executor permission presets --------------------------------------------------
//
// A brief picks `- Permissions: read-only` or `- Permissions: code` (none: code).
// On every start and wake the mod writes the preset into the executor's
// working folder's .claude\settings.local.json (the task folder, which is no
// repo; in a repo only where git ignores that file), keeping every rule and
// key it did not write: the rules it wrote are recorded beside the brief in
// .dispatch-permissions.json. The NEVER list is denied in both presets: a
// refused call goes back to the person through the manager.

export type Preset = 'read-only' | 'code'
export const PERMISSIONS_RECORD = '.dispatch-permissions.json'

/** The preset a brief names; `code` where it names none (or something else). */
export function presetOf(brief: string): Preset {
  return /^- Permissions:\s*read-only\b/im.test(brief) ? 'read-only' : 'code'
}

/** A Windows folder as a permission rule's path: `E:\wt\x` → `//e/wt/x/**`. */
export function rulePathOf(folder: string): string {
  const path = folder.replace(/\\/g, '/').replace(/\/+$/, '')
  const drive = /^([A-Za-z]):\/(.*)$/.exec(path)

  return drive === null ? `${path}/**` : `//${(drive[1] as string).toLowerCase()}/${drive[2] as string}/**`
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

/** A settings file's text with the mod's old rules taken out and its new ones put in; every other rule and key kept. */
export function mergedSettingsOf(before: string | undefined, old: { allow: string[]; deny: string[] }, next: { allow: string[]; deny: string[] }): string | undefined {
  let settings: Record<string, unknown>
  try {
    settings = before === undefined || before.trim() === '' ? {} : (JSON.parse(before) as Record<string, unknown>)
  } catch {
    return undefined
  }
  if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) return undefined
  const permissions = typeof settings.permissions === 'object' && settings.permissions !== null ? { ...(settings.permissions as Record<string, unknown>) } : {}
  for (const kind of ['allow', 'deny'] as const) {
    const kept = (Array.isArray(permissions[kind]) ? (permissions[kind] as unknown[]) : []).filter((rule): rule is string => typeof rule === 'string' && !old[kind].includes(rule))
    permissions[kind] = [...kept, ...next[kind].filter(rule => !kept.includes(rule))]
  }

  return `${JSON.stringify({ ...settings, permissions }, null, 2)}\n`
}

/**
 * Writes the task's preset into its executor's working folder (start and
 * wake). Answers what was done, or why nothing was written (a repo that does
 * not ignore the file, a settings file that is no JSON).
 */
export async function writePreset($: EngineInterface, place: { cwd: string; isTaskDir: boolean }, taskDir: string, repos: readonly string[], brief: string): Promise<string> {
  const preset = presetOf(brief)
  const path = join(place.cwd, '.claude', 'settings.local.json')
  if (!place.isTaskDir) {
    // In a repo only where git ignores the file: the preset is never committed.
    const ignored = await $.process.run(['git', 'check-ignore', '-q', '.claude/settings.local.json'], { cwd: place.cwd, timeoutMs: 30_000 }).catch(() => undefined)
    if (ignored === undefined || ignored.exitCode !== 0) return `permissions: ${preset} not written (${path} is not ignored by git in that repo)`
  }
  const recordPath = join(taskDir, PERMISSIONS_RECORD)
  let old: { allow: string[]; deny: string[] } = { allow: [], deny: [] }
  try {
    const parsed = JSON.parse((await readText($, recordPath)) ?? '{}') as { allow?: unknown; deny?: unknown }
    old = { allow: Array.isArray(parsed.allow) ? parsed.allow.filter((one): one is string => typeof one === 'string') : [], deny: Array.isArray(parsed.deny) ? parsed.deny.filter((one): one is string => typeof one === 'string') : [] }
  } catch {
    // no record: nothing of the mod's to take out
  }
  const next = presetRulesOf(preset, taskDir, repos)
  const text = mergedSettingsOf(await readText($, path), old, next)
  if (text === undefined) return `permissions: ${preset} not written (${path} is not a JSON object)`
  await $.fs.write(path, text)
  await $.fs.write(recordPath, `${JSON.stringify({ preset, ...next }, null, 2)}\n`)

  return `permissions: ${preset}`
}

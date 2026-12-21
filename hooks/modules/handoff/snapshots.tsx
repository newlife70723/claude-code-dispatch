import type { EngineInterface } from 'claude-code'
import { dirOf, progressOf, readBoard } from '../../core/board'
import { readText } from '../../core/config'
import { COMMIT_PLAN_FILE, DELIVERED, GIVEN_FILE, PUSH_PLAN_FILE, here } from '../../core/constants'
import { gitLine } from '../../core/git'
import { stampOf } from '../../core/refs'
import { reposOf } from '../../core/sessions'
import { folderNameOf, isFullPath, join } from '../../core/util'
import type { Snapshot } from './constants'
import { SNAPSHOTS } from './constants'
import { handoffState } from './logic'

/** What 📸 puts in the prompt: the manager has the executor hand off, then packs the task. */
export const snapshotText = (id: string): string => `Snapshot ${id}`

/** What the repo, branch and HEAD say in a snapshot of a task with no repo of its own. */
export const NO_REPO = 'none'

/** A snapshot's file name: <id>-<yyyy-mm-dd>-<hhmm>.md. */
export const snapshotNameOf = (id: string, at: Date): string => `${id}-${stampOf(at).replace(' ', '-').replace(':', '')}.md`

/** The kinds of secret the packing refuses, each found by its look. */
const SECRET_LOOKS: { kind: string; look: RegExp }[] = [
  { kind: 'private key', look: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { kind: 'AWS access key', look: /\bAKIA[0-9A-Z]{16}\b/ },
  { kind: 'GitHub token', look: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/ },
  { kind: 'Slack token', look: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { kind: 'API key (sk-)', look: /\bsk-[A-Za-z0-9_-]{20,}/ },
  { kind: 'JWT', look: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { kind: 'password in a connection string', look: /\b(?:password|pwd)\s*=\s*(?!<|\$|\{|\*)[^;\s'"]{4,}/i },
]

/** A secret-like name given a value: `ApiKey = "a1b2..."`, `token: ...`. Placeholders (<...>, ${...}, ***) are not values. */
const SECRET_SETTING = /\b(password|passwd|secret|client[_-]?secret|api[_-]?key|access[_-]?key|auth[_-]?key|private[_-]?key|token)\b["']?\s*[:=]\s*["']?([^\s"',;)]+)/gi

/**
 * What in `text` looks like a key, a token or a password: the file, the line
 * and the kind, never the value itself.
 */
export function secretsOf(text: string, file: string): { file: string; line: number; kind: string }[] {
  const found: { file: string; line: number; kind: string }[] = []
  text.split(/\r?\n/).forEach((line, at) => {
    for (const { kind, look } of SECRET_LOOKS) if (look.test(line)) found.push({ file, line: at + 1, kind })
    for (const match of line.matchAll(SECRET_SETTING)) {
      const value = match[2] ?? ''
      const isPlaceholder = /^(?:<.*|\$.*|\{.*|\*+|x{3,}.*|%.*|\.\.\.|none|null|true|false|undefined)$/i.test(value)
      const isValueLike = value.length >= 20 || (value.length >= 8 && /[A-Za-z]/.test(value) && /\d/.test(value))
      if (!isPlaceholder && isValueLike) found.push({ file, line: at + 1, kind: `value of ${match[1] ?? 'a secret setting'}` })
    }
  })

  return found
}

/** A fence of tildes longer than any run in `text`, so the text never ends it. */
const fenceOf = (text: string): string => '~'.repeat(Math.max(4, ...[...text.matchAll(/~+/g)].map(run => run[0].length + 1)))

/** The snapshot as its file: a head to read, then each file whole in a fence. */
export function snapshotTextOf(one: Snapshot): string {
  const lines = [
    `# Snapshot: ${one.id}`,
    '',
    'Written by the dispatch mod. `/dispatch restore <this file>` (or ≡ RESTORE in the DISPATCH pane) brings the task back.',
    '',
    `- Task: ${one.id}`,
    `- Taken: ${one.taken}`,
    `- From: ${one.from}`,
    `- Repo / worktree: ${one.repo}`,
    `- Branch: ${one.branch}`,
    `- HEAD: ${one.head}`,
    `- Hand-off note: ${one.note}`,
    ...((one.skipped ?? []).length > 0 ? [`- Skipped: ${(one.skipped ?? []).join('; ')}`] : []),
    // Format 2: each file between its fences exactly as it is (an older snapshot ended each with one newline).
    '- Format: 2',
    '',
    '## tasks.md row',
    '',
    one.row === '' ? '(none)' : one.row,
    '',
    '## Questions for the person',
    '',
    ...(one.questions.length === 0 ? ['- (none)'] : one.questions.map(question => `- ${question}`)),
    '',
    '## Files',
    '',
  ]
  for (const file of one.files) {
    const fence = fenceOf(file.text)
    lines.push(`<!-- snapshot-file: ${file.name} -->`, fence, file.text.replace(/\r\n/g, '\n'), fence, '')
  }

  return lines.join('\n')
}

/** The files a snapshot may write back: a path inside the task folder, plain names, no `.` or `..` part, at most six deep. */
export const isSnapshotFileName = (name: string): boolean => /^[\w. -]+(?:\/[\w. -]+){0,5}$/.test(name) && !name.split('/').some(part => part === '.' || part === '..' || part.trim() === '')

/** A snapshot file read back; undefined where it is none. */
export function snapshotOf(text: string): Snapshot | undefined {
  const plain = text.replace(/\r\n/g, '\n')
  const filesAt = plain.indexOf('\n## Files\n')
  const head = filesAt < 0 ? plain : plain.slice(0, filesAt)
  const field = (name: string): string => new RegExp(`^- ${name}: (.*)$`, 'm').exec(head.split('\n## tasks.md row')[0] ?? '')?.[1]?.trim() ?? ''
  const id = field('Task')
  if (!/^# Snapshot: /.test(plain) || !/^[\w.-]+$/.test(id)) return undefined
  const rowPart = /\n## tasks\.md row\n([\s\S]*?)\n## /.exec(head)?.[1] ?? ''
  const row = rowPart.split('\n').find(line => line.trim().startsWith('|'))?.trim() ?? ''
  const questionPart = /\n## Questions for the person\n([\s\S]*)$/.exec(head)?.[1] ?? ''
  const questions = questionPart
    .split('\n')
    .map(line => line.trim().replace(/^[-*]\s+/, ''))
    .filter(line => line !== '' && !/^\(?none\)?$/i.test(line))
  const files: { name: string; text: string }[] = []
  if (filesAt >= 0) {
    const isExact = field('Format') === '2'
    for (const match of plain.slice(filesAt).matchAll(/<!-- snapshot-file: (.+?) -->\n(~{4,})\n([\s\S]*?)\n\2(?:\n|$)/g)) {
      const name = (match[1] ?? '').trim()
      if (isSnapshotFileName(name)) files.push({ name, text: isExact ? (match[3] ?? '') : `${match[3] ?? ''}\n` })
    }
  }
  const skipped = field('Skipped')

  return {
    id,
    taken: field('Taken'),
    from: field('From'),
    repo: field('Repo / worktree'),
    branch: field('Branch'),
    head: field('HEAD'),
    note: field('Hand-off note'),
    row,
    questions,
    files,
    ...(skipped === '' ? {} : { skipped: skipped.split('; ') }),
  }
}

/**
 * The brief as a snapshot keeps it: an exact "Repo / worktree:" line (the
 * repo's full path alone) and "Branch:" line; what the lines said before,
 * where it was more, kept on a line of its own after each.
 */
export function snapshotBriefOf(brief: string, repo: string, branch: string): string {
  const lines = brief.replace(/\r\n/g, '\n').split('\n')
  const put = (look: RegExp, label: string, value: string, after: RegExp): void => {
    const at = lines.findIndex(line => look.test(line))
    if (at >= 0) {
      const before = (lines[at] ?? '').replace(look, '').trim()
      const kept = before !== '' && before !== value ? [`- ${label} notes (before the snapshot): ${before}`] : []
      lines.splice(at, 1, `- ${label === 'Repo' ? 'Repo / worktree' : label}: ${value}`, ...kept)

      return
    }
    const near = lines.findIndex(line => after.test(line))
    lines.splice(near >= 0 ? near + 1 : Math.min(2, lines.length), 0, `- ${label === 'Repo' ? 'Repo / worktree' : label}: ${value}`)
  }
  put(/^\s*[-*]?\s*Repo(?:\s*\/\s*worktree)?\s*:\s*/i, 'Repo', repo, /^\s*[-*]?\s*(?:Jira|Ticket)\s*:/i)
  put(/^\s*[-*]?\s*Branch\s*:\s*/i, 'Branch', branch, /^\s*[-*]?\s*Repo \/ worktree\s*:/i)

  return lines.join('\n')
}

/** The brief as a restore writes it: no Session or Executor line (those were the old task's), where it came from after Branch. */
export function restoredBriefOf(brief: string, path: string): string {
  const lines = brief
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter(line => !/^\s*[-*]?\s*(?:Session|Executor)\s*:/i.test(line))
  const at = lines.findIndex(line => /^\s*[-*]?\s*Branch\s*:/i.test(line))
  lines.splice(at >= 0 ? at + 1 : Math.min(2, lines.length), 0, `- Restored from: ${path}`)

  return lines.join('\n')
}

/** The task's row in tasks.md as it stands ('' where none). */
export function rowLineOf(tasks: string, id: string): string {
  return tasks.split(/\r?\n/).find(line => line.trim().startsWith('|') && (line.trim().replace(/^\|/, '').split('|')[0] ?? '').trim().toLowerCase() === id.toLowerCase())?.trim() ?? ''
}

/** tasks.md with `row` added after the table's last row (or a new table where it has none). */
export function withRow(tasks: string, row: string): string {
  const lines = tasks.replace(/\r\n/g, '\n').split('\n')
  let last = -1
  lines.forEach((line, at) => {
    if (line.trim().startsWith('|')) last = at
  })
  if (last < 0) return `${tasks.replace(/\s*$/, '')}\n\n| Id | Status | Where | Waiting on | Updated |\n|---|---|---|---|---|\n${row}\n`
  lines.splice(last + 1, 0, row)

  return lines.join('\n')
}

/** The restored row: status running (an executor goes on with it), updated today; the rest as it was. */
export function restoredRowOf(row: string, id: string, today: string): string {
  const cells = row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
  const [, , where = '-', waiting = '-'] = cells

  return `| ${id} | running | ${where} | ${waiting === '' ? '-' : waiting} | ${today} |`
}

/**
 * The brief's repo where its "Repo / worktree:" line is exact (full paths and
 * nothing more); undefined where the line says more, which a snapshot must
 * not guess from (a path in prose may be another task's repo).
 */
export function exactRepoOf(brief: string): string | undefined {
  const line = /^\s*[-*]?\s*Repo(?:\s*\/\s*worktree)?\s*:\s*(.+)$/im.exec(brief)
  const value = (line?.[1] ?? '').replace(/`/g, '')
  const repos = reposOf(brief)
  const rest = repos.reduce((left, one) => left.replace(one, ''), value).replace(/[\s,;\\/.]+/g, '')

  return repos.length > 0 && rest === '' ? repos[0] : undefined
}

/** The newest .md in `folder` (a task's hand-off folder), undefined where none. */
async function newestNoteIn($: EngineInterface, folder: string): Promise<string | undefined> {
  const entries = await $.fs.list(folder).catch(() => [])
  const notes = entries.filter(one => one.kind === 'file' && /\.md$/i.test(one.name)).sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name))

  return notes[0] === undefined ? undefined : join(folder, notes[0].name)
}

/** The task folder's own files a snapshot carries anyway (brief.md, progress.md) or leaves out as the mod's runtime files. */
const RUNTIME_FILES: Record<string, string> = { 'ctx.json': 'runtime', 'reports.jsonl': 'runtime', [GIVEN_FILE]: 'runtime', [COMMIT_PLAN_FILE]: 'a plan for this HEAD only', [PUSH_PLAN_FILE]: 'a plan for this HEAD only', 'CLAUDE.md': 'written by the mod at each start' }

/** A file bigger than this is left out of a snapshot. */
const SNAPSHOT_FILE_MAX = 256 * 1024

const BINARY_NAME = /\.(?:png|jpe?g|gif|bmp|ico|webp|pdf|zip|7z|gz|tgz|rar|exe|dll|so|dylib|bin|db|sqlite|pyc|class|jar|woff2?|ttf|otf|mp[34]|mov|avi|wav)$/i

/**
 * The task folder's other files (drafts and the like), as a snapshot carries
 * them: text files up to SNAPSHOT_FILE_MAX, six folders deep. Left out, each
 * with why: brief.md and progress.md (carried already), the mod's runtime
 * files, the hand-off folder (only the chosen note goes), hidden entries,
 * big or binary files, and names a restore could not write.
 */
async function extraFilesOf($: EngineInterface, folder: string): Promise<{ files: { name: string; text: string }[]; skipped: string[] }> {
  const files: { name: string; text: string }[] = []
  const skipped: string[] = []
  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    const entries = [...(await $.fs.list(dir).catch(() => []))].sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const name = `${prefix}${entry.name}`
      if (prefix === '' && (entry.name === 'brief.md' || entry.name === 'progress.md')) continue
      if (prefix === '' && entry.name === 'hand-off') {
        skipped.push('hand-off/ (only the chosen note)')
        continue
      }
      if (prefix === '' && RUNTIME_FILES[entry.name] !== undefined) {
        skipped.push(`${name} (${RUNTIME_FILES[entry.name] ?? ''})`)
        continue
      }
      if (entry.name.startsWith('.')) {
        skipped.push(`${name} (hidden)`)
        continue
      }
      if (entry.kind === 'dir') {
        if (depth >= 5) skipped.push(`${name}/ (too deep)`)
        else await walk(join(dir, entry.name), `${name}/`, depth + 1)
        continue
      }
      if (entry.kind !== 'file') {
        skipped.push(`${name} (not a plain file)`)
        continue
      }
      if (!isSnapshotFileName(name)) {
        skipped.push(`${name} (name)`)
        continue
      }
      if (entry.size > SNAPSHOT_FILE_MAX) {
        skipped.push(`${name} (${Math.round(entry.size / 1024)} KB, too big)`)
        continue
      }
      if (BINARY_NAME.test(entry.name)) {
        skipped.push(`${name} (binary)`)
        continue
      }
      const text = await readText($, join(dir, entry.name))
      if (text === undefined || text.includes('\u0000') || (text.match(/�/g)?.length ?? 0) > 2) {
        skipped.push(`${name} (${text === undefined ? 'unreadable' : 'binary'})`)
        continue
      }
      files.push({ name, text })
    }
  }
  await walk(folder, '', 0)

  return { files, skipped }
}

/** The brief says the task has no repo of its own: its "Repo / worktree:" line starts with none (or n/a, no repo). */
export const isNoRepoBrief = (brief: string): boolean => /^\s*[-*]?\s*Repo(?:\s*\/\s*worktree)?\s*:\s*(?:none|n\/a|no repo)\b/im.test(brief)

/**
 * Packs a task folder into a snapshot under <task root>\_snapshots. The note:
 * the one named (full, or within the task folder), else the newest in its
 * hand-off folder. The repo: the one named, else the brief's first. Refused,
 * with the reason, where any part is missing or something looks like a secret.
 */
export async function packSnapshot($: EngineInterface, dir: string, options: { id?: string; note?: string; repo?: string; isNoRepo?: boolean } = {}): Promise<{ path?: string; text: string }> {
  if (here.taskRoot === undefined) return { text: 'No snapshot: choose a task folder root first (FOLDER › tasks ✎, or /dispatch taskroot <folder>); snapshots go to <root>\\_snapshots.' }
  const folder = dir.replace(/[\\/]+$/, '')
  const id = options.id ?? folderNameOf(folder)
  if (!/^[\w.-]+$/.test(id)) return { text: `No snapshot: "${id}" is no task id.` }
  const brief = await readText($, join(folder, 'brief.md'))
  if (brief === undefined) return { text: `No snapshot: there is no brief.md in ${folder}.` }
  const progress = (await readText($, join(folder, 'progress.md'))) ?? ''
  const named = options.note?.trim().replace(/^"(.*)"$/, '$1')
  const notePath = named === undefined || named === '' ? await newestNoteIn($, join(folder, 'hand-off')) : isFullPath(named) ? named : join(folder, named)
  const note = notePath === undefined ? undefined : await readText($, notePath)
  if (notePath === undefined || note === undefined) return { text: `No snapshot: ${notePath === undefined ? `no hand-off note in ${join(folder, 'hand-off')}` : `the hand-off note ${notePath} cannot be read`}. Hand the task off first (»), or name the note.` }
  // No repo of its own (--no-repo, or a brief whose Repo line says none): repo, branch and HEAD are recorded as none.
  const repoNamed = options.repo?.trim().replace(/^"(.*)"$/, '$1')
  const isNoRepo = options.isNoRepo === true || ((repoNamed === undefined || repoNamed === '') && isNoRepoBrief(brief))
  const repo = isNoRepo ? NO_REPO : (repoNamed || exactRepoOf(brief))?.replace(/[\\/]+$/, '')
  if (repo === undefined || repo === '') return { text: `No snapshot: the brief's "Repo / worktree:" line is not one exact path. Name the repo: /dispatch snapshot ${folder} --repo <full path> (or --no-repo for a task with none).` }
  if (!isNoRepo && !(await $.fs.exists(repo).catch(() => false))) return { text: `No snapshot: the repo ${repo} is not there.` }
  const branch = isNoRepo ? NO_REPO : await gitLine($, repo, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const head = isNoRepo ? NO_REPO : await gitLine($, repo, ['rev-parse', 'HEAD'])
  if (branch === undefined || head === undefined) return { text: `No snapshot: git cannot read the branch and HEAD in ${repo}.` }
  // The row: from the tasks.md of the manager folder the task folder is in (<manager>\tasks\<id>, also another manager's), else this manager's.
  const owner = /^(.*)[\\/]tasks[\\/][^\\/]+$/i.exec(folder)?.[1]
  const ownRow = owner === undefined ? '' : rowLineOf((await readText($, join(owner, 'tasks.md'))) ?? '', id)
  const tasks = ownRow !== '' ? ownRow : here.folder === undefined ? '' : ((await readText($, join(here.folder, 'tasks.md'))) ?? '')
  const noteName = folderNameOf(notePath)
  const extra = await extraFilesOf($, folder)
  const files = [
    { name: 'brief.md', text: snapshotBriefOf(brief, repo, branch) },
    { name: 'progress.md', text: progress },
    { name: `hand-off/${noteName}`, text: note },
    ...extra.files,
  ]
  const one: Snapshot = { id, taken: stampOf(new Date()), from: folder, repo, branch, head, note: noteName, row: rowLineOf(tasks, id), questions: progressOf(progress).questions, files, skipped: extra.skipped }
  const text = snapshotTextOf(one)
  const secrets = [...files.flatMap(file => secretsOf(file.text, file.name)), ...secretsOf(one.row, 'tasks.md row')]
  if (secrets.length > 0) {
    return { text: `No snapshot written: these look like secrets (values not shown):\n${secrets.map(one => `- ${one.file}, line ${one.line}: ${one.kind}`).join('\n')}\nTake them out of the files (a secret is named, never written), then snapshot again.` }
  }
  const store = join(here.taskRoot, SNAPSHOTS)
  let path = join(store, snapshotNameOf(id, new Date()))
  for (let more = 2; await $.fs.exists(path).catch(() => false); more++) path = join(store, snapshotNameOf(id, new Date()).replace(/\.md$/, `-${more}.md`))
  await $.fs.write(path, text)

  const carried = extra.files.length === 0 ? '' : `\nAlso carried (${extra.files.length}): ${extra.files.map(file => file.name).join(', ')}`
  const left = extra.skipped.length === 0 ? '' : `\nLeft out: ${extra.skipped.join('; ')}`

  return { path, text: `Snapshot of ${id} written: ${path}\n(${isNoRepo ? 'no repo of its own' : `repo ${repo}, branch ${branch}, HEAD ${head.slice(0, 8)}`}; note ${noteName})${carried}${left}` }
}

/** The snapshot files under the task root, newest first. */
async function listSnapshots($: EngineInterface): Promise<string[]> {
  if (here.taskRoot === undefined) return []
  const store = join(here.taskRoot, SNAPSHOTS)
  const entries = await $.fs.list(store).catch(() => [])

  return entries
    .filter(one => one.kind === 'file' && /\.md$/i.test(one.name))
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name))
    .map(one => join(store, one.name))
}

/**
 * Restores a snapshot as <task root>\<id>: the files written back, the row
 * added to tasks.md, and "[<id>] ... continue from the hand-off note" put in
 * the prompt for the person to send. Stops first, saying why, where the id
 * is taken or the repo is gone; where the branch or HEAD moved, unless `isAnyway`.
 */
export async function restoreSnapshot($: EngineInterface, path: string, isAnyway: boolean): Promise<string> {
  if (here.folder === undefined || here.taskRoot === undefined) return 'No restore: choose a task folder root first (FOLDER › tasks ✎, or /dispatch taskroot <folder>).'
  const text = await readText($, path)
  const one = text === undefined ? undefined : snapshotOf(text)
  if (one === undefined) return `No restore: ${path} is ${text === undefined ? 'not there' : 'no dispatch snapshot'}.`
  const brief = one.files.find(file => file.name === 'brief.md')
  const note = one.files.find(file => file.name.startsWith('hand-off/'))
  if (brief === undefined || note === undefined) return `No restore: ${path} lacks its brief.md or hand-off note.`
  const dir = join(here.taskRoot, one.id)
  const stops: string[] = []
  if (here.board.tasks.some(task => task.id.toLowerCase() === one.id.toLowerCase()) || (await $.fs.exists(dir).catch(() => false))) stops.push(`the task ${one.id} is there already (tasks.md or ${dir}): remove or rename it first`)
  // A task with no repo of its own: no repo, branch or HEAD to check; its executor runs in the task folder alone.
  const isNoRepo = one.repo.toLowerCase() === NO_REPO
  const isRepo = isNoRepo || (one.repo !== '' && (await $.fs.exists(one.repo).catch(() => false)))
  if (!isRepo) stops.push(`the repo ${one.repo === '' ? '(none named)' : one.repo} is not there`)
  if (stops.length > 0) return `Restore of ${one.id} stopped:\n${stops.map(stop => `- ${stop}`).join('\n')}`
  const moved: string[] = []
  if (!isNoRepo) {
    const branch = await gitLine($, one.repo, ['rev-parse', '--abbrev-ref', 'HEAD'])
    const head = await gitLine($, one.repo, ['rev-parse', 'HEAD'])
    if (branch !== one.branch) moved.push(`branch: the snapshot has ${one.branch}, the repo is on ${branch ?? '(unreadable)'}`)
    if (head !== one.head) moved.push(`HEAD: the snapshot has ${one.head.slice(0, 8)}, the repo is at ${head?.slice(0, 8) ?? '(unreadable)'}`)
  }
  if (moved.length > 0 && !isAnyway) return `Restore of ${one.id} stopped, the repo moved since the snapshot:\n${moved.map(line => `- ${line}`).join('\n')}\nAsk the person. To restore all the same: /dispatch restore "${path}" anyway`
  for (const file of one.files) {
    const target = join(dir, ...file.name.split('/'))
    await $.fs.write(target, file.name === 'brief.md' ? restoredBriefOf(file.text, path) : file.text)
  }
  // No bookmark comes along: this side starts its count of given reports afresh, from its own reports.jsonl.
  const value = await $.store.get(DELIVERED).catch(() => undefined)
  if (typeof value === 'object' && value !== null && one.id.toLowerCase() in (value as Record<string, number>)) {
    const given = { ...(value as Record<string, number>) }
    delete given[one.id.toLowerCase()]
    await $.store.set(DELIVERED, given)
  }
  const tasksPath = join(here.folder, 'tasks.md')
  const tasks = (await readText($, tasksPath)) ?? ''
  await $.fs.write(tasksPath, withRow(tasks, restoredRowOf(one.row === '' ? `| ${one.id} | | ${one.repo} | - | |` : one.row, one.id, stampOf(new Date()).slice(0, 10))))
  const notePath = join(dir, ...note.name.split('/'))
  await $.prompt.fill({ text: `[${one.id}] Restored from the snapshot ${path}: start its executor and continue from the hand-off note ${notePath}` }).catch(() => undefined)
  here.board = await readBoard($, here.folder, here.chosen)
  $.ui.invalidate('ui.render')

  return `Restored ${one.id} to ${dir}${moved.length > 0 ? ` (the repo moved: ${moved.join('; ')})` : ''}. Its row is in tasks.md; the prompt asks the manager to start its executor from the note. Send it.`
}

/** ≡ RESTORE: the pane lists the snapshots to choose from. */
export async function openRestoreList($: EngineInterface): Promise<void> {
  handoffState.restoreList = await listSnapshots($)
  handoffState.isRestoreOpen = true
  here.note = here.taskRoot === undefined ? 'Choose where task folders go first (FOLDER › tasks ✎): snapshots are kept under it.' : handoffState.restoreList.length === 0 ? `No snapshots in ${join(here.taskRoot, SNAPSHOTS)} yet.` : ''
  $.ui.invalidate('ui.render')
}

/** A snapshot chosen in the list: restored, or why not, in the pane's note. */
export async function chooseSnapshot($: EngineInterface, path: string): Promise<void> {
  handoffState.isRestoreOpen = false
  const said = await restoreSnapshot($, path, false)
  here.note = said
  $.ui.toast(said.split('\n')[0] ?? said)
  $.ui.invalidate('ui.render')
}

/** /dispatch snapshot <task folder | id> [note] [--repo <path> | --no-repo]: the words, quotes kept together. */
export function snapshotArgsOf(args: string): { target: string; note?: string; repo?: string; isNoRepo?: boolean } {
  const all = [...args.matchAll(/"([^"]*)"|(\S+)/g)].map(match => match[1] ?? match[2] ?? '')
  const isNoRepo = all.some(word => word.toLowerCase() === '--no-repo')
  const words = all.filter(word => word.toLowerCase() !== '--no-repo')
  const at = words.findIndex(word => word === '--repo')
  const repo = at >= 0 ? words[at + 1] : undefined
  const rest = at >= 0 ? [...words.slice(0, at), ...words.slice(at + 2)] : words
  const [target = '', note] = rest

  return { target, ...(note === undefined ? {} : { note }), ...(repo === undefined ? {} : { repo }), ...(isNoRepo ? { isNoRepo } : {}) }
}

/** /dispatch snapshot <task id | task folder> [note] [--repo <path> | --no-repo]: the task packed (the Hand-off module's command). */
export async function snapshotCommand($: EngineInterface, rest: string): Promise<string> {
  const asked = snapshotArgsOf(rest)
  if (asked.target === '') return 'Usage: /dispatch snapshot <task id | task folder> [hand-off note] [--repo <full path> | --no-repo]'
  if (here.folder === undefined) return 'No manager folder yet: choose one in the DISPATCH pane.'
  here.board = await readBoard($, here.folder, here.chosen)
  const known = here.board.tasks.find(task => task.id.toLowerCase() === asked.target.toLowerCase())
  const dir = isFullPath(asked.target) ? asked.target : known !== undefined ? dirOf(known.id) : asked.target
  const packed = await packSnapshot($, dir, {
    ...(known === undefined ? {} : { id: known.id }),
    ...(asked.note === undefined ? {} : { note: asked.note }),
    ...(asked.repo === undefined ? {} : { repo: asked.repo }),
    ...(asked.isNoRepo === true ? { isNoRepo: true } : {}),
  })

  return packed.text
}

/** /dispatch restore [<snapshot> [anyway]]: no path lists the snapshots in the pane (open: whether the pane was opened for it). */
export async function restoreCommand($: EngineInterface, rest: string, open: () => Promise<void>): Promise<string> {
  const words = [...rest.matchAll(/"([^"]*)"|(\S+)/g)].map(match => match[1] ?? match[2] ?? '')
  const isAnyway = words.at(-1)?.toLowerCase() === 'anyway'
  const path = (isAnyway ? words.slice(0, -1) : words).join(' ').trim()
  if (path === '') {
    await openRestoreList($)
    await open()

    return handoffState.restoreList.length === 0 ? `No snapshots in ${here.taskRoot === undefined ? '<task root>' : join(here.taskRoot, SNAPSHOTS)} yet.` : 'Choose a snapshot in the DISPATCH pane.'
  }
  if (here.folder === undefined) return 'No manager folder yet: choose one in the DISPATCH pane.'
  here.board = await readBoard($, here.folder, here.chosen)

  return restoreSnapshot($, path, isAnyway)
}

// dispatch: one folder is the "manager" of a person's work. A Claude session
// started there hands each task to an executor (an agent type this mod
// defines), relays the executors' questions, and keeps a task list; the person
// talks to the manager alone. The mod:
// - until a manager folder is assigned, the DISPATCH pane opens by itself (until
//   the person closes it once) and offers "Use this folder" / "Choose a folder…";
//   /dispatch setup shows that choice again, /dispatch setup <folder> assigns at once;
// - the folder is kept in ~/.claude/dispatch.json, and tasks.md and the task
//   templates are laid out there (never over a file);
// - in a session started in that folder: adds the manager's rules to the
//   system prompt, defines dispatch:executor, and draws the DISPATCH pane:
//   the task list, and the Now / Next / Questions of the task chosen;
// - anywhere else it adds nothing.
import type { EngineInterface, Register } from 'claude-code'

const PANE = 'dispatch'
const TITLE = 'DISPATCH'
const WIDTH = 44
/** How often the open pane reads the task files again. */
const READ_EVERY_MS = 5_000
// The colors of the dashboard mod, so the two read as one set.
const GREEN = '#4ec98a'
const AMBER = '#e0af4f'
const RED = '#e5534b'
const CALM = '#7aa2f7'
const TRACK = '#4a5060'
const MUTED = '#8b93a5'
/** The width of the detail's label column (NOW, NEXT, ASK). */
const LABEL_CELLS = 6
/** The ink on a colored chip, and the fill under the chosen task's row. */
const INK = '#1b1f27'
const KEY_FILL = '#2b3345'
/** The keys' labels, padded as the dashboard's tabs are. */
const USE_THIS = ' USE THIS FOLDER '
const CHOOSE = ' CHOOSE FOLDER… '
const CHOOSING = ' CHOOSING… '
const NEW_TASK = ' + NEW TASK '
const SETUP = ' ≡ FOLDER '
/** What NEW TASK puts in the prompt: the person writes the rest and sends it. */
const NEW_TASK_TEXT = 'New task: '
const MAX_TASKS = 30

/** One row of tasks.md: | Id | Status | Where | Waiting on | Updated |. */
type Task = { id: string; status: string; where: string; waiting: string; updated: string }
/** What a task's progress.md says now. */
type Progress = { now: string; next: string[]; questions: string[] }
type Board = { tasks: Task[]; chosen?: string; detail?: Progress }

// The module's own state: rebuilt on reload from the files.
const here = {
  folder: undefined as string | undefined,
  /** Where this session started: what "Use this folder" assigns. */
  root: '',
  isManager: false,
  /** The pane shows the choice (not yet assigned, or /dispatch setup). */
  isChoosing: false,
  isPicking: false,
  /** What the pane says under the choice: the folder window failed, and so on. */
  note: '',
  board: { tasks: [] } as Board,
  chosen: undefined as string | undefined,
  isWatching: false,
  needs: new Set<string>(),
}
/**
 * Where the manager's rules are kept, inside the manager folder, and the line
 * of its CLAUDE.md that imports them. Claude Code reads CLAUDE.md itself as a
 * session starts there, so no other plugin's prompt hook can drop the rules.
 */
const RULES_FILE = ['.dispatch', 'manager.md'] as const
const IMPORT_LINE = '@.dispatch/manager.md'
/** The $.store key: the person closed the pane while nothing was assigned; it opens by itself no more. */
const DISMISSED = 'unassigned-pane-closed'

const sepOf = (path: string): string => (path.includes('\\') ? '\\' : '/')
const keyOf = (path: string): string => path.replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase()
const join = (folder: string, ...parts: string[]): string => [folder.replace(/[\\/]+$/, ''), ...parts].join(sepOf(folder))
const fit = (text: string, room: number): string => (text.length > room ? `${text.slice(0, Math.max(0, room - 1))}…` : text)

async function configFile($: EngineInterface): Promise<string | undefined> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))

  return home === undefined ? undefined : join(home, '.claude', 'dispatch.json')
}

async function readText($: EngineInterface, path: string): Promise<string | undefined> {
  try {
    const read = await $.fs.read(path)

    return typeof read === 'string' ? read : undefined
  } catch {
    return undefined
  }
}

async function folderOf($: EngineInterface): Promise<string | undefined> {
  const file = await configFile($)
  const text = file === undefined ? undefined : await readText($, file)
  if (text === undefined) return undefined
  try {
    const kept = JSON.parse(text) as { folder?: unknown }

    return typeof kept.folder === 'string' && kept.folder !== '' ? kept.folder : undefined
  } catch {
    return undefined
  }
}

async function rootOf($: EngineInterface): Promise<string> {
  return $.session.root().catch(() => $.session.cwd())
}

// ---- the files --------------------------------------------------------------

const TASKS_MD = [
  '# Tasks',
  '',
  '| Id | Status | Where | Waiting on | Updated |',
  '|---|---|---|---|---|',
  '',
  'Status: `running`, `needs you`, `blocked`, `done`.',
  "Each task's details are in `tasks/<id>/` (`brief.md`, `progress.md`).",
  '',
].join('\n')

const BRIEF_MD = [
  '# <id>: <one-line goal>',
  '',
  '- Ticket: <link or none>',
  '- Repo / worktree: <full path>',
  '- Branch: <name>',
  '- Allowed: <e.g. commit locally: yes / push: no>',
  '',
  '## Goal',
  '<what must be true when the task is done>',
  '',
  '## References',
  '- <files, docs, hand-off notes to read first>',
  '',
  '## Constraints',
  "- <the person's decisions and rules for this task>",
  '',
  '## Done when',
  '- <checkable result: tests pass, page shows X, ...>',
  '',
].join('\n')

const PROGRESS_MD = [
  '# Progress: <id>',
  '',
  '## Now',
  '<what is being done>',
  '',
  '## Done',
  '- <date time> <step and result>',
  '',
  '## Next',
  '- <next steps>',
  '',
  '## Questions',
  '- (none)',
  '',
].join('\n')

/** Lays out the manager folder; a file already there is kept. Answers what was written. */
async function layOut($: EngineInterface, folder: string): Promise<string[]> {
  const files: [string, string][] = [
    [join(folder, 'tasks.md'), TASKS_MD],
    [join(folder, 'tasks', '_template', 'brief.md'), BRIEF_MD],
    [join(folder, 'tasks', '_template', 'progress.md'), PROGRESS_MD],
  ]
  const written: string[] = []
  for (const [path, text] of files) {
    if (await $.fs.exists(path).catch(() => false)) continue
    await $.fs.write(path, text)
    written.push(path)
  }

  return written
}

/**
 * Writes the manager's rules to .dispatch/manager.md (where they changed) and
 * makes sure the folder's CLAUDE.md imports them: a CLAUDE.md of the person's
 * keeps all it says, the import line added once at its end.
 */
async function keepRules($: EngineInterface, folder: string): Promise<void> {
  const rulesPath = join(folder, ...RULES_FILE)
  const rules = `${managerRules(folder)}\n`
  if ((await readText($, rulesPath)) !== rules) await $.fs.write(rulesPath, rules)
  const claudePath = join(folder, 'CLAUDE.md')
  const claude = await readText($, claudePath)
  if (claude === undefined) {
    await $.fs.write(claudePath, `# Manager\n\nThe dispatch mod's rules for this folder (kept up to date by the mod):\n\n${IMPORT_LINE}\n\nYour own rules go below.\n`)
    return
  }
  if (claude.split(/\r?\n/).some(line => line.trim() === IMPORT_LINE)) return
  const ending = claude.endsWith('\n') ? '' : '\n'
  await $.fs.write(claudePath, `${claude}${ending}\n## Dispatch\nThe dispatch mod's rules for this folder (kept up to date by the mod):\n\n${IMPORT_LINE}\n`)
}

/** The rows of tasks.md's table, the template's header and rule left out. */
export function tasksOf(text: string): Task[] {
  const tasks: Task[] = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) continue
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
    const [id = '', status = '', where = '', waiting = '', updated = ''] = cells
    if (id === '' || /^-+$/.test(id.replace(/:/g, '')) || id.toLowerCase() === 'id') continue
    tasks.push({ id, status, where, waiting, updated })
  }

  return tasks.slice(0, MAX_TASKS)
}

/** The Now, Next and Questions sections of a progress.md. */
export function progressOf(text: string): Progress {
  const sections = new Map<string, string[]>()
  let now: string[] | undefined
  for (const line of text.split(/\r?\n/)) {
    const head = /^##\s+(.+?)\s*$/.exec(line)
    if (head !== null) {
      now = []
      sections.set((head[1] ?? '').toLowerCase(), now)
      continue
    }
    if (now !== undefined && line.trim() !== '') now.push(line.trim().replace(/^[-*]\s+/, ''))
  }
  const of = (name: string): string[] => [...sections.entries()].find(([key]) => key.startsWith(name))?.[1] ?? []
  const questions = of('questions').filter(line => !/^\(?none\)?$/i.test(line))

  return { now: of('now').join(' '), next: of('next'), questions }
}

const needsPerson = (task: Task): boolean => /needs|wait|input/i.test(task.status)
const isDone = (task: Task): boolean => /^done/i.test(task.status)

type Look = { kind: 'needs' | 'blocked' | 'running' | 'done'; glyph: string; word: string; color: string }

/** How a task's row is drawn: its mark, its word and its color. */
function lookOf(task: Task): Look {
  if (needsPerson(task)) return { kind: 'needs', glyph: '!', word: 'needs you', color: AMBER }
  if (/block|fail/i.test(task.status)) return { kind: 'blocked', glyph: '✗', word: 'blocked', color: RED }
  if (isDone(task)) return { kind: 'done', glyph: '✓', word: 'done', color: MUTED }

  return { kind: 'running', glyph: '●', word: task.status === '' ? 'running' : task.status, color: GREEN }
}

/** The list's order: what needs the person first, what is done last. */
const RANK = { needs: 0, blocked: 1, running: 2, done: 3 } as const
const rankOf = (task: Task): number => RANK[lookOf(task).kind]

/** The task the detail shows: the one chosen, else the first that needs the person, else the first open one. */
function chosenOf(tasks: readonly Task[], chosen: string | undefined): Task | undefined {
  return (
    tasks.find(task => chosen !== undefined && task.id.toLowerCase() === chosen.toLowerCase()) ??
    tasks.find(needsPerson) ??
    tasks.find(task => !isDone(task)) ??
    tasks[0]
  )
}

async function readBoard($: EngineInterface, folder: string, chosen: string | undefined): Promise<Board> {
  const tasks = tasksOf((await readText($, join(folder, 'tasks.md'))) ?? '')
  const task = chosenOf(tasks, chosen)
  const text = task === undefined ? undefined : await readText($, join(folder, 'tasks', task.id, 'progress.md'))

  return { tasks, chosen: task?.id, detail: text === undefined ? undefined : progressOf(text) }
}

/** Reads the files again; redraws, and says so where a task newly waits for the person. */
async function refresh($: EngineInterface): Promise<void> {
  if (here.folder === undefined) return
  const board = await readBoard($, here.folder, here.chosen)
  const needs = new Set(board.tasks.filter(needsPerson).map(task => task.id))
  const fresh = [...needs].filter(id => !here.needs.has(id))
  if (fresh.length > 0 && here.board.tasks.length > 0) $.ui.toast(`dispatch: ${fresh.join(', ')} needs you`)
  here.needs = needs
  if (JSON.stringify(board) !== JSON.stringify(here.board)) {
    here.board = board
    $.ui.invalidate('ui.render')
  }
}

// ---- the manager ------------------------------------------------------------

function managerRules(folder: string): string {
  return [
    '# Dispatch: this session is the manager',
    `This session was started in the manager folder ${folder}. The person talks to you, the manager; executors do the work.`,
    '',
    '## What the manager does',
    `- Keeps ${join(folder, 'tasks.md')} up to date: one row per task (| Id | Status | Where | Waiting on | Updated |). Status is one of running, needs you, blocked, done. Only tasks this manager started and runs through its executors belong here: never list work decided or done elsewhere.`,
    '- Starts, resumes and stops executors; relays their questions to the person and the answers back.',
    '- Reports to the person when a task is done, when an executor needs them, or when something failed; nothing else unless asked.',
    "- Does not do task work itself. Small lookups to answer the person (a task's files, git status, git log) are fine.",
    '',
    '## At the start of a conversation',
    "Read tasks.md and each open task's progress.md. Tell the person in a few lines what is open and what waits for them.",
    '',
    '## A new task',
    '1. Choose a short id (the ticket key if there is one).',
    `2. Create ${join(folder, 'tasks', '<id>', 'brief.md')} from ${join(folder, 'tasks', '_template', 'brief.md')}: goal, repo and worktree (full path), branch, references, constraints, what is allowed (commit, push), done when. Show it to the person before starting if anything in it is a guess.`,
    `3. Create progress.md beside it from the template, and add the task's row to tasks.md (status running).`,
    '4. Start an executor: the Agent tool with subagent_type "dispatch:executor", name "<id>", in the background. Its prompt is the task folder\'s full path plus anything the person just said.',
    'An urgent task works the same way: a new folder, a new executor. The running executors keep going.',
    '',
    '## When an executor reports',
    'It returns STATUS: DONE, NEEDS_INPUT or BLOCKED.',
    '- NEEDS_INPUT: ask the person its questions, short and numbered. Send the answer to the same executor with SendMessage (to: "<id>"). Set the row to needs you while waiting, back to running after.',
    '- BLOCKED: tell the person what blocks it and what is needed.',
    "- DONE: check progress.md, tell the person the result in a few lines, set the row to done.",
    'Update the row (status, waiting on, updated) every time.',
    'If an executor is gone (after a restart), start a new one on the same folder: progress.md and the brief are enough to continue.',
    '',
    "The person's own rules are in this folder's CLAUDE.md: put them into every brief's constraints.",
    '',
    'If you are an executor (dispatch:executor) and see this, it is not for you: follow your own instructions.',
  ].join('\n')
}

function executorPrompt(folder: string): string {
  return [
    `You are an executor. The manager gives you a task folder, ${join(folder, 'tasks', '<id>')}. You cannot talk to the person; the manager relays.`,
    '',
    '## Start (and every time you are resumed)',
    '1. Read brief.md and progress.md in the task folder.',
    "2. Read the references the brief names, and the newest note in the task's hand-off folder if there is one.",
    '3. Work in the repo or worktree the brief names, not in the manager folder.',
    '',
    '## While working',
    "- Keep going until the task is done; don't stop to report small steps.",
    '- After each meaningful step, update progress.md (Now / Done / Next / Questions). It is the record that lets a new executor continue if you are gone.',
    '- Follow the brief\'s constraints and its "Allowed" line exactly (commit, push).',
    '',
    '## Stop and report when',
    '- the task is done (check "Done when" first);',
    '- you need a decision from the person, or something only they can do (logins, deploy jobs, secrets, talking to people);',
    '- the next step is hard to undo or outward-facing (deploy, delete, push without permission, sending messages);',
    '- you are stuck after a fair try.',
    'Never guess a decision the person should make.',
    '',
    '## Your report (your final message)',
    'STATUS: DONE | NEEDS_INPUT | BLOCKED',
    'Summary: 2-5 lines: what you did, what works, what is tested.',
    'Questions: only for NEEDS_INPUT or BLOCKED, numbered, each answerable in a line.',
    'Write the same questions under "## Questions" in progress.md before you return.',
    '',
    '## Rules',
    '- Never print secret values (keys, tokens, passwords) in output, files or reports; refer to them by name.',
    "- Don't test credentials you find.",
    '- Report faithfully: failed tests with their output; skipped steps are said.',
  ].join('\n')
}

/**
 * Opens the system's own folder window, starting at `from`, and answers the
 * folder chosen: '' where the person closed it, undefined where none could be
 * opened (no Windows, no macOS). It waits for the person, up to ten minutes.
 */
async function pickFolder($: EngineInterface, from: string): Promise<string | undefined> {
  const isWindows = from.includes('\\') || /^[a-zA-Z]:/.test(from)
  const argv = isWindows
    ? [
        'powershell.exe',
        '-NoProfile',
        '-STA',
        '-Command',
        [
          'Add-Type -AssemblyName System.Windows.Forms',
          '$f = New-Object System.Windows.Forms.FolderBrowserDialog',
          "$f.Description = 'Which folder should be your dispatch manager?'",
          '$f.ShowNewFolderButton = $true',
          `$f.SelectedPath = '${from.replace(/'/g, "''")}'`,
          // An owner kept on top, so the window opens over the terminal.
          '$o = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }',
          "if ($f.ShowDialog($o) -eq 'OK') { Write-Output $f.SelectedPath }",
        ].join('; '),
      ]
    : ['osascript', '-e', 'POSIX path of (choose folder with prompt "Which folder should be your dispatch manager?")']
  const ran = await $.process.run(argv, { timeoutMs: 600_000 }).catch(() => undefined)
  if (ran === undefined) return undefined
  // osascript ends with an error where the person cancels: that is a close, not a failure.
  if (ran.exitCode !== 0) return isWindows ? undefined : ''

  return ran.stdout.trim().replace(/[\\/]+$/, '')
}

/** Keeps `folder` as the manager, lays out its files, and settles this session. Answers what was written. */
async function assign($: EngineInterface, folder: string): Promise<string[] | undefined> {
  const file = await configFile($)
  if (file === undefined) return undefined
  await $.fs.write(file, `${JSON.stringify({ folder }, null, 2)}\n`)
  const written = await layOut($, folder)
  here.isChoosing = false
  here.note = ''
  await settle($, false)
  $.ui.invalidate('ui.render')

  return written
}

async function openPane($: EngineInterface): Promise<void> {
  await $.ui.open({ id: PANE, title: TITLE, columns: WIDTH }).catch(() => undefined)
}

/** Reads the kept folder; in the manager session, defines the executor and opens the pane. */
async function settle($: EngineInterface, isOpening: boolean): Promise<void> {
  here.folder = await folderOf($)
  here.root = await rootOf($)
  here.isManager = here.folder !== undefined && keyOf(here.root) === keyOf(here.folder)
  if (here.folder === undefined) {
    // Not assigned yet: the pane shows the choice, by itself until the person closes it once.
    here.isChoosing = true
    const isClosed = (await $.store.get(DISMISSED).catch(() => undefined)) === true
    if (isOpening && !isClosed) void openPane($)

    return
  }
  // A folder is assigned now (it may not have been at the last look): the pane shows the work, not the choice.
  here.isChoosing = false
  // The rules file follows this version of the mod; CLAUDE.md imports it.
  await keepRules($, here.folder).catch(() => undefined)
  // Any session can show the work; only the manager's defines the executor and opens the pane by itself.
  await refresh($)
  if (!here.isWatching) {
    here.isWatching = true
    try {
      $.clock.every(READ_EVERY_MS, () => void refresh($).catch(() => undefined))
    } catch {
      // no clock: the pane reads the files when /dispatch is run
    }
  }
  if (!here.isManager) return
  await $.agent
    .register({
      name: 'executor',
      description: `Works one task from the dispatch manager folder (${join(here.folder, 'tasks', '<id>')}) to the end and reports DONE, NEEDS_INPUT or BLOCKED. Give it the task folder's full path.`,
      prompt: executorPrompt(here.folder),
      model: 'inherit',
    })
    .catch(() => undefined)
  if (isOpening) void openPane($)
}

function listText(board: Board): string {
  if (board.tasks.length === 0) return 'No tasks yet.'

  return board.tasks.map(task => `- ${task.id}: ${task.status}${task.waiting !== '' && task.waiting !== '-' ? ` (waiting on ${task.waiting})` : ''}`).join('\n')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command
      .register({ name: 'dispatch', description: 'The manager folder: its tasks; setup [folder] chooses it, show <id> picks the task the pane details' })
      .catch(() => undefined)
    await settle($, true).catch(() => undefined)

    return started
  })

  on('command.run', { command: 'dispatch' }, async ($, e) => {
    const args = e.args.trim()
    const setup = /^setup\b\s*(.*)$/i.exec(args)
    if (setup !== null && (setup[1] ?? '').trim() === '') {
      // No folder named: the pane shows the choice.
      here.root = await rootOf($)
      here.isChoosing = true
      $.ui.invalidate('ui.render')
      await openPane($)

      return { text: 'Choose the manager folder in the DISPATCH pane.' }
    }
    if (setup !== null) {
      const folder = (setup[1] ?? '').trim().replace(/^"(.*)"$/, '$1')
      const written = await assign($, folder)
      if (written === undefined) return { text: 'dispatch: no home folder (USERPROFILE / HOME) to keep the setting in.' }
      if (here.isManager) await openPane($)

      return {
        text: [
          `Manager folder: ${folder}`,
          written.length > 0 ? `Created:\n${written.map(path => `- ${path}`).join('\n')}` : 'Its files were already there; nothing was overwritten.',
          here.isManager ? 'This session is the manager.' : `Start Claude in ${folder} to work as the manager.`,
        ].join('\n'),
      }
    }
    if (here.folder === undefined) await settle($, false)
    if (here.folder === undefined) {
      await openPane($)

      return { text: 'No manager folder yet: choose one in the DISPATCH pane.' }
    }
    const show = /^show\s+(.+)$/i.exec(args)
    if (show !== null) here.chosen = (show[1] ?? '').trim()
    here.board = await readBoard($, here.folder, here.chosen)
    $.ui.invalidate('ui.render')
    if (!here.isManager) return { text: `Manager folder: ${here.folder}\n${listText(here.board)}\nStart Claude there to work as the manager.` }
    await $.ui.open({ id: PANE, title: TITLE, columns: WIDTH }).catch(() => undefined)

    return { text: show !== null ? `The pane shows ${here.board.chosen ?? show[1] ?? ''}.` : listText(here.board) }
  })

  // Closed by the person while nothing is assigned: it opens by itself no more (/dispatch opens it).
  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person' && here.folder === undefined) await $.store.set(DISMISSED, true).catch(() => undefined)
    // Closed while moving an assigned manager: the folder stays, and the pane shows the tasks again.
    if (e.id === PANE && here.folder !== undefined) here.isChoosing = false

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const room = Math.max(24, (e.props as { bodyColumns?: number }).bodyColumns ?? WIDTH)
    /** A colored chip: dark ink on the color, a space each side. */
    const chip = (text: string, color: string) => (
      <Text backgroundColor={color} color={INK} weight="bold">
        {` ${text} `}
      </Text>
    )
    /**
     * A key, as the dashboard draws its HAND-OFF tab: a dim round frame, the
     * label bold in its tint on a fill of its own. The whole label is the press.
     */
    const keyButton = (key: string, name: string, label: string, tint: string, press: () => void) => (
      <Box flexDirection="column">
        <Text dimColor>{`╭${'─'.repeat(label.length)}╮`}</Text>
        <Box flexDirection="row">
          <Text dimColor>│</Text>
          <Button key={key} plain label={name} onPress={press}>
            <Text color={tint} backgroundColor={KEY_FILL} weight="bold">
              {label}
            </Text>
          </Button>
          <Text dimColor>│</Text>
        </Box>
        <Text dimColor>{`╰${'─'.repeat(label.length)}╯`}</Text>
      </Box>
    )
    /** A label chip and its text, the text wrapping under itself. */
    const line = (label: string, text: string, color: string, ink?: string) => (
      <Box flexDirection="row" marginTop={1}>
        <Box width={LABEL_CELLS} flexShrink={0}>
          {label === '' ? <Text> </Text> : chip(label, color)}
        </Box>
        <Box flexGrow={1} flexShrink={1} paddingLeft={1}>
          <Text color={ink} wrap="wrap">
            {text}
          </Text>
        </Box>
      </Box>
    )

    /** The work: tiles, the strip, the tasks, the one chosen. */
    const workView = (width = room) => {
      const { chosen, detail } = here.board
      const tasks = [...here.board.tasks].sort((a, b) => rankOf(a) - rankOf(b))
      const count = (kind: Look['kind']): number => tasks.filter(one => lookOf(one).kind === kind).length
      const tiles = [
        { n: count('needs'), word: 'need you', color: AMBER },
        { n: count('running') + count('blocked'), word: 'working', color: GREEN },
        { n: count('done'), word: 'done', color: MUTED },
      ]
      const tileCells = Math.floor((width - 2) / 3)
      // One cell of the strip per share of the tasks, in their order.
      const stripCells = width
      const strip = tasks.length === 0 ? [] : tasks.map(one => ({ color: lookOf(one).color, cells: 0 }))
      strip.forEach((piece, at) => {
        piece.cells = Math.floor(((at + 1) * stripCells) / tasks.length) - Math.floor((at * stripCells) / tasks.length)
      })
      const badgeCells = 13
      const idCells = Math.max(8, width - badgeCells - 3)
      const task = tasks.find(one => one.id === chosen)
      const chosenLook = task === undefined ? undefined : lookOf(task)

      return (
        <Box flexDirection="column">
          <Box flexDirection="row" columnGap={1}>
            {tiles.map(tile => (
              <Box key={`tile-${tile.word}`} borderStyle="round" borderColor={tile.n > 0 ? tile.color : TRACK} width={tileCells} flexDirection="column" alignItems="center">
                <Text color={tile.n > 0 ? tile.color : MUTED} weight="bold">
                  {String(tile.n)}
                </Text>
                <Text color={MUTED}>{tile.word}</Text>
              </Box>
            ))}
          </Box>
          {strip.length > 0 && (
            <Text>
              {strip.map(piece => (
                <Text color={piece.color}>{'▀'.repeat(piece.cells)}</Text>
              ))}
            </Text>
          )}
          {tasks.length === 0 && (
            <Box marginTop={1}>
              <Text color={MUTED} wrap="wrap">
                No tasks yet. Press NEW TASK, or tell the manager below what you need.
              </Text>
            </Box>
          )}
          <Box flexDirection="column" marginTop={1}>
            {tasks.map(one => {
              const look = lookOf(one)
              const isChosen = one.id === chosen
              const pick = (): void => {
                here.chosen = one.id
                void refresh($).catch(() => undefined)
              }

              return (
                <Button key={`task-${one.id}`} plain onPress={pick}>
                  <Text color={isChosen ? CALM : TRACK}>{isChosen ? '▌' : '│'}</Text>
                  <Text backgroundColor={isChosen ? KEY_FILL : undefined} color={look.kind === 'done' ? MUTED : undefined} weight={isChosen ? 'bold' : undefined}>
                    {` ${fit(one.id, idCells).padEnd(idCells)} `}
                  </Text>
                  <Text backgroundColor={look.color} color={INK} weight="bold">
                    {` ${look.glyph} ${fit(look.word, badgeCells - 4).padEnd(badgeCells - 4)}`}
                  </Text>
                </Button>
              )
            })}
          </Box>
          {task !== undefined && chosenLook !== undefined && (
            <Box borderStyle="round" borderColor={chosenLook.color} flexDirection="column" paddingX={1} marginTop={1}>
              <Box flexDirection="row" justifyContent="space-between">
                <Text weight="bold">{fit(task.id, width - 16)}</Text>
                {chip(chosenLook.word, chosenLook.color)}
              </Box>
              {task.where !== '' && task.where !== '-' && (
                <Text color={MUTED} wrap="truncate-middle">
                  {task.where}
                </Text>
              )}
              {task.updated !== '' && <Text color={MUTED}>{`updated ${task.updated}`}</Text>}
              {detail === undefined && (
                <Box marginTop={1}>
                  <Text color={MUTED}>No progress.md yet.</Text>
                </Box>
              )}
              {detail !== undefined && detail.now !== '' && line('NOW', detail.now, CALM)}
              {detail !== undefined && detail.next[0] !== undefined && line('NEXT', detail.next[0], TRACK, MUTED)}
              {detail?.questions.map((question, at) => line(at === 0 ? 'ASK' : '', `${at + 1}. ${question}`, AMBER, AMBER))}
            </Box>
          )}
          {tasks.length > 1 && <Text color={MUTED}>Click a task to open it.</Text>}
        </Box>
      )
    }
    /**
     * The work under something else (the choice, "Manager assigned"): a frame
     * of its own with a TASKS chip, so it reads as its own area.
     */
    const taskArea = () => {
      const open = here.board.tasks.filter(one => !isDone(one)).length
      const waiting = here.board.tasks.filter(needsPerson).length

      return (
        <Box borderStyle="double" borderColor={CALM} flexDirection="column" paddingX={1} marginTop={1}>
          <Box flexDirection="row" justifyContent="space-between">
            {chip('TASKS', CALM)}
            <Text color={waiting > 0 ? AMBER : MUTED} weight={waiting > 0 ? 'bold' : undefined}>
              {waiting > 0 ? `${waiting} waiting for you` : `${open} open`}
            </Text>
          </Box>
          <Box marginTop={1}>{workView(room - 4)}</Box>
        </Box>
      )
    }

    // ---- not assigned yet, or choosing again --------------------------------
    if (here.isChoosing || here.folder === undefined) {
      const isNew = here.folder === undefined
      const tone = isNew ? AMBER : CALM
      const useHere = (): void => {
        if (here.isPicking || here.root === '') return
        void assign($, here.root).catch(() => undefined)
      }
      const browse = (): void => {
        if (here.isPicking) return
        here.isPicking = true
        here.note = ''
        $.ui.invalidate('ui.render')
        void (async () => {
          const folder = await pickFolder($, here.folder ?? here.root).catch(() => undefined)
          here.isPicking = false
          if (folder === undefined) here.note = 'No folder window here: run /dispatch setup <folder>.'
          if (folder !== undefined && folder !== '') await assign($, folder).catch(() => undefined)
          $.ui.invalidate('ui.render')
        })()
      }

      return (
        <Box flexDirection="column">
          <Box borderStyle="round" borderColor={tone} flexDirection="column" paddingX={1}>
            <Box flexDirection="row" justifyContent="space-between">
              {chip(isNew ? 'Not assigned' : 'Move the manager', tone)}
              <Text color={tone}>{isNew ? '◌' : '◉'}</Text>
            </Box>
            {!isNew && (
              <Box marginTop={1}>
                <Text color={MUTED} wrap="truncate-middle">
                  {`now ${here.folder ?? ''}`}
                </Text>
              </Box>
            )}
            <Box marginTop={1}>
              <Text wrap="wrap">Choose the folder that will be your manager. A Claude started there hands each task to an executor and keeps track of it.</Text>
            </Box>
            <Box marginTop={1} flexDirection="column">
              <Text color={MUTED}>{'  you ──▶ manager ──▶ executors'}</Text>
            </Box>
          </Box>
          <Box flexDirection="row" columnGap={1} marginTop={1}>
            {keyButton('use-here', 'Use this folder', USE_THIS, CALM, useHere)}
            {keyButton('browse', 'Choose a folder', here.isPicking ? CHOOSING : CHOOSE, here.isPicking ? MUTED : GREEN, browse)}
          </Box>
          {/* Under the keys, every line starts where the keys' labels do: one cell in. */}
          <Box flexDirection="column" paddingLeft={1}>
            {here.isPicking ? (
              <Text color={MUTED}>Pick one in the folder window.</Text>
            ) : (
              <Box flexDirection="row">
                <Box flexShrink={0}>
                  <Text color={MUTED}>{'This folder  '}</Text>
                </Box>
                <Box flexGrow={1} flexShrink={1}>
                  <Text wrap="wrap">{here.root || '(unknown)'}</Text>
                </Box>
              </Box>
            )}
            {here.note !== '' && (
              <Box marginTop={1}>
                <Text color={AMBER} wrap="wrap">
                  {here.note}
                </Text>
              </Box>
            )}
            <Box marginTop={1}>
              <Text color={MUTED} wrap="wrap">
                {isNew ? 'Not now? Close this pane; /dispatch brings it back.' : 'Close this pane to keep the folder as it is.'}
              </Text>
            </Box>
          </Box>
          {!isNew && taskArea()}
        </Box>
      )
    }

    // ---- assigned, but this session is not the manager ---------------------
    if (!here.isManager) {
      return (
        <Box flexDirection="column">
          <Box borderStyle="round" borderColor={GREEN} flexDirection="column" paddingX={1}>
            <Box flexDirection="row" justifyContent="space-between">
              {chip('Manager assigned', GREEN)}
              <Text color={GREEN}>◉</Text>
            </Box>
            <Box marginTop={1}>
              <Text weight="bold" wrap="truncate-middle">
                {here.folder}
              </Text>
            </Box>
            <Box marginTop={1}>
              <Text color={MUTED} wrap="wrap">
                Start Claude in that folder to talk to the manager. /dispatch setup moves it.
              </Text>
            </Box>
          </Box>
          {taskArea()}
        </Box>
      )
    }

    // The manager's own keys: a new task (the prompt is filled for the person to finish), and the setup.
    const newTask = (): void => {
      void $.prompt.fill({ text: NEW_TASK_TEXT }).catch(() => undefined)
    }
    const setup = (): void => {
      here.isChoosing = true
      $.ui.invalidate('ui.render')
    }

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" columnGap={1}>
          {keyButton('new-task', 'New task', NEW_TASK, GREEN, newTask)}
          {keyButton('setup', 'Manager folder', SETUP, CALM, setup)}
        </Box>
        <Box marginTop={1}>{workView()}</Box>
      </Box>
    )
  })
}

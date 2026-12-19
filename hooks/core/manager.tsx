import type { EngineInterface } from 'claude-code'
import type { Board } from './types'
import { isExecutorModel, keepRules, layOut } from './board'
import { envFolder, readConfig, readText, rootOf, writeConfig } from './config'
import { DEFAULT_MODEL, DISMISSED, EXECUTOR_MODELS, HANDOFF_CHOICE, MODEL_CHOICE, MODE_CHOICE, PANE, RULES_FILE, SNAKE_STEP_MS, TITLE, WIDTH, here } from './constants'
import { shell } from '../shell/state'
import { isAnyTabBusy } from '../shell/registry'
import { findHandoff } from './handoff'
import { refresh } from './refresh'
import { registerTools } from './reports'
import { executorPrompt, modelRule } from './rules'
import { isExecutorMode, keepRootRules } from './sessions'
import { join, keyOf } from './util'

/** How often the open pane reads the task files again. */
const READ_EVERY_MS = 5_000


/**
 * Opens the system's own folder window, starting at `from`, and answers the
 * folder chosen: '' where the person closed it, undefined where none could be
 * opened (no Windows, no macOS, or the window's script failed). It waits for the person, up to ten minutes.
 */
export async function pickFolder($: EngineInterface, from: string, question = 'Which folder should be your dispatch manager?'): Promise<string | undefined> {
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
          `$f.Description = '${question.replace(/'/g, "''")}'`,
          '$f.ShowNewFolderButton = $true',
          `$f.SelectedPath = '${from.replace(/'/g, "''")}'`,
          // An owner kept on top, so the window opens over the terminal.
          '$o = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }',
          "if ($f.ShowDialog($o) -eq 'OK') { Write-Output $f.SelectedPath }",
        ].join('; '),
      ]
    : ['osascript', '-e', `POSIX path of (choose folder with prompt "${question.replace(/\\/g, '\\\\').replace(/"/g, '')}")`]
  const ran = await $.process.run(argv, { timeoutMs: 600_000 }).catch(() => undefined)
  if (ran === undefined) return undefined
  // osascript ends with error -128 where the person cancels: that is a close; any other error is a failure.
  if (ran.exitCode !== 0) return !isWindows && ran.stderr.includes('(-128)') ? '' : undefined

  return ran.stdout.trim().replace(/[\\/]+$/, '')
}

/** The question the folder window asks when the task root is chosen. */
const TASK_ROOT_QUESTION = 'Where should new task folders go? (each task gets <this folder>\\<task id>)'

/** Keeps `root` as where new task folders go; the one before is kept in the list older tasks are looked for in. New tasks only: older ones keep their folders. */
export async function chooseTaskRoot($: EngineInterface, root: string): Promise<string> {
  const bare = root.trim().replace(/^"(.*)"$/, '$1').replace(/[\\/]+$/, '')
  if (!/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(bare)) return `dispatch: "${root}" is not a full path.`
  const config = await readConfig($)
  const before = config.taskRoot
  const roots = [...new Set([...(before !== undefined && keyOf(before) !== keyOf(bare) ? [before] : []), ...(config.taskRoots ?? [])])].filter(one => keyOf(one) !== keyOf(bare))
  if (!(await writeConfig($, { taskRoot: bare, taskRoots: roots.length > 0 ? roots : undefined }))) return 'dispatch: no home folder (USERPROFILE / HOME) to keep the setting in.'
  here.taskRoot = bare
  here.taskRoots = roots
  if (here.isManager && here.folder !== undefined) {
    await keepRules($, here.folder).catch(() => undefined)
    await keepRootRules($).catch(() => undefined)
  }
  $.ui.invalidate('ui.render')

  return `New task folders go to ${bare}\\<task id>. Older tasks keep their folders.`
}

/** The folder window for the task root; then `then` (the new task waits for it). */
export function browseTaskRoot($: EngineInterface, then?: () => void): void {
  if (here.isPicking) return
  here.isPicking = true
  here.note = ''
  $.ui.invalidate('ui.render')
  void (async () => {
    const picked = await pickFolder($, here.taskRoot ?? here.folder ?? here.root, TASK_ROOT_QUESTION)
    here.isPicking = false
    if (picked === undefined) here.note = 'No folder window could be opened here: use /dispatch taskroot <folder>.'
    else if (picked !== '') {
      await chooseTaskRoot($, picked)
      then?.()
    }
    $.ui.invalidate('ui.render')
  })().catch(() => {
    here.isPicking = false
    $.ui.invalidate('ui.render')
  })
}

/** Keeps `folder` as the manager, lays out its files, and settles this session. Answers what was written. */
export async function assign($: EngineInterface, folder: string): Promise<string[] | undefined> {
  if (!(await writeConfig($, { folder }))) return undefined
  const written = await layOut($, folder)
  here.isChoosing = false
  here.note = ''
  await settle($, false)
  $.ui.invalidate('ui.render')

  return written
}

export async function openPane($: EngineInterface): Promise<void> {
  await $.ui.open({ id: PANE, title: TITLE, columns: WIDTH, backgroundColor: 'transparent' }).catch(() => undefined)
}

/**
 * Reads which modules the settings switch on or off (dispatch.json "modules")
 * and each module's own settings ("settings"); where the switches changed,
 * the session's rules follow (the Manager's, or only the modules' lines) and
 * the pane is drawn again.
 */
export async function readModuleSettings($: EngineInterface): Promise<void> {
  const config = await readConfig($)
  shell.settings = config.settings ?? {}
  const modules = config.modules ?? {}
  if (JSON.stringify(modules) === JSON.stringify(shell.switches)) return
  shell.switches = modules
  if (here.isManager && here.folder !== undefined) await keepRules($, here.folder).catch(() => undefined)
  $.ui.invalidate('ui.render')
}

/** Reads the kept folder; in the manager session, defines the executor and opens the pane. */
export async function settle($: EngineInterface, isOpening: boolean): Promise<void> {
  const config = await readConfig($)
  here.folder = config.folder
  here.taskRoot = config.taskRoot
  here.taskRoots = config.taskRoots ?? []
  shell.switches = config.modules ?? {}
  shell.settings = config.settings ?? {}
  here.root = await rootOf($)
  here.isPinned = (await envFolder($)) !== undefined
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
  // The executors' model, which the rules name too.
  const model = await $.store.get(MODEL_CHOICE).catch(() => undefined)
  here.model = isExecutorModel(model) ? model : DEFAULT_MODEL
  // How executors run: sessions of their own unless the person chose subagents.
  const mode = await $.store.get(MODE_CHOICE).catch(() => undefined)
  here.mode = isExecutorMode(mode) ? mode : 'session'
  // The rules file follows this version of the mod; CLAUDE.md imports it.
  await keepRules($, here.folder).catch(() => undefined)
  // Any session can show the work; only the manager's defines the executor and opens the pane by itself.
  await refresh($)
  if (!here.isWatching) {
    here.isWatching = true
    try {
      $.clock.every(READ_EVERY_MS, () => void refresh($).catch(() => undefined))
      // A tab's busy snake moves one step: drawn again only while some tab's work runs.
      $.clock.every(SNAKE_STEP_MS, () => {
        if (here.isManager && isAnyTabBusy()) $.ui.invalidate('ui.render')
      })
    } catch {
      // no clock: the pane reads the files when /dispatch is run
    }
  }
  if (!here.isManager) return
  const choice = await $.store.get(HANDOFF_CHOICE).catch(() => undefined)
  here.handoffChoice = choice === 'on' || choice === 'off' ? choice : undefined
  // The hand-off mod may register /handoff after this mod first looked: look now, and once more a moment later.
  await findHandoff($).catch(() => undefined)
  try {
    $.clock.after(1000, () => void findHandoff($).catch(() => undefined))
  } catch {
    // no clock: the pane looks again at its next read
  }
  await registerExecutor($, here.folder).catch(() => undefined)
  if (here.mode === 'session') await registerTools($).catch(() => undefined)
  if (isOpening) void openPane($)
}

/**
 * Defines dispatch:executor, on the chosen model. The engine takes a type
 * from the next turn on, and a second register replaces the first: so a
 * changed model holds for executors started after it, not for running ones.
 */
async function registerExecutor($: EngineInterface, folder: string): Promise<void> {
  await $.agent.register({
    name: 'executor',
    description: `Works one task from the dispatch manager folder (${join(folder, 'tasks', '<id>')}) to the end and reports DONE, NEEDS_INPUT or BLOCKED. Give it the task folder's full path.`,
    prompt: executorPrompt(folder),
    model: here.model,
  })
}

const MODEL_USAGE = `/dispatch model ${EXECUTOR_MODELS.join('|')} changes it (default ${DEFAULT_MODEL}).`

/**
 * `/dispatch model [name]`: says the executors' model, or keeps a new one,
 * registers dispatch:executor on it again and rewrites the manager's rules.
 * The manager reads the change at once (the reply's context); the rules file
 * at its next start.
 */
export async function chooseModel($: EngineInterface, word: string): Promise<{ text: string; context?: string[] }> {
  if (word === '') return { text: `Executors run on ${here.model}. ${MODEL_USAGE}` }
  if (!isExecutorModel(word)) return { text: `dispatch: no model "${word}". ${MODEL_USAGE}` }
  here.model = word
  await $.store.set(MODEL_CHOICE, word).catch(() => undefined)
  if (here.isManager && here.folder !== undefined) {
    await registerExecutor($, here.folder).catch(() => undefined)
    await keepRules($, here.folder).catch(() => undefined)
  }

  return {
    text: `Executors run on ${word} from now on: the ones started after this. Running executors keep the model they started on.`,
    context: [`The dispatch model setting is now ${word}. When you start an executor: ${modelRule(word)}`],
  }
}

/**
 * `/dispatch executors [session|subagent]`: says how executors run, or keeps
 * a new way and rewrites the manager's rules (the manager reads the change at
 * once; running executors keep running as they are).
 */
export async function chooseMode($: EngineInterface, word: string): Promise<{ text: string; context?: string[] }> {
  const usage = '/dispatch executors session|subagent changes it (default session).'
  if (word === '') return { text: `Executors run as ${here.mode === 'session' ? 'Claude sessions of their own' : 'subagents of the manager'}. ${usage}` }
  if (!isExecutorMode(word)) return { text: `dispatch: no way "${word}". ${usage}` }
  here.mode = word
  await $.store.set(MODE_CHOICE, word).catch(() => undefined)
  if (here.isManager && here.folder !== undefined) {
    await keepRules($, here.folder).catch(() => undefined)
    if (word === 'session') await registerTools($).catch(() => undefined)
  }
  const rules = here.folder === undefined ? '' : (await readText($, join(here.folder, ...RULES_FILE))) ?? ''

  return {
    text: `Executors started from now on run as ${word === 'session' ? 'Claude sessions of their own' : 'subagents of the manager'}.`,
    context: [`The dispatch executor setting is now ${word}. The manager's rules changed with it; as they read now:\n\n${rules}`],
  }
}

export function listText(board: Board): string {
  if (board.tasks.length === 0) return 'No tasks yet.'

  return board.tasks.map(task => `- ${task.id}: ${task.status}${task.waiting !== '' && task.waiting !== '-' ? ` (waiting on ${task.waiting})` : ''}`).join('\n')
}

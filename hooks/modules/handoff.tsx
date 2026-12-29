import type { EngineInterface, RenderChildren, RenderElement, RenderInput } from 'claude-code'
import type { ExecutorMode } from '../core/types'
import type { CardDrawContext, CardKey, CardTab, ModuleTool, ModuleContract, ReportStatus, ToolCallAbout, TopKey } from '../shell/registry'
import { AMBER, CALM, GREEN, MUTED, TOOL_PREFIX, TRACK, here } from '../core/constants'
import { HANDOFF_CHOICE, HANDOFF_GLYPH, HANDOFF_KEY, HANDOFF_NO, HANDOFF_YES, RESTORE_KEY, SNAPSHOTS, SNAPSHOT_GLYPH, SNAPSHOT_KEY, handoffText } from './handoff/constants'
import { HANDOFF_ID, HANDOFF_SETUP_PANE, autoNoteFor, changeHandoffSettings, handoffCommand, chooseHandoff, selfAutoNote, setupClosed, forgetTaskHandoffPlace, handoffPlaceOf, handoffState, isHandoffOn, isHandoffSetFor, keepTaskHandoffPlace, pressHandoff, refreshHandoff, settingsPartsOf } from './handoff/logic'
import { openPane } from '../core/manager'
import { chooseSnapshot, openRestoreList, packSnapshot, restoreCommand, snapshotCommand, snapshotText } from './handoff/snapshots'
import { dirOf } from '../core/board'
import { taskFolderOf } from '../core/sessions'
import { folderNameOf, join } from '../core/util'
import { BASE, PANEL_MUTED, mix } from '../manager/cardrow'
import { designKitOf } from '../shell/kit'
import { labelColumnOf } from '../core/draw'

// ---- the Hand-off module (no tab of its own) -----------------------------------------
//
// What it adds to the Manager's view: the one-time question "Use hand-off
// from DISPATCH?" (while the hand-off mod is there and not asked yet), » on
// each card row, and the HAND-OFF tab of an open card (the task's hand-off
// settings, each with ✎, and the HAND-OFF action row). Its logic is in
// hooks/modules/handoff/logic.tsx, snapshot and restore in snapshots.tsx
// there, its constants in constants.tsx there. Off (dispatch.json "modules": { "handoff": false }),
// none of it is drawn, the rules carry no "## Hand off", no executor is told
// to hand off at its auto fill, and no places entry is made at a start.

/** Its key on a card row, after ✉ and before ✓ ↑: a slot of 3 cells on every card while hand-off is on (live while locked: drawn dim). */
const HANDOFF_CARD_KEYS: readonly CardKey[] = [{ id: 'handoff', order: 20, cells: () => (isHandoffOn() ? 3 : 0), whenLocked: 'live' }]

/** Its tab in an open card's panel, after TASK: while hand-off is on and the task has a place for its notes. */
const HANDOFF_CARD_TABS: readonly CardTab[] = [
  { id: 'handoff', title: 'HAND-OFF', order: 10, name: id => `Show the hand-off settings of ${id}`, isShown: card => isHandoffOn() && handoffPlaceOf(card.id).folder !== undefined },
]

/**
 * » on a card row. Pressable where the task has an executor (one recorded in
 * its brief, or one live), done tasks too: it puts "Hand off <id>" in the
 * prompt for the person to send (or opens hand-off's setup first). No
 * executor, or the card locked: dim in its cell, no press.
 */
export function drawHandoffKey($: EngineInterface, e: RenderInput<'Pane'>, card: CardDrawContext): RenderElement | undefined {
  if (!isHandoffOn()) return undefined
  const { Text, Button } = $.ui.resolve(e)
  if (!card.hasExecutor || card.isLocked) return <Text color={TRACK}>{` ${HANDOFF_GLYPH} `}</Text>

  return (
    <Button key={`handoff-${card.id}`} plain label={handoffText(card.id)} onPress={() => void pressHandoff($, card.id).catch(() => undefined)}>
      <Text color={CALM} weight="bold">{` ${HANDOFF_GLYPH} `}</Text>
    </Button>
  )
}

/**
 * The open card's HAND-OFF tab: the task's hand-off settings (notes, steps,
 * commits, auto), each row with ✎ (hand-off's setup), or one row "settings
 * not set up yet" with its ✎; then the HAND-OFF action row (what » does; its
 * strip the folder the note is written to).
 */
export function drawHandoffTab($: EngineInterface, e: RenderInput<'Pane'>, card: CardDrawContext): RenderChildren[] {
  const { actionRowOf, panelLine } = designKitOf($.ui.resolve(e))
  const place = handoffPlaceOf(card.id)
  const target = place.folder ?? ''
  // A task folder's entry made by the mod at the start counts as not set up yet: the person sets each task's own.
  const parts = isHandoffSetFor(handoffState.places, place) ? settingsPartsOf(handoffState.places, target) : undefined
  const edit = (row: string) => ({ key: row === 'notes' ? `handoff-setup-${card.id}` : `handoff-setup-${card.id}-${row}`, label: `${parts === undefined ? 'Set up' : 'Change'} hand-off settings for ${target}`, press: () => void changeHandoffSettings($, card.id, target).catch(() => undefined) })
  // 0.1.56: one label column for these rows (the widest label), the values beside it.
  const labels = labelColumnOf(parts === undefined ? ['settings'] : ['notes', 'steps', 'commits', 'auto'], card.cells - 4, 9, 1)
  const settingsRows =
    parts === undefined
      ? [panelLine('settings', 'not set up yet', card.cells, edit('notes'), AMBER, true, labels)]
      : [
          panelLine('notes', parts.folder, card.cells, edit('notes'), PANEL_MUTED, true, labels),
          panelLine('steps', parts.steps, card.cells, edit('steps'), PANEL_MUTED, true, labels),
          panelLine('commits', parts.commits, card.cells, edit('commits'), PANEL_MUTED, true, labels),
          panelLine('auto', parts.auto === undefined ? 'off' : `${parts.auto}%`, card.cells, edit('auto'), PANEL_MUTED, true, labels),
        ]
  const press = card.hasExecutor && !card.isLocked ? () => void pressHandoff($, card.id).catch(() => undefined) : undefined
  const play = actionRowOf({
    key: `handoff-key-${card.id}`,
    name: handoffText(card.id),
    label: HANDOFF_KEY.trim(),
    tint: CALM,
    glyph: HANDOFF_GLYPH,
    path: parts === undefined ? 'notes folder not set up yet' : parts.folder,
    cells: card.cells - 4,
    chipCells: card.actionChipCells,
    ground: mix(CALM, BASE, 0.82),
    dimGround: mix(TRACK, BASE, 0.6),
    ink: PANEL_MUTED,
    ...(press === undefined ? {} : { press }),
  })

  return [...settingsRows, play]
}

/** Above the Manager's FOLDER panel, once: the hand-off mod is there and the person has not answered yet. */
export function drawHandoffNotice($: EngineInterface, e: RenderInput<'Pane'>): RenderElement | undefined {
  if (!isHandoffAsking()) return undefined
  const ui = $.ui.resolve(e)
  const { Box, Text } = ui
  const { chip, keyButton } = designKitOf(ui)

  return (
    <Box key="handoff-notice" flexDirection="column" marginBottom={1}>
      <Box borderStyle="round" borderColor={CALM} flexDirection="column" paddingX={1}>
        <Box flexDirection="row" justifyContent="space-between">
          {chip('Hand-off found', CALM)}
          <Text>{HANDOFF_GLYPH}</Text>
        </Box>
        <Box marginTop={1}>
          <Text wrap="wrap">{`The hand-off mod is installed. Use it from DISPATCH? A ${HANDOFF_GLYPH} key on each task card asks its executor to write a hand-off note; the next executor goes on from it.`}</Text>
        </Box>
      </Box>
      <Box flexDirection="row" columnGap={1}>
        {keyButton('handoff-yes', 'Use hand-off', HANDOFF_YES, GREEN, () => void chooseHandoff($, 'on'))}
        {keyButton('handoff-no', 'Not now', HANDOFF_NO, MUTED, () => void chooseHandoff($, 'off'))}
      </Box>
      <Box paddingLeft={1}>
        <Text color={MUTED}>Change later: /dispatch handoff on|off</Text>
      </Box>
    </Box>
  )
}

/** The question shows: the hand-off mod is there, the person has not answered, in the manager session (the module is on: the shell asks only the modules on). */
const isHandoffAsking = (): boolean => handoffState.hasHandoff && handoffState.choice === undefined

/** The manager's "## Hand off" section (after Commit, push, as every module's): how "Hand off <id>" is relayed. */
export function handoffRuleSections(folder: string, mode: ExecutorMode): string[] {
  const isSession = mode === 'session'
  const send = isSession ? `${TOOL_PREFIX}send_executor (task "<id>")` : 'SendMessage'

  return [
    '## Hand off',
    isSession
      ? `The person sends "Hand off <id>" (the ${HANDOFF_GLYPH} key on a task's card fills it in). Send it to that task's executor with ${send}. It writes a hand-off note as the hand-off mod would for the task's repo and returns STATUS: HANDED_OFF with the note's full path; its session then clears its conversation and goes on from the note by itself (the dispatch mod does it), and the brief's Session line gets the new conversation. Start nothing; tell the person in one line. An executor's own auto hand-off (the hand-off mod, at the repo's auto fill) works the same way in its session.`
      : `The person sends "Hand off <id>" (the ${HANDOFF_GLYPH} key on a task's card fills it in). Send it to that task's executor with SendMessage (if it is gone: resume it by its recorded id; if that fails, there is nothing to hand off: say so). It writes a hand-off note as the hand-off mod would for the task's repo (in the notes folder of the repo's hand-off settings; without a repo or settings, in ${join(folder, 'tasks', '<id>', 'hand-off')}) and returns STATUS: HANDED_OFF with the note's full path. Then start a new executor on the same folder (its prompt: the folder's full path and "continue from the hand-off note <that path>"), record its id as in step 5, keep the row's status, and tell the person in one line. Where the task waits for the person's answer, start the new executor when the answer comes, with the answer. An executor may also return HANDED_OFF unasked (auto hand-off: its context reached the fill set in the repo's hand-off settings): go on the same way, from "Then start a new executor".`,
    '',
    // Snapshot and restore (session mode): they stand on the hand-off note.
    ...(isSession
      ? [
          '## Snapshot, restore',
          `- The person sends "Snapshot <id>" (the SNAPSHOT key in a task's open card fills it in). Where the task has an executor session, send it "Hand off <id> for a snapshot" with ${send} and wait for its STATUS: HANDED_OFF with the note's full path; then call ${TOOL_PREFIX}snapshot_task (task "<id>", note "<that path>"), then ${TOOL_PREFIX}stop_executor (task "<id>"), so the repo stays as the snapshot has it. No executor session: call ${TOOL_PREFIX}snapshot_task with the task alone (the newest note in its hand-off folder). Tell the person the snapshot's path in one line, or exactly what it refused (a secret is named by file and line, never shown). The task stays in tasks.md.`,
          `- A message "[<id>] Restored from the snapshot <path>: start its executor and continue from the hand-off note <note>" (the mod wrote the task folder and its row): start its executor with ${TOOL_PREFIX}start_executor, the message "[#<n>] Continue from the hand-off note <note>".`,
          '- A restore the mod stopped (the id is there already, the repo is gone, or its branch or HEAD moved): tell the person what it said, and wait for their choice.',
          '',
        ]
      : []),
  ]
}

/** The executor's section (after Commit, push): how to hand off, and auto hand-off. */
export function handoffExecutorSections(folder: string): string[] {
  return [
    '## When the manager asks you to hand off (“Hand off <id>”)',
    '1. Stop the task work where it stands, and update progress.md.',
    "2. Read the hand-off settings of the task's repo (the first path on the brief's \"Repo / worktree:\" line) in ~/.claude/hand-off-places.json: the entry whose key is that path, matched ignoring case, slash direction (\\ or /) and a trailing slash (keys are usually kept in lower case with backslashes). An entry is the notes folder alone (a string), or { folder, exchanges, commits, pending, files, sdd, sddFolder }. What is missing takes the hand-off mod's defaults: exchanges 10, commits 5, pending, files and sdd true, sddFolder docs/sdd. No repo, or no entry: the folder is " + join(folder, 'tasks', '<id>', 'hand-off') + ' with the defaults.',
    "3. Write the note as the hand-off mod does, to <folder>\\<yyyy-MM-dd>-<HHmm>-<title as a slug>.md. Its first line is \"TASK: <one sentence: what the task is>\", then \"# Hand-off: <title>\", a list (Written: date and time, from how many of the last exchanges; Project folder: the repo; Task folder; Git branch), then ## Where the work stands, ## Next step, ## What the person wants, ## Watch out. With commits above 0: ## Last <commits> commits (the repo's git log) and, with pending, ## Not committed yet. With files: ## Files changed in these exchanges. With sdd: name (do not copy) the SDD files under sddFolder that you read or changed. The exchanges are your own last steps on this task: the last <exchanges> (0: all of them, -1: none).",
    '4. Return STATUS: HANDED_OFF with the note\'s full path, and do nothing more: the next executor goes on from the note.',
    'Auto hand-off: a note after a tool result that starts with "[dispatch] Your context is" (your context reached the auto fill set in the task\'s hand-off settings) asks the same. Bring the step in hand to a safe stop, then do steps 1 to 4. Without that note or the manager\'s request, never hand off by yourself.',
    '',
  ]
}

/** The lines an executor running as a session of its own adds: its hand-off settings, and the clear after a hand-off. */
export function handoffExecutorSessionLines(): string[] {
  return [
    '- Where your session runs in the task folder (under the task root), the task\'s repos are added to it (--add-dir): work there. Your hand-off settings are the task folder\'s entry in hand-off-places.json (dispatch makes it from the repo\'s), notes in the task folder\'s hand-off folder.',
    '- A hand-off ("Hand off <id>", or your context reaching the auto fill): write the note as above and return STATUS: HANDED_OFF with its path; the dispatch mod then clears this conversation and you go on from the note in the fresh one. Where the hand-off mod clears it by itself, go on from its note the same way.',
  ]
}

/** The snapshot tool the manager calls (session mode), the module's own. */
const HANDOFF_TOOLS: ModuleTool[] = [
  {
    name: 'snapshot_task',
    description:
      'Packs a task into one snapshot file under <task root>\\_snapshots: brief.md (with an exact Repo / worktree line), progress.md, the hand-off note, repo, branch, HEAD, its tasks.md row and open questions. Refuses where anything looks like a secret, and says what and where.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'The task id.' },
        note: { type: 'string', description: "The hand-off note's full path (from the executor's HANDED_OFF report). Left out: the newest note in the task folder's hand-off folder." },
        repo: { type: 'string', description: 'The repo\'s full path, only where the brief\'s "Repo / worktree:" line is not one exact path (the tool says so).' },
        noRepo: { type: 'boolean', description: 'True for a task with no repo of its own (a brief whose Repo line says none counts as that already).' },
      },
      required: ['task'],
    },
  },
]

/** SNAPSHOT, the open card's first action row (a session-mode manager): "Snapshot <id>" in the prompt. */
export function drawSnapshotAction($: EngineInterface, e: RenderInput<'Pane'>, card: CardDrawContext): RenderChildren[] {
  if (!here.isManager || here.mode !== 'session') return []
  const { actionRowOf } = designKitOf($.ui.resolve(e))
  const press = card.isLocked ? undefined : () => void $.prompt.fill({ text: snapshotText(card.id) }).catch(() => undefined)

  return [
    actionRowOf({
      key: `snapshot-${card.id}`,
      name: snapshotText(card.id),
      label: SNAPSHOT_KEY.trim(),
      tint: CALM,
      glyph: SNAPSHOT_GLYPH,
      path: here.taskRoot === undefined ? 'no task folder root yet' : join(here.taskRoot, SNAPSHOTS),
      cells: card.cells - 4,
      chipCells: card.actionChipCells,
      ground: mix(CALM, BASE, 0.82),
      dimGround: mix(TRACK, BASE, 0.6),
      ink: PANEL_MUTED,
      ...(press === undefined ? {} : { press }),
    }),
  ]
}

/** ≡ RESTORE beside NEW TASK (a session-mode manager): opens the snapshot list, or closes it. */
export function handoffTopKeys($: EngineInterface): TopKey[] {
  if (here.mode !== 'session') return []

  return [
    {
      key: 'restore',
      name: 'Restore a snapshot',
      text: RESTORE_KEY,
      tint: CALM,
      press: () => {
        if (handoffState.isRestoreOpen) {
          handoffState.isRestoreOpen = false
          $.ui.invalidate('ui.render')

          return
        }
        void openRestoreList($).catch(() => undefined)
      },
    },
  ]
}

/** ≡ RESTORE pressed: the snapshots under the task root, newest first; one pressed is restored. */
export function drawRestoreList($: EngineInterface, e: RenderInput<'Pane'>): RenderElement | undefined {
  if (here.mode !== 'session' || !handoffState.isRestoreOpen || handoffState.restoreList.length === 0) return undefined
  const { Box, Button, Text } = $.ui.resolve(e)

  return (
    <Box key="restore-list" flexDirection="column" borderStyle="round" borderColor={CALM} paddingX={1}>
      <Text color={CALM} weight="bold">
        RESTORE A SNAPSHOT
      </Text>
      {handoffState.restoreList.map(path => (
        <Button key={`restore-${folderNameOf(path)}`} plain label={`Restore ${path}`} onPress={() => void chooseSnapshot($, path).catch(() => undefined)}>
          <Text color={GREEN} wrap="truncate-middle">{`▸ ${folderNameOf(path)}`}</Text>
        </Button>
      ))}
    </Box>
  )
}

/** The module's words after /dispatch (its `commands`): handoff on|off, snapshot …, restore …. The shell asks only while the module is on. */
export async function handoffModuleCommand($: EngineInterface, word: string, rest: string): Promise<string | undefined> {
  if (word === 'handoff') return handoffCommand($, rest.trim().toLowerCase())
  if (word === 'snapshot') return snapshotCommand($, rest)
  if (word === 'restore') return restoreCommand($, rest, () => openPane($))

  return undefined
}

/** The words after /dispatch the module answers. */
const HANDOFF_COMMANDS = [
  { word: 'handoff', usage: '/dispatch handoff on|off', help: 'handoff on|off the » key' },
  { word: 'snapshot', usage: '/dispatch snapshot <task id | task folder> [hand-off note] [--repo <full path> | --no-repo]' },
  { word: 'restore', usage: '/dispatch restore [<snapshot file> [anyway]]' },
]

/** The module's look on the pane's tick and at /dispatch (the shell's refreshModule). */
export async function refreshHandoffModule($: EngineInterface): Promise<void> {
  await refreshHandoff($)
}

/** An executor's session starts in a task folder: the folder's places entry, where it has none (the shell's moduleTaskStarted). */
export async function handoffTaskStarted($: EngineInterface, dir: string, repo: string | undefined): Promise<void> {
  await keepTaskHandoffPlace($, dir, repo)
}

/** A task folder leaves (DELETE, ARCHIVE): the places entry the mod made for it goes (the shell's moduleTaskGone). */
export async function handoffTaskGone($: EngineInterface, dir: string): Promise<void> {
  await forgetTaskHandoffPlace($, dir)
}

/** snapshot_task (the manager's call): the task packed, its note the one named, else the newest in its hand-off folder. */
export async function handoffTool($: EngineInterface, name: string, call: Record<string, unknown>): Promise<string | undefined> {
  if (name !== 'snapshot_task') return undefined
  const asked = typeof call.task === 'string' ? call.task.trim() : ''
  const id = here.board.tasks.find(task => task.id.toLowerCase() === asked.toLowerCase())?.id ?? asked
  if (id === '' || !/^[\w.-]+$/.test(id)) return 'Name the task by its id.'
  const word = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
  const note = word(call.note)
  const repo = word(call.repo)

  return (await packSnapshot($, dirOf(id), { id, ...(note === undefined ? {} : { note }), ...(repo === undefined ? {} : { repo }), ...(call.noRepo === true ? { isNoRepo: true } : {}) })).text
}

/** After a tool call's result: the auto hand-off note, where the executor's context reached its task's auto fill (once per crossing). */
export async function handoffToolNote($: EngineInterface, about: ToolCallAbout): Promise<string | undefined> {
  return about.agentId !== undefined ? autoNoteFor($, about.agentId) : selfAutoNote($, about.task)
}

/** The note path a HANDED_OFF report names. */
export function handedOffNoteOf(answer: string): string | undefined {
  if (!/^\s*STATUS:\s*HANDED_OFF\b/m.test(answer)) return undefined

  return /([A-Za-z]:[\\/][^\s`"'<>|]*?\.md|\/[^\s`"'<>|]*?\.md)/.exec(answer)?.[1]
}

/** An executor session's own report: after HANDED_OFF it clears its conversation and goes on from the note, as the manager does. */
export async function handoffOwnReport($: EngineInterface, task: string, answer: string): Promise<void> {
  const note = handedOffNoteOf(answer)
  if (note === undefined) return
  $.clock.after(500, () => {
    void (async () => {
      await $.command.run({ command: 'clear' })
      await $.prompt.submit({ text: `Continue task ${task} from the hand-off note ${note} (task folder ${taskFolderOf(task)}): read it, brief.md and progress.md, and go on with the work.` })
    })().catch(() => undefined)
  })
}

/** Hand-off's setup popup closed: saved (its file is written before it closes) or cancelled; the module looks once now. */
export async function handoffPaneClosed($: EngineInterface, pane: string): Promise<void> {
  if (pane === HANDOFF_SETUP_PANE) await setupClosed($)
}

/** HANDED_OFF: an executor's report after a hand-off; given whole while nothing else is held, and the session restarts from its note. */
const HANDOFF_STATUSES: readonly ReportStatus[] = [
  { word: 'HANDED_OFF', when: 'after a hand-off', details: 'a HANDED_OFF report names its note instead, and needs no Details line', managerNote: 'see Hand off', isQuiet: true, restarts: true },
]

export function handoffModule(): ModuleContract {
  // On by default; no tab of its own. It needs the Manager: its key and tab are on the Manager's cards, its rules in the Manager's.
  return {
    id: HANDOFF_ID,
    icon: HANDOFF_GLYPH,
    title: 'hand-off',
    label: 'Hand-off',
    order: 5,
    isDefaultOn: true,
    hasTab: false,
    requires: ['manager'],
    hooks: ['refresh', 'notices', 'cardKey', 'cardTab', 'cardActions', 'topKeys', 'topLists', 'command', 'taskStarted', 'taskGone', 'tool', 'toolNote', 'ownReport', 'paneClosed'],
    ruleSections: handoffRuleSections,
    executorRuleSections: handoffExecutorSections,
    executorSessionLines: handoffExecutorSessionLines,
    tools: HANDOFF_TOOLS,
    cardKeys: HANDOFF_CARD_KEYS,
    cardTabs: HANDOFF_CARD_TABS,
    commands: HANDOFF_COMMANDS,
    state: [HANDOFF_CHOICE],
    cardActionLabels: [SNAPSHOT_KEY],
    reportStatuses: HANDOFF_STATUSES,
    executorStartReads: ["the hand-off note the manager names (else the newest note in the task's hand-off folder, if there is one)"],
    taskFolderHolds: ['hand-off notes'],
    taskFirstReads: ['the newest note in hand-off\\ if there is one'],
    executorOwns: ['hand-off'],
    restartAdvice: 'have it hand off, stop it, and start a new executor from the note',
    taskGoneClears: ['the hand-off entry the mod made for its folder'],
    taskGoneKeeps: ['the snapshots'],
    words: ['hand-off', 'hand off', 'handoff', 'handed_off', 'snapshot', '≡ restore'],
  }
}

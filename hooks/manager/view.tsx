import type { EngineInterface, RenderChildren, RenderElement, RenderInput } from 'claude-code'
import type { Look, Note } from '../core/types'
import { commitText, isDone, isGitReady, lookOf, needsPerson, pushText, rankOf, readBoard, taskPrefix } from '../core/board'
import { AMBER, DELIVERED, DISMISSED, GREEN, HELD, UNTOLD, MAIL_GLYPH, MODEL_CHOICE, MODE_CHOICE, MUTED, PIN_GLYPH, PROXY_KEPT, REF_AGENTS, REF_COUNTER, REF_SENT, REPO_MD_CHOICE, RETRY_MS, here } from '../core/constants'
import { archiveRefusalOf, archiveTask, deleteRefusalOf, deleteTask } from '../core/delete'
import { keyRowsOf } from '../core/draw'
import { readGit } from '../core/git'
import { assign, browseTaskRoot, chooseModel, pickFolder, readModuleSettings } from '../core/manager'
import { writeConfig } from '../core/config'
import { shell } from '../shell/state'
import { EXECUTOR_MODELS } from '../core/constants'
import { edgeColourOf } from '../core/marks'
import { commitByPlan, pushByPlan } from '../core/plans'
import { PROXY_STOPS, PROXY_SWITCHES, boardReposOf, changeDraft, chooseStop, closeProxyPanel, flipProxy, isCompanyByDefault, isCompanyIn, isCompanyMachine, isSwitchOn, markCompany, openProxyPanel, proxyCovers, keptTextOf, proxyDraft, proxyKept, proxyNow, proxyRecent, proxyStop, proxyStopKeyOf, proxySwitchKeyOf, scopeTextOf, stopProxy, switchesTextOf } from '../core/proxy'
import type { ProxySwitch } from '../core/proxy'
import { labelColumnOf, shortPathOf } from '../core/draw'
import { keyOf as pathKeyOf } from '../core/util'
import { INK as INK_ON_KEY } from '../core/constants'
import { refresh } from '../core/refresh'
import { openMap } from './map'
import { drawMapBlock } from './mapblock'
import { drawSettingsHeading } from './settings'
import { ROLES_KEPT, rolesFreedNow, rolesPathNow } from '../core/roles'
import { errorTextOf } from '../core/refs'
import { heldCountOf, isHeldWarnedOf, releaseHeld, sessionStateOf } from '../core/reports'
import { cellsOf, fit, fitCells } from '../core/util'
import { PENDING } from '../core/constants'
import { askTab, isWaiting, isWarning } from '../core/pending'

/** The stop row's cells not chosen: a dim ground. */
const STOP_DIM = '#2a2e38'
import { BOARD, CHALK, CHALK_DIM, CHALK_STICK, ERASER, MAIL_KEY_GLYPH, NOTE_PIN_GLYPH, PIN_RED, SMUDGE, WOOD_DARK, WOOD_LIGHT } from '../core/constants'
import { boxCellsOf, chipCellsOf, chipGroundOf, chipTextOf, ageOf, barColourOf, BASE, faintOf, PANEL_MUTED, gaugeBoxOf, infoLookOf, mix, inkOn, isLoudKind, movedAtOf, statusOf } from './cardrow'
import type { Run } from './cardrow'
import { withoutMailOf } from '../core/board'
import { CALM, CHOOSE, CHOOSING, COMMIT_GLYPH, FRAME_CELLS, NEW_TASK, NEW_TASK_TEXT, NOTE_COMMAND, PREFIX, PROXY_KEY, PUSH_GLYPH, TRACK, USE_THIS } from '../core/constants'
import { changeNote } from './notes'
import type { PixelIcon } from '../core/draw'
import type { CardKey, ModuleContract } from '../shell/registry'
import { MANAGER_ID, allModules, moduleStatesOf, cardKeysOf, cardTabsOf, drawCardActions, drawCardKey, drawCardTab, drawModuleNotices, drawModuleTopLists, moduleCardActionLabels, moduleTopKeys, statusMarkOf } from '../shell/registry'
import { ARCHIVE_GLYPH, ARCHIVE_KEY, DELETE_GLYPH, DELETE_KEY } from '../core/constants'
import { archivePathOf, trashPathOf } from '../core/delete'
import { join } from '../core/util'
import { RED } from '../core/board'
import { GIT_MARK_MS } from '../core/constants'
import { ASK_CAP, LINE_CAP, NOW_CAP } from '../core/constants'
import { cappedOf } from '../core/util'
import type { DesignKit } from '../shell/kit'
import { MANAGER_TOOLS } from './tools'

/**
 * The Manager's view (the core's own tab, always there): the FOLDER panel
 * (manager folder, task root), NOTES, the counters and the status strip,
 * NEW TASK and the modules' top keys, the cards. Before the manager folder is chosen, or
 * in a session that is not the manager, it gives a "gate" view the shell
 * draws alone (no tab strip). It talks to the shell only through the design
 * kit and this answer; the shell never reaches into it.
 */
export type ManagerView = { gate: RenderElement } | { body: () => RenderChildren[]; settings: () => RenderChildren[] }

export function managerViewOf($: EngineInterface, e: RenderInput<'Pane'>, kit: DesignKit, room: number): ManagerView {
    const { Box, Text, Button } = $.ui.resolve(e)
    const { chip, keyButton, blockKeyOf, keyCellsOf, labelIn, keyOf, panelOf, groundPanelOf, actionRowOf, infoTableOf, panelLine, labelRowOf } = kit
    /** The work: tiles, the strip, then `between` (NEW TASK and the modules' top keys), the tasks, the one chosen. */
    const workView = (width = room, between?: ReturnType<typeof keyButton>) => {
      const { chosen, detail } = here.board
      const tasks = [...here.board.tasks].sort((a, b) => rankOf(a) - rankOf(b))
      const count = (kind: Look['kind']): number => tasks.filter(one => lookOf(one).kind === kind).length
      const tiles = [
        { n: count('needs'), word: 'need you', color: AMBER },
        { n: count('running') + count('blocked') + count('waiting'), word: 'working', color: GREEN },
        { n: count('done'), word: 'done', color: MUTED },
      ]
      // The counters end where the strip under them ends: cells that do not divide by three go to the two gaps (two over) or to the middle box (one over).
      const tileCells = Math.floor((width - 2) / 3)
      const cellsOver = Math.max(0, width - 2) % 3
      const tileGap = cellsOver === 2 ? 2 : 1
      /**
       * A card is one row (README, Design: a card row): the chip (the name on the task's colour, one width
       * for all), the gauge box (its ground is the context fill; status word and age at its left, the % at its
       * right end), then the keys: the modules' slots (the inbox among them), ✓ and ↑, and the chevron ▾ at the far right.
       * Every key is three cells, one glyph in the middle (the inbox its count), so the keys stand in fixed columns down
       * the list; a key a card has not, or cannot press now, keeps its cells (blank, or dim). No emoji on a row: one cell
       * each, as Windows Terminal draws them (README, Design: one-cell glyphs).
       */
      const keyCells = 3
      /**
       * The report inbox key before » (' ✉ n ', amber) on a card with reports held; its slot is kept blank on every
       * card of a session-mode manager, so no row shifts when ✉ comes or goes. While it shows, the card is locked:
       * » ✓ ↑ and the open card's keys are dim.
       */
      const mailCells = MANAGER_CARD_KEYS.find(one => one.id === 'mail')?.cells() ?? 0
      /** ARCHIVE and DELETE in the open card (delete was 🗑 on the row): in the manager. The row keeps only », ✓ and ↑. */
      const isDeleteKey = here.isManager
      // The action rows' chip: the longest label (the modules' action rows' and ARCHIVE and DELETE) and a cell each side; a module's other rows take the same.
      const ACTION_CHIP_CELLS = Math.max(...[...moduleCardActionLabels(), ARCHIVE_KEY, DELETE_KEY].map(text => text.trim().length)) + 2
      // The modules' card keys (the Manager's own ✉ among them), each slot kept on every card.
      const slots = cardKeysOf()
      const slotCells = slots.reduce((sum, one) => sum + one.key.cells(), 0)
      // A note about a task: 📝 at the end of its name, inside the chip.
      const hasNoteOf = (id: string): boolean => here.notes.some(note => note.task?.toLowerCase() === id.toLowerCase())
      const rowKeyCells = slotCells + 3 * keyCells
      // One chip width for every card; narrower where the pane is, so the box keeps its narrowest (word and %).
      const chipCells = Math.max(8, Math.min(chipCellsOf(tasks.map(one => ({ id: one.id, hasNote: hasNoteOf(one.id) }))), width - rowKeyCells - 15))
      const boxCells = boxCellsOf(width, chipCells, rowKeyCells)
      /** Runs drawn as one line of Text, each with its colour, ground and weight. */
      const runsText = (runs: readonly Run[], key: string) => (
        <Text key={key}>
          {runs.map((run, at) => (
            <Text key={`${key}-${at}`} {...(run.color === undefined ? {} : { color: run.color })} {...(run.ground === undefined ? {} : { backgroundColor: run.ground })} {...(run.isBold === true ? { weight: 'bold' as const } : {})}>
              {run.text}
            </Text>
          ))}
        </Text>
      )
      /**
       * The gauge box of a card. The status column: reports not given to the manager yet first (n unsent, amber); then a loud
       * word (needs you, failed, stopped?, idle?, stuck?); else the outcome of the last ✓ / ↑ press a while (✓ pushed green,
       * ✗ commit red); else the quiet word, grey. The fill: the live one (bright %), else the one kept from the last report (dim %).
       */
      const boxOf = (one: (typeof tasks)[number], look: Look) => {
        const key = one.id.toLowerCase()
        const mark = here.gitMarks[key]
        const status = statusOf(look, here.unsent[key] ?? 0, mark !== undefined && Date.now() - mark.at < GIT_MARK_MS ? mark : undefined)
        const live = here.ctx[one.id]
        const fill = live ?? here.board.lastCtx[one.id]
        const isDoneCard = look.kind === 'done'
        const age = ageOf(movedAtOf(one.updated, here.board.lastCtxAt?.[one.id]), Date.now())

        const statusMark = statusMarkOf(one.id)

        return gaugeBoxOf({ word: status.word, wordColor: status.color, isWordBold: status.isBold, age, fill, isLive: live !== undefined, bar: barColourOf(edgeColourOf(one.id), fill, isDoneCard), cells: boxCells, ...(statusMark === undefined ? {} : { mark: statusMark }) })
      }
      /** The ground of an open card's panels: the faint ground of its gauge box (README, Design: a card's panels). */
      const groundOf = (one: (typeof tasks)[number], look: Look): string => faintOf(barColourOf(edgeColourOf(one.id), here.ctx[one.id] ?? here.board.lastCtx[one.id], look.kind === 'done'))
      // The loud cards come first (rankOf); a dim rule after the last of them, where quiet ones follow.
      const lastLoud = tasks.map(one => isLoudKind(lookOf(one).kind)).lastIndexOf(true)
      // The open card's detail is the board's, when the board read that task's progress.md.
      const openId = here.expanded !== undefined && here.expanded === chosen ? chosen : undefined

      return (
        <Box flexDirection="column">
          <Box key="tiles" flexDirection="row" columnGap={tileGap}>
            {tiles.map((tile, at) => (
              <Box key={`tile-${tile.word}`} borderStyle="round" borderColor={tile.n > 0 ? tile.color : TRACK} width={tileCells + (at === 1 && cellsOver === 1 ? 1 : 0)} flexDirection="column" alignItems="center">
                <Text color={tile.n > 0 ? tile.color : MUTED} weight="bold">
                  {String(tile.n)}
                </Text>
                <Text color={MUTED}>{tile.word}</Text>
              </Box>
            ))}
          </Box>
          {between}
          {tasks.length === 0 && (
            <Box marginTop={1}>
              <Text color={MUTED} wrap="wrap">
                No tasks yet. Press NEW TASK, or tell the manager below what you need.
              </Text>
            </Box>
          )}
          <Box flexDirection="column" marginTop={1}>
            {tasks.map((one, cardAt) => {
              // A card that cannot be drawn shows its name and the error; it never blanks the pane.
              try {
              const look = lookOf(one)
              const isOpen = one.id === openId
              // Reports held for this card's ✉: the card is locked until they are given to the manager.
              const held = here.isManager ? heldCountOf(one.id) : 0
              const isLocked = held > 0
              // The card's chevron: opens this card (and closes any other), or closes it.
              const toggle = (): void => {
                if (here.expanded === one.id) {
                  here.expanded = undefined
                  $.ui.invalidate('ui.render')
                  return
                }
                here.expanded = one.id
                here.chosen = one.id
                $.ui.invalidate('ui.render')
                void refresh($).catch(() => undefined)
              }
              /**
               * The task's name, in the manager: puts "[<id>] " in front of the
               * draft (in place of another task's prefix; the rest kept), the
               * caret at the end, so the person writes a message for that task.
               */
              const address = (): void => {
                void (async () => {
                  const box = await $.prompt.read().catch(() => undefined)
                  const rest = (box?.text ?? '').replace(PREFIX, '')
                  await $.prompt.fill({ text: `${taskPrefix(one.id)}${rest}` })
                })().catch(() => undefined)
              }
              // The chip: the name on the task's colour (a done card's greyed), in the ink that reads on it; 📝 at its end where a note is.
              const ground = chipGroundOf(edgeColourOf(one.id), look.kind === 'done')
              const name = (
                <Text backgroundColor={ground} color={inkOn(ground)} weight="bold">
                  {chipTextOf(one.id, hasNoteOf(one.id), chipCells)}
                </Text>
              )
              const repo = here.board.repos[one.id]
              const state = repo === undefined ? undefined : here.git.get(repo)?.state
              /**
               * A git key. No repo: a blank of its size. Dim, no press: the
               * task is running or blocked (neither done nor waiting for the person), or git (as last read) has nothing for it:
               * ✓ no files to commit, ↑ no commits to push, or git unread.
               * Pressed: git is read again first; nothing to do after all, a
               * toast. With the executor's plan in the task folder, the plan
               * is shown in a question and, on the person's yes, git runs;
               * without one, the request waits in the prompt for the person.
               */
              const gitKey = (kind: 'commit' | 'push') => {
                const glyph = kind === 'commit' ? COMMIT_GLYPH : PUSH_GLYPH
                if (repo === undefined) return <Text>{' '.repeat(keyCells)}</Text>
                // A waiting plan lights the key; else any repo of the brief with work (a task may list several).
                const repos = here.board.repoLists?.[one.id] ?? [repo]
                const hasPlan = here.board.plans?.[one.id]?.[kind] === true
                const hasWorkIn = (each: string): boolean => {
                  const known = each === repo ? state : here.git.get(each)?.state

                  return kind === 'commit' ? known?.changes === true : known?.ahead === true
                }
                const hasWork = hasPlan || repos.some(hasWorkIn)
                if (!isGitReady(one) || !hasWork || isLocked) return <Text color={TRACK}>{` ${glyph} `}</Text>
                const name = `${kind}-${one.id}`
                const isChecking = here.checking.has(name)
                const press = (): void => {
                  if (here.checking.has(name)) return
                  here.checking.add(name)
                  $.ui.invalidate('ui.render')
                  void (async (): Promise<void> => {
                    if (!hasPlan) {
                      // Every repo of the task read again; work in any of them goes on.
                      const answers: (boolean | undefined)[] = []
                      for (const each of repos) {
                        const fresh = await readGit($, each).catch(() => undefined)
                        here.git.set(each, { state: fresh, at: Date.now() })
                        answers.push(fresh === undefined ? undefined : kind === 'commit' ? fresh.changes : fresh.ahead)
                      }
                      here.checking.delete(name)
                      $.ui.invalidate('ui.render')
                      const where = repos.join(', ')
                      const has = answers.includes(true) ? true : answers.includes(undefined) ? undefined : false
                      if (has === undefined) $.ui.toast(`${one.id}: git could not read ${repos.filter((_, at) => answers[at] === undefined).join(', ')}`)
                      if (has === false) $.ui.toast(kind === 'commit' ? `${one.id}: nothing to commit: no files changed in ${where}` : `${one.id}: nothing to push: ${where} ${repos.length === 1 ? 'has' : 'have'} no commits that are not on the remote`)
                      if (has !== true) return
                    }
                    // A plan from the executor: the mod shows it and, on the person's yes, runs git. None: the request goes to the prompt.
                    here.checking.add(name)
                    $.ui.invalidate('ui.render')
                    const done = await (kind === 'commit' ? commitByPlan($, one.id, repos) : pushByPlan($, one.id, repos)).catch(error => `${one.id}: ${kind} stopped: ${String(error)}`)
                    here.checking.delete(name)
                    if (done === undefined) {
                      $.ui.invalidate('ui.render')
                      await $.prompt.fill({ text: kind === 'commit' ? commitText(one.id) : pushText(one.id) }).catch(() => undefined)

                      return
                    }
                    $.ui.toast(done)
                    // The outcome stays on the card a while: ✓ when git ran, ✗ when it was refused or failed (a plain "not now" leaves none).
                    const isOk = /^[^:]+: (committed|pushed) /.test(done)
                    if (isOk || !done.includes('(your answer)')) here.gitMarks[one.id.toLowerCase()] = { text: `${isOk ? '✓' : '✗'} ${kind === 'commit' ? 'commit' : isOk ? 'pushed' : 'push'}`, isOk, at: Date.now(), ...(isOk ? {} : { why: done.replace(`${one.id}: `, '') }) }
                    for (const each of repos) here.git.set(each, { state: await readGit($, each).catch(() => undefined), at: Date.now() })
                    // The plan is marked done now: the key follows git again.
                    if (here.folder !== undefined) here.board = await readBoard($, here.folder, here.chosen)
                    $.ui.invalidate('ui.render')
                  })()
                }

                // Proxy mode runs this key by itself when a plan waits: amber (README, Proxy mode).
                const isProxied = proxyCovers(one.id, kind, repos)

                return (
                  <Button key={name} plain label={`${kind === 'commit' ? commitText(one.id) : pushText(one.id)}${isProxied ? ' (proxy mode runs it when a plan waits)' : ''}`} onPress={press}>
                    <Text color={isChecking ? MUTED : isProxied ? AMBER : CALM} weight="bold">
                      {isChecking ? ' … ' : ` ${glyph} `}
                    </Text>
                  </Button>
                )
              }

              // Whether the task has an executor (one recorded in its brief, or one live): a module's key or tab is told.
              const hasExecutor = here.board.executors[one.id] !== undefined || here.board.sessions[one.id] !== undefined || here.ctx[one.id] !== undefined || here.live.has(one.id)

              /**
               * The report inbox key: gives the held reports to the manager (whole, oldest first); then the card is unlocked.
               * A held report with a WARNING line: red, with "!" in the slot's leading cell ("!✉ n"), so it does not hide behind ✉.
               */
              const isWarned = isHeldWarnedOf(one.id)
              /**
               * The stop row on ASK or FLOW (0.1.44): the slot marks the newest report given at once while it stops for
               * the person: red "!●" a warning not answered, amber "●" a question for them. A press puts "[<id>] " in
               * front of the prompt, as the name does; the person's prompt for the task answers it.
               */
              const pending = here.isManager && !isLocked ? here.pending[one.id.toLowerCase()] : undefined
              const reportMark = isWarning(pending)
                ? { glyph: '!● ', color: RED, label: `Report${pending?.number === undefined ? '' : ` #${pending.number}`} of ${one.id} has a warning you have not answered: write to ${one.id}` }
                : isWaiting(pending, proxyStop())
                  ? { glyph: ' ● ', color: AMBER, label: `Report${pending?.number === undefined ? '' : ` #${pending.number}`} of ${one.id} waits for your answer: write to ${one.id}` }
                  : undefined
              const mailKey = () =>
                isLocked ? (
                  <Button key={`mail-${one.id}`} plain label={`Give the manager the ${held} held report(s) of ${one.id}${isWarned ? ' (a warning among them)' : ''}`} onPress={() => void releaseHeld($, one.id).catch(() => undefined)}>
                    <Text color={isWarned ? RED : AMBER} weight="bold">
                      {`${isWarned ? '!' : MAIL_KEY_GLYPH}${Math.min(held, 9)} `}
                    </Text>
                  </Button>
                ) : mailCells > 0 && reportMark !== undefined ? (
                  <Button key={`mail-${one.id}`} plain label={reportMark.label} onPress={() => {
                    address()
                    // 0.1.46: and app-look chooses that task's tab (it reads this value at its next look).
                    void askTab($, one.id).catch(() => undefined)
                  }}>
                    <Text color={reportMark.color} weight="bold">
                      {reportMark.glyph}
                    </Text>
                  </Button>
                ) : mailCells > 0 ? (
                  <Text color={TRACK}>{' '.repeat(mailCells)}</Text>
                ) : null

              return (
                // A card is one row; open, its panels follow on the card's faint ground, no frame line. A dim rule after the last loud card.
                <Box key={`card-${one.id}`} flexDirection="column">
                  <Box key={`row-${one.id}`} flexDirection="row">
                    {/* The chip: in the manager a key of its own that starts a message for the task; elsewhere plain. */}
                    {here.isManager ? (
                      <Button key={`name-${one.id}`} plain label={`Write to ${one.id} (${look.word})`} onPress={address}>
                        {name}
                      </Button>
                    ) : (
                      name
                    )}
                    <Box key={`box-${one.id}`} flexDirection="row">{runsText(boxOf(one, look), `box-text-${one.id}`)}</Box>
                    {/* The modules' card keys in their order (the Manager's: ✉, then »); locked, a 'blank' key is a blank of its slot (its whenLocked). */}
                    {slots.map(({ module, key }) => {
                      if (key.cells() === 0) return null
                      if (isLocked && key.whenLocked === 'blank') return <Text key={`slot-${key.id}-${one.id}`}>{' '.repeat(key.cells())}</Text>
                      if (module !== MANAGER_ID) return drawCardKey($, e, module, key.id, { id: one.id, isLocked, hasExecutor, cells: width, actionChipCells: ACTION_CHIP_CELLS }) ?? null

                      return key.id === 'mail' ? mailKey() : null
                    })}
                    {gitKey('commit')}
                    {gitKey('push')}
                    {/* The chevron, at the far right, alone opens and closes the card. */}
                    <Button key={`task-${one.id}`} plain label={`${isOpen ? 'Close' : 'Open'} ${one.id}`} onPress={toggle}>
                      <Text color={isOpen ? look.color : MUTED} weight="bold">
                        {isOpen ? ' ▴ ' : ' ▾ '}
                      </Text>
                    </Button>
                  </Box>
                  {isOpen && (
                  <Box key={`card-open-${one.id}`} flexDirection="column">
                  {/*
                    The card's panel, first in the open card (README, Design: a panel). Its
                    title holds TASK and the tabs the modules show on this card: the chosen one
                    filled, the others plain and pressable; the choice is kept per card while
                    the pane runs (here.panelTabs). TASK: where the task works, when it was
                    updated, its executor's agent id (whole, to resume it by) and its session
                    (the id to attach to, and whether it runs now); no ✎; then the modules'
                    action rows, ARCHIVE (a done task, after a question) and DELETE (after a
                    question). A module's tab draws its own rows. The TASK tab's actions are
                    action rows (README, Design: action rows): a row each, the name as a chip in
                    its tint (DELETE red, ARCHIVE green), the folder the task goes to, the glyph
                    at the right end; the whole row one key, grey with no press where refused now.
                  */}
                  {isOpen && (() => {
                    const inner = width
                    // The modules' tabs shown on this card, after TASK.
                    const extraTabs = cardTabsOf({ id: one.id, isLocked })
                    const chosen = extraTabs.find(each => each.tab.id === here.panelTabs[one.id])
                    const tab = chosen?.tab.id ?? 'task'
                    const choose = (next: string) => (): void => {
                      here.panelTabs[one.id] = next
                      $.ui.invalidate('ui.render')
                    }
                    // What the task waits on (tasks.md), here only: the row shows none (README, Design: a card row).
                    const waiting = withoutMailOf(one.waiting)
                    const mark = here.gitMarks[one.id.toLowerCase()]
                    const failedMark = mark !== undefined && !mark.isOk && mark.why !== undefined && Date.now() - mark.at < GIT_MARK_MS ? mark : undefined
                    // The TASK tab's facts as a table of grounds only (README, Design: info tables), then one empty row before the actions.
                    const facts = [
                      ...(/^[-—–\s]*$/.test(waiting) ? [] : [{ name: 'waiting', value: waiting }]),
                      ...(one.where !== '' && one.where !== '-' ? [{ name: 'where', value: one.where, isPath: true }] : []),
                      ...(one.updated !== '' ? [{ name: 'updated', value: one.updated }] : []),
                      ...(here.board.executors[one.id] !== undefined ? [{ name: 'agent', value: here.board.executors[one.id] ?? '' }] : []),
                      ...(here.board.sessions[one.id] !== undefined ? [{ name: 'session', value: `${(here.board.sessions[one.id] ?? '').slice(0, 8)} · ${sessionStateOf(here.sessionsLive[one.id])}` }] : []),
                      // Its permission preset: in force, or why not (red).
                      ...(here.board.presets?.[one.id] !== undefined ? [{ name: 'permissions', value: here.board.presets[one.id]?.text ?? '', ...(here.board.presets[one.id]?.isBad === true ? { ink: RED } : {}) }] : []),
                      // A waiting plan in an executor's worktree: its path and branch (and where ↑ sends it).
                      ...(here.board.plans?.[one.id]?.worktree !== undefined ? [{ name: 'worktree', value: here.board.plans[one.id]?.worktree ?? '', isPath: true }] : []),
                      // The last ✓ / ↑ that failed, while its mark shows: the real reason (red).
                      ...(failedMark !== undefined ? [{ name: failedMark.text.replace(/^✗\s*/, ''), value: failedMark.why ?? '', ink: RED }] : []),
                    ]
                    const taskRows = facts.length === 0 ? [] : [infoTableOf(`info-${one.id}`, facts, inner - 4, infoLookOf(edgeColourOf(one.id)))]
                    // A tab's actions: one width per row (its widest label and a cell each side), right-aligned rows, whole keys wrap.
                    const room = inner - 4
                    // The TASK tab's actions as rows (README, Design: action rows): the name as a chip, the folder the
                    // task goes to (where its folder lands, never the repo), the glyph at the right end.
                    const dir = here.board.dirs[one.id] ?? ''
                    const placeOf = (full: string): string => full.replace(/[\\/][^\\/]+$/, '')
                    const actionRow = (key: string, name: string, label: string, tint: string, glyph: string, path: string, press: (() => void) | undefined) =>
                      actionRowOf({ key, name, label: label.trim(), tint, glyph, path, cells: room, chipCells: ACTION_CHIP_CELLS, ground: mix(tint, BASE, 0.82), dimGround: mix(TRACK, BASE, 0.6), ink: PANEL_MUTED, ...(press === undefined ? {} : { press }) })
                    const taskKeys = [
                      // The modules' action rows first, then ARCHIVE and DELETE.
                      ...drawCardActions($, e, { id: one.id, isLocked, hasExecutor, cells: inner, actionChipCells: ACTION_CHIP_CELLS }),
                      ...(isDeleteKey
                        ? [
                            actionRow(`archive-${one.id}`, `Archive ${one.id}`, ARCHIVE_KEY, GREEN, ARCHIVE_GLYPH, dir === '' ? '-' : placeOf(archivePathOf(dir, one.id, new Date())), archiveRefusalOf(one.id, one.status, here.sessionsLive[one.id]) === undefined ? () => void archiveTask($, one.id).then(said => $.ui.toast(said)).catch(() => undefined) : undefined),
                            actionRow(`delete-${one.id}`, `Delete ${one.id}`, DELETE_KEY, RED, DELETE_GLYPH, dir === '' ? '-' : placeOf(trashPathOf(dir, one.id, new Date())), deleteRefusalOf(one.id, here.sessionsLive[one.id]) === undefined ? () => void deleteTask($, one.id).then(said => $.ui.toast(said)).catch(() => undefined) : undefined),
                          ]
                        : []),
                    ]
                    if (taskRows.length === 0 && taskKeys.length === 0 && extraTabs.length === 0) return null
                    const titles =
                      extraTabs.length > 0
                        ? [
                            { title: 'TASK', key: `panel-tab-task-${one.id}`, name: `Show the task of ${one.id}`, isOn: tab === 'task', press: choose('task') },
                            ...extraTabs.map(each => ({ title: each.tab.title, key: `panel-tab-${each.tab.id}-${one.id}`, name: each.tab.name(one.id), isOn: tab === each.tab.id, press: choose(each.tab.id) })),
                          ]
                        : 'TASK'
                    const rows =
                      chosen === undefined
                        ? [...taskRows, ...(taskRows.length > 0 && taskKeys.length > 0 ? [<Text key={`info-gap-${one.id}`}> </Text>] : []), ...taskKeys]
                        : chosen.module !== MANAGER_ID
                          ? drawCardTab($, e, chosen.module, chosen.tab.id, { id: one.id, isLocked, hasExecutor, cells: inner, actionChipCells: ACTION_CHIP_CELLS })
                          : []

                    return groundPanelOf(`task-panel-${one.id}`, titles, rows, groundOf(one, look), width)
                  })()}
                  {/* Reports not given to the manager yet: how many, why the last try failed, and that it is tried again. */}
                  {isOpen && (here.unsent[one.id.toLowerCase()] ?? 0) > 0 && (
                    <Text color={AMBER} wrap="wrap">
                      {`${here.unsent[one.id.toLowerCase()] ?? 0} report(s) not given to the manager yet${here.deliveryProblem === undefined ? '' : ` (last try ${here.deliveryProblem})`}; tried again every ${RETRY_MS / 1000} s`}
                    </Text>
                  )}
                  {isOpen && detail === undefined && (
                    <Box marginTop={1}>
                      <Text color={MUTED}>No progress.md yet.</Text>
                    </Box>
                  )}
                  {/*
                    NOW, NEXT and ASK in a panel of their own under the keys (README, Design:
                    panel tabs): NOW by default, the choice kept per card (here.progressTabs);
                    the ASK tab carries the number of open questions, amber, so none hides
                    behind a tab. Capped: a progress.md can hold tens of thousands of
                    characters, and a drawing past the engine's bounds (100,000 characters)
                    blanks the whole pane. NOW shows its first lines, NEXT and ASK their first items.
                  */}
                  {isOpen && detail !== undefined && (() => {
                    const asks = detail.questions.length
                    const tab = here.progressTabs[one.id] ?? 'now'
                    const choose = (next: 'now' | 'next' | 'ask') => (): void => {
                      here.progressTabs[one.id] = next
                      $.ui.invalidate('ui.render')
                    }
                    const tabs = [
                      { title: 'NOW', key: `progress-tab-now-${one.id}`, name: `Show what ${one.id} is doing now`, isOn: tab === 'now', press: choose('now') },
                      { title: 'NEXT', key: `progress-tab-next-${one.id}`, name: `Show what ${one.id} does next`, isOn: tab === 'next', press: choose('next') },
                      { title: asks > 0 ? `ASK ${asks}` : 'ASK', key: `progress-tab-ask-${one.id}`, name: `Show the questions of ${one.id} (${asks})`, isOn: tab === 'ask', press: choose('ask'), ...(asks > 0 ? { tint: AMBER } : {}) },
                    ]
                    const empty = (what: string) => [<Text key={`progress-empty-${one.id}`} color={PANEL_MUTED}>{what}</Text>]
                    const rows =
                      tab === 'now'
                        ? detail.now === ''
                          ? empty('Nothing under Now.')
                          : [<Text key={`progress-now-${one.id}`} wrap="wrap">{cappedOf(detail.now, NOW_CAP)}</Text>]
                        : tab === 'next'
                          ? detail.next.length === 0
                            ? empty('Nothing under Next.')
                            : detail.next.slice(0, ASK_CAP).map((item, at) => <Text key={`next-${one.id}-${at}`} color={PANEL_MUTED} wrap="wrap">{`${at + 1}. ${cappedOf(item, LINE_CAP)}`}</Text>)
                          : asks === 0
                            ? empty('No open questions.')
                            : [
                                ...detail.questions.slice(0, ASK_CAP).map((question, at) => <Text key={`ask-${one.id}-${at}`} color={AMBER} wrap="wrap">{`${at + 1}. ${cappedOf(question, LINE_CAP)}`}</Text>),
                                ...(asks > ASK_CAP ? [<Text key={`ask-more-${one.id}`} color={PANEL_MUTED}>{`… ${asks - ASK_CAP} more questions in progress.md`}</Text>] : []),
                              ]

                    // One row between the two panels: both are closed with rows of the same ground.
                    return <Box marginTop={1}>{groundPanelOf(`progress-panel-${one.id}`, tabs, rows, groundOf(one, look), width)}</Box>
                  })()}
                  </Box>
                  )}
                  {/* An open card's last panel ends in a whole row of its ground: one row keeps it off the next card (the rule does where it is drawn). */}
                  {isOpen && cardAt !== lastLoud && cardAt < tasks.length - 1 && <Box key={`open-gap-${one.id}`}><Text> </Text></Box>}
                  {cardAt === lastLoud && cardAt < tasks.length - 1 && <Text key={`loud-rule-${one.id}`} color={TRACK}>{'─'.repeat(width)}</Text>}
                </Box>
              )
              } catch (error) {
                return (
                  <Box key={`card-${one.id}`} borderStyle="round" borderColor={AMBER} flexDirection="column" paddingX={1}>
                    <Text weight="bold">{one.id}</Text>
                    <Text color={AMBER} wrap="wrap">{`This card could not be drawn: ${errorTextOf(error)}`}</Text>
                  </Box>
                )
              }
            })}
          </Box>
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

      return { gate: (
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
              <Text color={MUTED}>{'  you ──▸ manager ──▸ executors'}</Text>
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
      ) }
    }

    // ---- assigned, but this session is not the manager ---------------------
    if (!here.isManager) {
      return { gate: (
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
      ) }
    }

    // The manager's own keys: a new task (the prompt is filled for the person to finish), and the setup.
    const fillNewTask = (): void => {
      void $.prompt.fill({ text: NEW_TASK_TEXT }).catch(() => undefined)
    }
    // Session mode with no task folder chosen yet: the folder window first, then the new task.
    const newTask = (): void => {
      if (here.mode === 'session' && here.taskRoot === undefined) {
        here.note = 'Choose where new task folders go first.'
        browseTaskRoot($, fillNewTask)

        return
      }
      fillNewTask()
    }
    const tasksRoot = (): void => browseTaskRoot($)
    /** manager ✎: the choice of the manager folder, unless DISPATCH_FOLDER sets it for this session. */
    const editManager = (): void => {
      if (here.isPinned) here.note = `The manager folder is set by DISPATCH_FOLDER (${here.folder ?? ''}). To use another, start Claude with another DISPATCH_FOLDER, or without it.`
      else here.isChoosing = true
      $.ui.invalidate('ui.render')
    }
    /** One line of the FOLDER panel: its name, the path shortened to fit, its ✎ key. */
    const folderLine = (name: string, path: string, key: string, label: string, press: () => void, ink: string = MUTED) =>
      panelLine(name, path, room - FRAME_CELLS, { key, label, press }, ink, true, labelColumnOf(['manager', 'tasks'], room - FRAME_CELLS - 4, 9, 1))


    // NEW TASK and the modules' top keys (RESTORE is the hand-off module's): one width (the longest label and a cell each side), labels left-aligned one cell in, solid blocks with no frame (README, Design: main keys).
    const topKeys = moduleTopKeys($)
    const keyCellsAll = keyCellsOf([NEW_TASK, ...topKeys.map(one => one.text), PROXY_KEY])
    /**
     * NEW TASK and the modules' top keys, under the status strip and above the
     * cards, whole, in as many rows as the pane's width needs; then what a
     * module's key opened.
     */
    /**
     * NOTES, above the cards: the header (its count, ▼ / ▲) opens and closes
     * the unpinned notes; pinned notes always show. Each note: 📌 pins or
     * unpins it, its text (one row, cut) shows it whole when pressed, ✕ moves
     * it to notes-deleted.md.
     */
    /** The cells a note's text has in one row: the pane less its frame, the NOTES box's, 📌, ▸ and ✕. */
    const noteCells = Math.max(8, room - FRAME_CELLS - 4 - 4 - 3 - 3)
    const noteRow = (note: Note, at: number) => {
      const isWhole = here.notesWhole.has(note.line)
      const shown = `${note.date.slice(5)}${note.task === undefined ? '' : ` ${note.task}`} · ${note.text}`
      const toggleWhole = (): void => {
        if (isWhole) here.notesWhole.delete(note.line)
        else here.notesWhole.add(note.line)
        $.ui.invalidate('ui.render')
      }

      // One row, cut by terminal cells (a CJK or full-width character, an emoji: two), with ▸ to show it whole; the text itself is no key, so the pointer never inverts it.
      const isLong = cellsOf(shown) > noteCells

      return (
        <Box key={`note-${at}`} flexDirection="row">
          <Button key={`note-pin-${at}`} plain label={`${note.isPinned ? 'Unpin' : 'Pin'} the note: ${note.text}`} onPress={() => void changeNote($, note, 'pin', new Date()).catch(() => undefined)}>
            <Text color={note.isPinned ? PIN_RED : CHALK_DIM}>{` ${NOTE_PIN_GLYPH} `}</Text>
          </Button>
          <Box flexGrow={1} flexShrink={1}>
            <Text color={note.isPinned ? CHALK : CHALK_DIM} wrap="wrap">
              {isWhole || !isLong ? shown : fitCells(shown, noteCells)}
            </Text>
          </Box>
          {isLong ? (
            <Button key={`note-text-${at}`} plain label={`${isWhole ? 'Shorten' : 'Show whole'}: ${note.text}`} onPress={toggleWhole}>
              <Text color={CHALK_DIM}>{isWhole ? ' ▾ ' : ' ▸ '}</Text>
            </Button>
          ) : (
            <Box width={3} flexShrink={0} />
          )}
          <Button key={`note-delete-${at}`} plain label={`Delete the note: ${note.text}`} onPress={() => void changeNote($, note, 'delete', new Date()).catch(() => undefined)}>
            <Text color={CHALK_DIM}>{' ✕ '}</Text>
          </Button>
        </Box>
      )
    }
    // NOTES as a blackboard (0.1.23): a wooden frame in two tones (light on the top and left, dark on the right and
    // bottom, half blocks and full cells), a dark slate-green board, the title in chalk with a chalk stroke under it,
    // faint smudges of half-erased chalk only where no text is, and along the bottom a chalk tray holding a stick of
    // chalk and an eraser. Each note starts with its pushpin (● red while pinned, chalk-gray when not; the press pins
    // or unpins). The header (count, ▼ / ▲) and +, which puts "/dispatch note " in the prompt. All one-cell glyphs.
    const boardCells = Math.max(10, room - FRAME_CELLS)
    const boardInner = boardCells - 2
    const woodSide = (key: string, colour: string) => <Box key={key} width={1} flexShrink={0} backgroundColor={colour} />
    const boardRow = (key: string, children: unknown) => (
      <Box key={key} flexDirection="row">
        {woodSide(`${key}-l`, WOOD_LIGHT)}
        <Box width={boardInner} flexShrink={0} flexDirection="column" backgroundColor={BOARD} paddingX={1}>
          {children as never}
        </Box>
        {woodSide(`${key}-r`, WOOD_DARK)}
      </Box>
    )
    /** Faint smudges, `cells` wide, drawn from a fixed pattern (the same each time): ░ and half blocks a shade lighter than the board. */
    const smudgeOf = (cells: number, seed: number): string => {
      const marks = ['  ░░▒░  ▄  ', '    ▀▄▄  ░ ', '  ░   ░░▒  ', '   ▄▀▀▄    ']
      const mark = marks[seed % marks.length] ?? ''
      const at = Math.max(0, Math.floor(cells * (seed % 2 === 0 ? 0.55 : 0.3)))
      const line = `${' '.repeat(at)}${mark}`

      return [...line].slice(0, Math.max(0, cells)).join('').padEnd(Math.max(0, cells))
    }
    const title = `NOTES (${here.notes.length}) ${here.isNotesOpen ? '▲' : '▼'}`
    const strokeRoom = boardInner - 2
    const trayRoom = boardInner
    const chalk = 6
    const eraser = 4
    const notesSection = here.isManager && (
      <Box key="notes" flexDirection="column" marginTop={1}>
        <Box key="notes-frame-top" flexDirection="row">
          <Text color={WOOD_LIGHT}>{'▄'.repeat(boardCells - 1)}</Text>
          <Text color={WOOD_DARK}>▄</Text>
        </Box>
        {boardRow('notes-head', (
          <Box flexDirection="row">
            <Box flexGrow={1} flexShrink={1}>
              <Button key="notes-toggle" plain label={`${here.isNotesOpen ? 'Close' : 'Open'} the notes`} onPress={() => {
                here.isNotesOpen = !here.isNotesOpen
                $.ui.invalidate('ui.render')
              }}>
                <Text color={CHALK} weight="bold">{title}</Text>
              </Button>
            </Box>
            <Button key="notes-add" plain label="Add a note" onPress={() => void $.prompt.fill({ text: NOTE_COMMAND }).catch(() => undefined)}>
              <Text color={CHALK} weight="bold">{' + '}</Text>
            </Button>
          </Box>
        ))}
        {boardRow('notes-stroke', (
          <Text key="notes-stroke-text">
            <Text color={CHALK_DIM}>{'─'.repeat(5)}</Text>
            <Text color={SMUDGE}>{smudgeOf(strokeRoom - 5, 0)}</Text>
          </Text>
        ))}
        {here.notes.map((note, at) => (note.isPinned || here.isNotesOpen ? boardRow(`notes-row-${at}`, noteRow(note, at)) : null))}
        {boardRow('notes-dust', <Text key="notes-dust-text" color={SMUDGE}>{smudgeOf(strokeRoom, 1)}</Text>)}
        <Box key="notes-tray" flexDirection="row">
          {woodSide('notes-tray-l', WOOD_LIGHT)}
          <Text color={WOOD_LIGHT} backgroundColor={BOARD}>{'▄'.repeat(2)}</Text>
          <Text color={CHALK_STICK} backgroundColor={WOOD_LIGHT}>{'▀'.repeat(chalk)}</Text>
          <Text color={WOOD_LIGHT} backgroundColor={BOARD}>{'▄'.repeat(Math.max(1, trayRoom - 2 - chalk - eraser - 3))}</Text>
          <Text color={ERASER} backgroundColor={WOOD_LIGHT}>{'▀'.repeat(eraser)}</Text>
          <Text color={WOOD_LIGHT} backgroundColor={BOARD}>{'▄'.repeat(3)}</Text>
          {woodSide('notes-tray-r', WOOD_DARK)}
        </Box>
        <Box key="notes-frame-bottom" flexDirection="row">
          <Text color={WOOD_DARK}>{'▀'.repeat(boardCells)}</Text>
        </Box>
      </Box>
    )
    /** The PROXY key (or its amber bar while a switch is on): opens its panel, or closes it. Opening turns nothing on. */
    const toggleProxyPanel = (): void => {
      if (proxyDraft() === undefined) openProxyPanel()
      else closeProxyPanel()
      $.ui.invalidate('ui.render')
    }
    /**
     * Proxy mode in the pane (README, Proxy mode), above the FOLDER panel, under
     * the PROXY row: while a switch is on, what is on and what it did lately;
     * with the panel open, the switches (commit, push, archive, each on or off
     * by itself, no time limit), the stop row (HOLD / ASK / FLOW), the company
     * repos, ALL OFF and CLOSE.
     */
    const proxyOff = (): void => {
      void stopProxy($, 'ALL OFF pressed').then(() => $.ui.invalidate('ui.render'))
    }
    /** What each switch lets run by itself, two short lines. */
    const SWITCH_WHAT: Record<ProxySwitch, readonly [string, string]> = {
      commit: ['✓ when a plan waits', 'no deletes, ≤ 50 files, no secrets'],
      push: ['↑ when a plan waits', 'own repos; never past a commit'],
      archive: ['done, with an Outcome', 'as ARCHIVE does; no executor busy'],
    }
    const proxyArea = () => {
      if (!here.isManager) return null
      const scope = proxyNow()
      const onArea = scope !== undefined && (
        <Box key="proxy-on-area" flexDirection="column">
          {/* What is on. */}
          <Text key="proxy-scope" color={AMBER} wrap="wrap">{` ${scopeTextOf(scope)}`}</Text>
          {/* What it did lately: commits, pushes, archives (all of it in .dispatch/proxy.log). */}
          {proxyRecent().map((line, at) => (
            <Text key={`proxy-recent-${at}`} color={MUTED} wrap="truncate-end">{`  ${line}`}</Text>
          ))}
        </Box>
      )
      const draft = proxyDraft()
      if (draft === undefined) return onArea === false ? null : onArea
      const redraw = (): void => $.ui.invalidate('ui.render')
      const option = (key: string, label: string, isChosen: boolean, press: () => void) => (
        <Button key={key} plain label={label} onPress={() => {
          press()
          redraw()
        }}>
          <Text color={isChosen ? AMBER : MUTED} weight={isChosen ? 'bold' : 'regular'}>{` ${isChosen ? '●' : '○'} ${label} `}</Text>
        </Button>
      )
      // 0.1.56: one label column for the PROXY rows (the widest label), values and their wrapped lines at its edge.
      const proxyCells = labelColumnOf([...PROXY_SWITCHES, 'stop', 'kept'], room - FRAME_CELLS - 4, 9, 1)
      // A switch: amber with its knob at the right when on, grey with its knob at the left when off.
      const switchRow = (which: ProxySwitch) => {
        const isOn = isSwitchOn(scope, which)
        const [what, limits] = SWITCH_WHAT[which]

        return (
          <Box key={`proxy-row-${which}`} flexDirection="column" paddingBottom={1}>
            {labelRowOf(`proxy-row-${which}-line`, which, proxyCells, [
              <Button key={proxySwitchKeyOf(which)} plain label={`${which}: ${isOn ? 'on; press to turn it off' : 'off; press to turn it on'}`} onPress={press => {
                void flipProxy($, press, which).then(() => {
                  redraw()
                  void refresh($).catch(() => undefined)
                })
              }}>
                {isOn ? <Text backgroundColor={AMBER} color={INK_ON_KEY} weight="bold">{' on  ● '}</Text> : <Text backgroundColor={TRACK} color={INK_ON_KEY} weight="bold">{' ●  off '}</Text>}
              </Button>,
              <Box key={`proxy-row-${which}-what`} flexGrow={1} flexShrink={1}>
                <Text color={isOn ? AMBER : MUTED} wrap="wrap">{`  ${what}`}</Text>
              </Box>,
            ], isOn ? AMBER : MUTED, 'bold')}
            {labelRowOf(`proxy-row-${which}-limits`, '', proxyCells, <Text color={MUTED} wrap="wrap">{limits}</Text>)}
          </Box>
        )
      }
      const repos = boardReposOf()
      const pathCells = Math.max(12, room - FRAME_CELLS - 4 - 2 - 12)
      const repoLine = (repo: string, at: number) => {
        // While a switch is on, the choice made at the first switch on stands (shown, not changed).
        const isCompany = scope !== undefined ? isCompanyIn(scope, repo) : isCompanyByDefault(repo) && !draft.own.includes(pathKeyOf(repo))
        // Marking is kept in dispatch.json; unmarking lasts until every switch is off again (a file only ever adds a mark).
        const press = (): void => {
          if (scope !== undefined) return
          if (isCompany) changeDraft({ own: [...draft.own, pathKeyOf(repo)] })
          else if (draft.own.includes(pathKeyOf(repo))) changeDraft({ own: draft.own.filter(one => one !== pathKeyOf(repo)) })
          else void markCompany($, repo).then(redraw)
          redraw()
        }

        return (
          <Box key={`proxy-repo-${at}`} flexDirection="row" justifyContent="space-between">
            <Text color={isCompany ? AMBER : MUTED}>{`  ${shortPathOf(repo, pathCells)}`}</Text>
            <Button key={`proxy-repo-key-${at}`} plain label={scope !== undefined ? 'Turn every switch off to change this' : isCompany ? `Count ${repo} as own while the switches are on (push allowed)` : `Mark ${repo} as a company repo (never pushed; kept in dispatch.json)`} onPress={press}>
              <Text color={isCompany ? AMBER : MUTED} weight="bold">{isCompany ? ' company ' : '   own   '}</Text>
            </Button>
          </Box>
        )
      }

      /**
       * The stop row (0.1.44): when the loop stops for the person. Three cells, one chosen: the chosen one filled in
       * its lamp's colour with dark bold words, the others dim with a small dot in their colour; under it, in plain
       * words, what the chosen one does. Only its own press changes it (chooseStop).
       */
      const stopNow = proxyStop()
      const chosenStop = PROXY_STOPS.find(one => one.stop === stopNow) ?? PROXY_STOPS[0]
      const stopRow = (
        <Box key="proxy-stop" flexDirection="column" paddingBottom={1}>
          {labelRowOf('proxy-stop-line', 'stop', proxyCells, <Box flexDirection="row" columnGap={1}>
            {PROXY_STOPS.map(one => (
              <Button key={proxyStopKeyOf(one.stop)} plain label={`${one.word}: ${one.says}`} onPress={press => {
                void chooseStop($, press, one.stop).then(() => {
                  redraw()
                  void refresh($).catch(() => undefined)
                })
              }}>
                {one.stop === stopNow ? (
                  <Text backgroundColor={one.lamp} color={INK_ON_KEY} weight="bold">{` ● ${one.word} `}</Text>
                ) : (
                  <Box flexDirection="row">
                    <Text backgroundColor={STOP_DIM}>{' '}</Text>
                    <Text backgroundColor={STOP_DIM} color={one.lamp}>{'●'}</Text>
                    <Text backgroundColor={STOP_DIM} color={MUTED}>{` ${one.word} `}</Text>
                  </Box>
                )}
              </Button>
            ))}
          </Box>)}
          {labelRowOf('proxy-stop-says', '', proxyCells, <Text color={MUTED} wrap="wrap">{chosenStop?.says ?? ''}</Text>)}
        </Box>
      )

      return (
        <Box key="proxy-wrap" flexDirection="column">
          {onArea}
          <Box key="proxy-panel" flexDirection="column" marginTop={1}>
            {panelOf('proxy-box', 'PROXY', [
              <Box key="proxy-what" paddingBottom={1}>
                <Text color={MUTED} wrap="wrap">
                  Each switch lets one thing run by itself for every task, also new ones, when an executor's plan waits, through the same checks as your press; anything refused is left for you. DELETE, installs, mail and the rest still wait for you.
                </Text>
              </Box>,
              ...PROXY_SWITCHES.map(switchRow),
              <Box key="proxy-no-time">
                <Text color={MUTED} wrap="wrap">{isCompanyMachine() ? 'No time limit: a switch stays on until you turn it off, press ALL OFF, or the mod reloads (this is the company PC: nothing is kept over a restart).' : 'No time limit: a switch stays on until you turn it off or press ALL OFF; a restart sets your last setting again.'}</Text>
              </Box>,
              <Box key="proxy-stop-gap" height={1} />,
              stopRow,
              // 0.1.50: what a restart sets again (the person's last setting); none on the company PC or after ALL OFF.
              ...(() => {
                const kept = proxyKept()
                if (kept === undefined || isCompanyMachine()) return []

                return [
                  <Box key="proxy-kept" flexDirection="column" paddingBottom={1}>
                    {labelRowOf('proxy-kept-line', 'kept', proxyCells, <Text color={AMBER} weight="bold" wrap="wrap">{`over a restart: ${keptTextOf(kept)}`}</Text>)}
                    {labelRowOf('proxy-kept-note', '', proxyCells, <Text color={MUTED} wrap="wrap">{'ALL OFF forgets it; this machine only'}</Text>)}
                  </Box>,
                ]
              })(),
              <Box key="proxy-company" flexDirection="column" paddingTop={1}>
                <Text color={MUTED} wrap="wrap">{`company repos: push never runs there${isCompanyMachine() ? ' (this machine counts as the company PC: every repo is company)' : ''}`}</Text>
                <Text color={MUTED} wrap="wrap">{rolesPathNow() === undefined ? 'roles: no network.json in the manager folder (NETWORK view): a Windows manager folder counts as the company PC' : `roles: ${shortPathOf(rolesPathNow() ?? '', Math.max(12, pathCells - 2))} (NETWORK view)`}</Text>
                {rolesFreedNow().length > 0 && <Text color={AMBER} wrap="wrap">{`network.json would make proxy mode freer (${rolesFreedNow().join('; ')}): the old roles stand until you press ACCEPT in the NETWORK view.`}</Text>}
              </Box>,
              ...(repos.length === 0 ? [<Text key="proxy-no-repo" color={MUTED}>{'  no repo on the board yet'}</Text>] : repos.map(repoLine)),
              <Box key="proxy-keys" flexDirection="row" columnGap={1} paddingTop={1}>
                {scope !== undefined && (
                  <Button key="proxy-all-off" plain label="Turn every proxy switch off" onPress={proxyOff}>
                    <Text backgroundColor={RED} color={INK_ON_KEY} weight="bold">{' ALL OFF '}</Text>
                  </Button>
                )}
                <Button key="proxy-cancel" plain label="Close the panel; the switches stay as they are" onPress={() => {
                  closeProxyPanel()
                  redraw()
                }}>
                  <Text backgroundColor={TRACK} color={INK_ON_KEY} weight="bold">{' CLOSE '}</Text>
                </Button>
              </Box>,
            ])}
          </Box>
        </Box>
      )
    }
    const workKeys = (
      // One empty row above: the status strip is a block of colour too, and would run into the keys.
      <Box key="work-keys" flexDirection="column" marginTop={1}>
        {keyRowsOf(
          (() => {
            const keys: { key: string; name: string; text: string; tint: string; press: () => void }[] = [
              { key: 'new-task', name: 'New task', text: NEW_TASK, tint: GREEN, press: newTask },
              // The modules' keys.
              ...topKeys,
              // PROXY is the manager's, on their own row above the FOLDER panel (managerRow).
            ]

            return keys.map(one => {
              const label = labelIn(one.text, keyCellsAll)

              return { label, draw: () => blockKeyOf(one.key, one.name, label, one.tint, one.press) }
            })
          })(),
          room - FRAME_CELLS,
        ).map((row, at) => (
          <Box key={`top-keys-${at}`} flexDirection="row" columnGap={1}>
            {row.map(one => one.draw())}
          </Box>
        ))}
        {/* What a module's key opened. */}
        {drawModuleTopLists($, e)}
      </Box>
    )
    // What the shell draws under the tab strip while the Manager's tab is chosen, top to bottom: the modules' notices,
    // the manager row (PROXY or its ON bar) and the PROXY panel or scope, the FOLDER panel (manager folder and task root, each with ✎), a note, NOTES, then the counters, the status strip,
    // NEW TASK and the modules' top keys, and the cards. A function, so nothing of it is drawn while another tab is chosen.
    /**
     * The manager's own row, above the FOLDER panel (README, Design: the manager row): PROXY (opens its panel under
     * this row; the network map is the MAP block's [⤢ Expand]); while proxy mode is on, PROXY gives way to the
     * amber ON bar (the time left) and its red OFF. Not among the tasks: it is about this folder, not a task.
     */
    /** The stop row's position on the PROXY key: a small yellow (ASK) or green (FLOW) dot; none on HOLD. */
    const stopDot = () => {
      const one = PROXY_STOPS.find(each => each.stop === proxyStop())
      if (one === undefined || one.stop === 'hold') return null

      return <Text key="proxy-stop-dot" color={one.lamp} weight="bold">{' ●'}</Text>
    }
    const managerRow = () => {
      if (!here.isManager) return null
      const scope = proxyNow()
      if (scope === undefined) {
        const proxyLabel = labelIn(PROXY_KEY, keyCellsAll)

        // Off: PROXY, a whole key.
        return (
          <Box key="manager-row" flexDirection="column">
            {keyRowsOf([
              {
                label: proxyLabel,
                draw: () => (
                  <Box key="proxy-key-row" flexDirection="row">
                    {blockKeyOf('proxy', 'Proxy mode: the switches for what ✓, ↑ and ARCHIVE may do by themselves, and when the loop stops for you', proxyLabel, AMBER, toggleProxyPanel)}
                    {stopDot()}
                  </Box>
                ),
              },
            ], room - FRAME_CELLS).map((row, at) => (
              <Box key={`manager-row-${at}`} flexDirection="row" columnGap={1}>
                {row.map(one => one.draw())}
              </Box>
            ))}
          </Box>
        )
      }

      // On: the amber bar (which switches, the time left, cut where narrow; a press opens the panel) and OFF.
      return (
        <Box key="manager-row" flexDirection="row" columnGap={1}>
          <Box key="proxy-on" flexDirection="row" flexGrow={1} flexShrink={1}>
            <Box flexGrow={1} flexShrink={1}>
              <Button key="proxy-on-bar" plain label="Proxy mode: show the switches" onPress={toggleProxyPanel}>
                <Text backgroundColor={AMBER} color={INK_ON_KEY} weight="bold" wrap="truncate-end">{` PROXY · ${switchesTextOf(scope)} `.padEnd(Math.max(0, room - FRAME_CELLS - 5 - (proxyStop() === 'hold' ? 0 : 2)))}</Text>
              </Button>
            </Box>
            {stopDot()}
            <Button key="proxy-off" plain label="Turn every proxy switch off" onPress={proxyOff}>
              <Text backgroundColor={RED} color={INK_ON_KEY} weight="bold">{' OFF '}</Text>
            </Button>
          </Box>
        </Box>
      )
    }
    // What the pane says under the folders or the MAP block (the folder window failed, choose a task folder first).
    const noteLine = here.mode === 'session' && here.note !== '' && (
      <Box key="folder-note" paddingLeft={1}>
        <Text color={AMBER} wrap="wrap">
          {here.note}
        </Text>
      </Box>
    )
    // Proxy mode on: a line on DISPATCH so it is never out of sight; pressing it shows SETTINGS (where OFF is).
    const scopeNow = here.isManager ? proxyNow() : undefined
    const proxyIndicator = scopeNow !== undefined && (
      <Box key="proxy-indicator" flexDirection="row" marginBottom={1}>
        <Button key="proxy-indicator-key" plain label="Proxy mode is on: show SETTINGS, where it is turned off" onPress={() => {
          here.view = 'settings'
          $.ui.invalidate('ui.render')
        }}>
          <Text backgroundColor={AMBER} color={INK_ON_KEY} weight="bold" wrap="truncate-end">{` PROXY · ${switchesTextOf(scopeNow)} · SETTINGS › `}</Text>
        </Button>
      </Box>
    )

    /**
     * SETTINGS' own rows (0.1.22): the executors' model (as /dispatch model) and each module on or off (as dispatch.json
     * "modules", which the press writes). The person's presses alone, as the command and the file are the person's.
     * The Manager is not among the switches: off, it would take this view with it (dispatch.json still turns it off).
     */
    const settingOption = (key: string, label: string, isChosen: boolean, name: string, press: () => void) => (
      <Button key={key} plain label={name} onPress={press}>
        <Text color={isChosen ? AMBER : MUTED} weight={isChosen ? 'bold' : 'regular'}>{` ${isChosen ? '●' : '○'} ${label} `}</Text>
      </Button>
    )
    // 0.1.56: one label column for SETTINGS' rows: the widest of 'model' and the modules' labels (10 at the least).
    const settingCells = labelColumnOf(['model', ...allModules().map(one => one.label)], room - FRAME_CELLS - 4, 10, 1)
    const settingLine = (key: string, name: string, parts: unknown[]) => labelRowOf(key, name, settingCells, parts as never)
    const chooseModelHere = (word: string): void => {
      void chooseModel($, word)
        .then(said => $.ui.toast(said.text))
        .catch(() => undefined)
        .then(() => $.ui.invalidate('ui.render'))
    }
    const switchModule = (id: string, isOn: boolean): void => {
      void writeConfig($, { modules: { ...shell.switches, [id]: isOn } })
        .then(() => readModuleSettings($))
        .then(() => $.ui.toast(`${allModules().find(one => one.id === id)?.label ?? id} is ${isOn ? 'on' : 'off'} (kept in dispatch.json).`))
        .catch(() => undefined)
        .then(() => $.ui.invalidate('ui.render'))
    }
    const optionsSection = () => {
      if (!here.isManager) return null
      const states = moduleStatesOf(shell.switches)
      const isOnOf = (id: string): boolean => states.on.some(one => one.id === id)
      const switchable = allModules().filter(one => one.id !== MANAGER_ID)

      return (
        <Box key="settings-options" flexDirection="column" marginTop={1}>
          {panelOf('executors-box', 'EXECUTORS', [
            // The five models in as many rows as the panel's width needs, each whole (an option is its word and 4 cells).
            ...(() => {
              const cells = Math.max(12, room - FRAME_CELLS - 4 - 10)
              const rows: string[][] = [[]]
              let used = 0
              for (const word of EXECUTOR_MODELS) {
                const width = word.length + 4
                if (used + width > cells && (rows.at(-1) ?? []).length > 0) {
                  rows.push([])
                  used = 0
                }
                rows.at(-1)?.push(word)
                used += width
              }

              return rows.map((words, at) => settingLine(`setting-model-${at}`, at === 0 ? 'model' : '', words.map(word => settingOption(`setting-model-${word}`, word, here.model === word, `Executors started from now on run on ${word}`, () => chooseModelHere(word)))))
            })(),
          ])}
          <Box key="modules-gap" height={1} />
          {panelOf('modules-box', 'MODULES', [
            ...switchable.map(one => {
              const wanted = shell.switches[one.id] ?? one.isDefaultOn
              const blocked = states.blocked.find(each => each.module.id === one.id)

              return (
                <Box key={`setting-module-${one.id}`} flexDirection="column">
                  {settingLine(`setting-module-line-${one.id}`, one.label, [
                    settingOption(`setting-module-${one.id}-on`, 'on', wanted, `Turn the ${one.label} module on`, () => switchModule(one.id, true)),
                    settingOption(`setting-module-${one.id}-off`, 'off', !wanted, `Turn the ${one.label} module off`, () => switchModule(one.id, false)),
                  ])}
                  {blocked !== undefined && !isOnOf(one.id) && <Text color={AMBER} wrap="wrap">{`  ${blocked.reason}`}</Text>}
                </Box>
              )
            }),
          ])}
        </Box>
      )
    }

    return {
      // DISPATCH: machines, then the tasks (README, Network map; Settings).
      body: () => [
        // The MAP block first: [⤢ Expand] the NETWORK view.
        here.isManager && drawMapBlock($, e, room - FRAME_CELLS, () => void openMap($).catch(() => undefined)),
        ...drawModuleNotices($, e),
        proxyIndicator,
        noteLine,
        notesSection,
        <Box key="work" marginTop={1}>{workView(room - FRAME_CELLS, workKeys)}</Box>,
      ],
      // SETTINGS (0.1.22): the gear, the manager row (PROXY) and what proxy mode shows, then the FOLDER panel.
      settings: () => [
        drawSettingsHeading($, e),
        here.isManager && managerRow(),
        here.isManager && proxyArea(),
        here.isManager && <Box key="manager-row-gap" height={1} />,
        panelOf('folder-box', 'FOLDER', [
          folderLine('manager', here.folder ?? '', 'folder-manager-edit', 'Change the manager folder', editManager),
          here.mode === 'session' && folderLine('tasks', here.isPicking ? 'choosing…' : (here.taskRoot ?? 'not chosen yet'), 'folder-tasks-edit', 'Change where task folders go', tasksRoot, here.taskRoot === undefined && !here.isPicking ? AMBER : MUTED),
        ]),
        noteLine,
        optionsSection(),
      ],
    }
}

/**
 * The Manager's tab icon: a person in a suit with a tie, head and shoulders, 12 × 10 pixels (5 rows of half blocks, the
 * row a label had under it given to the picture): hair (h), face (s) and eyes (e), a blue suit (a), a white shirt (w)
 * and an amber tie, wider near its end (t). It belongs with the Secretary's: the same face and height. The compass
 * before is in git history up to e862ff4.
 */
export const MANAGER_ICON: PixelIcon = {
  rows: ['....hhhh....', '...hhhhhh...', '...hssssh...', '...sesses...', '....ssss....', '.aawwttwwaa.', 'aaaawttwaaaa', 'aaaawttwaaaa', 'aaaattttaaaa', 'aaaaattaaaaa'],
  palette: { h: '#8a6238', s: '#f3d3a6', e: '#4a2f20', a: '#5b7fd0', w: '#f4f6fb', t: '#e0af4f' },
}

/** The Manager under the pointer (0.1.26): the same figure, his right arm up beside his head, the hand (s) at the top. */
export const MANAGER_RAISED: PixelIcon = {
  rows: ['....hhhh..ss', '...hhhhhh.ss', '...hssssh.aa', '...sesses.aa', '....ssss..aa', '.aawwttwwaaa', 'aaaawttwaaa.', 'aaaawttwaaa.', 'aaaattttaaa.', 'aaaaattaaaa.'],
  palette: MANAGER_ICON.palette,
}

/** The Manager's tab in the tab strip (its view: managerViewOf, drawn by the shell). */
/** The $.store keys the Manager keeps (its manifest's `state`). */
const MANAGER_STORE_KEYS: readonly string[] = [UNTOLD, MODEL_CHOICE, MODE_CHOICE, DISMISSED, REF_SENT, REF_COUNTER, PROXY_KEPT, REF_AGENTS, DELIVERED, HELD, PENDING, REPO_MD_CHOICE, ROLES_KEPT]

/**
 * The Manager's own card key (step B3), drawn by its view: ✉, the report
 * inbox (a slot on every card of a session-mode manager; live while the card
 * is locked, as it is what unlocks it). The other modules' keys and tabs are
 * theirs (their contracts' cardKeys and cardTabs).
 */
const MANAGER_CARD_KEYS: readonly CardKey[] = [{ id: 'mail', order: 10, cells: () => (here.isManager && here.mode === 'session' ? 3 : 0), whenLocked: 'live' }]

/** The Manager's settings (dispatch.json "settings": { "manager": { ... } }): personNames, the names that count as the person on a report's NEXT line (besides the word "person"); for proxy mode (README, Proxy mode), each only stricter: companyRepos (commit only), ownOwners (a remote owned by anyone else: commit only), companyMachine (every repo here is company; a Windows manager folder is by default). */
const MANAGER_SETTINGS: Record<string, unknown> = { personNames: [], companyRepos: [], ownOwners: [], companyMachine: false }

export function managerModule(): ModuleContract {
  // Shipped with the shell, on by default; can be switched off (dispatch.json "modules": { "manager": false }).
  return { id: 'manager', icon: 'M', title: 'manager', label: 'Manager', pixels: MANAGER_ICON, raised: MANAGER_RAISED, order: 0, isDefaultOn: true, tools: MANAGER_TOOLS, state: MANAGER_STORE_KEYS, settings: MANAGER_SETTINGS, cardKeys: MANAGER_CARD_KEYS }
}

import type { EngineInterface, RenderInput } from 'claude-code'

import type { Look, Note } from '../core/types'
import { commitText, handoffText, isDone, isGitReady, lookOf, needsPerson, pushText, rankOf, readBoard, taskPrefix } from '../core/board'
import { AMBER, GREEN, HANDOFF_GLYPH, MAIL_GLYPH, MUTED, PIN_GLYPH, RETRY_MS, WIDTH, here } from '../core/constants'
import { archiveRefusalOf, archiveTask, deleteRefusalOf, deleteTask } from '../core/delete'
import { centredOf, keyRowsOf, shortPathOf } from '../core/draw'
import { readGit } from '../core/git'
import { changeHandoffSettings, chooseHandoff, handoffPlaceOf, isHandoffOn, isHandoffSetFor, pressHandoff, settingsPartsOf } from '../core/handoff'
import { assign, browseTaskRoot, pickFolder } from '../core/manager'
import { edgeColourOf } from '../core/marks'
import { commitByPlan, pushByPlan } from '../core/plans'
import { refresh } from '../core/refresh'
import { errorTextOf } from '../core/refs'
import { heldCountOf, releaseHeld, sessionStateOf } from '../core/reports'
import { chooseSnapshot, folderNameOf, openRestoreList, snapshotText } from '../core/snapshots'
import { cellsOf, fit, fitCells } from '../core/util'
import { CALM, CHOOSE, CHOOSING, COMMIT_GLYPH, FRAME_CELLS, HANDOFF_KEY, HANDOFF_NO, HANDOFF_YES, INK, NEW_TASK, NEW_TASK_TEXT, NOTE_COMMAND, PREFIX, PUSH_GLYPH, RESTORE_KEY, TRACK, USE_THIS } from '../core/constants'
import { changeNote } from './notes'

import { chooseTab } from '../core/tabs'
import { drawModule, paneModules } from './index'

import type { PixelIcon } from '../core/draw'
import type { PaneModule } from './index'
import { PANE_DIM, SNAKE_COLOUR, SNAKE_STEP_MS, TAB_GAP, ARCHIVE_KEY, DELETE_KEY, SNAPSHOT_KEY } from '../core/constants'
import { LIT, badgeTextOf, litOf, pixelCellsOf, pixelLinesOf, snakeAtOf, trimRunsOf } from '../core/draw'

import { RED } from '../core/board'
import { GIT_MARK_MS } from '../core/constants'

import { ASK_CAP, LINE_CAP, NOW_CAP } from '../core/constants'
import { cappedOf } from '../core/util'

/**
 * The manager's view of the pane: the FOLDER panel (manager folder, task root), NOTES, the
 * counters and the status strip, NEW TASK and RESTORE, the cards (or the
 * choice of a manager folder, or the work as another session sees it).
 * Drawn by the pane's ui.render hook, inside its try/catch.
 */
export function drawManagerPane($: EngineInterface, e: RenderInput<'Pane'>) {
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
     * label bold in its tint, no fill (#1079: no key has a background). The whole label is the press.
     */
    const keyButton = (key: string, name: string, label: string, tint: string, press: () => void) => keyOf([{ key, name, text: label, press }], tint)
    /** The cells inside the keys of one row (README, Design): the row's widest label and one cell each side, so it never touches the frame. */
    const keyCellsOf = (texts: string[]): number => Math.max(...texts.map(text => text.trim().length)) + 2
    /** A key's label in `cells` (README, Design): with a prefix (≡ opens, + creates, ▶ runs) left, one cell in; a plain label centred. */
    const labelIn = (text: string, cells: number): string => {
      const label = text.trim()

      return /^[≡+▶] /.test(label) ? ` ${label}`.padEnd(cells) : centredOf(label, cells)
    }
    /**
     * The one way a key is drawn (README, Design): a round frame, its label
     * bold in its tint, no fill. Every key the pane draws has one part (one
     * action); a part with no press is dim (TRACK), and a key with no press
     * at all has a dim frame too.
     */
    const keyOf = (parts: { key: string; name: string; text: string; press?: () => void }[], tint: string) => {
      const cells = parts.reduce((sum, one) => sum + one.text.length, 0)
      const isAllDim = parts.every(one => one.press === undefined)
      const edge = (text: string) => (isAllDim ? <Text color={TRACK}>{text}</Text> : <Text dimColor>{text}</Text>)

      return (
        <Box flexDirection="column">
          {edge(`╭${'─'.repeat(cells)}╮`)}
          {isAllDim ? (
            <Text color={TRACK}>{`│${parts.map(one => one.text).join('')}│`}</Text>
          ) : (
          <Box flexDirection="row">
            {edge('│')}
            {parts.map((one, at) =>
              one.press === undefined ? (
                <Text key={`dim-${at}`} color={TRACK}>
                  {one.text}
                </Text>
              ) : (
                <Button key={one.key} plain label={one.name} onPress={one.press}>
                  <Text color={tint} weight="bold">
                    {one.text}
                  </Text>
                </Button>
              ),
            )}
            {edge('│')}
          </Box>
          )}
          {edge(`╰${'─'.repeat(cells)}╯`)}
        </Box>
      )
    }
    /**
     * The one way a panel is drawn (README, Design), as the FOLDER panel is:
     * a round frame in CALM, a filled title chip at its top left, then rows.
     * Given tabs instead of one title, the titles sit side by side: the chosen
     * one a filled chip, each other one plain (CALM, bold) and pressable.
     */
    type PanelTab = { title: string; key: string; name: string; isOn: boolean; press: () => void; tint?: string }
    const panelOf = (key: string, title: string | PanelTab[], rows: unknown) => (
      <Box key={key} flexDirection="column" borderStyle="round" borderColor={CALM} paddingX={1}>
        {typeof title === 'string' ? (
          chip(title, CALM)
        ) : (
          <Box flexDirection="row" columnGap={1}>
            {title.map(one =>
              one.isOn ? (
                <Box key={`${one.key}-on`}>{chip(one.title, one.tint ?? CALM)}</Box>
              ) : (
                <Button key={one.key} plain label={one.name} onPress={one.press}>
                  <Text color={one.tint ?? CALM} weight="bold">{` ${one.title} `}</Text>
                </Button>
              ),
            )}
          </Box>
        )}
        {rows as never}
      </Box>
    )
    /**
     * A panel row: its name (9 cells), the value cut to fit (a path keeps its
     * end), and ✎ at the right end where it can be changed. `outer`: the cells
     * the panel itself has.
     */
    const panelLine = (name: string, value: string, outer: number, edit?: { key: string; label: string; press: () => void }, ink: string = MUTED, isPath = true) => (
      <Box key={`${edit?.key ?? `${name}-${value}`}-line`} flexDirection="row" justifyContent="space-between">
        {/* A path is cut to fit, its end kept; any other value wraps. */}
        <Text color={ink} wrap={isPath ? 'truncate-end' : 'wrap'}>{`${name.padEnd(9)}${isPath ? shortPathOf(value, Math.max(8, outer - 4 - 9 - 4)) : value}`}</Text>
        {edit !== undefined && (
          <Button key={edit.key} plain label={edit.label} onPress={edit.press}>
            <Text color={CALM} weight="bold">
              {' ✎ '}
            </Text>
          </Button>
        )}
      </Box>
    )

    /** The work: tiles, the strip, then `between` (the NEW TASK and RESTORE keys), the tasks, the one chosen. */
    const workView = (width = room, between?: ReturnType<typeof keyButton>) => {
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
      /** The status light in front of a task's name: '● ', in its status color. */
      const lightCells = 2
      /** The chevron at a card's right end: ' ▾ ' closed, ' ▴ ' open. */
      const chevronCells = 3
      /** Inside a card's frame: the border and one cell of padding each side. */
      const innerCells = width - 4
      /** Each git key after the chevron (' ✓ ' commit, ' ↑ ' push), kept on every card so the names line up. */
      const keyCells = 3
      /**
       * The executor's context fill before the chevron (' ctx 45%'), blank where
       * unknown: kept on every card so the cards stay one size. Live: grey. Kept
       * from its last report (no live executor, or one that reported and waits): dim.
       */
      /** SNAPSHOT in the open card (it was 📸 on the row): in a session-mode manager. */
      const isSnapshotKey = here.isManager && here.mode === 'session'
      const ctxCells = 9
      /** The hand-off key after the chevron, before ✓ and ↑ (' 🤝 ', the emoji two cells wide): on every card while hand-off is on, none while off. */
      const handoffCells = isHandoffOn() ? 4 : 0
      /**
       * The report inbox key before 🤝 (' ✉ n ', amber) on a card with reports held; its slot is kept blank on every
       * card of a session-mode manager, so no row shifts when ✉ comes or goes. While it shows, the card is locked:
       * 🤝 ✓ ↑ and the open card's keys are dim.
       */
      const mailCells = here.isManager && here.mode === 'session' ? 5 : 0
      /** The task's edge colour as a small square in front of its name ('■ '): the colour its parts get in the conversation. */
      const swatchCells = 2
      /** ARCHIVE and DELETE in the open card (delete was 🗑 on the row): in the manager. The row keeps only 🤝, ✓ and ↑. */
      const isDeleteKey = here.isManager
      const idCells = Math.max(8, innerCells - lightCells - swatchCells - ctxCells - chevronCells - 2 * keyCells - handoffCells - mailCells)
      const ctxText = (id: string) => {
        // Reports written and not given to the manager yet: said in place of the fill, in amber, until they are.
        const unsent = here.unsent[id.toLowerCase()] ?? 0
        if (unsent > 0) return <Text color={AMBER}>{`${unsent} unsent`.padStart(ctxCells)}</Text>
        // The outcome of the last ✓ / ↑ press, for a few minutes: green ✓ pushed / ✓ commit, red ✗ push / ✗ commit.
        const mark = here.gitMarks[id.toLowerCase()]
        if (mark !== undefined && Date.now() - mark.at < GIT_MARK_MS) return <Text color={mark.isOk ? GREEN : RED}>{mark.text.padStart(ctxCells)}</Text>
        const live = here.ctx[id]
        const kept = here.board.lastCtx[id]
        const fill = live ?? kept

        return <Text color={live !== undefined ? MUTED : TRACK}>{(fill === undefined ? '' : `ctx ${fill}%`).padStart(ctxCells)}</Text>
      }
      // The open card's detail is the board's, when the board read that task's progress.md.
      const openId = here.expanded !== undefined && here.expanded === chosen ? chosen : undefined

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
          {between}
          {tasks.length === 0 && (
            <Box marginTop={1}>
              <Text color={MUTED} wrap="wrap">
                No tasks yet. Press NEW TASK, or tell the manager below what you need.
              </Text>
            </Box>
          )}
          <Box flexDirection="column" marginTop={1}>
            {tasks.map(one => {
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
              const light = (
                <Text>
                  <Text color={look.color}>{'● '}</Text>
                  <Text color={edgeColourOf(one.id)}>{'■ '}</Text>
                </Text>
              )
              // A note about this task: 📝 at the end of its name (two cells taken from the name, so the row keeps its width).
              const hasNote = here.notes.some(note => note.task?.toLowerCase() === one.id.toLowerCase())
              const name = (
                <Text color={look.kind === 'done' ? MUTED : undefined} weight="bold">
                  {hasNote ? `${fit(one.id, idCells - 2).padEnd(idCells - 2)}📝` : fit(one.id, idCells).padEnd(idCells)}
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
                    if (isOk || !done.includes('(your answer)')) here.gitMarks[one.id.toLowerCase()] = { text: `${isOk ? '✓' : '✗'} ${kind === 'commit' ? 'commit' : isOk ? 'pushed' : 'push'}`, isOk, at: Date.now() }
                    for (const each of repos) here.git.set(each, { state: await readGit($, each).catch(() => undefined), at: Date.now() })
                    // The plan is marked done now: the key follows git again.
                    if (here.folder !== undefined) here.board = await readBoard($, here.folder, here.chosen)
                    $.ui.invalidate('ui.render')
                  })()
                }

                return (
                  <Button key={name} plain label={kind === 'commit' ? commitText(one.id) : pushText(one.id)} onPress={press}>
                    <Text color={isChecking ? MUTED : CALM} weight="bold">
                      {isChecking ? ' … ' : ` ${glyph} `}
                    </Text>
                  </Button>
                )
              }

              /**
               * The hand-off key. Pressable where the task has an executor (one
               * recorded in its brief, or one live), done tasks too: it puts
               * "Hand off <id>" in the prompt for the person to send. Else a
               * blank of its size, as an emoji cannot be drawn dim.
               */
              const handoffKey = () => {
                if (!isHandoffOn()) return null
                const hasExecutor = here.board.executors[one.id] !== undefined || here.board.sessions[one.id] !== undefined || here.ctx[one.id] !== undefined || here.live.has(one.id)
                if (!hasExecutor) return <Text>{' '.repeat(handoffCells)}</Text>
                // Locked (reports held for ✉): a blank of its size, as with no executor (an emoji cannot be drawn dim).
                if (isLocked) return <Text>{' '.repeat(handoffCells)}</Text>

                return (
                  <Button key={`handoff-${one.id}`} plain label={handoffText(one.id)} onPress={() => void pressHandoff($, one.id).catch(() => undefined)}>
                    <Text>{` ${HANDOFF_GLYPH} `}</Text>
                  </Button>
                )
              }

              /** The report inbox key: gives the held reports to the manager (whole, oldest first); then the card is unlocked. */
              const mailKey = () =>
                isLocked ? (
                  <Button key={`mail-${one.id}`} plain label={`Give the manager the ${held} held report(s) of ${one.id}`} onPress={() => void releaseHeld($, one.id).catch(() => undefined)}>
                    <Text color={AMBER} weight="bold">
                      {` ${MAIL_GLYPH} ${Math.min(held, 9)} `}
                    </Text>
                  </Button>
                ) : mailCells > 0 ? (
                  <Text color={TRACK}>{' '.repeat(mailCells)}</Text>
                ) : null

              return (
                // Every card is framed in its status color, open or closed; closed, it is the same three rows as every other.
                <Box key={`card-${one.id}`} borderStyle="round" borderColor={look.color} flexDirection="column" paddingX={1}>
                  <Box flexDirection="row">
                    {/* The light and name: in the manager a key of its own that starts a message for the task; elsewhere plain. */}
                    {here.isManager ? (
                      <Button key={`name-${one.id}`} plain label={`Write to ${one.id} (${look.word})`} onPress={address}>
                        {light}
                        {name}
                      </Button>
                    ) : (
                      <Box flexDirection="row">
                        {light}
                        {name}
                      </Box>
                    )}
                    {ctxText(one.id)}
                    {/* The chevron alone opens and closes the card. */}
                    <Button key={`task-${one.id}`} plain label={`${isOpen ? 'Close' : 'Open'} ${one.id}`} onPress={toggle}>
                      <Text color={isOpen ? look.color : MUTED} weight="bold">
                        {isOpen ? ' ▴ ' : ' ▾ '}
                      </Text>
                    </Button>
                    {mailKey()}
                    {handoffKey()}
                    {gitKey('commit')}
                    {gitKey('push')}
                  </Box>
                  {/*
                    The card's panel, first in the open card (README, Design: a panel). While
                    hand-off is on and the task names a repo, its title holds two tabs, TASK and
                    HAND-OFF: the chosen one filled, the other plain and pressable; the choice is
                    kept per card while the pane runs (here.panelTabs). TASK: where the task
                    works, when it was updated, its executor's agent id (whole, to resume it by)
                    and its session (the id to attach to, and whether it runs now); no ✎; then
                    its actions SNAPSHOT ("Snapshot <id>" in the prompt), ARCHIVE (a done
                    task, after a question) and DELETE (after a question). HAND-OFF: the repo's
                    hand-off settings, each row with ✎ (the setup), or one row "settings  not set
                    up yet" with its ✎; then its action ▶ HAND-OFF (what 🤝 does). A tab's
                    actions sit at its bottom-right (README, Design): a row's keys of one width (its widest
                    label, a cell each side: 3 × 12 + 2 gaps = 38, in a default panel's 41),
                    tinted by kind (DELETE red, ARCHIVE green, the rest CALM), dim with no press
                    where the action would be refused now; rows right-aligned, whole keys wrap.
                  */}
                  {isOpen && (() => {
                    const inner = width - 4
                    const place = isHandoffOn() ? handoffPlaceOf(one.id) : undefined
                    const hasHandoff = place?.folder !== undefined
                    const tab = hasHandoff && here.panelTabs[one.id] === 'handoff' ? 'handoff' : 'task'
                    const choose = (next: 'task' | 'handoff') => (): void => {
                      here.panelTabs[one.id] = next
                      $.ui.invalidate('ui.render')
                    }
                    const taskRows = [
                      ...(one.where !== '' && one.where !== '-' ? [['where', one.where]] : []),
                      ...(one.updated !== '' ? [['updated', one.updated]] : []),
                      ...(here.board.executors[one.id] !== undefined ? [['agent', here.board.executors[one.id] ?? '']] : []),
                      ...(here.board.sessions[one.id] !== undefined ? [['session', `${(here.board.sessions[one.id] ?? '').slice(0, 8)} · ${sessionStateOf(here.sessionsLive[one.id])}`]] : []),
                    ].map(([name, value]) => panelLine(name ?? '', value ?? '', inner, undefined, MUTED, name === 'where'))
                    // A tab's actions: one width per row (its widest label and a cell each side), right-aligned rows, whole keys wrap.
                    const room = inner - 4
                    const taskCells = keyCellsOf([SNAPSHOT_KEY, ARCHIVE_KEY, DELETE_KEY])
                    const playCells = keyCellsOf([HANDOFF_KEY])
                    const actionKey = (key: string, name: string, text: string, tint: string, press: (() => void) | undefined, cells: number) => ({
                      label: ' '.repeat(cells),
                      // A plain label is centred in its key; a label with a prefix (≡ + ▶) sits left, one cell in, its sign in front (README, Design).
                      draw: () => keyOf([{ key, name, text: labelIn(text, cells), ...(press === undefined ? {} : { press }) }], tint),
                    })
                    const actionsOf = (name: string, keys: ReturnType<typeof actionKey>[]) =>
                      keyRowsOf(keys, room).map((row, at) => (
                        <Box key={`${name}-${one.id}-${at}`} flexDirection="row" justifyContent="flex-end" columnGap={1}>
                          {row.map(key => key.draw())}
                        </Box>
                      ))
                    const taskKeys = [
                      ...(isSnapshotKey ? [actionKey(`snapshot-${one.id}`, snapshotText(one.id), SNAPSHOT_KEY, CALM, isLocked ? undefined : () => void $.prompt.fill({ text: snapshotText(one.id) }).catch(() => undefined), taskCells)] : []),
                      ...(isDeleteKey
                        ? [
                            actionKey(`archive-${one.id}`, `Archive ${one.id}`, ARCHIVE_KEY, GREEN, archiveRefusalOf(one.id, one.status, here.sessionsLive[one.id]) === undefined ? () => void archiveTask($, one.id).then(said => $.ui.toast(said)).catch(() => undefined) : undefined, taskCells),
                            actionKey(`delete-${one.id}`, `Delete ${one.id}`, DELETE_KEY, RED, deleteRefusalOf(one.id, here.sessionsLive[one.id]) === undefined ? () => void deleteTask($, one.id).then(said => $.ui.toast(said)).catch(() => undefined) : undefined, taskCells),
                          ]
                        : []),
                    ]
                    if (taskRows.length === 0 && taskKeys.length === 0 && !hasHandoff) return null
                    const target = place?.folder ?? ''
                    // A task folder's entry made by the mod at the start counts as not set up yet: the person sets each task's own.
                    const parts = place !== undefined && isHandoffSetFor(here.places, place) ? settingsPartsOf(here.places, target) : undefined
                    const edit = (row: string) => ({ key: row === 'notes' ? `handoff-setup-${one.id}` : `handoff-setup-${one.id}-${row}`, label: `${parts === undefined ? 'Set up' : 'Change'} hand-off settings for ${target}`, press: () => void changeHandoffSettings($, one.id, target).catch(() => undefined) })
                    // The HAND-OFF tab's action: ▶ HAND-OFF does what 🤝 does (dim, no press, where 🤝 is blank: no executor).
                    const hasExecutor = here.board.executors[one.id] !== undefined || here.board.sessions[one.id] !== undefined || here.ctx[one.id] !== undefined || here.live.has(one.id)
                    const playKeys = [actionKey(`handoff-key-${one.id}`, handoffText(one.id), HANDOFF_KEY, CALM, hasExecutor && !isLocked ? () => void pressHandoff($, one.id).catch(() => undefined) : undefined, playCells)]
                    const settingsRows =
                      parts === undefined
                        ? [panelLine('settings', 'not set up yet', inner, edit('notes'), AMBER)]
                        : [
                            panelLine('notes', parts.folder, inner, edit('notes')),
                            panelLine('steps', parts.steps, inner, edit('steps')),
                            panelLine('commits', parts.commits, inner, edit('commits')),
                            panelLine('auto', parts.auto === undefined ? 'off' : `${parts.auto}%`, inner, edit('auto')),
                          ]
                    const handoffRows = [...settingsRows, ...actionsOf('handoff-play', playKeys)]
                    const titles = hasHandoff
                      ? [
                          { title: 'TASK', key: `panel-tab-task-${one.id}`, name: `Show the task of ${one.id}`, isOn: tab === 'task', press: choose('task') },
                          { title: 'HAND-OFF', key: `panel-tab-handoff-${one.id}`, name: `Show the hand-off settings of ${one.id}`, isOn: tab === 'handoff', press: choose('handoff') },
                        ]
                      : 'TASK'

                    return panelOf(`task-panel-${one.id}`, titles, tab === 'handoff' ? handoffRows : [...taskRows, ...actionsOf('card-keys', taskKeys)])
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
                    const empty = (what: string) => [<Text key={`progress-empty-${one.id}`} color={MUTED}>{what}</Text>]
                    const rows =
                      tab === 'now'
                        ? detail.now === ''
                          ? empty('Nothing under Now.')
                          : [<Text key={`progress-now-${one.id}`} wrap="wrap">{cappedOf(detail.now, NOW_CAP)}</Text>]
                        : tab === 'next'
                          ? detail.next.length === 0
                            ? empty('Nothing under Next.')
                            : detail.next.slice(0, ASK_CAP).map((item, at) => <Text key={`next-${one.id}-${at}`} color={MUTED} wrap="wrap">{`${at + 1}. ${cappedOf(item, LINE_CAP)}`}</Text>)
                          : asks === 0
                            ? empty('No open questions.')
                            : [
                                ...detail.questions.slice(0, ASK_CAP).map((question, at) => <Text key={`ask-${one.id}-${at}`} color={AMBER} wrap="wrap">{`${at + 1}. ${cappedOf(question, LINE_CAP)}`}</Text>),
                                ...(asks > ASK_CAP ? [<Text key={`ask-more-${one.id}`} color={MUTED}>{`… ${asks - ASK_CAP} more questions in progress.md`}</Text>] : []),
                              ]

                    return panelOf(`progress-panel-${one.id}`, tabs, rows)
                  })()}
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
    const folderLine = (name: string, path: string, key: string, label: string, press: () => void, ink: string = MUTED) => panelLine(name, path, room - FRAME_CELLS, { key, label, press }, ink)

    // Hand-off found and not asked yet: one card above the keys asks whether to use it here.
    const isAsking = here.hasHandoff && here.handoffChoice === undefined
    const askHandoff = isAsking && (
      <Box flexDirection="column" marginBottom={1}>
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

    // NEW TASK and RESTORE: one width (the longer label and a cell each side), labels left-aligned one cell in (README, Design), no fill.
    const keyCellsAll = keyCellsOf([NEW_TASK, RESTORE_KEY])
    /**
     * NEW TASK and RESTORE, under the status strip and above the cards, whole,
     * in as many rows as the pane's width needs; then the snapshot list RESTORE opened.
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
            <Text color={MUTED}>{note.isPinned ? ` ${PIN_GLYPH} ` : ' ○  '}</Text>
          </Button>
          <Box flexGrow={1} flexShrink={1}>
            <Text color={note.isPinned ? undefined : MUTED} wrap="wrap">
              {isWhole || !isLong ? shown : fitCells(shown, noteCells)}
            </Text>
          </Box>
          {isLong ? (
            <Button key={`note-text-${at}`} plain label={`${isWhole ? 'Shorten' : 'Show whole'}: ${note.text}`} onPress={toggleWhole}>
              <Text color={MUTED}>{isWhole ? ' ▾ ' : ' ▸ '}</Text>
            </Button>
          ) : (
            <Box width={3} flexShrink={0} />
          )}
          <Button key={`note-delete-${at}`} plain label={`Delete the note: ${note.text}`} onPress={() => void changeNote($, note, 'delete', new Date()).catch(() => undefined)}>
            <Text color={MUTED}>{' ✕ '}</Text>
          </Button>
        </Box>
      )
    }
    // NOTES in a dim rounded box of its own, under the FOLDER panel: the header (count, ▼ / ▲) and ＋, which puts "/dispatch note " in the prompt.
    const notesSection = here.isManager && (
      <Box key="notes" flexDirection="column" borderStyle="round" borderColor={TRACK} paddingX={1} marginTop={1}>
        <Box flexDirection="row">
          <Box flexGrow={1} flexShrink={1}>
            <Button key="notes-toggle" plain label={`${here.isNotesOpen ? 'Close' : 'Open'} the notes`} onPress={() => {
              here.isNotesOpen = !here.isNotesOpen
              $.ui.invalidate('ui.render')
            }}>
              <Text color={MUTED} weight="bold">{`📝 NOTES (${here.notes.length}) ${here.isNotesOpen ? '▲' : '▼'}`}</Text>
            </Button>
          </Box>
          <Button key="notes-add" plain label="Add a note" onPress={() => void $.prompt.fill({ text: NOTE_COMMAND }).catch(() => undefined)}>
            <Text color={MUTED} weight="bold">{' ＋ '}</Text>
          </Button>
        </Box>
        {here.notes.map((note, at) => (note.isPinned || here.isNotesOpen ? noteRow(note, at) : null))}
      </Box>
    )
    const workKeys = (
      <Box flexDirection="column">
        {keyRowsOf(
          (() => {
            const keys: { key: string; name: string; text: string; tint: string; press: () => void }[] = [
              { key: 'new-task', name: 'New task', text: NEW_TASK, tint: GREEN, press: newTask },
              ...(here.mode === 'session'
                ? [
                    {
                      key: 'restore',
                      name: 'Restore a snapshot',
                      text: RESTORE_KEY,
                      tint: CALM,
                      press: () => {
                        if (here.isRestoreOpen) {
                          here.isRestoreOpen = false
                          $.ui.invalidate('ui.render')

                          return
                        }
                        void openRestoreList($).catch(() => undefined)
                      },
                    },
                  ]
                : []),
            ]

            return keys.map(one => {
              const label = labelIn(one.text, keyCellsAll)

              return { label, draw: () => keyButton(one.key, one.name, label, one.tint, one.press) }
            })
          })(),
          room - FRAME_CELLS,
        ).map((row, at) => (
          <Box key={`top-keys-${at}`} flexDirection="row" columnGap={1}>
            {row.map(one => one.draw())}
          </Box>
        ))}
        {/* ≡ RESTORE pressed: the snapshots under the task root, newest first; one pressed is restored. */}
        {here.mode === 'session' && here.isRestoreOpen && here.restoreList.length > 0 && (
          <Box flexDirection="column" borderStyle="round" borderColor={CALM} paddingX={1}>
            <Text color={CALM} weight="bold">
              RESTORE A SNAPSHOT
            </Text>
            {here.restoreList.map(path => (
              <Button key={`restore-${folderNameOf(path)}`} plain label={`Restore ${path}`} onPress={() => void chooseSnapshot($, path).catch(() => undefined)}>
                <Text color={GREEN} wrap="truncate-middle">{`▸ ${folderNameOf(path)}`}</Text>
              </Button>
            ))}
          </Box>
        )}
      </Box>
    )

    // Top to bottom, with the gap the pane's frame once took and no frame line (two cells each side, a row above and below; each section has its own frame): the FOLDER panel (manager folder and task root, each with ✎), a note, the counters and the status strip, NEW TASK and RESTORE, the cards.
    /**
     * The tab row at the top of the frame: one round key per module, the
     * chosen one bright, then the chosen tab's name. A module other than the
     * manager draws everything under it (a throw there is said in one line).
     */
    const modules = paneModules()
    const chosen = modules.find(one => one.id === here.tab) ?? modules[0]
    // Icons (pixels in half blocks) with their label where every module's fits (its width and a gap each); a narrower pane gets one glyph per tab.
    const iconWidthOf = (one: (typeof modules)[number]): number | undefined => (one.pixels === undefined ? undefined : pixelCellsOf(one.pixels))
    const tabCells = modules.map(one => {
      const width = iconWidthOf(one)

      return width === undefined ? 2 : Math.max(one.label.length, width)
    })
    const isIconTabs = room - FRAME_CELLS + TAB_GAP >= tabCells.reduce((sum, cells) => sum + cells + TAB_GAP, 0)
    const tabRow = (
      <Box key="tab-row" flexDirection="column">
        <Box flexDirection="row" columnGap={isIconTabs ? TAB_GAP : 1}>
          {modules.slice(0, isIconTabs ? modules.length : Math.max(1, Math.floor((room - FRAME_CELLS + 1) / 3))).map((one, at) => {
            const isChosen = one.id === chosen?.id
            // The whole icon is the key: one Text of its rows (its colour, dimmed when not chosen), its English label under it.
            const cells = tabCells[at] ?? 8
            const dimTo = isChosen ? undefined : PANE_DIM
            const width = iconWidthOf(one) ?? 0
            const pad = Math.floor((cells - width) / 2)
            // What waits for the person: a badge on the top-right corner, amber; while the tab's work runs, a lit snake round the outline (bright even when not chosen).
            const badge = badgeTextOf(one.badge?.() ?? 0)
            const isBusy = one.outline !== undefined && one.busy?.() === true
            const icon = one.pixels !== undefined && isBusy && one.outline !== undefined ? litOf(one.pixels, one.outline, snakeAtOf(one.outline.length, SNAKE_STEP_MS, Date.now()), SNAKE_COLOUR) : one.pixels
            const lines = isIconTabs && icon !== undefined ? pixelLinesOf(icon, dimTo, [LIT]) : undefined
            const right = Math.max(0, cells - pad - width)

            return (
              <Button key={`tab-${one.id}`} plain label={`Show the ${one.title} tab${badge === '' ? '' : ` (${badge} waiting)`}`} onPress={() => void chooseTab($, one.id).catch(() => undefined)}>
                {lines === undefined ? (
                  <Text color={isChosen ? CALM : TRACK} weight={isChosen ? 'bold' : undefined}>
                    {` ${one.icon}`}
                    {badge === '' ? '' : <Text color={AMBER} weight="bold">{badge}</Text>}
                  </Text>
                ) : (
                  <Text>
                    {lines.flatMap((runs, y) => {
                      // The badge takes the right margin first, then the icon's last cells on its top row.
                      const corner = y === 0 ? badge : ''
                      const shown = corner === '' ? runs : trimRunsOf(runs, Math.max(0, corner.length - right))

                      return [
                        ' '.repeat(pad),
                        ...shown.map((run, x) => (
                          <Text key={`icon-${one.id}-${y}-${x}`} {...(run.colour === undefined ? {} : { color: run.colour })} {...(run.background === undefined ? {} : { backgroundColor: run.background })}>
                            {run.text}
                          </Text>
                        )),
                        ' '.repeat(Math.max(0, right - corner.length)),
                        ...(corner === '' ? [] : [<Text key={`badge-${one.id}`} color={AMBER} weight="bold">{corner}</Text>]),
                        '\n',
                      ]
                    })}
                    <Text color={isChosen ? CALM : TRACK} weight={isChosen ? 'bold' : undefined}>
                      {centredOf(one.label, cells)}
                    </Text>
                  </Text>
                )}
              </Button>
            )
          })}
        </Box>
        <Text color={MUTED}>{`── ${chosen?.title ?? 'manager'} `.padEnd(room - FRAME_CELLS, '─')}</Text>
      </Box>
    )
    const moduleView = (() => {
      if (chosen === undefined) return undefined
      try {
        return drawModule($, e, chosen.id, room - FRAME_CELLS)
      } catch (error) {
        return <Text color={AMBER} wrap="wrap">{`The ${chosen.title} tab could not be drawn: ${errorTextOf(error)}`}</Text>
      }
    })()
    if (moduleView !== undefined) {
      return (
        <Box key="pane-frame" flexDirection="column" paddingX={2} paddingY={1}>
          {tabRow}
          <Box key={`tab-view-${chosen?.id ?? ''}`} flexDirection="column" marginTop={1}>
            {moduleView as never}
          </Box>
        </Box>
      )
    }

    return (
      <Box key="pane-frame" flexDirection="column" paddingX={2} paddingY={1}>
        {tabRow}
        {askHandoff}
        {/* The FOLDER panel, always shown: the manager folder and (session mode) the task root, each with its own ✎; long paths keep their end. */}
        {panelOf('folder-box', 'FOLDER', [
          folderLine('manager', here.folder ?? '', 'folder-manager-edit', 'Change the manager folder', editManager),
          here.mode === 'session' && folderLine('tasks', here.isPicking ? 'choosing…' : (here.taskRoot ?? 'not chosen yet'), 'folder-tasks-edit', 'Change where task folders go', tasksRoot, here.taskRoot === undefined && !here.isPicking ? AMBER : MUTED),
        ])}
        {here.mode === 'session' && here.note !== '' && (
          <Box paddingLeft={1}>
            <Text color={AMBER} wrap="wrap">
              {here.note}
            </Text>
          </Box>
        )}
        {notesSection}
        <Box marginTop={1}>{workView(room - FRAME_CELLS, workKeys)}</Box>
      </Box>
    )
}

/** The manager tab's icon: a compass, its ring and needle, in amber (8 × 8 pixels in half blocks). */
export const MANAGER_ICON: PixelIcon = {
  rows: ['..####..', '.#....#.', '#..##..#', '#.####.#', '#..##..#', '#..##..#', '.#....#.', '..####..'],
  palette: { '#': '#e0af68' },
}

/** The manager's own view, as a module (drawn by drawManagerPane). */
export function managerModule(): PaneModule {
  return { id: 'manager', icon: '🧭', title: 'manager', label: 'Manager', pixels: MANAGER_ICON }
}

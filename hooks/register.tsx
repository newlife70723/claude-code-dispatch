import { drawPane, drawableOf } from './shell/pane'
import { SECRETARY, logSecretary, proposeCapability, registerSecretaryTools, secretaryDelete, secretaryHere, secretaryNoteOf } from './core/secretary'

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
// The code lives in hooks/core/* (the engine-facing pieces) and hooks/modules/* (what the pane shows); this file registers the hooks.
import type { Register } from 'claude-code'
import type { Look, Note } from './core/types'
import { commitText, dirOf, handoffText, isDone, isGitReady, lookOf, needsPerson, pushText, rankOf, readBoard, taskPrefix } from './core/board'
import { rootOf } from './core/config'
import { AMBER, DISMISSED, GREEN, HANDOFF_GLYPH, MUTED, PANE, PIN_GLYPH, REPO_MD_CHOICE, REPO_MD_ENV, RETRY_MS, SENT_REF_NUMBER, SNAPSHOTS, TITLE, TOOL_PREFIX, WIDTH, here } from './core/constants'
import { checkContext, contextTokensOf, keepLastCtx } from './core/context'
import { deleteRefusalOf, deleteTask } from './core/delete'
import { centredOf, keyRowsOf, shortPathOf } from './core/draw'
import { checkGit, readGit } from './core/git'
import { autoNoteFor, changeHandoffSettings, checkPlaces, checkSetupWatch, chooseHandoff, findHandoff, handoffPlaceOf, isHandoffOn, isHandoffSetFor, pressHandoff, selfAutoNote, settingsPartsOf } from './core/handoff'
import { assign, browseTaskRoot, chooseMode, chooseModel, chooseTaskRoot, listText, openPane, pickFolder, readModuleSettings, settle } from './core/manager'
import { edgeColourOf, publishMarks } from './core/marks'
import { commitByPlan, pushByPlan } from './core/plans'
import { refresh } from './core/refresh'
import { agentTaskOf, countOf, errorTextOf, keepAgent, keepSent, nextRef, noteReport, refTaskOf, seeRef, sendNote } from './core/refs'
import { checkSessions, deliverReports, keepSelfCtx, selfNoteOf, selfReport, selfTask, serveTool, sessionStateOf } from './core/reports'
import { keepExecutorFiles } from './core/rules'
import { taskFolderOf } from './core/sessions'
import { chooseSnapshot, folderNameOf, isFullPath, openRestoreList, packSnapshot, restoreSnapshot, snapshotArgsOf, snapshotText } from './core/snapshots'
import { cellsOf, fit, fitCells, join } from './core/util'
import { addNote, changeNote, readNotes } from './manager/notes'
import { chooseTab, refreshModules } from './core/tabs'

/** The id of the hand-off mod's setup popup (its pane), as that mod opens it. */
const HANDOFF_SETUP_PANE = 'hand-off-setup'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command
      .register({ name: 'dispatch', description: "The manager folder: its tasks; setup [folder] chooses it, show <id> opens a task, handoff on|off the » key, model [opus|sonnet|haiku|fable|inherit] the executors' model, executors [session|subagent] how they run, taskroot [folder] where new task folders go, repomd on|off whether executors read their repos' CLAUDE.md" })
      .catch(() => undefined)
    await settle($, true).catch(() => undefined)
    // The secretary session: its own tools.
    if (!here.isManager && (await selfTask($).catch(() => '')) === SECRETARY) await registerSecretaryTools($).catch(() => undefined)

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
    // The modules switched on or off in the settings take effect at /dispatch, no restart needed.
    await readModuleSettings($).catch(() => undefined)
    if (here.folder === undefined) {
      await openPane($)

      return { text: 'No manager folder yet: choose one in the DISPATCH pane.' }
    }
    const handoff = /^handoff\b\s*(.*)$/i.exec(args)
    if (handoff !== null) {
      const word = (handoff[1] ?? '').trim().toLowerCase()
      if (word !== 'on' && word !== 'off') return { text: `Hand-off in DISPATCH is ${here.handoffChoice ?? 'not chosen yet'}. /dispatch handoff on|off changes it.` }
      await chooseHandoff($, word)
      await findHandoff($).catch(() => undefined)

      return {
        text:
          word === 'off'
            ? `Hand-off in DISPATCH is off: no ${HANDOFF_GLYPH} key on the cards.`
            : here.hasHandoff
              ? `Hand-off in DISPATCH is on: ${HANDOFF_GLYPH} on each task card.`
              : `Hand-off in DISPATCH is on, but the hand-off mod is not installed: no ${HANDOFF_GLYPH} key until it is.`,
      }
    }
    const model = /^model\b\s*(.*)$/i.exec(args)
    if (model !== null) return chooseModel($, (model[1] ?? '').trim().toLowerCase())
    const executors = /^executors\b\s*(.*)$/i.exec(args)
    if (executors !== null) return chooseMode($, (executors[1] ?? '').trim().toLowerCase())
    const taskRoot = /^taskroot\b\s*(.*)$/i.exec(args)
    if (taskRoot !== null) {
      const word = (taskRoot[1] ?? '').trim()
      if (word === '') return { text: here.taskRoot === undefined ? 'No task folder root yet: new tasks go to the manager\'s tasks folder. /dispatch taskroot <folder> chooses one.' : `New task folders go to ${here.taskRoot}\\<task id>.` }

      return { text: await chooseTaskRoot($, word) }
    }
    const repoMd = /^repomd\b\s*(.*)$/i.exec(args)
    if (repoMd !== null) {
      const word = (repoMd[1] ?? '').trim().toLowerCase()
      const now = (await $.store.get(REPO_MD_CHOICE).catch(() => undefined)) === 'off' ? 'off' : 'on'
      if (word !== 'on' && word !== 'off') return { text: `Executor sessions read their repos' CLAUDE.md: ${now}. /dispatch repomd on|off changes it.` }
      await $.store.set(REPO_MD_CHOICE, word).catch(() => undefined)
      if (here.folder !== undefined) await keepExecutorFiles($, here.folder).catch(() => undefined)

      return { text: `Executor sessions read their repos' CLAUDE.md: ${word} (from the next start of each; ${REPO_MD_ENV} in executor-settings.json).` }
    }
    const snapshot = /^snapshot\b\s*(.*)$/i.exec(args)
    if (snapshot !== null) {
      const asked = snapshotArgsOf(snapshot[1] ?? '')
      if (asked.target === '') return { text: 'Usage: /dispatch snapshot <task id | task folder> [hand-off note] [--repo <full path> | --no-repo]' }
      here.board = await readBoard($, here.folder, here.chosen)
      const known = here.board.tasks.find(task => task.id.toLowerCase() === asked.target.toLowerCase())
      const dir = isFullPath(asked.target) ? asked.target : known !== undefined ? dirOf(known.id) : asked.target
      const packed = await packSnapshot($, dir, {
        ...(known === undefined ? {} : { id: known.id }),
        ...(asked.note === undefined ? {} : { note: asked.note }),
        ...(asked.repo === undefined ? {} : { repo: asked.repo }),
        ...(asked.isNoRepo === true ? { isNoRepo: true } : {}),
      })

      return { text: packed.text }
    }
    const restore = /^restore\b\s*(.*)$/i.exec(args)
    if (restore !== null) {
      const words = [...(restore[1] ?? '').matchAll(/"([^"]*)"|(\S+)/g)].map(match => match[1] ?? match[2] ?? '')
      const isAnyway = words.at(-1)?.toLowerCase() === 'anyway'
      const path = (isAnyway ? words.slice(0, -1) : words).join(' ').trim()
      if (path === '') {
        await openRestoreList($)
        await openPane($)

        return { text: here.restoreList.length === 0 ? `No snapshots in ${here.taskRoot === undefined ? '<task root>' : join(here.taskRoot, SNAPSHOTS)} yet.` : 'Choose a snapshot in the DISPATCH pane.' }
      }
      here.board = await readBoard($, here.folder, here.chosen)

      return { text: await restoreSnapshot($, path, isAnyway) }
    }
    const show = /^show\s+(.+)$/i.exec(args)
    if (show !== null) here.chosen = (show[1] ?? '').trim()
    // /dispatch tab <id>: shows that tab of the pane (manager, jira, …).
    const tabbed = /^tab\s+(\S+)$/i.exec(args)
    if (tabbed !== null) return { text: await chooseTab($, tabbed[1] ?? '') }
    // /dispatch note [<id>] <text>: a note at the end of notes.md.
    const noted = /^note\s+(.+)$/is.exec(args)
    if (noted !== null) return { text: await addNote($, noted[1] ?? '', new Date()) }
    // /dispatch close: no card open (the way back where an open card cannot be drawn).
    if (/^close$/i.test(args)) here.expanded = undefined
    // A new look: the session list is read once, then shared by the cards and the tabs.
    here.sessionsRead = undefined
    here.board = await readBoard($, here.folder, here.chosen)
    await readNotes($).catch(() => undefined)
    await refreshModules($).catch(() => undefined)
    // /dispatch reads git, the executors' context and whether hand-off is there again too.
    await checkContext($).catch(() => undefined)
    await publishMarks($).catch(() => undefined)
    if (here.isManager) await findHandoff($).catch(() => undefined)
    await checkSetupWatch($).catch(() => undefined)
    await checkPlaces($).catch(() => undefined)
    if (here.isManager && here.mode === 'session') await checkSessions($).catch(() => undefined)
    await deliverReports($).catch(() => undefined)
    await checkGit($, true).catch(() => undefined)
    // The task named opens its card; a name that matches no task (/dispatch show none) closes every card, as /dispatch close does.
    const isShown = show !== null && here.board.chosen?.toLowerCase() === here.chosen?.toLowerCase()
    if (isShown) here.expanded = here.board.chosen
    if (show !== null && !isShown) here.expanded = undefined
    $.ui.invalidate('ui.render')
    if (!here.isManager) return { text: `Manager folder: ${here.folder}\n${listText(here.board)}\nStart Claude there to work as the manager.` }
    await $.ui.open({ id: PANE, title: TITLE, columns: WIDTH, backgroundColor: 'transparent' }).catch(() => undefined)
    if (show !== null) return { text: isShown ? `The pane shows ${here.board.chosen ?? ''}, its card open.` : `No task "${(show[1] ?? '').trim()}": every card is closed.` }
    if (/^close$/i.test(args)) return { text: 'Every card is closed.' }

    return { text: listText(here.board) }
  })

  // Observe only: a subagent's model response says how full its context is. The stream and its result pass unchanged.
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    // The model each loop runs on: an executor's fill is measured against its own model's window.
    if (here.isManager && e.agentId === undefined) here.mainModel = e.model
    // An executor session keeps its fill in its task's ctx.json as it works (the manager's card reads it).
    if (!here.isManager && e.agentId === undefined && here.self !== undefined && here.self.task !== '') await keepSelfCtx($, here.self.task).catch(() => undefined)
    if (here.isManager && e.agentId !== undefined) here.agentModels.set(e.agentId, e.model)
    if (here.isManager && e.agentId !== undefined && result?.usage) {
      here.agentTokens.set(e.agentId, contextTokensOf(result.usage))
      // It answers again (resumed): its number is live once more.
      here.reported.delete(e.agentId)
    }

    return result
  })

  // Reference numbers, in the manager session: the person's message gets the
  // next number as a hidden context line, with the numbers to use for messages
  // to executors. Only the person's own Enter: a hand-back or a task
  // notification reaches the model as a queued delivery, and no context this
  // hook attached to one was ever seen there (the executor's STATUS line
  // carries the number instead). Any failure lets the prompt through as it was.
  on('prompt.submit', async ($, e, next) => {
    // An executor session: every prompt (the manager's message, a hand-off's fresh start) says whose task it is, and that nobody is there.
    if (!here.isManager && e.command === undefined) {
      const task = await selfTask($).catch(() => '')
      if (task === '') return next(e)
      if (task === SECRETARY && here.folder !== undefined) {
        // Which request it works on now, for its log.
        const asked = /\[secretary\] request (r[0-9a-z]+)/i.exec(e.text)?.[1]
        if (asked !== undefined) secretaryHere.request = asked

        return next({ ...e, context: [...(e.context ?? []), secretaryNoteOf(here.folder)] })
      }

      return next({ ...e, context: [...(e.context ?? []), selfNoteOf(task, taskFolderOf(task))] })
    }
    if (!here.isManager || e.command !== undefined) return next(e)
    const note = await (async (): Promise<string | undefined> => {
      if (e.origin.kind !== 'composer' || e.isMeta === true) return undefined
      const number = await nextRef($, 'person', e.text)

      return [
        `Reference number of this exchange: #${number} (from the dispatch mod). Write it in this reply's tag lines: "── [<id>] #${number} ──", and "── #${number} ──" for text about no task.`,
        sendNote(number + 1, true),
      ].join(' ')
    })().catch(() => undefined)

    return next(note === undefined ? e : { ...e, context: [...(e.context ?? []), note] })
  })

  // Observe only (the call's input is never changed, so auto mode's review
  // stands): a message the manager sends an executor (Agent starting one,
  // SendMessage to one) carries "[#<n>] " the manager wrote; the mod keeps
  // which number went to which task, writes refs.md, and tells the manager
  // the next number with the result.
  // An executor whose context reached its task's auto hand-off fill reads a note after its next tool result: once per crossing, never for any other agent or the manager's main loop (a subagent's fill is measured here; an executor session measures its own).
  on('tool.call', async ($, e, next) => {
    // The manager's own tools (session mode): answered here.
    if (here.isManager && e.agentId === undefined && e.tool.startsWith(TOOL_PREFIX)) {
      const answer = await serveTool($, e.tool.slice(TOOL_PREFIX.length), e as unknown as Record<string, unknown>).catch((error: unknown) => `dispatch: ${String(error)}`)

      return { result: answer }
    }
    if (here.isManager && e.agentId !== undefined) {
      const done = await next(e)
      if (done.deny !== undefined) return done
      const note = await autoNoteFor($, e.agentId).catch(() => undefined)

      return note === undefined ? done : { ...done, context: [...(done.context ?? []), note] }
    }
    // The secretary session: its own tools answered here; every tool call goes into its log (by the mod, not the model).
    if (!here.isManager && e.agentId === undefined && here.self?.task === SECRETARY && here.folder !== undefined) {
      const folder = here.folder
      const call = e as unknown as Record<string, unknown>
      const tool = String(e.tool)
      const own = tool === `${TOOL_PREFIX}secretary_delete` ? await secretaryDelete($, call).catch((error: unknown) => `dispatch: ${String(error)}`) : tool === `${TOOL_PREFIX}propose_capability` ? await proposeCapability($, call, 'secretary').catch((error: unknown) => `dispatch: ${String(error)}`) : undefined
      const done = own === undefined ? await next(e) : { result: own }
      const input = JSON.stringify(Object.fromEntries(Object.entries(call).filter(([key]) => !['tool', 'agentId', 'toolUseId'].includes(key)))).slice(0, 400)
      await logSecretary($, folder, { event: 'tool', request: secretaryHere.request ?? '-', tool: e.tool, input, denied: done.deny ?? undefined, result: String(done.result ?? '').slice(0, 300) }).catch(() => undefined)

      return done
    }
    // An executor running as its own session: its own fill against its task's auto hand-off fill.
    if (!here.isManager && e.agentId === undefined) {
      const done = await next(e)
      if (done.deny !== undefined) return done
      const task = await selfTask($).catch(() => '')
      const note = task === '' ? undefined : await selfAutoNote($, task).catch(() => undefined)

      return note === undefined ? done : { ...done, context: [...(done.context ?? []), note] }
    }
    if (!here.isManager || e.agentId !== undefined || (e.tool !== 'Agent' && e.tool !== 'SendMessage')) return next(e)
    const call = e as unknown as Record<string, unknown>
    const seen = await (async () => {
      const text = call[e.tool === 'Agent' ? 'prompt' : 'message']
      if (typeof text !== 'string') return undefined
      const live = await $.agent.list().catch(() => [])
      const task = refTaskOf(here.board, live, call) ?? (e.tool === 'SendMessage' && typeof call.to === 'string' ? await agentTaskOf($, call.to.trim(), live) : undefined)
      if (task === undefined) return undefined
      const number = SENT_REF_NUMBER.exec(text)?.[1]
      if (number === undefined) return { task, number: undefined }
      await seeRef($, Number(number), `to ${task}`, text)
      await keepSent($, task, Number(number))

      return { task, number: Number(number) }
    })().catch(() => undefined)
    const done = await next(e)
    if (seen === undefined || done.deny !== undefined) return done
    const note = await (async () => {
      // An executor just started: its agent id, from the result, belongs to the task.
      if (e.tool === 'Agent') {
        const agentId = /agentId["']?\s*[:=]\s*["']?([A-Za-z0-9_-]+)/.exec(JSON.stringify(done.result ?? ''))?.[1]
        if (agentId !== undefined) await keepAgent($, agentId, seen.task)
      }
      const following = sendNote((await countOf($)) + 1, false)

      return seen.number === undefined ? `This message to ${seen.task} carried no "[#<n>]". ${following}` : following
    })().catch(() => undefined)

    return note === undefined ? done : { ...done, context: [...(done.context ?? []), note] }
  })

  // Observe only: a subagent's turn ended (an executor reported); its last fill is kept in its task folder, and its report gets a "from" line in refs.md.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (here.isManager && e.agentId !== undefined) await keepLastCtx($, e.agentId).catch(() => undefined)
    if (here.isManager && e.agentId !== undefined) await noteReport($, e.agentId, e.answer).catch(() => undefined)
    // An executor session's own turn ended: its answer is its report.
    if (!here.isManager && e.agentId === undefined && e.reason === 'answer') await selfReport($, e.answer).catch(() => undefined)

    return done
  })

  // Closed by the person while nothing is assigned: it opens by itself no more (/dispatch opens it).
  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person' && here.folder === undefined) await $.store.set(DISMISSED, true).catch(() => undefined)
    // Closed while moving an assigned manager: the folder stays, and the pane shows the tasks again.
    if (e.id === PANE && here.folder !== undefined) here.isChoosing = false
    // Hand-off's setup popup closed: saved (its file is written before it closes) or cancelled; look once now.
    if (e.id === HANDOFF_SETUP_PANE && here.setupWatch !== undefined) {
      const closed = await next(e)
      here.setupWatch.until = 0
      await checkSetupWatch($).catch(() => undefined)

      return closed
    }

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    // Whatever fails while drawing, the pane says so (and how to close an open card) instead of going blank.
    try {
      // Every text in the drawing made drawable: one control character (a form feed in a progress.md) would make the engine refuse the whole drawing, a blank pane.
      return drawableOf(drawPane($, e))
    } catch (error) {
      const { Box, Text } = $.ui.resolve(e)

      return (
        <Box flexDirection="column" paddingX={1}>
          <Text color={AMBER} weight="bold">
            DISPATCH could not draw the pane
          </Text>
          <Text color={AMBER} wrap="wrap">
            {errorTextOf(error)}
          </Text>
          <Text color={MUTED} wrap="wrap">
            /dispatch close closes the open card; /dispatch draws the pane again.
          </Text>
        </Box>
      )
    }
  })
}

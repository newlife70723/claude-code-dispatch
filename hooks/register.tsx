import { drawPane, drawableOf, figureRowMessage } from './shell/pane'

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
import { commitText, isDone, isGitReady, lookOf, needsPerson, pushText, rankOf, readBoard, taskPrefix } from './core/board'
import { rootOf } from './core/config'
import { AMBER, DISMISSED, GREEN, MUTED, PANE, PIN_GLYPH, REPO_MD_CHOICE, REPO_MD_ENV, RETRY_MS, SENT_REF_NUMBER, TITLE, TOOL_PREFIX, WIDTH, here } from './core/constants'
import { checkContext, contextTokensOf, keepLastCtx } from './core/context'
import { deleteRefusalOf, deleteTask } from './core/delete'
import { centredOf, keyRowsOf, shortPathOf } from './core/draw'
import { checkGit, readGit } from './core/git'
import { assign, browseTaskRoot, chooseMode, chooseModel, chooseTaskRoot, listText, openPane, pickFolder, readModuleSettings, settle } from './core/manager'
import { edgeColourOf, publishMarks } from './core/marks'
import { commitByPlan, pushByPlan } from './core/plans'
import { readRoles } from './core/roles'
import { flushTells, isHoldingReports, isOldCompanyMachine, proxyNow, proxyStop, runProxy, scopeTextOf, stopProxy } from './core/proxy'
import { answerPending, appLookTabsOf, isUntaggedWords, loneWaitingOf, promptTaskOf } from './core/pending'
import { refresh } from './core/refresh'
import { agentTaskOf, countOf, errorTextOf, keepAgent, keepSent, nextRef, noteReport, refTaskOf, seeRef, sendNote } from './core/refs'
import { checkSessions, deliverReports, keepSelfCtx, selfNoteOf, selfReport, selfTask, serveTool, sessionStateOf, untoldNoteOf } from './core/reports'
import { keepExecutorFiles } from './core/rules'
import { taskFolderOf } from './core/sessions'
import { moduleCommand, moduleCommandHelps, modulePaneClosed, moduleSessionOf, moduleSessionPrompt, moduleSessionStarted, moduleSessionTool, moduleSessionToolDone, moduleToolNotes } from './shell/registry'
import { cellsOf, fit, fitCells, join } from './core/util'
import { addNote, changeNote, readNotes } from './manager/notes'
import { backToDock, isCloseBack, openMap, resetDockWidth } from './manager/map'
import { resetGroupsOpen } from './modules/secretary'
import { escapeTargetOf } from './manager/settings'
import { mouseTestMessage, openMouseTest } from './manager/mousetest'
import { mapBlockMessage } from './manager/mapblock'
import { chooseTab, refreshModules } from './core/tabs'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    // A session starts on DISPATCH: NETWORK and MOUSE TEST are views a press or a command shows.
    if (here.view === 'network' || here.view === 'mousetest') here.view = 'dispatch'
    resetDockWidth()
    resetGroupsOpen()
    await $.command
      .register({ name: 'dispatch', description: `The manager folder: its tasks; setup [folder] chooses it, show <id> opens a task, map the network map (full screen), ${moduleCommandHelps().map(help => `${help}, `).join('')}model [opus|sonnet|haiku|fable|inherit] the executors' model, executors [session|subagent] how they run, taskroot [folder] where new task folders go, repomd on|off whether executors read their repos' CLAUDE.md` })
      .catch(() => undefined)
    await settle($, true).catch(() => undefined)
    // A module's own session: its module's start (its own tools).
    const session = here.isManager ? undefined : moduleSessionOf(here.folder, await selfTask($).catch(() => ''))
    if (session !== undefined) await moduleSessionStarted($, session)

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
    // A word a module declares (its contract's commands): the module's answer, or that it is off.
    const moduleSaid = await moduleCommand($, args)
    if (moduleSaid !== undefined) return { text: moduleSaid }
    // /dispatch mousetest: how a press arrives (a probe and three keys, logged), to find why a tap selects text.
    if (/^mousetest$/i.test(args)) {
      await openMouseTest($)

      return { text: 'MOUSE TEST shows in the DISPATCH pane: tap the blue area and the keys; the log is .dispatch/mousetest.log in the manager folder. Esc goes back.' }
    }
    // /dispatch map: the DISPATCH pane over the whole terminal, showing the network map (Escape goes back).
    if (/^map$/i.test(args)) {
      await openMap($)

      return { text: 'The network map fills the terminal; Esc goes back.' }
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
    // /dispatch proxy [off]: says which switches are on, or turns them all off. Nothing here turns one on: only its own press in the pane's PROXY panel (README, Proxy mode).
    const proxy = /^proxy\b\s*(.*)$/i.exec(args)
    if (proxy !== null) {
      const word = (proxy[1] ?? '').trim().toLowerCase()
      if (word === 'off') return { text: (await stopProxy($, 'by /dispatch proxy off')) ? 'Proxy mode is off.' : 'Proxy mode was not on.' }
      const scope = proxyNow()
      const how = 'Only a switch in the PROXY panel of the DISPATCH pane turns it on, pressed by you; /dispatch proxy off turns every switch off.'

      const stopText = ` Stop row: ${proxyStop().toUpperCase()} (only its own press in the panel changes it).`

      return { text: scope === undefined ? `Proxy mode is off. ${how}${stopText}` : `Proxy mode is on: ${scopeTextOf(scope)}; no time limit. ${how}${stopText}` }
    }
    const show = /^show\s+(.+)$/i.exec(args)
    if (show !== null) here.chosen = (show[1] ?? '').trim()
    // /dispatch tab <id>: shows that tab of the pane (a module's id).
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
    // /dispatch reads git, the executors' context and the modules' state again too.
    await checkContext($).catch(() => undefined)
    await publishMarks($).catch(() => undefined)
    if (here.isManager && here.mode === 'session') await checkSessions($).catch(() => undefined)
    await deliverReports($).catch(() => undefined)
    await checkGit($, true).catch(() => undefined)
    await readRoles($, isOldCompanyMachine()).catch(() => undefined)
    await runProxy($, false).catch(() => undefined)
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
    // An executor session: every prompt (the manager's message, a fresh start after a restart) says whose task it is, and that nobody is there.
    if (!here.isManager && e.command === undefined) {
      const task = await selfTask($).catch(() => '')
      if (task === '') return next(e)
      // A module's own session: what its module adds (who it is, what it works on).
      const session = moduleSessionOf(here.folder, task)
      if (session !== undefined) return next({ ...e, context: [...(e.context ?? []), ...(await moduleSessionPrompt($, session, e.text))] })

      return next({ ...e, context: [...(e.context ?? []), selfNoteOf(task, taskFolderOf(task))] })
    }
    if (!here.isManager || e.command !== undefined) return next(e)
    // The prompt as it goes on: tagged by the person's own Yes in the mod's question below (0.1.46), else as typed.
    let text = e.text
    const note = await (async (): Promise<string | undefined> => {
      if (e.origin.kind !== 'composer' || e.isMeta === true) return undefined
      // The person's prompt for a task ("[<id>] …", or sent on its app-look tab) answers that task's report (stop row ASK or FLOW): the mod lets the manager's messages to it through again.
      const tabs = await appLookTabsOf($).catch(() => ({ tab: '', isOn: false }))
      const ids = here.board.tasks.map(one => one.id)
      const forTask = promptTaskOf(e.text, tabs.isOn ? tabs.tab : undefined, ids)
      if (forTask !== undefined) await answerPending($, forTask).catch(() => undefined)
      // 0.1.46: words with no task's tag (and not on a task's tab) while exactly one task waits for the person's answer:
      // the mod's own question, which only the person answers. Yes tags the prompt and counts it as the answer; No, or
      // the question dismissed, leaves it as it was. Two or more waiting: nothing is asked or guessed.
      const tabTask = tabs.isOn ? ids.find(one => one.toLowerCase() === tabs.tab.toLowerCase()) : undefined
      const lone = forTask === undefined && tabTask === undefined && !isHoldingReports() && isUntaggedWords(e.text) ? loneWaitingOf(proxyStop(), ids) : undefined
      if (lone !== undefined) {
        const yes = `Yes, it answers ${lone.id}`
        const said = await $.ui.ask(`Is this your answer to ${lone.id}${lone.number === undefined ? '' : ` #${lone.number}`}?`, { options: [yes, 'No'], header: 'Answer' }).catch(() => undefined)
        if (said === yes) {
          text = `[${lone.id}] ${e.text.trimStart()}`
          await answerPending($, lone.id).catch(() => undefined)
        }
      }
      const number = await nextRef($, 'person', text)

      return [
        `Reference number of this exchange: #${number} (from the dispatch mod). Write it in this reply's tag lines: "── [<id>] #${number} ──", and "── #${number} ──" for text about no task.`,
        sendNote(number + 1, true),
      ].join(' ')
    })().catch(() => undefined)

    const sent = text === e.text ? e : { ...e, text }
    // 0.1.58: the person's own prompt carries the held reports the manager was not told of (no prompt came for them), once.
    const untold = e.origin.kind === 'composer' && e.isMeta !== true ? await untoldNoteOf($).catch(() => undefined) : undefined
    const context = [...(sent.context ?? []), ...(note === undefined ? [] : [note]), ...(untold === undefined ? [] : [untold.text])]
    const result = await next(context.length === (sent.context ?? []).length ? sent : { ...sent, context })
    if (untold !== undefined && result.drop === undefined) await untold.told().catch(() => undefined)

    return result
  })

  // Observe only (the call's input is never changed, so auto mode's review
  // stands): a message the manager sends an executor (Agent starting one,
  // SendMessage to one) carries "[#<n>] " the manager wrote; the mod keeps
  // which number went to which task, writes refs.md, and tells the manager
  // the next number with the result.
  // After a tool result, the modules on may add a note (to a subagent executor in the manager, or in an executor's own session); never to the manager's main loop.
  on('tool.call', async ($, e, next) => {
    // The manager's own tools (session mode): answered here.
    if (here.isManager && e.agentId === undefined && e.tool.startsWith(TOOL_PREFIX)) {
      const answer = await serveTool($, e.tool.slice(TOOL_PREFIX.length), e as unknown as Record<string, unknown>).catch((error: unknown) => `dispatch: ${String(error)}`)

      return { result: answer }
    }
    if (here.isManager && e.agentId !== undefined) {
      const done = await next(e)
      if (done.deny !== undefined) return done
      const notes = await moduleToolNotes($, { agentId: e.agentId })

      return notes.length === 0 ? done : { ...done, context: [...(done.context ?? []), ...notes] }
    }
    // A module's own session: its module answers its own tools, and is told every call's result (its log, by the mod, not the model).
    const session = !here.isManager && e.agentId === undefined && here.self !== undefined ? moduleSessionOf(here.folder, here.self.task) : undefined
    if (session !== undefined) {
      const call = e as unknown as Record<string, unknown>
      const own = await moduleSessionTool($, session, String(e.tool), call)
      const done = own === undefined ? await next(e) : { result: own }
      await moduleSessionToolDone($, session, { tool: String(e.tool), call, result: String(done.result ?? ''), deny: done.deny ?? undefined })

      return done
    }
    // An executor running as its own session: the modules' notes after its own tool calls.
    if (!here.isManager && e.agentId === undefined) {
      const done = await next(e)
      if (done.deny !== undefined) return done
      const task = await selfTask($).catch(() => '')
      const notes = task === '' ? [] : await moduleToolNotes($, { task })

      return notes.length === 0 ? done : { ...done, context: [...(done.context ?? []), ...notes] }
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
    // The manager's own turn ended: what proxy mode did while it ran is given now (a submit waits for no turn then).
    if (here.isManager && e.agentId === undefined) await flushTells($).catch(() => undefined)

    return done
  })

  // Closed by the person while nothing is assigned: it opens by itself no more (/dispatch opens it).
  on('ui.close', async ($, e, next) => {
    // ✕ on NETWORK or MOUSE TEST (0.1.25): back to DISPATCH in the dock, the pane kept.
    if (isCloseBack(e.id, e.origin.kind, here.view)) {
      await backToDock($, 'dispatch')

      return { value: undefined }
    }
    if (e.id === PANE && e.origin.kind === 'person' && here.folder === undefined) await $.store.set(DISMISSED, true).catch(() => undefined)
    // Closed while moving an assigned manager: the folder stays, and the pane shows the tasks again.
    if (e.id === PANE && here.folder !== undefined) here.isChoosing = false
    // Another pane closed (a module's popup): the modules look whether it was theirs.
    if (e.id !== PANE) {
      const closed = await next(e)
      await modulePaneClosed($, e.id)

      return closed
    }

    return next(e)
  })

  // The MAP block's press (a Client: a click with a small move, a tap, or its keys).
  on('ui.message', async ($, e, next) => ((await mapBlockMessage($, e.element, e.data, () => $.ui.invalidate('ui.render'))) || (await mouseTestMessage($, e.element, e.data)) || figureRowMessage($, e.element, e.data) ? {} : next(e)))

  // Escape in the DISPATCH pane while SETTINGS or MOUSE TEST shows: back to DISPATCH, the key taken. In the whole window (NETWORK)
  // the engine raises no key: Escape returns the pane to its dock seat, and drawPane sees it leave (leftFullSeat).
  on('ui.key', { component: 'Pane', key: 'escape' }, async ($, e, next) => {
    const to = escapeTargetOf(e.requestId, here.view)
    if (to === undefined) return next(e)
    here.view = to
    $.ui.invalidate('ui.render')

    return {}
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

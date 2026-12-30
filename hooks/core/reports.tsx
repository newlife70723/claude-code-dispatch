import type { EngineInterface } from 'claude-code'
import type { Growth, Listed, Task } from './types'
import { dirOf, isRunningRow, nextOf, personNamesOf, rowOfNext, setTaskStatus, STALE_MS, withMailOf, withoutMailOf } from './board'
import { readText } from './config'
import { CTX_FILE, DELIVERED, GIVEN_FILE, HELD, HELD_CAP, MAIL_GLYPH, RETRY_MS, SENT_REF_NUMBER, UNTOLD, WARN_GATHER_MS, here } from './constants'
import { openTrustWindow } from './delete'
import { publishMarks } from './marks'
import { firstLineOf } from './plans'
import { countOf, inRefTurn, keepSent, refLineOf, reportNumberOf, seeRef, sendNote, sentRefs, writeRefLine } from './refs'
import { conversationPathOf, givenCountOf, givenFileCountOf, homeOf, keepConversation, listSessions, liveOf, recentSessions, sendExecutor, sessionNameOf, startExecutor, stopExecutor, taskFolderOf } from './sessions'
import { isFullPath, join, keyOf } from './util'
import { answeredForYouOf, guardRefusalOf, pendingOf, setPending, stoppingOf } from './pending'
import { isHoldingReports, proxyStop } from './proxy'
import type { ModuleContract } from '../shell/registry'
import { MANAGER_ID, allModules, isModuleOn, moduleOwnReport, unclashedModules, moduleReportStatuses, moduleSessionOf, moduleSessionReport, moduleSessionReported, moduleSessionsOf, moduleTool, paneModules } from '../shell/registry'

/** Each report of a task's executor session, one JSON line each, appended by the session. */
const REPORTS_FILE = 'reports.jsonl'

/** A card's word for its executor session: what it does now, as the session list says. */
export const sessionStateOf = (one: Listed | undefined): string =>
  one === undefined ? 'stopped' : one.status === 'busy' ? 'working' : one.state === 'blocked' ? 'waiting in its session' : 'idle'

/**
 * Registers the manager session's tools (session mode): each module that is
 * on declares its own in its manifest (`tools`), in tab order. The engine has
 * no unregister: a module switched off later keeps its tools until a restart,
 * and serveTool refuses their calls.
 */
export async function registerTools($: EngineInterface): Promise<void> {
  for (const tool of paneModules().flatMap(one => one.tools ?? [])) await $.tool.register({ ...tool, isDeferred: tool.isDeferred ?? false }).catch(() => undefined)
}

/** The module (on or off) whose manifest declares a tool. */
const toolOwnerOf = (tool: string): ModuleContract | undefined => allModules().find(one => (one.tools ?? []).some(spec => spec.name === tool))

/** A manager's call of one of the tools: the reference number kept, the work done, the answer with the next number. */
export async function serveTool($: EngineInterface, tool: string, call: Record<string, unknown>): Promise<string> {
  const owner = toolOwnerOf(tool)
  if (owner === undefined) return `No dispatch tool ${tool}.`
  if (!isModuleOn(owner.id)) return `${tool}: the ${owner.label} module is off.`
  // A module's own tool: its answer.
  if (owner.id !== MANAGER_ID) return (await moduleTool($, owner, tool, call)) ?? `No dispatch tool ${tool}.`
  const asked = typeof call.task === 'string' ? call.task.trim() : ''
  const id = here.board.tasks.find(task => task.id.toLowerCase() === asked.toLowerCase())?.id ?? asked
  if (id === '' || !/^[\w.-]+$/.test(id)) return 'Name the task by its id.'
  const message = typeof call.message === 'string' ? call.message : ''
  if (tool === 'stop_executor') return stopExecutor($, id)
  if (tool === 'open_trust_window') return openTrustWindow($, id)
  if (tool !== 'start_executor' && tool !== 'send_executor') return `No dispatch tool ${tool}.`
  if (message.trim() === '') return 'The message is empty.'
  // A task with reports held on its card: nothing reaches its executor until the person presses ● (the report inbox) (the card is locked too).
  const held = heldRefusalOf(id)
  if (held !== undefined) return `Not sent: ${held}. Its held reports then reach you; send after reading them.`
  // The stop row on ASK or FLOW (core/pending.tsx): a report that stops for the person, not answered yet: nothing goes to the task until they answer.
  const guarded = guardRefusalOf(id, proxyStop())
  if (guarded !== undefined) return `Not sent: ${guarded}`
  const number = SENT_REF_NUMBER.exec(message)?.[1]
  if (number !== undefined) {
    await seeRef($, Number(number), `to ${id}`, message).catch(() => undefined)
    await keepSent($, id, Number(number)).catch(() => undefined)
  }
  const done = tool === 'start_executor' ? await startExecutor($, id, message) : await sendExecutor($, id, message)
  const following = sendNote((await countOf($)) + 1, false)

  return `${done}\n${number === undefined ? `This message to ${id} carried no "[#<n>]". ` : ''}${following}`
}

/**
 * This session as an executor: the task whose session name (dispatch-<id>)
 * it runs under, as `claude agents --json` lists the session by its current
 * id; '' where it is none. Looked up once per conversation (a /clear starts a
 * new one): then its Session line on the brief gets the new conversation.
 */
export async function selfTask($: EngineInterface): Promise<string> {
  if (here.isManager || here.folder === undefined) return ''
  const sessionId = (await $.session.id().catch(() => '')).toLowerCase()
  if (sessionId === '') return ''
  if (here.self?.sessionId === sessionId) return here.self.task
  const listed = await listSessions($)
  if (listed === undefined) return ''
  const mine = listed.find(one => (one.sessionId ?? '').toLowerCase() === sessionId)
  const name = (mine?.name ?? '').trim()
  const prefix = sessionNameOf('')
  // A module's own session is known by its folder too: renamed, it is still that session.
  const bySession = mine?.cwd === undefined ? undefined : moduleSessionsOf(here.folder, unclashedModules()).find(one => keyOf(one.folder) === keyOf(mine.cwd ?? ''))
  const asked = name.toLowerCase().startsWith(prefix) ? name.slice(prefix.length) : (bySession?.id ?? '')
  const task = asked === '' ? '' : (here.board.tasks.find(one => one.id.toLowerCase() === asked.toLowerCase())?.id ?? asked)
  here.self = { sessionId, task }
  if (task !== '' && moduleSessionOf(here.folder, task) === undefined) await keepConversation($, task, sessionId).catch(() => undefined)

  return task
}

/** What an executor session's model reads with every prompt: who it is, where its task is, that nobody is there. */
export const selfNoteOf = (id: string, taskFolder: string): string =>
  `[dispatch] You are the executor of task ${id}, running as your own background Claude session (${sessionNameOf(id)}). Task folder: ${taskFolder}. Nobody is in this session: never wait for a person here; when you stop, your final message is your report, and the dispatch mod passes it to the manager.`

/** Keeps the executor session's context fill in its task's ctx.json, where it changed. */
export async function keepSelfCtx($: EngineInterface, id: string): Promise<void> {
  const fill = (await $.session.usage().catch(() => undefined))?.context.percent
  if (fill === undefined || fill === null || !Number.isFinite(fill)) return
  const rounded = Math.max(0, Math.min(100, Math.round(fill)))
  if (rounded === here.selfCtx) return
  here.selfCtx = rounded
  await $.fs.write(join(taskFolderOf(id), CTX_FILE), `${JSON.stringify({ ctx: rounded, at: new Date().toISOString() })}\n`)
}

/**
 * An executor session's turn ended: its answer goes to the task's
 * reports.jsonl (the manager is given it), its fill to ctx.json; then the
 * modules on do their part (one may restart the session from what it wrote).
 */
export async function selfReport($: EngineInterface, answer: string): Promise<void> {
  const id = await selfTask($)
  if (id === '') return
  await keepSelfCtx($, id).catch(() => undefined)
  const path = join(taskFolderOf(id), REPORTS_FILE)
  const before = (await readText($, path)) ?? ''
  const row = JSON.stringify({ at: new Date().toISOString(), session: here.self?.sessionId ?? '', answer })
  await $.fs.write(path, `${before}${before === '' || before.endsWith('\n') ? '' : '\n'}${row}\n`)
  await moduleOwnReport($, id, answer)
}

/** The reports in a reports.jsonl, oldest first. */
export function reportsOf(text: string): { at: string; answer: string }[] {
  return text
    .split('\n')
    .filter(line => line.trim() !== '')
    .flatMap(line => {
      try {
        const row = JSON.parse(line) as { at?: unknown; answer?: unknown }

        return typeof row.answer === 'string' ? [{ at: typeof row.at === 'string' ? row.at : '', answer: row.answer }] : []
      } catch {
        return []
      }
    })
}

/** What the manager reads for one report. */
export const reportTextOf = (id: string, answer: string, lastSent?: number, problem?: string): string => {
  // A report answering an older message than the last one sent to the task says so, so it is not read as the answer to the newest.
  const number = reportNumberOf(answer)
  const older = number !== undefined && lastSent !== undefined && number < lastSent ? ` for #${number} (older: #${lastSent} was sent to it since; its answer comes in a report of its own)` : ''
  // A task's report without a NEXT line (an executor on older rules): the mod could not write the row, so the manager does.
  const isNextMissing = /^\s*STATUS:\s*(?:DONE|NEEDS_INPUT|BLOCKED)\b/m.test(answer) && nextOf(answer) === undefined
  const noNext = isNextMissing ? "\n\n[dispatch] No NEXT line in this report: the mod left the row's status; write it and its Waiting on yourself." : ''

  return `[dispatch] Report from ${id} (its executor session)${older}${problem === undefined ? '' : ` (${problem})`}:\n\n${answer.trim() === '' ? '(an empty final message)' : answer.trim()}${noNext}`
}

/**
 * What the manager reads for a report given at once (the stop row on ASK or FLOW): its warnings first, to tell the
 * person word for word, then the report, then which questions wait for the person and, on FLOW, which the manager
 * answers by their recommendation.
 */
export const directReportTextOf = (id: string, answer: string, lastSent?: number, problem?: string): string => {
  const stop = proxyStop()
  const warnings = warningsOf(answer)
  const lead = warnings.length === 0 ? '' : `[dispatch] WARNING from ${id}: tell the person first, word for word: ${warnings.join(' | ')}\n`
  const one = pendingOf(answer, undefined, 0)
  const asks = stoppingOf(one, stop).length
  const mine = answeredForYouOf(one, stop).length
  const waits = asks === 0 && warnings.length === 0 ? '' : `\n\n[dispatch] Stop row ${stop.toUpperCase()}: ${asks === 0 ? 'the warning' : `${asks === 1 ? 'one question' : `${asks} questions`}${warnings.length > 0 ? ' and the warning' : ''}`} wait${asks + warnings.length === 1 ? 's' : ''} for the person: ask them; ${id} takes no message from you until the person has answered (a prompt starting "[${id}]", or sent on its tab).`
  const flows = mine === 0 ? '' : `\n\n[dispatch] Stop row FLOW: ${mine === 1 ? 'one [person] question names' : `${mine} [person] questions name`} a recommendation: answer by it yourself, and tell the person afterwards, one line each under the task's tag: "answered for you: <question>: <answer>".`

  return `${lead}${reportTextOf(id, answer, lastSent, problem)}${waits}${flows}`
}

/**
 * Hands one prompt to the session: undefined where it entered (or was queued
 * behind the running turn), else why not (a hook dropped it, or it failed).
 */
async function handOver($: EngineInterface, text: string): Promise<string | undefined> {
  try {
    const result = await $.prompt.submit({ text })

    return result?.drop === undefined ? undefined : `dropped by a hook: ${firstLineOf(String(result.drop))}`
  } catch (error) {
    return `not submitted: ${firstLineOf(error instanceof Error ? error.message : String(error))}`
  }
}

/** The held line numbers in a reports-given.json ("held": [..]), or undefined where it has none. */
export function heldFileOf(text: string | undefined): number[] | undefined {
  if (text === undefined) return undefined
  try {
    const held = (JSON.parse(text) as { held?: unknown }).held

    return Array.isArray(held) && held.every(one => typeof one === 'number' && Number.isInteger(one) && one >= 0) ? (held as number[]) : undefined
  } catch {
    return undefined
  }
}

/** The task's reports held for its card's ✉ key, as the last pass read them (0: none; the card is then not locked). */
export const heldCountOf = (id: string): number => here.held[id.toLowerCase()]?.length ?? 0

/** 0.1.58: whether a task's warned report waits to be given (the few seconds warnings gather): locked as if held. */
export const isGatheringOf = (id: string): boolean => here.gathering[id.toLowerCase()] === true

/** Why a task's executor may not be messaged, or its card keys pressed: reports are held for it. */
export const heldRefusalOf = (id: string): string | undefined => (heldCountOf(id) > 0 || isGatheringOf(id) ? `reports held for ${id}: press ${MAIL_GLYPH} first` : undefined)

/** How long the warning part of a held line may be. */
const WARNING_CHARS = 300

/**
 * A report's warnings: its "WARNING: <one line>" lines (the executor writes
 * them under STATUS, by its own judgement: what the person might act on
 * wrongly, or miss, seeing only the status).
 */
export function warningsOf(answer: string): string[] {
  return [...answer.matchAll(/^\s*WARNING:\s*(.+?)\s*$/gm)].map(one => one[1] ?? '').filter(one => one !== '')
}

/** Whether a task's held reports hold a warning (its ✉ is red with a "!"). */
export const isHeldWarnedOf = (id: string): boolean => here.heldWarned[id.toLowerCase()] === true

/** The toast for a held report with no warning (0.1.58: no prompt; the card's ✉, the row and this toast show it). */
export const heldToastOf = (id: string, answer: string, number: number | undefined): string => `${id}${number === undefined ? '' : ` #${number}`} ${/^\s*STATUS:\s*([A-Z_]+)/m.exec(answer)?.[1] ?? 'report'}: report held (${MAIL_GLYPH})`

/** The prompt for warnings gathered (0.1.58): one held line each, its task and number first, its warnings word for word; one line per report. */
export const warningsPromptOf = (lines: readonly string[]): string => lines.join('\n')

/** The hidden context the person's next prompt carries for held reports the manager was not told of (0.1.58). */
export const untoldContextOf = (lines: readonly string[]): string =>
  [`[dispatch] Reports held since you were last told (no prompt came for them; ${MAIL_GLYPH} on the card gives each). Say at most one line to the person about them; nothing else:`, ...lines].join('\n')

/** Reads the untold lines kept in the store into here.untold, once per run. */
export async function readUntold($: EngineInterface): Promise<void> {
  if (here.isUntoldRead) return
  const value = await $.store.get(UNTOLD).catch(() => undefined)
  if (Array.isArray(value)) {
    const kept = value.filter((one): one is { key: string; line: number; text: string } => typeof one === 'object' && one !== null && typeof (one as { key?: unknown }).key === 'string' && typeof (one as { line?: unknown }).line === 'number' && typeof (one as { text?: unknown }).text === 'string')
    const seen = new Set(here.untold.map(one => `${one.key}:${one.line}`))
    here.untold = [...kept.filter(one => !seen.has(`${one.key}:${one.line}`)), ...here.untold]
  }
  here.isUntoldRead = true
}

/** Keeps here.untold in the store. */
async function keepUntold($: EngineInterface): Promise<void> {
  await $.store.set(UNTOLD, here.untold).catch(() => undefined)
}

/**
 * The person's prompt in the manager (0.1.58): the held lines not told yet, as one hidden context entry, and what
 * to call once the prompt entered (they are then told, once). None: undefined.
 */
export async function untoldNoteOf($: EngineInterface): Promise<{ text: string; told: () => Promise<void> } | undefined> {
  await readUntold($)
  const lines = here.untold
  if (lines.length === 0) return undefined
  const marks = new Set(lines.map(one => `${one.key}:${one.line}`))

  return {
    text: untoldContextOf(lines.map(one => one.text)),
    told: async () => {
      here.untold = here.untold.filter(one => !marks.has(`${one.key}:${one.line}`))
      await keepUntold($)
    },
  }
}

/** The file a report names for its full detail ("Details: <path>"), as written (backticks or quotes round it dropped). */
export function detailsPathOf(answer: string): string | undefined {
  const named = /^\s*Details:\s*(.+?)\s*$/m.exec(answer)?.[1]?.replace(/^[`"']+|[`"']+$/g, '').trim()

  return named === undefined || named === '' ? undefined : named
}

/**
 * Where a report names a Details file that is not there: "details file
 * missing: <path>" (a relative path is the task folder's); else undefined (no
 * Details line, as in a report a module's STATUS word names, or one under older rules, is fine).
 */
export async function detailsProblemOf($: EngineInterface, id: string, answer: string): Promise<string | undefined> {
  const named = detailsPathOf(answer)
  if (named === undefined) return undefined
  const path = isFullPath(named) ? named : join(taskFolderOf(id), named)

  return (await readText($, path)) === undefined ? `details file missing: ${named}` : undefined
}

/** The one line the manager gets for a held report; with its warnings after it, so the manager can tell the person before ✉ is pressed; and a Details file that is missing. */
export const heldNoticeOf = (id: string, answer: string, number: number | undefined, problem?: string): string => {
  const status = /^\s*STATUS:\s*([A-Z_]+)/m.exec(answer)?.[1] ?? 'no STATUS line'
  const warnings = warningsOf(answer).join(' | ')
  const warning = warnings === '' ? '' : ` — WARNING: ${warnings.length > WARNING_CHARS ? `${warnings.slice(0, WARNING_CHARS - 1)}…` : warnings}`

  return `[dispatch] ${id}${number === undefined ? '' : ` #${number}`} ${status} — report held (${MAIL_GLYPH})${warning}${problem === undefined ? '' : ` — ${problem}`}`
}

/** Waiting on while a report is held: its ✉ part in front of the NEXT line's "<who>: <what>", or of what the row says where the report has no NEXT line. */
function heldWaitingOf(answer: string, status: string | undefined, number: number | undefined): (old: string) => string {
  const mail = `${warningsOf(answer).length > 0 ? '⚠ ' : ''}${MAIL_GLYPH} ${status ?? 'report'}${number === undefined ? '' : ` #${number}`}`
  const next = nextOf(answer)
  const waiting = next === undefined ? undefined : rowOfNext(next, personNamesOf()).waiting

  return old => withMailOf(mail, waiting ?? old)
}

/** The row once a task's held reports are all given: what the newest one's NEXT line asks for; without one, the status kept and only the ✉ part of Waiting on taken away. */
function rowAfterRelease(answer: string): [string | undefined, string | ((old: string) => string)] {
  const next = nextOf(answer)
  if (next === undefined) return [undefined, withoutMailOf]
  const row = rowOfNext(next, personNamesOf())

  return [row.status, row.waiting]
}

/** The task card's ✉ pressed: its held reports go to the manager, oldest first, in the pass this starts. */
export async function releaseHeld($: EngineInterface, id: string): Promise<void> {
  here.releasing.add(id.toLowerCase())
  await deliverReports($)
}

/**
 * In the manager: the reports the executor sessions wrote since the last
 * look. A task's report is held on its card (the ✉ key): the manager is given
 * one line for it ("[dispatch] <id> #<n> <STATUS> — report held (✉)") with its
 * "from" line in refs.md, and the report itself only when the person presses
 * ✉ (then it is no longer held). A report of a quiet STATUS word (a module's
 * ReportStatus) while nothing is held for the task, and every report of a
 * module's own session (ModuleSession), is given whole at once, as before. At most HELD_CAP are held per task: a newer one drops the oldest
 * (it stays in reports.jsonl). Each prompt waits while a turn runs. A report
 * written while the manager was closed is passed in at its next start.
 *
 * A report counts as given (its line, or its whole text) only once the prompt
 * entered: a prompt a hook drops (a module's popup holds the keys, say) or a
 * submit that fails stops the pass, nothing counted, and the next pass (the
 * refresh tick, a start, /dispatch) tries again from that report, after
 * RETRY_MS (a ✉ press tries at once). What waits is counted per task for the cards.
 */
export async function deliverReports($: EngineInterface): Promise<void> {
  if (!here.isManager || here.mode !== 'session' || here.folder === undefined) return
  if (here.isDelivering) {
    // One pass at a time; a ✉ press during one gets a pass of its own right after (a tick waits for the next).
    if (here.releasing.size > 0) here.isDeliverAgain = true
    return
  }
  here.isDelivering = true
  try {
    const value = await $.store.get(DELIVERED).catch(() => undefined)
    const given = typeof value === 'object' && value !== null ? { ...(value as Record<string, number>) } : {}
    const heldValue = await $.store.get(HELD).catch(() => undefined)
    const heldStored = typeof heldValue === 'object' && heldValue !== null ? { ...(heldValue as Record<string, number[]>) } : {}
    const unsent: Record<string, number> = {}
    const heldNow: Record<string, number[]> = {}
    const warnedNow: Record<string, boolean> = {}
    // The engine's clock (Date.now where it cannot answer), for the wait after a failed hand-over.
    const told = await $.clock.now().catch(() => undefined)
    const now = typeof told === 'number' && Number.isFinite(told) ? told : Date.now()
    let isStopped = now < here.retryAt
    let isAllGiven = true
    await readUntold($)
    // 0.1.58, HOLD: the held reports with a WARNING, gathered over the tasks: one prompt gives them all (below).
    const gathered: { key: string; mark: string; text: string; after: () => Promise<void> }[] = []
    const gatheringNow: Record<string, boolean> = {}
    let isUntoldChanged = false
    // The tasks, and the sessions the modules on run of their own (no task, a folder of their own).
    const sessions = moduleSessionsOf(here.folder)
    for (const task of [...here.board.tasks, ...sessions]) {
      const session = sessions.find(one => one === task)
      const folder = session?.folder ?? taskFolderOf(task.id)
      const key = task.id.toLowerCase()
      const isPressed = here.releasing.delete(key)
      // The stop row on ASK or FLOW: reports go to the manager at once, and what is still held is given now, as a ✉ press would.
      const isDirect = !isHoldingReports()
      const text = await readText($, join(folder, REPORTS_FILE))
      if (text === undefined) continue
      const reports = reportsOf(text)
      // The count is kept in two places (the store and the task folder); the larger trusted one wins and both get it back.
      const givenPath = join(folder, GIVEN_FILE)
      const givenText = await readText($, givenPath)
      const kept = givenFileCountOf(givenText)
      const stored = typeof given[key] === 'number' ? given[key] : undefined
      // What this run gave counts too where neither place could be written (never above the lines: a replaced file starts over).
      const floor = here.givenFloor[key] ?? 0
      let count = Math.max(givenCountOf(stored, kept, reports.length), floor <= reports.length ? floor : 0)
      // The held lines: the task folder's, else the store's, else this run's; only lines counted already (a replaced file drops them).
      const heldFile = heldFileOf(givenText)
      const heldKept = heldFile ?? (Array.isArray(heldStored[key]) ? heldStored[key] : undefined) ?? here.held[key] ?? []
      let held = [...new Set(heldKept)].filter(line => line < count).sort((a, b) => a - b)
      const isReleasing = isPressed || (isDirect && session === undefined && held.length > 0)
      const keep = async (): Promise<void> => {
        given[key] = count
        if (held.length > 0) heldStored[key] = held
        else delete heldStored[key]
        const isStored = await $.store.set(DELIVERED, given).then(() => true, () => false)
        const isHeldStored = await $.store.set(HELD, heldStored).then(() => true, () => false)
        const isWritten = await $.fs.write(givenPath, `${JSON.stringify(held.length > 0 ? { count, held } : { count })}\n`).then(() => true, () => false)
        // Kept in memory only while a place could not be written, so a report given is not given again.
        if (isStored && isHeldStored && isWritten) delete here.givenFloor[key]
        else here.givenFloor[key] = count
      }
      if (stored !== count || kept !== count || JSON.stringify(heldFile ?? []) !== JSON.stringify(held)) await keep()
      // ✉ pressed: the held reports, whole, oldest first; each one given leaves the list.
      if (isReleasing && session === undefined) {
        let given: string | undefined
        while (held.length > 0) {
          const line = held[0] ?? 0
          const answer = reports[line]?.answer ?? ''
          const problem = await handOver($, reportTextOf(task.id, answer, (await sentRefs($))[key], await detailsProblemOf($, task.id, answer)))
          if (problem !== undefined) {
            here.deliveryProblem = problem
            here.retryAt = now + RETRY_MS
            isStopped = true
            break
          }
          given = answer
          held = held.slice(1)
          await keep()
        }
        // All given: the row its newest report's NEXT line asks for; without one, only the ✉ part of Waiting on goes (the manager writes the row).
        if (given !== undefined && held.length === 0) {
          const [status, waiting] = rowAfterRelease(given)
          await setTaskStatus($, task.id, status, waiting).catch(() => undefined)
          if (isDirect) await setPending($, task.id, pendingOf(given, reportNumberOf(given), now)).catch(() => undefined)
        }
      }
      for (const [at, report] of isStopped ? [] : [...reports.entries()].slice(count)) {
        const status = /^\s*STATUS:\s*([A-Z_]+)/m.exec(report.answer)?.[1]
        const number = reportNumberOf(report.answer) ?? (await sentRefs($))[key]
        // Held: a task's report; one of a quiet STATUS word (a module's) only behind others held (the order stays); a module session's never.
        const kind = moduleReportStatuses().find(one => one.word === status)
        const isHeld = session === undefined && !isDirect && (kind?.isQuiet !== true || held.length > 0)
        // Given at once with its row and marks (a quiet STATUS word, a module's, comes whole as before, its row left alone).
        const isGivenAtOnce = session === undefined && isDirect && kind?.isQuiet !== true
        // Routed by its owner: a task's report as below; a module session's goes to the module that owns it, which gives what the manager reads.
        const missing = session === undefined ? await detailsProblemOf($, task.id, report.answer) : undefined
        // 0.1.58, HOLD: a task's held report (no module's STATUS word) submits no prompt of its own. Without a warning the
        // card, the row and a toast show it, and the manager is told with the person's next prompt (hidden context); with
        // one it is toasted at once and waits, not counted, until one prompt gives every warning gathered (so a reload, a
        // /clear or a failed submit loses none); what follows it in this task waits behind it (the order stays).
        const isPlainHeld = isHeld && kind === undefined
        const warnings = isPlainHeld ? warningsOf(report.answer) : []
        if (warnings.length > 0) {
          const mark = `${key}:${at}`
          if (here.warnSeenAt[mark] === undefined) here.warnSeenAt[mark] = now
          if (!here.warnToasted.has(mark)) {
            here.warnToasted.add(mark)
            for (const warning of warnings) $.ui.toast(`${task.id}: WARNING: ${warning}`)
          }
          gatheringNow[key] = true
          gathered.push({
            key,
            mark,
            text: heldNoticeOf(task.id, report.answer, number, missing),
            after: async () => {
              count += 1
              held = [...held, at].slice(-HELD_CAP)
              await setTaskStatus($, task.id, 'needs you', heldWaitingOf(report.answer, status, number)).catch(() => undefined)
              await keep()
              if (status !== undefined && number !== undefined) await inRefTurn(() => writeRefLine($, refLineOf(number, new Date(), `from ${task.id}`, `report ${status}`))).catch(() => undefined)
              heldNow[key] = held
              warnedNow[key] = true
              delete gatheringNow[key]
              if (reports.length > count) unsent[key] = reports.length - count
              else delete unsent[key]
            },
          })
          break
        }
        const text =
          session !== undefined
            ? await moduleSessionReport($, session, report.answer)
            : isHeld
              ? heldNoticeOf(task.id, report.answer, number, missing)
              : isGivenAtOnce
                ? directReportTextOf(task.id, report.answer, (await sentRefs($))[key], missing)
                : reportTextOf(task.id, report.answer, (await sentRefs($))[key], missing)
        const problem = isPlainHeld ? undefined : await handOver($, text)
        if (problem !== undefined) {
          // Not given: not counted. Nothing more this pass (the order stays); the next pass after RETRY_MS tries this report again.
          here.deliveryProblem = problem
          here.retryAt = now + RETRY_MS
          isStopped = true
          break
        }
        count += 1
        // The newest HELD_CAP are kept; an older one leaves the list (its line stays in reports.jsonl).
        if (isHeld) held = [...held, at].slice(-HELD_CAP)
        // A held report: the mod sets the row to needs you, "✉ <STATUS> #<n>" ("⚠ ✉ …" with a warning) in front of Waiting on: the NEXT line's text, else what the row said.
        if (isHeld) await setTaskStatus($, task.id, 'needs you', heldWaitingOf(report.answer, status, number)).catch(() => undefined)
        // 0.1.58: a plain held report: a toast, and its line kept to tell the manager with the person's next prompt.
        if (isPlainHeld) {
          $.ui.toast(heldToastOf(task.id, report.answer, number))
          here.untold = [...here.untold.filter(one => !(one.key === key && one.line === at)), { key, line: at, text }]
          isUntoldChanged = true
        }
        // Given at once: the row its NEXT line asks for ("⚠ ✉ …" in front of Waiting on while it has a warning), what it asks of the person kept, each warning a toast word for word.
        if (isGivenAtOnce) {
          const [rowStatus, waiting] = rowAfterRelease(report.answer)
          const warnings = warningsOf(report.answer)
          const marked = warnings.length === 0 ? waiting : (old: string) => withMailOf(`⚠ ${MAIL_GLYPH} ${status ?? 'report'}${number === undefined ? '' : ` #${number}`}`, typeof waiting === 'string' ? waiting : waiting(old))
          await setTaskStatus($, task.id, rowStatus, marked).catch(() => undefined)
          await setPending($, task.id, pendingOf(report.answer, number, now)).catch(() => undefined)
          for (const warning of warnings) $.ui.toast(`${task.id}: WARNING: ${warning}`)
        }
        // A STATUS word after which the session restarts (a module's): no stale alarm while it does.
        if (kind?.restarts === true) here.sentAt[task.id] = Date.now()
        await keep()
        if (session !== undefined) await moduleSessionReported($, session, report.answer)
        if (status !== undefined && number !== undefined) await inRefTurn(() => writeRefLine($, refLineOf(number, new Date(), `from ${task.id}`, `report ${status}`))).catch(() => undefined)
      }
      if (reports.length > count) {
        unsent[key] = reports.length - count
        isAllGiven = false
      }
      if (held.length > 0) heldNow[key] = held
      if (held.some(line => warningsOf(reports[line]?.answer ?? '').length > 0) || gatheringNow[key] === true) warnedNow[key] = true
    }
    // 0.1.58: the warnings gathered, given in one prompt once the first has waited WARN_GATHER_MS (a reload starts the wait again; none is lost).
    if (gathered.length > 0 && !isStopped) {
      const oldest = Math.min(...gathered.map(one => here.warnSeenAt[one.mark] ?? now))
      if (now - oldest >= WARN_GATHER_MS) {
        const problem = await handOver($, warningsPromptOf(gathered.map(one => one.text)))
        if (problem === undefined) {
          for (const one of gathered) {
            await one.after()
            delete here.warnSeenAt[one.mark]
            here.warnToasted.delete(one.mark)
          }
        } else {
          here.deliveryProblem = problem
          here.retryAt = now + RETRY_MS
          isAllGiven = false
        }
      }
    }
    // The untold lines of reports no longer held (✉ pressed, the task deleted) are dropped: the manager has the report, or nothing to know.
    const stillHeld = here.untold.filter(one => (heldNow[one.key] ?? []).includes(one.line))
    if (stillHeld.length !== here.untold.length) {
      here.untold = stillHeld
      isUntoldChanged = true
    }
    if (isUntoldChanged) await keepUntold($)
    here.gathering = gatheringNow
    if (isAllGiven) here.deliveryProblem = undefined
    if (JSON.stringify(unsent) !== JSON.stringify(here.unsent) || JSON.stringify(heldNow) !== JSON.stringify(here.held) || JSON.stringify(warnedNow) !== JSON.stringify(here.heldWarned)) {
      here.unsent = unsent
      here.held = heldNow
      here.heldWarned = warnedNow
      $.ui.invalidate('ui.render')
      // app-look's task tabs read the held count and the warning from the marks: given at once, not at the next look.
      await publishMarks($).catch(() => undefined)
    }
  } finally {
    here.isDelivering = false
    if (here.isDeliverAgain) {
      here.isDeliverAgain = false
      void deliverReports($).catch(() => undefined)
    }
  }
}

/** In the manager, session mode: which tasks have a running executor session, for the cards; and which running rows nobody works under (staleOf). */
export async function checkSessions($: EngineInterface): Promise<void> {
  const listed = await recentSessions($)
  if (listed === undefined) return
  const live: Record<string, Listed> = {}
  for (const task of here.board.tasks) {
    const one = liveOf(listed, task.id)
    if (one !== undefined) live[task.id] = one
  }
  here.sessionsLive = live
  const stuck = await stuckCheck($, here.board.tasks, live).catch(() => ({}))
  const stale = { ...staleOf(here.board.tasks, live, Date.now()), ...stuck }
  if (JSON.stringify(stale) !== JSON.stringify(here.stale)) {
    here.stale = stale
    $.ui.invalidate('ui.render')
  }
}

/** How long a working executor session's conversation may stay unchanged before its card says "stuck?"; and while its last entry is a tool call with no result yet (a build, a test run, a subagent). */
export const STUCK_MS = 10 * 60_000

export const STUCK_TOOL_MS = 30 * 60_000

/**
 * Whether a conversation's last turn entry (its last "assistant" or "user"
 * line, a subagent's sidechain left out) is a tool call that has no result
 * yet: then the session waits on the tool, not on the model. A line that is
 * no JSON (a line being written) is skipped.
 */
export function isInToolCallOf(text: string): boolean {
  const lines = text.split('\n')
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const line = (lines[at] ?? '').trim()
    if (line === '') continue
    let entry: { type?: unknown; isSidechain?: unknown; message?: { content?: unknown } }
    try {
      entry = JSON.parse(line) as typeof entry
    } catch {
      continue
    }
    if ((entry.type !== 'assistant' && entry.type !== 'user') || entry.isSidechain === true) continue
    const content = entry.message?.content

    return entry.type === 'assistant' && Array.isArray(content) && content.some(part => (part as { type?: unknown } | null)?.type === 'tool_use')
  }

  return false
}

/** A conversation file's growth record after one more look: the same one while its size and time are unchanged, else a new one from now. */
export const grownOf = (old: Growth | undefined, size: number, mtimeMs: number, now: number): Growth =>
  old !== undefined && old.size === size && old.mtimeMs === mtimeMs ? old : { size, mtimeMs, since: now }

/**
 * What the stuck check makes of a working session's growth record: fine; due
 * a look at its last entry (quiet for STUCK_MS, not looked at yet); or stuck
 * (quiet STUCK_MS, or STUCK_TOOL_MS while a tool call has not returned). The
 * quiet time never counts from before the mod last gave it a message.
 */
export function stuckStateOf(growth: Growth, sentAt: number, now: number): 'fine' | 'look' | 'stuck' {
  const quiet = now - Math.max(growth.since, sentAt)
  if (quiet < STUCK_MS) return 'fine'
  if (growth.inTool === undefined) return 'look'

  return quiet >= (growth.inTool ? STUCK_TOOL_MS : STUCK_MS) ? 'stuck' : 'fine'
}

/**
 * The running rows whose executor session says it works (busy, no question
 * open) while its conversation file has not changed for STUCK_MS (STUCK_TOOL_MS
 * while a tool call has not returned): 'stuck'. Each 5 s look stats the file
 * (size and time only); the file is read once, when the quiet time first
 * reaches STUCK_MS, to see whether a tool call runs. Time from $.clock.
 */
export async function stuckCheck($: EngineInterface, tasks: readonly Task[], live: Readonly<Record<string, Listed>>): Promise<Record<string, 'stuck'>> {
  const stuck: Record<string, 'stuck'> = {}
  const growth: Record<string, Growth> = {}
  const home = await homeOf($)
  const now = await $.clock.now()
  for (const task of tasks) {
    const one = live[task.id]
    if (home === undefined || !isRunningRow(task) || one === undefined || one.status !== 'busy' || one.state === 'blocked' || one.cwd === undefined || one.sessionId === undefined) continue
    const path = conversationPathOf(home, one.cwd, one.sessionId)
    const stat = await $.fs.stat(path).catch(() => undefined)
    if (stat === undefined) continue
    let seen = grownOf(here.growth[task.id], stat.size, stat.mtimeMs, now)
    let state = stuckStateOf(seen, here.sentAt[task.id] ?? 0, now)
    if (state === 'look') {
      const text = await readText($, path)
      seen = { ...seen, inTool: text === undefined ? true : isInToolCallOf(text) }
      state = stuckStateOf(seen, here.sentAt[task.id] ?? 0, now)
    }
    growth[task.id] = seen
    if (state === 'stuck') stuck[task.id] = 'stuck'
  }
  here.growth = growth

  return stuck
}

/**
 * The running rows whose executor session has not been working for STALE_MS:
 * not listed ('stopped'), or listed and idle ('idle'). Working, or waiting on
 * a question in its own session: not stale. The quiet time counts from when
 * it was first seen not working, and never from before the mod last gave it a
 * message (here.sentAt), so a message just sent, a session being woken or
 * one restarting after its report is no alarm; a report written ends the
 * row's running (needs you) within a 5 s look, long before STALE_MS.
 */
export function staleOf(tasks: readonly Task[], live: Readonly<Record<string, Listed>>, now: number): Record<string, 'stopped' | 'idle'> {
  const stale: Record<string, 'stopped' | 'idle'> = {}
  const quiet: Record<string, number> = {}
  for (const task of tasks) {
    if (!isRunningRow(task)) continue
    const one = live[task.id]
    if (one !== undefined && (one.status === 'busy' || one.state === 'blocked')) continue
    const since = here.quietSince[task.id] ?? now
    quiet[task.id] = since
    if (now - Math.max(since, here.sentAt[task.id] ?? 0) >= STALE_MS) stale[task.id] = one === undefined ? 'stopped' : 'idle'
  }
  here.quietSince = quiet

  return stale
}

import type { EngineInterface } from 'claude-code'
import { SECRETARY, conversationPathOf, homeOf, proposeCapability, requestSecretary, secretaryDirOf, secretaryReported } from './secretary'
import type { Growth, Listed, Task } from './types'
import { dirOf, isRunningRow, nextOf, personNamesOf, rowOfNext, setTaskStatus, STALE_MS, withMailOf, withoutMailOf } from './board'
import { readText } from './config'
import { CTX_FILE, DELIVERED, GIVEN_FILE, HELD, HELD_CAP, MAIL_GLYPH, RETRY_MS, SENT_REF_NUMBER, here } from './constants'
import { openTrustWindow } from './delete'
import { firstLineOf } from './plans'
import { countOf, inRefTurn, keepSent, refLineOf, reportNumberOf, seeRef, sendNote, sentRefs, writeRefLine } from './refs'
import { givenCountOf, givenFileCountOf, keepConversation, listSessions, liveOf, recentSessions, sendExecutor, sessionNameOf, startExecutor, stopExecutor, taskFolderOf } from './sessions'
import { isFullPath, packSnapshot } from './snapshots'
import { join, keyOf } from './util'
import type { ModuleManifest } from '../shell/registry'
import { allModules, isModuleOn, paneModules } from '../shell/registry'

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
const toolOwnerOf = (tool: string): ModuleManifest | undefined => allModules().find(one => (one.tools ?? []).some(spec => spec.name === tool))

/** A manager's call of one of the tools: the reference number kept, the work done, the answer with the next number. */
export async function serveTool($: EngineInterface, tool: string, call: Record<string, unknown>): Promise<string> {
  const owner = toolOwnerOf(tool)
  if (owner === undefined) return `No dispatch tool ${tool}.`
  if (!isModuleOn(owner.id)) return `${tool}: the ${owner.label} module is off.`
  if (tool === 'request_secretary') return requestSecretary($, call)
  if (tool === 'propose_capability') return proposeCapability($, call, 'manager')
  const asked = typeof call.task === 'string' ? call.task.trim() : ''
  const id = here.board.tasks.find(task => task.id.toLowerCase() === asked.toLowerCase())?.id ?? asked
  if (id === '' || !/^[\w.-]+$/.test(id)) return 'Name the task by its id.'
  const message = typeof call.message === 'string' ? call.message : ''
  if (tool === 'stop_executor') return stopExecutor($, id)
  if (tool === 'open_trust_window') return openTrustWindow($, id)
  if (tool === 'snapshot_task') {
    const word = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
    const note = word(call.note)
    const repo = word(call.repo)

    return (await packSnapshot($, dirOf(id), { id, ...(note === undefined ? {} : { note }), ...(repo === undefined ? {} : { repo }), ...(call.noRepo === true ? { isNoRepo: true } : {}) })).text
  }
  if (tool !== 'start_executor' && tool !== 'send_executor') return `No dispatch tool ${tool}.`
  if (message.trim() === '') return 'The message is empty.'
  // A task with reports held on its card: nothing reaches its executor until the person presses ● (the report inbox) (the card is locked too).
  const held = heldRefusalOf(id)
  if (held !== undefined) return `Not sent: ${held}. Its held reports then reach you; send after reading them.`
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
  // The secretary is known by its folder too: a renamed secretary session is still the secretary.
  const isSecretaryDir = mine?.cwd !== undefined && keyOf(mine.cwd) === keyOf(secretaryDirOf(here.folder))
  const asked = name.toLowerCase().startsWith(prefix) ? name.slice(prefix.length) : isSecretaryDir ? SECRETARY : ''
  const task = asked === '' ? '' : (here.board.tasks.find(one => one.id.toLowerCase() === asked.toLowerCase())?.id ?? asked)
  here.self = { sessionId, task }
  if (task !== '' && task !== SECRETARY) await keepConversation($, task, sessionId).catch(() => undefined)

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

/** The note path a HANDED_OFF report names. */
export function handedOffNoteOf(answer: string): string | undefined {
  if (!/^\s*STATUS:\s*HANDED_OFF\b/m.test(answer)) return undefined

  return /([A-Za-z]:[\\/][^\s`"'<>|]*?\.md|\/[^\s`"'<>|]*?\.md)/.exec(answer)?.[1]
}

/**
 * An executor session's turn ended: its answer goes to the task's
 * reports.jsonl (the manager is given it), its fill to ctx.json. After a
 * HANDED_OFF report the session clears its conversation and goes on from the
 * note, as the manager does.
 */
export async function selfReport($: EngineInterface, answer: string): Promise<void> {
  const id = await selfTask($)
  if (id === '') return
  await keepSelfCtx($, id).catch(() => undefined)
  const path = join(taskFolderOf(id), REPORTS_FILE)
  const before = (await readText($, path)) ?? ''
  const row = JSON.stringify({ at: new Date().toISOString(), session: here.self?.sessionId ?? '', answer })
  await $.fs.write(path, `${before}${before === '' || before.endsWith('\n') ? '' : '\n'}${row}\n`)
  const note = handedOffNoteOf(answer)
  if (note === undefined) return
  $.clock.after(500, () => {
    void (async () => {
      await $.command.run({ command: 'clear' })
      await $.prompt.submit({ text: `Continue task ${id} from the hand-off note ${note} (task folder ${taskFolderOf(id)}): read it, brief.md and progress.md, and go on with the work.` })
    })().catch(() => undefined)
  })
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
  const isNextMissing = id !== SECRETARY && /^\s*STATUS:\s*(?:DONE|NEEDS_INPUT|BLOCKED)\b/m.test(answer) && nextOf(answer) === undefined
  const noNext = isNextMissing ? "\n\n[dispatch] No NEXT line in this report: the mod left the row's status; write it and its Waiting on yourself." : ''

  return `[dispatch] Report from ${id} (its executor session)${older}${problem === undefined ? '' : ` (${problem})`}:\n\n${answer.trim() === '' ? '(an empty final message)' : answer.trim()}${noNext}`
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

/** Why a task's executor may not be messaged, or its card keys pressed: reports are held for it. */
export const heldRefusalOf = (id: string): string | undefined => (heldCountOf(id) > 0 ? `reports held for ${id}: press ${MAIL_GLYPH} first` : undefined)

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

/** The file a report names for its full detail ("Details: <path>"), as written (backticks or quotes round it dropped). */
export function detailsPathOf(answer: string): string | undefined {
  const named = /^\s*Details:\s*(.+?)\s*$/m.exec(answer)?.[1]?.replace(/^[`"']+|[`"']+$/g, '').trim()

  return named === undefined || named === '' ? undefined : named
}

/**
 * Where a report names a Details file that is not there: "details file
 * missing: <path>" (a relative path is the task folder's); else undefined (no
 * Details line, as in a HANDED_OFF report or one under older rules, is fine).
 */
export async function detailsProblemOf($: EngineInterface, id: string, answer: string): Promise<string | undefined> {
  if (id === SECRETARY) return undefined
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
 * ✉ (then it is no longer held). A HANDED_OFF report while nothing is held for
 * the task, and every report of the secretary, is given whole at once, as
 * before. At most HELD_CAP are held per task: a newer one drops the oldest
 * (it stays in reports.jsonl). Each prompt waits while a turn runs. A report
 * written while the manager was closed is passed in at its next start.
 *
 * A report counts as given (its line, or its whole text) only once the prompt
 * entered: a prompt a hook drops (the hand-off setup holds the keys, say) or a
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
    // The tasks, and the secretary (no task, a folder of its own in the manager folder).
    for (const task of [...here.board.tasks, { id: SECRETARY }]) {
      const folder = task.id === SECRETARY ? secretaryDirOf(here.folder) : taskFolderOf(task.id)
      const key = task.id.toLowerCase()
      const isReleasing = here.releasing.delete(key)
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
      if (isReleasing && task.id !== SECRETARY) {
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
        }
      }
      for (const [at, report] of isStopped ? [] : [...reports.entries()].slice(count)) {
        const status = /^\s*STATUS:\s*([A-Z_]+)/m.exec(report.answer)?.[1]
        const number = reportNumberOf(report.answer) ?? (await sentRefs($))[key]
        // Held: a task's report; a HANDED_OFF one only behind others held (the order stays); the secretary's never.
        const isHeld = task.id !== SECRETARY && (status !== 'HANDED_OFF' || held.length > 0)
        const missing = await detailsProblemOf($, task.id, report.answer)
        const problem = await handOver($, isHeld ? heldNoticeOf(task.id, report.answer, number, missing) : reportTextOf(task.id, report.answer, (await sentRefs($))[key], missing))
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
        // A hand-off restarts the session (it clears and goes on from the note): no stale alarm while it does.
        if (status === 'HANDED_OFF') here.sentAt[task.id] = Date.now()
        await keep()
        if (task.id === SECRETARY) await secretaryReported($, here.folder, report.answer).catch(() => undefined)
        if (status !== undefined && number !== undefined) await inRefTurn(() => writeRefLine($, refLineOf(number, new Date(), `from ${task.id}`, `report ${status}`))).catch(() => undefined)
      }
      if (reports.length > count) {
        unsent[key] = reports.length - count
        isAllGiven = false
      }
      if (held.length > 0) heldNow[key] = held
      if (held.some(line => warningsOf(reports[line]?.answer ?? '').length > 0)) warnedNow[key] = true
    }
    if (isAllGiven) here.deliveryProblem = undefined
    if (JSON.stringify(unsent) !== JSON.stringify(here.unsent) || JSON.stringify(heldNow) !== JSON.stringify(here.held) || JSON.stringify(warnedNow) !== JSON.stringify(here.heldWarned)) {
      here.unsent = unsent
      here.held = heldNow
      here.heldWarned = warnedNow
      $.ui.invalidate('ui.render')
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
 * message (here.sentAt), so a message just sent, a session being woken or a
 * hand-off clearing its conversation is no alarm; a report written ends the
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

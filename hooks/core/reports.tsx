import type { EngineInterface } from 'claude-code'
import { SECRETARY, proposeCapability, requestSecretary, secretaryDirOf, secretaryReported } from './secretary'
import type { Listed } from './types'
import { dirOf } from './board'
import { readText } from './config'
import { CTX_FILE, DELIVERED, GIVEN_FILE, HELD, HELD_CAP, MAIL_GLYPH, RETRY_MS, SENT_REF_NUMBER, here } from './constants'
import { openTrustWindow } from './delete'
import { firstLineOf } from './plans'
import { countOf, inRefTurn, keepSent, refLineOf, reportNumberOf, seeRef, sendNote, sentRefs, writeRefLine } from './refs'
import { givenCountOf, givenFileCountOf, keepConversation, listSessions, liveOf, recentSessions, sendExecutor, sessionNameOf, startExecutor, stopExecutor, taskFolderOf } from './sessions'
import { packSnapshot } from './snapshots'
import { join, keyOf } from './util'

/** Each report of a task's executor session, one JSON line each, appended by the session. */
const REPORTS_FILE = 'reports.jsonl'

/** A card's word for its executor session: what it does now, as the session list says. */
export const sessionStateOf = (one: Listed | undefined): string =>
  one === undefined ? 'stopped' : one.status === 'busy' ? 'working' : one.state === 'blocked' ? 'waiting in its session' : 'idle'

/** The tools the manager calls in session mode. */
const SESSION_TOOLS = [
  {
    name: 'start_executor',
    description:
      "Starts a task's executor as a background Claude session of its own (named dispatch-<task>, in the repo the task's brief.md names), records it on the brief's \"- Session:\" line, and gives it the message. Its reports are held on the task's card (one line \"[dispatch] <task> #<n> <STATUS> — report held (✉)\" comes to you) and reach you as \"[dispatch] Report from <task>\" when the person presses ✉. Refused while reports are held for the task.",
    inputSchema: {
      type: 'object',
      properties: { task: { type: 'string', description: 'The task id (its folder name under tasks/).' }, message: { type: 'string', description: 'The message, starting with "[#<n>] ".' } },
      required: ['task', 'message'],
    },
  },
  {
    name: 'send_executor',
    description: "Sends a message to a task's executor session; a stopped one is woken from the brief's Session line first. Its report is held on the task's card (you get one line) and reaches you as a \"[dispatch] Report from <task>\" message when the person presses ✉. Refused while reports are held for the task.",
    inputSchema: {
      type: 'object',
      properties: { task: { type: 'string', description: 'The task id.' }, message: { type: 'string', description: 'The message, starting with "[#<n>] ".' } },
      required: ['task', 'message'],
    },
  },
  {
    name: 'stop_executor',
    description: "Stops a task's executor session (its conversation is kept; send_executor wakes it).",
    inputSchema: { type: 'object', properties: { task: { type: 'string', description: 'The task id.' } }, required: ['task'] },
  },
  {
    name: 'open_trust_window',
    description: "Opens a terminal window in a task's repo (or, for task \"secretary\", the secretary's folder) running Claude, so the person answers Claude's own folder-trust question. Only after the person said yes.",
    inputSchema: { type: 'object', properties: { task: { type: 'string', description: 'The task id, or "secretary".' } }, required: ['task'] },
  },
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
  {
    name: 'request_secretary',
    description:
      'Asks the secretary (a background session of its own) to do outward or privileged work an executor may not: Azure uploads, Jira writes, deletes under E:\\ (moved to a trash), mail and the like. The person approves the exact commands in the mod\'s own question, or, where the capability is off, in the secretary tab (Allow once / Keep on / Refuse). The report comes back as "[dispatch] Report from secretary".',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'The task the request is for (its id), or "-".' },
        ref: { type: 'string', description: 'The reference number it answers, "#<n>".' },
        what: { type: 'string', description: 'What to do and why, in a sentence, for the person.' },
        commands: { type: 'array', items: { type: 'string' }, description: 'The exact commands, one each: a Bash command; a tool call as its full name, a space, then its arguments as JSON (e.g. mcp__claude_ai_Atlassian_Rovo__editJiraIssue {"cloudId":"…","issueIdOrKey":"ABC-1","fields":{…}}), where a long body (such as ADF) may be given as the string "file:<full path>" of a file the secretary reads and passes in; or for a delete the full paths under E:\\.' },
        capability: { type: 'string', description: 'The catalog id it needs: jira-read, jira-comment, jira-edit, jira-create, jira-worklog, confluence-edit, mail-draft, mail-send, az-read, az-upload, az-any, delete-e, pkg-install, or one the person added.' },
      },
      required: ['what', 'commands', 'capability'],
    },
  },
  {
    name: 'propose_capability',
    description: 'Proposes a new capability for the secretary\'s catalog (a name, its exact rules, a risk, why); the person approves or refuses it in the secretary tab.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Its name for the pane (Chinese is fine).' },
        rules: { type: 'array', items: { type: 'string' }, description: 'Bash(<command prefix>:*), exact mcp__<server>__<tool> names, or WebFetch(domain:<host>).' },
        risk: { type: 'string', enum: ['low', 'mid', 'high'] },
        why: { type: 'string', description: 'Which request needs it.' },
      },
      required: ['name', 'rules'],
    },
  },
] as const

export async function registerTools($: EngineInterface): Promise<void> {
  for (const tool of SESSION_TOOLS) await $.tool.register({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema, isDeferred: false }).catch(() => undefined)
}

/** A manager's call of one of the tools: the reference number kept, the work done, the answer with the next number. */
export async function serveTool($: EngineInterface, tool: string, call: Record<string, unknown>): Promise<string> {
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
  // A task with reports held on its card: nothing reaches its executor until the person presses ✉ (the card is locked too).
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
export const reportTextOf = (id: string, answer: string, lastSent?: number): string => {
  // A report answering an older message than the last one sent to the task says so, so it is not read as the answer to the newest.
  const number = reportNumberOf(answer)
  const older = number !== undefined && lastSent !== undefined && number < lastSent ? ` for #${number} (older: #${lastSent} was sent to it since; its answer comes in a report of its own)` : ''

  return `[dispatch] Report from ${id} (its executor session)${older}:\n\n${answer.trim() === '' ? '(an empty final message)' : answer.trim()}`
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

/** The one line the manager gets for a held report. */
export const heldNoticeOf = (id: string, answer: string, number: number | undefined): string => {
  const status = /^\s*STATUS:\s*([A-Z_]+)/m.exec(answer)?.[1] ?? 'no STATUS line'

  return `[dispatch] ${id}${number === undefined ? '' : ` #${number}`} ${status} — report held (${MAIL_GLYPH})`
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
        while (held.length > 0) {
          const line = held[0] ?? 0
          const problem = await handOver($, reportTextOf(task.id, reports[line]?.answer ?? '', (await sentRefs($))[key]))
          if (problem !== undefined) {
            here.deliveryProblem = problem
            here.retryAt = now + RETRY_MS
            isStopped = true
            break
          }
          held = held.slice(1)
          await keep()
        }
      }
      for (const [at, report] of isStopped ? [] : [...reports.entries()].slice(count)) {
        const status = /^\s*STATUS:\s*([A-Z_]+)/m.exec(report.answer)?.[1]
        const number = reportNumberOf(report.answer) ?? (await sentRefs($))[key]
        // Held: a task's report; a HANDED_OFF one only behind others held (the order stays); the secretary's never.
        const isHeld = task.id !== SECRETARY && (status !== 'HANDED_OFF' || held.length > 0)
        const problem = await handOver($, isHeld ? heldNoticeOf(task.id, report.answer, number) : reportTextOf(task.id, report.answer, (await sentRefs($))[key]))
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
        await keep()
        if (task.id === SECRETARY) await secretaryReported($, here.folder, report.answer).catch(() => undefined)
        if (status !== undefined && number !== undefined) await inRefTurn(() => writeRefLine($, refLineOf(number, new Date(), `from ${task.id}`, `report ${status}`))).catch(() => undefined)
      }
      if (reports.length > count) {
        unsent[key] = reports.length - count
        isAllGiven = false
      }
      if (held.length > 0) heldNow[key] = held
    }
    if (isAllGiven) here.deliveryProblem = undefined
    if (JSON.stringify(unsent) !== JSON.stringify(here.unsent) || JSON.stringify(heldNow) !== JSON.stringify(here.held)) {
      here.unsent = unsent
      here.held = heldNow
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

/** In the manager, session mode: which tasks have a running executor session, for the cards. */
export async function checkSessions($: EngineInterface): Promise<void> {
  const listed = await recentSessions($)
  if (listed === undefined) return
  const live: Record<string, Listed> = {}
  for (const task of here.board.tasks) {
    const one = liveOf(listed, task.id)
    if (one !== undefined) live[task.id] = one
  }
  here.sessionsLive = live
}

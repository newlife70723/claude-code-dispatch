import type { EngineInterface } from 'claude-code'
import type { Board } from './types'
import { readText } from './config'
import { REF_SENT, here } from './constants'
import { marksOf } from './marks'
import { join } from './util'

// ---- reference numbers ---------------------------------------------------------
//
// In the manager session, each message of the person's and each message the
// manager sends an executor gets the next number. The mod counts (in $.store,
// so the count outlives sessions), the model only reads: a hidden context line
// beside the person's message, and one with the result of each message to an
// executor (which starts with "[#<n>] " the manager wrote). The number comes
// back on the executor's own STATUS line: in this build no hook attaches text
// beside a hand-back or a task notification (they reach the model as queued
// deliveries, without a prompt.submit whose context is attached). Each number
// gets a line in the manager folder's refs.md, and each report a "from" line
// when the executor's turn ends.

/** An error as one line for the pane. */
export const errorTextOf = (error: unknown): string => (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).split(/\r?\n/)[0] ?? ''

/** The $.store keys: the last number given, and the last number sent to each task (by its id in lower case). */
const REF_COUNTER = 'ref-counter'

const REFS_FILE = 'refs.md'

const REFS_HEAD = '# Reference numbers\n\nOne line per number, written by the dispatch mod: number, date and time, who, first words.\n\n'

/** A number already in front of a message to an executor. */
const SENT_REF = /^\[#\d+\]\s*/

const REF_WORDS = 40

// One at a time: the count and the file are read, then written.
let refTurn: Promise<unknown> = Promise.resolve()

export function inRefTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = refTurn.then(work)
  refTurn = run.catch(() => undefined)

  return run
}

const two = (value: number): string => String(value).padStart(2, '0')

/** "2026-01-31 09:05", local time. */
export function stampOf(at: Date): string {
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`
}

/** One line of refs.md: "- #41 · 2026-01-31 09:05 · person · first words". */
export function refLineOf(number: number, at: Date, who: string, text: string): string {
  const words = text.replace(SENT_REF, '').replace(/\s+/g, ' ').trim()

  return `- #${number} · ${stampOf(at)} · ${who} · ${words.length > REF_WORDS ? `${words.slice(0, REF_WORDS)}…` : words}`
}

export async function writeRefLine($: EngineInterface, line: string): Promise<void> {
  if (here.folder === undefined) return
  const path = join(here.folder, REFS_FILE)
  const before = (await readText($, path)) ?? REFS_HEAD
  await $.fs.write(path, `${before}${before.endsWith('\n') ? '' : '\n'}${line}\n`)
}

/** Gives the next number, and writes its line (`who`, the message's first words). */
export function nextRef($: EngineInterface, who: string, text: string): Promise<number> {
  return inRefTurn(async () => {
    const last = Number(await $.store.get(REF_COUNTER).catch(() => 0))
    const number = (Number.isFinite(last) && last > 0 ? Math.floor(last) : 0) + 1
    await $.store.set(REF_COUNTER, number)
    await writeRefLine($, refLineOf(number, new Date(), who, text)).catch(() => undefined)

    return number
  })
}

export async function sentRefs($: EngineInterface): Promise<Record<string, number>> {
  const value = await $.store.get(REF_SENT).catch(() => undefined)

  return typeof value === 'object' && value !== null ? (value as Record<string, number>) : {}
}

/** Keeps the number last sent to a task, for its report. */
export function keepSent($: EngineInterface, task: string, number: number): Promise<void> {
  return inRefTurn(async () => {
    await $.store.set(REF_SENT, { ...(await sentRefs($)), [task.toLowerCase()]: number })
  })
}

/** The $.store key: executors' agent ids to their tasks, as the Agent results gave them. */
const REF_AGENTS = 'ref-agents'

/** The highest number given or seen so far. */
export async function countOf($: EngineInterface): Promise<number> {
  const last = Number(await $.store.get(REF_COUNTER).catch(() => 0))

  return Number.isFinite(last) && last > 0 ? Math.floor(last) : 0
}

/** A number the manager used: the count goes up to it (never down), and it gets its line. */
export function seeRef($: EngineInterface, number: number, who: string, text: string): Promise<void> {
  return inRefTurn(async () => {
    if (number > (await countOf($))) await $.store.set(REF_COUNTER, number)
    await writeRefLine($, refLineOf(number, new Date(), who, text)).catch(() => undefined)
  })
}

/** What the manager reads about the numbers for its messages to executors. */
export function sendNote(first: number, isTurn: boolean): string {
  return isTurn
    ? `A message you send an executor (the Agent prompt, or SendMessage's message) starts with "[#<n>] ", written by you: #${first} for the first in this turn, then one more for each next one; after each, the mod names the next number.`
    : `The next message you send an executor starts with "[#${first}] ", then one more for each next one.`
}

/** The number on a report's STATUS line ("STATUS: DONE #12"), if it carries one. */
export function reportNumberOf(answer: string): number | undefined {
  const number = /^\s*STATUS:\s*[A-Z_]+[^\n]*?#(\d+)/m.exec(answer)?.[1]

  return number === undefined ? undefined : Number(number)
}

export async function keepAgent($: EngineInterface, agentId: string, task: string): Promise<void> {
  await inRefTurn(async () => {
    const value = await $.store.get(REF_AGENTS).catch(() => undefined)
    const known = typeof value === 'object' && value !== null ? (value as Record<string, string>) : {}
    await $.store.set(REF_AGENTS, { ...known, [agentId]: task })
  })
}

/** The task an agent id works on: as an Agent result named it, else as the briefs and live executors say. */
export async function agentTaskOf($: EngineInterface, agentId: string, live: readonly { id: string; name?: string; type: string }[]): Promise<string | undefined> {
  const value = await $.store.get(REF_AGENTS).catch(() => undefined)
  const kept = typeof value === 'object' && value !== null ? (value as Record<string, string>)[agentId] : undefined
  if (kept !== undefined) return kept
  const marks = marksOf(here.board, live)
  const key = marks.agents[agentId]

  return key === undefined ? undefined : marks.tasks[key]?.id
}

/**
 * The task an executor works on: by its name where it has one (the Agent
 * call's `name`, "<id>"), else by its agent id: the id kept from the Agent
 * result that started it, then the briefs' "- Executor:" lines. An executor
 * started with no name (an Agent tool that takes none) is found this way.
 */
export async function taskOfAgent($: EngineInterface, agent: { id: string; name?: string }, live: readonly { id: string; name?: string; type: string }[]): Promise<Board['tasks'][number] | undefined> {
  const same = (id: string | undefined) => here.board.tasks.find(task => id !== undefined && task.id.toLowerCase() === id.trim().toLowerCase())
  const byName = same(agent.name)
  if (byName !== undefined) return byName

  return same(await agentTaskOf($, agent.id, live).catch(() => undefined))
}

/** The task an executor message goes to: an Agent call starting an executor, or a SendMessage to a task's name or an executor's agent id. */
export function refTaskOf(board: Board, live: readonly { id: string; name?: string; type: string }[], call: Record<string, unknown>): string | undefined {
  const byName = (name: unknown): string | undefined => (typeof name === 'string' ? board.tasks.find(task => task.id.toLowerCase() === name.trim().toLowerCase())?.id : undefined)
  if (call.tool === 'Agent') {
    if (call.subagent_type !== 'dispatch:executor') return undefined
    const folder = typeof call.prompt === 'string' ? /tasks[\\/]+([^\\/\s"'`]+)/.exec(call.prompt)?.[1] : undefined

    return byName(call.name) ?? byName(folder) ?? (typeof call.name === 'string' && call.name.trim() !== '' ? call.name.trim() : undefined)
  }
  if (call.tool !== 'SendMessage' || typeof call.to !== 'string') return undefined
  const to = call.to.trim()
  const marks = marksOf(board, live)
  const byAgent = marks.agents[to]

  return byName(to) ?? (byAgent === undefined ? undefined : marks.tasks[byAgent]?.id)
}

/** An executor's turn ended with a report: refs.md gets "from <task>" with the number on its STATUS line, else the number last sent to the task. */
export async function noteReport($: EngineInterface, agentId: string, answer: string): Promise<void> {
  const live = await $.agent.list().catch(() => [])
  const status = /^\s*STATUS:\s*([A-Z_]+)/m.exec(answer)?.[1]
  const task = status === undefined ? undefined : await agentTaskOf($, agentId, live)
  if (task === undefined) return
  const number = reportNumberOf(answer) ?? (await sentRefs($))[task.toLowerCase()]
  if (number === undefined) return
  await inRefTurn(() => writeRefLine($, refLineOf(number, new Date(), `from ${task}`, `report ${status}`)))
}

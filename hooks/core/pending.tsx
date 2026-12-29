import type { EngineInterface } from 'claude-code'
import type { Pending } from './types'
import { nextOf, setTaskStatus } from './board'
import { PENDING, here } from './constants'
import { MANAGER_ID, moduleSettingOf } from '../shell/registry'

// ---- reports straight to the manager (0.1.44): what a report still asks of the person ------------
//
// With the PROXY panel's stop row on ASK or FLOW (core/proxy.tsx, proxyStop), an executor's report
// goes to the manager whole, at once, and what it still asks of the person is kept per task as a
// Pending: its questions ([person!], [person] or unmarked) and its warnings. While the newest report
// of a task has something that stops for the person and they have not answered it, the mod refuses
// the manager's message to that task (guardRefusalOf). What stops:
//   - ASK: every question for the person, and every WARNING;
//   - FLOW: a WARNING, a [person!] question, and a [person] question with no recommendation; a
//     [person] question with one the manager answers by it and tells the person afterwards.
// HOLD keeps every report behind ✉ as before, so nothing here applies. The person answers by
// sending a prompt for the task: one that starts "[<id>]", or one sent while app-look's tab for the
// task is chosen.

/** How the loop stops for the person: HOLD every report waits behind ✉; ASK for questions and warnings; FLOW only for warnings and [person!]. */
export type ProxyStop = 'hold' | 'ask' | 'flow'

/** One question of a report: `[manager]` the manager answers; `[person!]` (live, outward, irreversible, money, a guard or permission) is red; `[person]` or no mark is yellow; whether it names a recommendation. */
export type Question = { text: string; isRed: boolean; isRecommended: boolean; isManager: boolean }

const HEAD_FIELD = /^\s*(?:STATUS|WARNING|NEXT|Do|Result|Questions|Details):/i

const ITEM = /^(\s*)(?:\d{1,2}[.)]|[-*+])\s+(.+?)\s*$/
const FENCE = /^\s*(?:```|~~~)/
const PERSON_MARK = /\[person!?\]/i

/** A line's indent in cells, a tab as 4. */
const indentOf = (line: string): number => (/^\s*/.exec(line)?.[0] ?? '').replace(/\t/g, '    ').length

/**
 * The questions of a report's head: the items under (or after) its "Questions:" line, up to the next field.
 * 0.1.57: a question is a top-level item (the section's least indent, give or take a cell); an item indented two cells
 * or more deeper, a line inside a code block, and a continuation line belong to the item above: their words join its
 * text, but its marks ([manager], [person!], a recommendation) are read from its own line and its plain continuation
 * lines only. A deeper line that itself carries [person] or [person!] is a question of its own, so nothing for the
 * person is hidden under another item. An unmarked top-level item is the person's, as before.
 */
export function questionsOf(answer: string): Question[] {
  const lines = answer.split(/\r?\n/)
  const at = lines.findIndex(line => /^\s*Questions:/i.test(line))
  if (at < 0) return []
  const first = (lines[at] ?? '').replace(/^\s*Questions:\s*/i, '').trim()
  const end = lines.findIndex((line, index) => index > at && HEAD_FIELD.test(line))
  const body = lines.slice(at + 1, end < 0 ? undefined : end)
  // The top level: the least indent of the items outside code blocks.
  let isFenced = false
  let top = Number.POSITIVE_INFINITY
  for (const line of body) {
    if (FENCE.test(line)) isFenced = !isFenced
    else if (!isFenced && ITEM.test(line)) top = Math.min(top, indentOf(line))
  }
  const found: { text: string; marks: string }[] = []
  // Whether plain continuation lines still go on the last question's own words (not after a sub-point or a code block).
  let isOwn = false
  const add = (text: string): void => {
    found.push({ text, marks: text })
    isOwn = true
  }
  const join = (text: string, isMarked: boolean): void => {
    const last = found[found.length - 1]
    if (last === undefined) return
    last.text = `${last.text} ${text}`
    if (isMarked) last.marks = `${last.marks} ${text}`
  }
  if (first !== '' && !/^\(?none\)?\.?$/i.test(first)) add(ITEM.exec(first)?.[2] ?? first)
  isFenced = false
  for (const line of body) {
    if (line.trim() === '') continue
    if (FENCE.test(line)) {
      isFenced = !isFenced
      if (found.length > 0) isOwn = false
      continue
    }
    const item = isFenced ? null : ITEM.exec(line)
    if (item !== null && indentOf(line) <= top + 1) {
      add(item[2] ?? '')
      continue
    }
    const text = (item?.[2] ?? line).trim()
    if (PERSON_MARK.test(text)) {
      add(text)
      continue
    }
    if (found.length === 0) {
      // Before any question: plain text and a code block, as before, are no question.
      if (item !== null) add(text)
      continue
    }
    if (item !== null || isFenced || !isOwn) {
      // A sub-point, a line of a code block, or what follows one: words of the item above, never its marks.
      join(text, false)
      isOwn = false
      continue
    }
    join(text, true)
  }

  return found.filter(one => one.text !== '').map(({ text, marks }) => ({ text, isRed: /\[person!\]/i.test(marks), isRecommended: /recommend/i.test(marks), isManager: /\[manager\]/i.test(marks) }))
}

/** The warnings of a report (its "WARNING: <one line>" lines). */
export function reportWarningsOf(answer: string): string[] {
  return [...answer.matchAll(/^\s*WARNING:\s*(.+?)\s*$/gm)].map(one => one[1] ?? '').filter(one => one !== '')
}

const personNamesFor = (): string[] => {
  const names = moduleSettingOf(MANAGER_ID, 'personNames')

  return Array.isArray(names) ? names.filter((one): one is string => typeof one === 'string').map(one => one.trim().toLowerCase()) : []
}

/** What a report given at once leaves for the person. */
export function pendingOf(answer: string, number: number | undefined, at: number): Pending {
  const status = /^\s*STATUS:\s*([A-Z_]+)/m.exec(answer)?.[1] ?? ''
  const next = nextOf(answer)
  const who = next === undefined || next === 'none' ? '' : next.who.toLowerCase()
  const questions = questionsOf(answer).filter(one => !one.isManager)

  return {
    ...(number === undefined ? {} : { number }),
    status,
    at,
    red: questions.filter(one => one.isRed).map(one => one.text),
    yellow: questions.filter(one => !one.isRed && !one.isRecommended).map(one => one.text),
    recommended: questions.filter(one => !one.isRed && one.isRecommended).map(one => one.text),
    warnings: reportWarningsOf(answer),
    isNextPerson: who === 'person' || (who !== '' && personNamesFor().includes(who)),
    isAnswered: false,
  }
}

/** The questions of a report that stop for the person at this stop level (HOLD: none here; the inbox holds the whole report). */
export function stoppingOf(one: Pending, stop: ProxyStop): string[] {
  if (stop === 'hold') return []

  return stop === 'ask' ? [...one.red, ...one.yellow, ...one.recommended] : [...one.red, ...one.yellow]
}

/** The questions the manager answers by the report's recommendation (FLOW only), telling the person afterwards. */
export const answeredForYouOf = (one: Pending, stop: ProxyStop): string[] => (stop === 'flow' ? one.recommended : [])

/** Whether a task's newest report still stops the manager's messages: a warning, or a question that stops at this level, not answered yet. */
export const isGuarded = (one: Pending | undefined, stop: ProxyStop): boolean => stop !== 'hold' && one !== undefined && !one.isAnswered && (one.warnings.length > 0 || stoppingOf(one, stop).length > 0)

/** Whether a task's newest report waits for the person (its card's and tab's mark): it stops for them, not answered yet. */
export const isWaiting = (one: Pending | undefined, stop: ProxyStop): boolean => isGuarded(one, stop)

/** Whether a task's newest report has a warning the person has not answered (the card's red !). */
export const isWarning = (one: Pending | undefined): boolean => one !== undefined && !one.isAnswered && one.warnings.length > 0

/** Why the manager's message to a task is refused now (its newest report stops for the person, not answered yet); undefined where it may go. */
export function guardRefusalOf(id: string, stop: ProxyStop): string | undefined {
  const one = here.pending[id.toLowerCase()]
  if (one === undefined || !isGuarded(one, stop)) return undefined
  const asks = stoppingOf(one, stop).length
  const parts = [...(one.warnings.length > 0 ? [one.warnings.length === 1 ? 'a warning' : `${one.warnings.length} warnings`] : []), ...(asks > 0 ? [asks === 1 ? 'a question for the person' : `${asks} questions for the person`] : [])]
  const number = one.number === undefined ? '' : ` #${one.number}`

  return `${id}${number} has ${parts.join(' and ')} not answered yet: ask the person first (a warning word for word). The person answers with a prompt that starts "[${id}]" (or one sent on ${id}'s tab); then send.`
}

/** Reads the kept pending reports (the store) into here.pending, once per run. */
export async function readPending($: EngineInterface): Promise<void> {
  if (here.isPendingRead) return
  const value = await $.store.get(PENDING).catch(() => undefined)
  if (typeof value === 'object' && value !== null) here.pending = { ...(value as Record<string, Pending>), ...here.pending }
  here.isPendingRead = true
}

async function keepPending($: EngineInterface): Promise<void> {
  await $.store.set(PENDING, here.pending).catch(() => undefined)
  $.ui.invalidate('ui.render')
}

/** A report given at once: what it leaves for the person, kept. */
export async function setPending($: EngineInterface, id: string, one: Pending): Promise<void> {
  await readPending($)
  here.pending = { ...here.pending, [id.toLowerCase()]: one }
  await keepPending($)
}

/** The person sent a prompt for the task: its questions and warnings count as answered (the mark stays until the next message goes to the executor). */
export async function answerPending($: EngineInterface, id: string): Promise<void> {
  await readPending($)
  const key = id.toLowerCase()
  const one = here.pending[key]
  if (one === undefined || one.isAnswered) return
  here.pending = { ...here.pending, [key]: { ...one, isAnswered: true } }
  await keepPending($)
  // The warning answered: the row's Waiting on loses its ⚠; the ✉ stays until the next message goes to the executor (0.1.48).
  if (one.warnings.length > 0) await setTaskStatus($, id, undefined, withoutWarningOf).catch(() => undefined)
}

/** A Waiting on without the ⚠ in front of the mod's ✉ part; anything else unchanged. */
export const withoutWarningOf = (waiting: string): string => waiting.replace(/^⚠ (?=✉ )/u, '')

/** A message delivered to the task's executor (or the task gone): its report's mark goes. */
export async function clearPending($: EngineInterface, id: string): Promise<void> {
  await readPending($)
  const key = id.toLowerCase()
  if (here.pending[key] === undefined) return
  const rest = { ...here.pending }
  delete rest[key]
  here.pending = rest
  await keepPending($)
}

/**
 * The task a prompt of the person's answers: its leading "[<id>]" naming a task on the board, else app-look's chosen
 * tab where it names one. A prompt with no words after its tags (app-look's sticky "[<id>] " sent alone), or a
 * command or "!" line behind them, answers nothing (0.1.45): app-look drops those, and this hook may see them first.
 */
export function promptTaskOf(text: string, tab: string | undefined, ids: readonly string[]): string | undefined {
  const words = text.replace(/^\s*(?:\[[^\]\s]+\]\s*)*/, '').trim()
  if (words === '' || words.startsWith('/') || words.startsWith('!')) return undefined
  // "[<id>] …", or "Commit <id>" / "Push <id>" (the card's ✓ and ↑ fill those in).
  const lead = (/^\s*\[([^\]\s#][^\]\s]*)\]/.exec(text) ?? /^\s*(?:Commit|Push)\s+(\S+?)\s*\.?\s*$/i.exec(text))?.[1]?.toLowerCase()
  const known = (key: string | undefined): string | undefined => (key === undefined ? undefined : ids.find(one => one.toLowerCase() === key))
  if (lead !== undefined && !/^\d+$/.test(lead)) return known(lead)

  return known(tab?.toLowerCase())
}

/**
 * A press on a task card's report mark (0.1.46): app-look is asked to choose that task's tab. dispatch cannot write
 * app-look's values, so it writes its own `tabWanted` (the task and a number that grows with each ask, the time),
 * which app-look 0.3.10 reads at each look.
 */
export async function askTab($: EngineInterface, id: string): Promise<void> {
  const now = await $.clock.now().catch(() => Date.now())
  const serial = Math.max(typeof now === 'number' && Number.isFinite(now) ? now : Date.now(), lastAsk + 1)
  lastAsk = serial
  await $.state.set({ plugin: 'dispatch', key: 'tabWanted' }, { id, serial })
}
let lastAsk = 0

/**
 * The tagless prompt (0.1.46): the one task whose newest report stops for the person and is not answered yet, when
 * there is exactly one (stop row ASK or FLOW); undefined where none or two or more wait.
 */
export function loneWaitingOf(stop: ProxyStop, ids: readonly string[]): { id: string; number?: number } | undefined {
  const waiting = ids.filter(id => isGuarded(here.pending[id.toLowerCase()], stop))
  if (waiting.length !== 1) return undefined
  const id = waiting[0] as string
  const number = here.pending[id.toLowerCase()]?.number

  return number === undefined ? { id } : { id, number }
}

/** Whether a prompt has words that could be an answer (not empty, not a command or a "!" line, no task tag in front). */
export const isUntaggedWords = (text: string): boolean => {
  const words = text.trim()

  return words !== '' && !words.startsWith('/') && !words.startsWith('!') && !/^\[[^\]\s#][^\]\s]*\]/.test(words)
}

/** app-look's chosen tab and whether its tab strip is on, as its state says now (none: '' and false). */
export async function appLookTabsOf($: EngineInterface): Promise<{ tab: string; isOn: boolean }> {
  const tab = await $.state.get({ plugin: 'app-look', key: 'tab' }).catch(() => undefined)
  const on = await $.state.get({ plugin: 'app-look', key: 'tabs' }).catch(() => undefined)

  return { tab: typeof tab?.value === 'string' ? tab.value : '', isOn: on?.value === true }
}

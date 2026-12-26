// ---- SCHEDULE's plain logic (0.1.49): entries, their times, what a look does -------
//
// No $ here: the times are the machine's local time, from numbers the module
// passes in, so the tests can say exactly when.

export type When = 'daily' | 'weekdays' | 'once'

/** One entry of the person's schedule (schedule.json). Times are epoch ms. */
export type Entry = {
  id: string
  task: string
  when: When
  /** HH:MM, local time. */
  time: string
  /** YYYY-MM-DD, for `once` only. */
  date?: string
  text: string
  isPaused: boolean
  /** When it was made, or last resumed or edited: no time before it is ever run or offered. */
  since: number
  /** The newest due time already dealt with (run, skipped by the person, or skipped as the last run had not reported). */
  lastSlot?: number
  /** When its last run was sent to the manager, and that message's reference number. */
  lastFiredAt?: number
  lastRef?: number
  /** Its last run is open: its plans are the person's (proxy mode leaves them) until it has reported and no plan waits. */
  isOpen?: boolean
  /** A due time that passed while nothing watched: it waits for the person's RUN NOW or SKIP. */
  missed?: number
  /** A line under it: why a time was skipped, or that its task is gone. */
  note?: string
}

export type Book = { entries: Entry[]; seq: number }

export const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/
export const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
export const WHENS: readonly When[] = ['daily', 'weekdays', 'once']

/** Two looks further apart than this (the machine asleep, the session busy for long): a time between them is missed, not run. */
export const GAP_MS = 120_000

const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)

/** schedule.json read; anything unreadable is left out (an empty book where the file is not a book). */
export function bookOf(text: string | undefined): Book {
  let parsed: unknown
  try {
    parsed = JSON.parse(text ?? '')
  } catch {
    return { entries: [], seq: 0 }
  }
  const raw = typeof parsed === 'object' && parsed !== null ? (parsed as { entries?: unknown; seq?: unknown }) : {}
  const entries = (Array.isArray(raw.entries) ? raw.entries : []).flatMap((one: unknown): Entry[] => {
    if (typeof one !== 'object' || one === null) return []
    const e = one as Record<string, unknown>
    if (typeof e.id !== 'string' || typeof e.task !== 'string' || typeof e.text !== 'string' || typeof e.time !== 'string' || !TIME.test(e.time)) return []
    if (!WHENS.includes(e.when as When)) return []
    if (e.when === 'once' && (typeof e.date !== 'string' || !DATE.test(e.date))) return []
    const since = num(e.since) ?? 0

    return [
      {
        id: e.id,
        task: e.task,
        when: e.when as When,
        time: e.time,
        ...(typeof e.date === 'string' ? { date: e.date } : {}),
        text: e.text,
        isPaused: e.isPaused === true,
        since,
        ...(num(e.lastSlot) === undefined ? {} : { lastSlot: num(e.lastSlot) as number }),
        ...(num(e.lastFiredAt) === undefined ? {} : { lastFiredAt: num(e.lastFiredAt) as number }),
        ...(num(e.lastRef) === undefined ? {} : { lastRef: num(e.lastRef) as number }),
        ...(e.isOpen === true ? { isOpen: true } : {}),
        ...(num(e.missed) === undefined ? {} : { missed: num(e.missed) as number }),
        ...(typeof e.note === 'string' ? { note: e.note } : {}),
      },
    ]
  })

  return { entries, seq: Math.max(num(raw.seq) ?? 0, ...entries.map(one => Number(one.id.replace(/\D/g, '')) || 0)) }
}

const at = (day: Date, time: string): number => {
  const [h, m] = time.split(':').map(Number)

  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h ?? 0, m ?? 0, 0, 0).getTime()
}
const isWeekday = (day: Date): boolean => day.getDay() >= 1 && day.getDay() <= 5
const onceAt = (entry: Entry): number | undefined => {
  const m = DATE.exec(entry.date ?? '')
  if (m === null) return undefined
  const [h, mi] = entry.time.split(':').map(Number)

  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h ?? 0, mi ?? 0, 0, 0).getTime()
}

/** The entry's newest due time at or before `t`; undefined where none. */
export function slotAtOrBefore(entry: Entry, t: number): number | undefined {
  if (entry.when === 'once') {
    const once = onceAt(entry)

    return once !== undefined && once <= t ? once : undefined
  }
  const day = new Date(t)
  for (let back = 0; back < 8; back++) {
    const d = new Date(day.getFullYear(), day.getMonth(), day.getDate() - back)
    const slot = at(d, entry.time)
    if (slot <= t && (entry.when === 'daily' || isWeekday(d))) return slot
  }

  return undefined
}

/** The entry's next due time after `t`; undefined where none (a `once` past). */
export function nextSlotAfter(entry: Entry, t: number): number | undefined {
  if (entry.when === 'once') {
    const once = onceAt(entry)

    return once !== undefined && once > t ? once : undefined
  }
  const day = new Date(t)
  for (let ahead = 0; ahead < 9; ahead++) {
    const d = new Date(day.getFullYear(), day.getMonth(), day.getDate() + ahead)
    const slot = at(d, entry.time)
    if (slot > t && (entry.when === 'daily' || isWeekday(d))) return slot
  }

  return undefined
}

/**
 * What a look does with an entry: `due` (a time that came since the last
 * look, the looks close together: it is sent), `missed` (a time that passed
 * while nothing watched: it waits for the person), or nothing. `watchedFrom`:
 * the last look's time where it was close enough, else undefined (the first
 * look after a load, or after a gap).
 */
export function stepOf(entry: Entry, now: number, watchedFrom: number | undefined): { kind: 'due' | 'missed'; slot: number } | undefined {
  if (entry.isPaused) return undefined
  const slot = slotAtOrBefore(entry, now)
  if (slot === undefined) return undefined
  if (slot <= Math.max(entry.lastSlot ?? 0, entry.since)) return undefined
  if (entry.missed !== undefined && entry.missed >= slot) return undefined
  if (watchedFrom !== undefined && slot > watchedFrom) return { kind: 'due', slot }

  return { kind: 'missed', slot }
}

/** A time as the tab and the log write it: MM-DD HH:MM, local. */
export function stampOf(ms: number): string {
  const d = new Date(ms)
  const two = (n: number): string => String(n).padStart(2, '0')

  return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
}

/** "daily 21:00", "weekdays 09:30", "once 12-27 10:00". */
export const whenTextOf = (entry: Pick<Entry, 'when' | 'time' | 'date'>): string => (entry.when === 'once' ? `once ${(entry.date ?? '').slice(5)} ${entry.time}` : `${entry.when} ${entry.time}`)

/** What the manager gets when an entry runs: the task's tag, the reference number, the person's text, and what it is not. */
export function messageOf(entry: Entry, ref: number): string {
  return [
    `[dispatch] schedule ${entry.task} #${ref} (${whenTextOf(entry)}): ${entry.text}`,
    `This is the person's standing request to start this work (their SCHEDULE entry), nothing more: it is never their approval for anything on the always-asked list; ask for those as always. A plan this run leads to waits for their ✓ / ↑ (proxy mode leaves it).`,
  ].join('\n')
}

/** The time field's hint (0.1.53): something that can never be taken for a value typed. */
export const TIME_HINT = 'HH:MM (e.g. 21:00)'
export const DATE_HINT = 'YYYY-MM-DD (e.g. 2026-12-27)'

/** A time as typed, folded (0.1.53): full-width digits and colon (２１：００) as 21:00, a one-digit hour (9:00) as 09:00. */
export function normalTimeOf(text: string): string {
  const folded = text.normalize('NFKC').trim()
  const m = /^(\d):(\d\d)$/.exec(folded)

  return m === null ? folded : `0${m[1]}:${m[2]}`
}

/** A date as typed, folded: full-width digits and dashes (２０２６－１２－２７) as 2026-12-27. */
export const normalDateOf = (text: string): string => text.normalize('NFKC').replace(/[\u2010-\u2015\u2212]/g, '-').trim()

/** The form's fields as typed; why they cannot be saved, or undefined. */
export type Form = { task: string; when: When; time: string; date: string; text: string }
export function formProblemOf(form: Form, tasks: readonly string[], now: number): string | undefined {
  if (!tasks.some(one => one.toLowerCase() === form.task.toLowerCase())) return 'Choose a task (one in tasks.md).'
  const time = normalTimeOf(form.time)
  if (time === '') return 'Type a time: the grey text in the field is only an example.'
  if (!TIME.test(time)) return 'The time is HH:MM, 24-hour (21:00).'
  if (form.when === 'once') {
    const m = DATE.exec(normalDateOf(form.date))
    if (m === null) return 'A once entry needs its date as YYYY-MM-DD.'
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    if (d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return 'That date does not exist.'
    const [h, mi] = time.split(':').map(Number)
    if (new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h ?? 0, mi ?? 0).getTime() <= now) return 'That time has passed.'
  }
  if (form.text.trim() === '') return 'Write what the manager should start.'

  return undefined
}

/** A task's newest report written after `since` (reports.jsonl): its STATUS and number; undefined where none. */
export function reportAfterOf(jsonl: string | undefined, since: number): { status: string; number?: number } | undefined {
  const rows = (jsonl ?? '').split(/\r?\n/).filter(line => line.trim() !== '')
  for (const line of rows.reverse()) {
    let row: unknown
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    const r = typeof row === 'object' && row !== null ? (row as { at?: unknown; answer?: unknown }) : {}
    const atMs = typeof r.at === 'string' ? Date.parse(r.at) : NaN
    if (!Number.isFinite(atMs) || atMs <= since) return undefined
    const answer = typeof r.answer === 'string' ? r.answer : ''
    const status = /^\s*STATUS:\s*([A-Z_]+)/m.exec(answer)?.[1] ?? 'report'
    const number = /^\s*STATUS:\s*[A-Z_]+\s+#(\d+)/m.exec(answer)?.[1]

    return { status, ...(number === undefined ? {} : { number: Number(number) }) }
  }

  return undefined
}

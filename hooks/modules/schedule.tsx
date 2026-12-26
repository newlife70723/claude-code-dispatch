import type { EngineInterface, RenderChildren, RenderElement, RenderInput } from 'claude-code'
import type { PixelIcon } from '../core/draw'
import type { ModuleContract, StatusMark } from '../shell/registry'
import type { Book, Entry, Form, When } from './schedule/logic'
import { AMBER, CALM, GREEN, MUTED, TRACK, INK, here } from '../core/constants'
import { readText } from '../core/config'
import { nextRef } from '../core/refs'
import { isCompanyMachine, isOldCompanyMachine } from '../core/proxy'
import { isSelfCompany } from '../core/roles'
import { join } from '../core/util'
import { shell } from '../shell/state'
import { DATE_HINT, GAP_MS, TIME_HINT, WHENS, bookOf, normalDateOf, normalTimeOf, formProblemOf, messageOf, nextSlotAfter, reportAfterOf, stampOf, stepOf, whenTextOf } from './schedule/logic'

// ---- the SCHEDULE tab (0.1.49) -----------------------------------------------------
//
// The person's timed requests to the manager: a task, when (daily, weekdays,
// once), and a text. Only the person makes, changes, pauses or removes an
// entry, with this tab's keys and fields: no tool and no command does. When an
// entry is due (the pane's 5 s look, this machine's local time) the mod sends
// the manager one line, "[dispatch] schedule <task> #<n> (<when>): <text>",
// which is the person's standing request to start that work and never their
// approval for anything on the always-asked list. A time that passed while
// nothing watched (a reload, the machine asleep, no manager session) is never
// run or dropped silently: it waits here for RUN NOW or SKIP. A run whose last
// one has not reported yet is skipped, and the tab and the log say so. On the
// company PC there is no SCHEDULE. Kept in <manager folder>/modules/schedule/
// (schedule.json, schedule.log).

export const SCHEDULE_ID = 'schedule'

/**
 * Whether proxy mode may take the commit and push plans a scheduled run leads
 * to. The person has not said yes (2026-12-25), so: no. While a run is open
 * its task's plans wait for the person's ✓ / ↑. Turning this to true is the
 * whole change once the person says yes in the executor's session.
 */
export const SCHEDULED_PLANS_BY_PROXY = false

/** The clock (0.1.49, option C): twelve hour marks as separate dots, amber hands at 3:00; 10 × 10 pixels like the other figures. */
export const SCHEDULE_ICON: PixelIcon = {
  rows: ['....rr....', '.r......r.', '.....h....', '.....h....', 'r....h...r', 'r....chh.r', '..........', '.r......r.', '..........', '....rr....'],
  palette: { r: '#9aa3b5', h: AMBER, c: AMBER },
}

/** The clock in one cell, as the tab's narrow icon and the cards' mark use it. */
export const SCHEDULE_GLYPH = '◷'

const RED = '#E5534B'
const DIM = '#5d6270'

/** What the tab holds between draws (the module's own memory; the book itself is the file). */
const state = {
  book: { entries: [], seq: 0 } as Book,
  /** The last look's time, and whether the first look after the load has been made (it says what was kept). */
  lastLookAt: undefined as number | undefined,
  isLoadSaid: false,
  /** Runs the manager could not take yet (a command held the turn): sent again at the next look. */
  retry: new Map<string, { slot: number; how: string }>(),
  form: undefined as (Form & { editing?: string }) | undefined,
  problem: '',
  removing: undefined as string | undefined,
  /** The last status line of each entry's run, read from its task's reports. */
  lastStatus: {} as Record<string, { status: string; number?: number } | undefined>,
}

const dirOf = (folder: string): string => join(folder, 'modules', SCHEDULE_ID)
const bookPath = (folder: string): string => join(dirOf(folder), 'schedule.json')
const logPath = (folder: string): string => join(dirOf(folder), 'schedule.log')
const isHere = (): boolean => here.isManager && here.folder !== undefined && !isCompanyMachine()

async function nowOf($: EngineInterface): Promise<number> {
  const told = await $.clock.now().catch(() => undefined)

  return typeof told === 'number' && Number.isFinite(told) ? told : Date.now()
}

async function readBook($: EngineInterface): Promise<Book> {
  if (here.folder === undefined) return state.book
  state.book = bookOf(await readText($, bookPath(here.folder)))

  return state.book
}

async function writeBook($: EngineInterface, book: Book): Promise<void> {
  state.book = book
  if (here.folder !== undefined) await $.fs.write(bookPath(here.folder), `${JSON.stringify(book, null, 2)}\n`)
  $.ui.invalidate('ui.render')
}

async function log($: EngineInterface, now: number, line: string): Promise<void> {
  if (here.folder === undefined) return
  const path = logPath(here.folder)
  const was = (await readText($, path)) ?? ''
  await $.fs.write(path, `${was}${new Date(now).toISOString()} ${line}\n`).catch(() => undefined)
}

function reportsOf($: EngineInterface, task: string): Promise<string | undefined> {
  return readText($, join(here.board.dirs[task] ?? join(here.folder ?? '', 'tasks', task), 'reports.jsonl'))
}

const withEntry = (book: Book, id: string, change: (one: Entry) => Entry | undefined): Book => ({ ...book, entries: book.entries.flatMap(one => (one.id === id ? [change(one)].filter((e): e is Entry => e !== undefined) : [one])) })

/**
 * Sends one run of an entry to the manager, unless its last run has not
 * reported yet (then it is skipped, and said). `how`: due, or run now by the
 * person. False where the manager could not take it now (tried again at the
 * next look).
 */
async function fire($: EngineInterface, entry: Entry, slot: number, how: string, now: number): Promise<boolean> {
  if (entry.lastFiredAt !== undefined && reportAfterOf(await reportsOf($, entry.task), entry.lastFiredAt) === undefined) {
    const note = `skipped ${stampOf(slot)}: the last run${entry.lastRef === undefined ? '' : ` (#${entry.lastRef})`} has not reported yet`
    await writeBook($, withEntry(state.book, entry.id, one => ({ ...one, lastSlot: slot, note, missed: undefined } as Entry)))
    await log($, now, `${entry.task} (${whenTextOf(entry)}): ${note}`)
    $.ui.toast(`schedule: ${entry.task} ${note}`)

    return true
  }
  const ref = await nextRef($, `schedule · ${entry.task}`, entry.text)
  const given = await $.prompt.submit({ text: messageOf(entry, ref) }).then(
    result => result?.drop === undefined,
    () => false,
  )
  if (!given) return false
  await writeBook($, withEntry(state.book, entry.id, one => {
    const { missed: _missed, note: _note, ...rest } = one

    return { ...rest, lastSlot: slot, lastFiredAt: now, lastRef: ref, isOpen: true }
  }))
  await log($, now, `${entry.task} (${whenTextOf(entry)}): sent as #${ref} (${how})`)

  return true
}

/** Which tasks' plans proxy mode leaves for the person now: the open scheduled runs (none where SCHEDULED_PLANS_BY_PROXY). */
async function keepRunsOpen($: EngineInterface): Promise<void> {
  const leaves: Record<string, string> = {}
  let book = state.book
  for (const entry of state.book.entries) {
    if (entry.isOpen !== true || entry.lastFiredAt === undefined) continue
    const report = reportAfterOf(await reportsOf($, entry.task), entry.lastFiredAt)
    const planWaits = here.board.plans?.[entry.task] !== undefined
    // Over once it has reported and no plan of its waits.
    if (report !== undefined && !planWaits) {
      book = withEntry(book, entry.id, one => ({ ...one, isOpen: false }))
      continue
    }
    if (!SCHEDULED_PLANS_BY_PROXY) leaves[entry.task.toLowerCase()] = `a scheduled run (#${entry.lastRef ?? '?'}): its plans wait for your ✓ / ↑`
  }
  if (book !== state.book) await writeBook($, book)
  for (const key of Object.keys(here.proxyLeaves)) if (here.proxyLeaves[key]?.startsWith('a scheduled run') === true) delete here.proxyLeaves[key]
  Object.assign(here.proxyLeaves, leaves)
}

/** Reads the book; on the look (`isTick`) runs what is due, marks what was missed, and keeps the open runs. */
export async function refreshSchedule($: EngineInterface, isTick: boolean): Promise<void> {
  if (!isHere()) return
  await readBook($)
  for (const entry of state.book.entries) {
    if (entry.lastFiredAt === undefined) continue
    state.lastStatus[entry.id] = reportAfterOf(await reportsOf($, entry.task), entry.lastFiredAt)
  }
  if (!isTick) {
    $.ui.invalidate('ui.render')
    return
  }
  const now = await nowOf($)
  const watchedFrom = state.lastLookAt !== undefined && now - state.lastLookAt <= GAP_MS ? state.lastLookAt : undefined
  state.lastLookAt = now
  // Runs the manager could not take at their time: again now.
  for (const [id, { slot, how }] of [...state.retry]) {
    const entry = state.book.entries.find(one => one.id === id)
    if (entry === undefined || entry.isPaused) {
      state.retry.delete(id)
      continue
    }
    if (await fire($, entry, slot, how, now)) state.retry.delete(id)
  }
  const missedNow: string[] = []
  for (const entry of state.book.entries) {
    if (state.retry.has(entry.id)) continue
    const step = stepOf(entry, now, watchedFrom)
    if (step === undefined) continue
    if (step.kind === 'due') {
      if (!(await fire($, entry, step.slot, 'due', now))) state.retry.set(entry.id, { slot: step.slot, how: 'due' })
      continue
    }
    await writeBook($, withEntry(state.book, entry.id, one => ({ ...one, missed: step.slot })))
    missedNow.push(`${entry.task} ${stampOf(step.slot)}`)
    await log($, now, `${entry.task} (${whenTextOf(entry)}): ${stampOf(step.slot)} was missed while nothing watched; it waits for RUN NOW or SKIP`)
  }
  if (!state.isLoadSaid) {
    state.isLoadSaid = true
    const waiting = state.book.entries.filter(one => one.missed !== undefined).length
    await log($, now, `loaded: ${state.book.entries.length} entr${state.book.entries.length === 1 ? 'y' : 'ies'} kept${waiting === 0 ? '' : `, ${waiting} missed run${waiting === 1 ? '' : 's'} wait${waiting === 1 ? 's' : ''} for you`}`)
  }
  if (missedNow.length > 0) $.ui.toast(`schedule: missed while nothing watched: ${missedNow.join(', ')}. RUN NOW or SKIP in the SCHEDULE tab.`)
  await keepRunsOpen($)
}

/** A task left the board (DELETE, ARCHIVE): its entries are paused and say so; only the person removes them. */
export async function scheduleTaskGone($: EngineInterface, dir: string): Promise<void> {
  if (here.folder === undefined) return
  const id = dir.split(/[\\/]/).filter(one => one !== '').at(-1) ?? ''
  const book = await readBook($)
  if (!book.entries.some(one => one.task.toLowerCase() === id.toLowerCase())) return
  await writeBook($, { ...book, entries: book.entries.map(one => (one.task.toLowerCase() === id.toLowerCase() ? { ...one, isPaused: true, note: 'task gone: paused (remove it, or keep it for a new task of that name)' } : one)) })
  await log($, await nowOf($), `${id}: task gone; its entries are paused`)
}

/** Whether a tasks.md row is finished. */
const isDoneTask = (id: string): boolean => here.board.tasks.some(one => one.id.toLowerCase() === id.toLowerCase() && /^done/i.test(one.status.trim()))

/** The tasks an entry may name (0.1.53): every row in tasks.md, the open ones first, the finished ones after, marked "(done)" in the picker. */
const openTasks = (): string[] => [...here.board.tasks.filter(one => !/^done/i.test(one.status.trim())), ...here.board.tasks.filter(one => /^done/i.test(one.status.trim()))].map(one => one.id)

/**
 * The clock after a task card's status word (0.1.53, the person's choice: "在block後面放個時鐘"): shown while the task has
 * at least one live entry, one that will still fire by itself: not paused, and with a time still to come (daily and
 * weekdays always; once only before its time). A paused entry, a once entry that has run or passed, and a missed time
 * waiting for RUN NOW or SKIP do not count. No clock on the company PC (no SCHEDULE there).
 */
export function scheduleStatusMark(taskId: string, now = Date.now()): StatusMark | undefined {
  if (!isHere()) return undefined
  const live = state.book.entries.filter(one => one.task.toLowerCase() === taskId.toLowerCase() && !one.isPaused && nextSlotAfter(one, Math.max(now, one.since)) !== undefined)
  if (live.length === 0) return undefined

  return { glyph: SCHEDULE_GLYPH, color: AMBER, label: `scheduled: ${live.map(one => whenTextOf(one)).join(', ')}` }
}

/** The badge on the clock: missed runs waiting for the person. */
export const scheduleBadge = (): number => (isHere() ? state.book.entries.filter(one => one.missed !== undefined).length : 0)

// ---- the person's keys -----------------------------------------------------------

async function change($: EngineInterface, id: string, how: (one: Entry, now: number) => Entry | undefined, line: (one: Entry) => string): Promise<void> {
  const book = await readBook($)
  const one = book.entries.find(each => each.id === id)
  if (one === undefined) return
  const now = await nowOf($)
  await writeBook($, withEntry(book, id, each => how(each, now)))
  await log($, now, line(one))
}

export async function pauseEntry($: EngineInterface, id: string): Promise<void> {
  await change($, id, (one, now) => (one.isPaused ? { ...one, isPaused: false, since: now, missed: undefined, note: undefined } : { ...one, isPaused: true, missed: undefined }) as Entry, one => `${one.task} (${whenTextOf(one)}): ${one.isPaused ? 'resumed by you (nothing missed is run)' : 'paused by you'}`)
}

export async function removeEntry($: EngineInterface, id: string): Promise<void> {
  state.removing = undefined
  await change($, id, () => undefined, one => `${one.task} (${whenTextOf(one)}): removed by you`)
}

export async function runMissed($: EngineInterface, id: string): Promise<void> {
  const book = await readBook($)
  const one = book.entries.find(each => each.id === id)
  if (one?.missed === undefined) return
  const now = await nowOf($)
  if (!(await fire($, one, one.missed, 'run now by you', now))) state.retry.set(one.id, { slot: one.missed, how: 'run now by you' })
}

export async function skipMissed($: EngineInterface, id: string): Promise<void> {
  await change($, id, one => ({ ...one, lastSlot: Math.max(one.lastSlot ?? 0, one.missed ?? 0), missed: undefined }) as Entry, one => `${one.task} (${whenTextOf(one)}): ${one.missed === undefined ? '' : stampOf(one.missed)} skipped by you`)
}

export async function saveForm($: EngineInterface): Promise<void> {
  const form = state.form
  if (form === undefined) return
  const now = await nowOf($)
  const tasks = openTasks()
  const problem = formProblemOf(form, tasks, now)
  if (problem !== undefined) {
    state.problem = problem
    $.ui.invalidate('ui.render')
    return
  }
  const book = await readBook($)
  const task = tasks.find(one => one.toLowerCase() === form.task.toLowerCase()) ?? form.task
  const fields = { task, when: form.when, time: normalTimeOf(form.time), ...(form.when === 'once' ? { date: normalDateOf(form.date) } : {}), text: form.text.trim() }
  if (form.editing !== undefined) {
    // An edit starts its times afresh: nothing before it is run or offered.
    await writeBook($, withEntry(book, form.editing, one => {
      const { date: _date, missed: _missed, note: _note, ...rest } = one

      return { ...rest, ...fields, since: now }
    }))
    await log($, now, `${task} (${whenTextOf(fields)}): changed by you`)
  } else {
    const seq = book.seq + 1
    await writeBook($, { seq, entries: [...book.entries, { id: `s${seq}`, ...fields, isPaused: false, since: now }] })
    await log($, now, `${task} (${whenTextOf(fields)}): added by you`)
  }
  state.form = undefined
  state.problem = ''
  $.ui.invalidate('ui.render')
}

function openForm(entry?: Entry): void {
  const tasks = openTasks()
  state.problem = ''
  state.removing = undefined
  state.form = entry === undefined ? { task: tasks[0] ?? '', when: 'daily', time: '', date: '', text: '' } : { task: entry.task, when: entry.when, time: entry.time, date: entry.date ?? '', text: entry.text, editing: entry.id }
}

// ---- the drawing -----------------------------------------------------------------

export function drawSchedule($: EngineInterface, e: RenderInput<'Pane'>, room: number): RenderElement {
  const { Box, Text, Button, Input } = $.ui.resolve(e)
  const redraw = (): void => $.ui.invalidate('ui.render')
  if (!isHere()) return <Text color={MUTED}>{'SCHEDULE runs only in the manager session, and not on the company PC.'}</Text>
  const key = (k: string, label: string, name: string, onPress: () => void, tint = TRACK): RenderElement => (
    <Button key={k} plain label={name} onPress={onPress}>
      <Text color={INK} backgroundColor={tint} weight="bold">{` ${label} `}</Text>
    </Button>
  )
  const chip = (task: string): RenderElement => <Text key={`chip-${task}`} color={INK} backgroundColor={here.colours[task.toLowerCase()] ?? CALM} weight="bold">{` ${task.padEnd(12)} `}</Text>
  const rule = (k: string): RenderElement => <Text key={k} color="#4A4840">{'─'.repeat(Math.max(10, room))}</Text>
  const rows: RenderChildren[] = []
  const book = state.book
  const form = state.form
  const now = Date.now()
  if (form !== undefined) {
    const tasks = openTasks()
    const turn = (by: number): void => {
      if (tasks.length === 0) return
      const at = tasks.findIndex(one => one.toLowerCase() === form.task.toLowerCase())
      form.task = tasks[(at + by + tasks.length) % tasks.length] ?? form.task
      redraw()
    }
    rows.push(
      <Text key="form-head" color="#E6E1D6" weight="bold">{form.editing === undefined ? 'NEW ENTRY' : 'EDIT ENTRY'}</Text>,
      rule('form-rule-1'),
      <Box key="form-task" flexDirection="row">
        <Text color={MUTED}>{'task  '}</Text>
        {key('schedule-task-prev', '‹', 'The task before', () => turn(-1))}
        {form.task === '' ? <Text color={MUTED}>{' (no task) '}</Text> : chip(form.task)}
        {form.task !== '' && isDoneTask(form.task) ? <Text color={DIM}>{' (done)'}</Text> : null}
        {key('schedule-task-next', '›', 'The next task', () => turn(1))}
        <Text color={DIM}>{'  tasks.md, open first'}</Text>
      </Box>,
      <Box key="form-when" flexDirection="row">
        <Text color={MUTED}>{'when  '}</Text>
        {WHENS.map((one: When) => (
          <Button key={`schedule-when-${one}`} plain label={`Repeat: ${one}`} onPress={() => { form.when = one; redraw() }}>
            <Text color={form.when === one ? AMBER : MUTED} weight={form.when === one ? 'bold' : undefined}>{` ${form.when === one ? '●' : '○'} ${one} `}</Text>
          </Button>
        ))}
      </Box>,
      <Box key="form-time" flexDirection="row">
        <Text color={MUTED}>{'time  '}</Text>
        <Input key="schedule-time" value={form.time} placeholder={TIME_HINT} onInput={(value: string) => { form.time = value }} onSubmit={(value: string) => { form.time = value; void saveForm($) }} />
      </Box>,
      ...(form.when === 'once'
        ? [
            <Box key="form-date" flexDirection="row">
              <Text color={MUTED}>{'date  '}</Text>
              <Input key="schedule-date" value={form.date} placeholder={DATE_HINT} onInput={(value: string) => { form.date = value }} onSubmit={(value: string) => { form.date = value; void saveForm($) }} />
            </Box>,
          ]
        : []),
      <Box key="form-text" flexDirection="row">
        <Text color={MUTED}>{'text  '}</Text>
        <Input key="schedule-text" rows={3} value={form.text} placeholder="What the manager should start" onInput={(value: string) => { form.text = value }} onSubmit={(value: string) => { form.text = value; void saveForm($) }} />
      </Box>,
      <Text key="form-note" color={DIM} wrap="wrap">{'The manager reads it as a request to start, under its usual rules: a deploy, a push or anything else always asked still asks you.'}</Text>,
      ...(state.problem === '' ? [] : [<Text key="form-problem" color={RED}>{state.problem}</Text>]),
      <Box key="form-keys" flexDirection="row" columnGap={1}>
        {key('schedule-save', 'SAVE', 'Save the entry', () => void saveForm($), AMBER)}
        {key('schedule-cancel', 'CANCEL', 'Close the form', () => { state.form = undefined; state.problem = ''; redraw() })}
      </Box>,
      rule('form-rule-2'),
    )
  } else {
    rows.push(
      <Box key="head" flexDirection="row" justifyContent="space-between">
        <Text color={MUTED}>
          <Text color="#E6E1D6" weight="bold">{'SCHEDULE'}</Text>
          {`  ${book.entries.length} entr${book.entries.length === 1 ? 'y' : 'ies'} · this machine`}
        </Text>
        {key('schedule-add', '+ ADD', 'Add an entry', () => { openForm(); redraw() }, AMBER)}
      </Box>,
      <Text key="rule-text" color={MUTED} wrap="wrap">{'Only you add, change or remove entries (here). A run asks the manager to start; it is never your approval: deploys, pushes, deletes, installs, money, the company PC and guards still stop for you.'}</Text>,
      rule('rule-head'),
    )
  }
  for (const entry of book.entries.filter(one => one.missed !== undefined)) {
    rows.push(
      <Box key={`missed-${entry.id}`} flexDirection="column">
        <Text color={AMBER} weight="bold">
          <Text color={INK} backgroundColor={RED}>{' ! '}</Text>
          {` ${entry.task}: ${stampOf(entry.missed ?? 0)} was missed`}
        </Text>
        <Text color={MUTED}>{'  while nothing watched. Nothing runs or is dropped until you choose:'}</Text>
        <Box flexDirection="row" columnGap={1}>
          <Text color="#E6E1D6">{`  ${whenTextOf(entry)}`}</Text>
          {key(`schedule-run-${entry.id}`, 'RUN NOW', `Run ${entry.task} now`, () => void runMissed($, entry.id), AMBER)}
          {key(`schedule-skip-${entry.id}`, 'SKIP', `Skip the missed ${entry.task} run`, () => void skipMissed($, entry.id))}
        </Box>
        {rule(`missed-rule-${entry.id}`)}
      </Box>,
    )
  }
  for (const entry of book.entries) {
    const next = entry.isPaused ? 'paused' : (() => {
      const slot = nextSlotAfter(entry, Math.max(now, entry.since))
      return slot === undefined ? 'done' : `next ${stampOf(slot)}`
    })()
    const status = state.lastStatus[entry.id]
    const last =
      entry.lastFiredAt === undefined
        ? { text: 'never run', colour: DIM }
        : status === undefined
          ? { text: `${stampOf(entry.lastFiredAt)} #${entry.lastRef ?? '?'} sent, running`, colour: CALM }
          : { text: `${stampOf(entry.lastFiredAt)} #${entry.lastRef ?? '?'} ${status.status}`, colour: status.status === 'DONE' ? GREEN : status.status === 'BLOCKED' ? RED : AMBER }
    rows.push(
      <Box key={`entry-${entry.id}`} flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between">
          <Text>
            {chip(entry.task)}
            <Text color="#E6E1D6">{` ${whenTextOf(entry)}`}</Text>
          </Text>
          <Text color={entry.isPaused ? DIM : MUTED}>{next}</Text>
        </Box>
        <Text color={MUTED} wrap="wrap">{`  ${entry.text}`}</Text>
        {state.removing === entry.id ? (
          <Box flexDirection="column">
            <Text color={AMBER} weight="bold">{'  Remove this entry for good?'}</Text>
            <Box flexDirection="row" columnGap={1}>
              <Text color={MUTED}>{'  Its lines in schedule.log stay.'}</Text>
              {key(`schedule-remove-yes-${entry.id}`, 'REMOVE', 'Remove it', () => void removeEntry($, entry.id), RED)}
              {key(`schedule-remove-no-${entry.id}`, 'KEEP', 'Keep it', () => { state.removing = undefined; redraw() })}
            </Box>
          </Box>
        ) : (
          <Box flexDirection="row" justifyContent="space-between">
            <Text>
              <Text color={DIM}>{'  last '}</Text>
              <Text color={last.colour}>{last.text}</Text>
            </Text>
            <Box flexDirection="row" columnGap={1}>
              {key(`schedule-pause-${entry.id}`, entry.isPaused ? 'RESUME' : 'PAUSE', entry.isPaused ? 'Resume it' : 'Pause it', () => void pauseEntry($, entry.id))}
              {key(`schedule-edit-${entry.id}`, 'EDIT', 'Change it', () => { openForm(entry); redraw() })}
              {key(`schedule-remove-${entry.id}`, 'REMOVE', 'Remove it', () => { state.removing = entry.id; redraw() })}
            </Box>
          </Box>
        )}
        {entry.note === undefined ? null : <Text color={AMBER}>{`  ${entry.note}`}</Text>}
        {entry.isOpen === true && !SCHEDULED_PLANS_BY_PROXY ? <Text color={DIM}>{'  its plans wait for your ✓ / ↑ (proxy mode leaves them)'}</Text> : null}
        {rule(`entry-rule-${entry.id}`)}
      </Box>,
    )
  }
  if (book.entries.length === 0 && form === undefined) rows.push(<Text key="empty" color={MUTED}>{'No entries yet. + ADD makes one.'}</Text>)

  return (
    <Box key="schedule-tab" flexDirection="column">
      {rows}
    </Box>
  )
}

/** The rules the manager reads (a section of its own). */
function scheduleRuleSections(): string[] {
  if (isCompanyMachine()) return []

  return [
    '## Scheduled messages (SCHEDULE)',
    '- A line "[dispatch] schedule <task> #<n> (<when>): <text>" comes from the person\'s SCHEDULE entry at its time. It is the person\'s standing request to start this work, nothing more. It is never their approval for anything on the always-asked list: outward-facing actions (deploys, pushes, messages to people), the company PC, deletes, installs, money, guards and permissions. Ask for those as always.',
    '- Act on it as on the person\'s request: start or message the task\'s executor under your usual rules. A commit or push plan it leads to waits for the person\'s ✓ / ↑; proxy mode leaves it.',
    '- Only the person makes, changes or removes entries, in the SCHEDULE tab; you have no tool for it and never ask an executor to.',
  ]
}

export function scheduleModule(): ModuleContract {
  return {
    id: SCHEDULE_ID,
    icon: SCHEDULE_GLYPH,
    title: 'schedule',
    label: 'Schedule',
    pixels: SCHEDULE_ICON,
    order: 4,
    // No SCHEDULE on the company PC (2026-12-25): no tab, no look, no rules there. The setting is read as dispatch.json has
    // it: moduleSettingOf reads the modules' list, which this contract is part of.
    hasTab: !(shell.settings.manager?.companyMachine === true || (isSelfCompany() ?? isOldCompanyMachine())),
    isDefaultOn: true,
    requires: ['manager'],
    hooks: ['refresh', 'draw', 'taskGone'],
    badge: scheduleBadge,
    statusMark: taskId => scheduleStatusMark(taskId),
    ruleSections: () => scheduleRuleSections(),
    words: ['schedule tab', 'SCHEDULED_PLANS_BY_PROXY'],
  }
}

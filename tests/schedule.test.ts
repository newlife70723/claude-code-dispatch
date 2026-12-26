// SCHEDULE (0.1.49): the person's timed requests to the manager. Only the person makes, changes, pauses or removes an
// entry (the tab's keys and fields; no tool, no command). A due time sends the manager one tagged line, the person's
// standing request and never their approval; a time that passed while nothing watched (a reload, the machine asleep)
// waits for RUN NOW or SKIP; a run whose last one has not reported is skipped and said; a scheduled run's plans wait
// for the person's ✓ / ↑ (proxy mode leaves them); no SCHEDULE on the company PC.

import { expect } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { Entry } from '../hooks/modules/schedule/logic'
import { DATE_HINT, TIME_HINT, bookOf, formProblemOf, messageOf, normalDateOf, normalTimeOf, nextSlotAfter, reportAfterOf, slotAtOrBefore, stampOf, stepOf, whenTextOf } from '../hooks/modules/schedule/logic'
import { SCHEDULED_PLANS_BY_PROXY, SCHEDULE_ICON, scheduleModule } from '../hooks/modules/schedule'
import { allModules } from '../hooks/shell/registry'
import { gaugeBoxOf, runsCells } from '../hooks/manager/cardrow'
import type { Files } from './helpers'
import { boxTextOf, test, RUN, PANE as SMALL_PANE, engine, settled, pressFigureOn, showFigure, figurePartsOf, allFigureKeysOf, planGit, pinsOf, viewTo } from './helpers'

const PANE = { ...SMALL_PANE, viewport: { columns: 160, rows: 200 }, props: { ...SMALL_PANE.props, scroll: { offset: 0, bodyRows: 200 } } }
type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

/** Local times (the machine's): 2026-12-23 is a Wednesday, 12-26 a Saturday. */
const T = (day: number, h: number, m: number, s = 0): number => new Date(2026, 11, day, h, m, s).getTime()
const BOOK = '/Mgr/modules/schedule/schedule.json'
const LOG = '/Mgr/modules/schedule/schedule.log'
const RULES = '/Mgr/.dispatch/manager.md'
const REPORTS = '/Mgr/tasks/devlog-site/reports.jsonl'

const entry = (over: Partial<Entry> = {}): Entry => ({ id: 's1', task: 'devlog-site', when: 'daily', time: '21:00', text: 'write today\'s entries', isPaused: false, since: T(23, 12, 0), ...over })

test('0.1.49 (pure): due times, local: daily, weekdays (none on Saturday or Sunday), once; the next one', () => {
  expect(slotAtOrBefore(entry(), T(23, 20, 59))).toBe(T(22, 21, 0))
  expect(slotAtOrBefore(entry(), T(23, 21, 0))).toBe(T(23, 21, 0))
  const weekdays = entry({ when: 'weekdays', time: '09:30' })
  // Monday 12-28 at 08:00: the last weekday time was Friday 12-25.
  expect(slotAtOrBefore(weekdays, T(28, 8, 0))).toBe(T(25, 9, 30))
  expect(nextSlotAfter(weekdays, T(25, 10, 0))).toBe(T(28, 9, 30))
  const once = entry({ when: 'once', date: '2026-12-27', time: '10:00' })
  expect(slotAtOrBefore(once, T(27, 9, 59))).toBeUndefined()
  expect(slotAtOrBefore(once, T(27, 10, 1))).toBe(T(27, 10, 0))
  expect(nextSlotAfter(once, T(27, 10, 1))).toBeUndefined()
  expect([whenTextOf(entry()), whenTextOf(weekdays), whenTextOf(once)]).toEqual(['daily 21:00', 'weekdays 09:30', 'once 12-27 10:00'])
  expect(stampOf(T(25, 21, 0))).toBe('12-25 21:00')
})

test('0.1.49 (pure): a look runs a time only if it came since the last look and the looks were close; a time that passed unwatched is missed; nothing before the entry was made, already dealt with, paused, or already waiting', () => {
  const now = T(23, 21, 0, 3)
  expect(stepOf(entry(), now, T(23, 20, 59, 58))).toEqual({ kind: 'due', slot: T(23, 21, 0) })
  // The first look after a load (nothing watched before it): missed, never run.
  expect(stepOf(entry(), now, undefined)).toEqual({ kind: 'missed', slot: T(23, 21, 0) })
  // The last look was after the time: it passed between looks that did not see it come: missed.
  expect(stepOf(entry(), T(23, 21, 30), T(23, 21, 10))).toEqual({ kind: 'missed', slot: T(23, 21, 0) })
  expect(stepOf(entry({ since: T(23, 21, 0, 1) }), now, T(23, 20, 59))).toBeUndefined()
  expect(stepOf(entry({ lastSlot: T(23, 21, 0) }), now, T(23, 20, 59))).toBeUndefined()
  expect(stepOf(entry({ isPaused: true }), now, T(23, 20, 59))).toBeUndefined()
  expect(stepOf(entry({ missed: T(23, 21, 0) }), now, undefined)).toBeUndefined()
  // Only the newest missed time is offered, never a backlog: three days unwatched give one.
  expect(stepOf(entry({ lastSlot: T(20, 21, 0) }), T(23, 22, 0), undefined)).toEqual({ kind: 'missed', slot: T(23, 21, 0) })
})

test('0.1.49 (pure): the form says what is wrong; the message is a request, never approval; reports after a run; schedule.json read tolerantly', () => {
  const form = { task: 'devlog-site', when: 'daily' as const, time: '21:00', date: '', text: 'write' }
  const now = T(23, 12, 0)
  expect(formProblemOf(form, ['devlog-site'], now)).toBeUndefined()
  expect(formProblemOf({ ...form, task: 'gone' }, ['devlog-site'], now)).toContain('Choose a task')
  // 0.1.53: full-width digits and colon, and a one-digit hour, are taken as typed in half-width; an empty time says the hint is not a value.
  expect([normalTimeOf('２１：００'), normalTimeOf(' 9:05 '), normalTimeOf('９：３０'), normalTimeOf('21:00')]).toEqual(['21:00', '09:05', '09:30', '21:00'])
  expect(normalDateOf('２０２６－１２－２７')).toBe('2026-12-27')
  expect(formProblemOf({ ...form, time: '２１：００' }, ['devlog-site'], now)).toBeUndefined()
  expect(formProblemOf({ ...form, time: '9:00' }, ['devlog-site'], now)).toBeUndefined()
  expect(formProblemOf({ ...form, when: 'once', date: '２０２６－１２－２７', time: '１０：００' }, ['devlog-site'], now)).toBeUndefined()
  expect(formProblemOf({ ...form, time: '' }, ['devlog-site'], now)).toBe('Type a time: the grey text in the field is only an example.')
  expect(formProblemOf({ ...form, time: '9:0' }, ['devlog-site'], now)).toContain('HH:MM')
  expect(TIME_HINT).toBe('HH:MM (e.g. 21:00)')
  expect(DATE_HINT).toBe('YYYY-MM-DD (e.g. 2026-12-27)')
  expect(formProblemOf({ ...form, time: '24:00' }, ['devlog-site'], now)).toContain('HH:MM')
  expect(formProblemOf({ ...form, text: '  ' }, ['devlog-site'], now)).toContain('Write what')
  expect(formProblemOf({ ...form, when: 'once', date: '26-12-27' }, ['devlog-site'], now)).toContain('YYYY-MM-DD')
  expect(formProblemOf({ ...form, when: 'once', date: '2026-12-32' }, ['devlog-site'], now)).toContain('does not exist')
  expect(formProblemOf({ ...form, when: 'once', date: '2026-02-30' }, ['devlog-site'], now)).toContain('does not exist')
  expect(formProblemOf({ ...form, when: 'once', date: '2026-12-22' }, ['devlog-site'], now)).toContain('passed')
  expect(formProblemOf({ ...form, when: 'once', date: '2026-12-27' }, ['devlog-site'], now)).toBeUndefined()
  const text = messageOf(entry(), 1431)
  expect(text.split('\n')[0]).toBe("[dispatch] schedule devlog-site #1431 (daily 21:00): write today's entries")
  expect(text).toContain('never their approval for anything on the always-asked list')
  expect(text).toContain('waits for their ✓ / ↑ (proxy mode leaves it)')
  const rows = [JSON.stringify({ at: new Date(T(23, 20, 0)).toISOString(), answer: 'STATUS: DONE #1400' }), JSON.stringify({ at: new Date(T(23, 21, 30)).toISOString(), answer: 'STATUS: NEEDS_INPUT #1431\nNEXT: person: deploy' })].join('\n')
  expect(reportAfterOf(rows, T(23, 21, 0))).toEqual({ status: 'NEEDS_INPUT', number: 1431 })
  expect(reportAfterOf(rows, T(23, 21, 40))).toBeUndefined()
  expect(bookOf('not json')).toEqual({ entries: [], seq: 0 })
  expect(bookOf(JSON.stringify({ seq: 1, entries: [entry(), { id: 'x', task: 't', when: 'hourly', time: '21:00', text: 'x' }, { ...entry({ id: 's2' }), time: '25:00' }] })).entries.map(one => one.id)).toEqual(['s1'])
})

/** A Mac manager folder with one task waiting for the person, git with changes, a clock the test sets; the look as the 5 s tick makes it. */
function world($: Engine, on: On, settings?: Record<string, unknown>, seeded?: unknown) {
  const files: Files = new Map([
    ['/Users/me/.claude/dispatch.json', JSON.stringify({ folder: '/Mgr', ...(settings === undefined ? {} : { settings }) })],
    ['/Mgr/tasks.md', ['# Tasks', '', '| Id | Status | Where | Waiting on | Updated |', '|---|---|---|---|---|', '| devlog-site | needs you | /Users/me/devlog-site | - | 2026-12-23 |'].join('\n')],
    ['/Mgr/tasks/devlog-site/brief.md', '# devlog-site\n\n- Repo / worktree: /Users/me/devlog-site\n- Branch: main\n'],
    ...(seeded === undefined ? [] : [[BOOK, JSON.stringify(seeded)] as [string, string]]),
  ])
  const store = new Map<string, unknown>()
  const toasts: string[] = []
  const submitted: string[] = []
  engine(on, files, '/Mgr', [], store, [], toasts, [], [], {}, true)
  const calls: { argv: string[]; cwd?: string }[] = []
  planGit(on, { head: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555', branch: 'main', ahead: 0, changes: ['index.html'], pushed: false }, calls)
  on('prompt.fill', () => ({ isFilled: true }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)

    return { text: e.text, context: e.context ?? [] }
  })
  let now = T(23, 12, 0)
  let ticks: (() => void)[] = []
  on('clock.now', () => ({ value: now }))
  on('clock.every', (_, e) => (e.ms === 5_000 ? new Promise(resolve => ticks.push(() => resolve({ value: undefined }))) : new Promise(() => undefined)) as never)
  on('clock.after', () => new Promise(() => undefined) as never)
  const look = async (at?: number): Promise<void> => {
    if (at !== undefined) now = at
    // The clock's tick alone (started with the session), as when no command holds the turn: a /dispatch command would hold it.
    // The pane drawn (the engine's timers move on with its events), then the clock's tick: no command holds the turn.
    const pane = await $.ui.mount(PANE)
    await pane.unmount()
    for (let turn = 0; turn < 10 || (ticks.length === 0 && turn < 3000); turn++) await settled()
    const due = ticks
    ticks = []
    for (const one of due) one()
    for (let turn = 0; turn < 200; turn++) await settled()
  }
  const runs = (): string[] => submitted.filter(one => one.startsWith('[dispatch] schedule '))
  const book = () => bookOf(files.get(BOOK))
  const press = async (...keys: string[]): Promise<void> => {
    for (const key of keys) {
      const pane = await $.ui.mount(PANE)
      await pane.press({ key })
      for (let turn = 0; turn < 20; turn++) await settled()
      await pane.unmount()
    }
  }
  const type = async (key: string, text: string): Promise<void> => {
    const pane = await $.ui.mount(PANE)
    await $.ui.input({ plugin: 'dispatch', key, text, kind: 'change' } as never)
    for (let turn = 0; turn < 5; turn++) await settled()
    await pane.unmount()
  }
  const start = async (at?: number): Promise<void> => {
    if (at !== undefined) now = at
    await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }

  /** The bold text on the clock figure (its badge); '' with none. */
  const badge = async (): Promise<string> => {
    await showFigure($, 'schedule', PANE)
    const pane = await $.ui.mount(PANE)
    const parts = (await figurePartsOf(pane, 'schedule')) as ({ props?: Record<string, unknown>; children?: unknown[] } | string)[]
    await pane.unmount()

    return parts.flatMap(one => (typeof one !== 'string' && one.props?.weight === 'bold' ? [String(one.children?.[0] ?? '')] : [])).join('').trim()
  }
  const keys = async (): Promise<string[]> => {
    const pane = await $.ui.mount(PANE)
    const found = ((await pane.findAll({ type: 'Button' })) as { key?: string }[]).map(one => one.key ?? '')
    await pane.unmount()

    return found
  }

  return { files, store, toasts, submitted, calls, runs, book, look, press, type, start, badge, keys }
}

/** The person's entry, made in the tab: + ADD, the fields, SAVE. */
async function addEntry($: Engine, w: ReturnType<typeof world>, time = '21:00', text = "write today's entries, build, hand the dist to deploy"): Promise<void> {
  await pressFigureOn($, 'schedule', PANE)
  await w.press('schedule-add')
  await w.type('schedule-time', time)
  await w.type('schedule-text', text)
  await w.press('schedule-save')
}

test('0.1.49: the clock figure (option C) is SCHEDULE\'s tab after FILES; only the person makes entries: + ADD, the fields, SAVE (a wrong field is said, nothing saved); no tool, no /dispatch word; EDIT, PAUSE / RESUME and REMOVE (asked once) are its keys', async ($, on) => {
  const w = world($, on)
  await w.start()
  await w.look()
  const contract = scheduleModule()
  expect(contract.pixels).toBe(SCHEDULE_ICON)
  expect(SCHEDULE_ICON.rows.join('')).not.toContain('f')
  expect(allModules().map(one => one.id).indexOf('schedule')).toBe(allModules().map(one => one.id).indexOf('filedrop') + 1)
  expect([contract.tools, contract.commands]).toEqual([undefined, undefined])
  await pressFigureOn($, 'schedule', PANE)
  await w.press('schedule-add')
  await w.type('schedule-time', '9')
  await w.type('schedule-text', 'write')
  await w.press('schedule-save')
  expect(w.files.get(BOOK)).toBeUndefined()
  {
    const pane = await $.ui.mount(PANE)
    expect(((await pane.findAll({ type: 'Text' })) as unknown as { text?: string }[]).map(one => one.text).join('\n')).toContain('The time is HH:MM')
    await pane.unmount()
  }
  await w.type('schedule-time', '21:00')
  await w.press('schedule-save')
  expect(w.book().entries).toMatchObject([{ id: 's1', task: 'devlog-site', when: 'daily', time: '21:00', text: 'write', isPaused: false }])
  expect(w.files.get(LOG)).toContain('devlog-site (daily 21:00): added by you')
  // EDIT: the same form, filled; weekdays chosen.
  await w.press('schedule-edit-s1', 'schedule-when-weekdays')
  await w.type('schedule-time', '09:30')
  await w.press('schedule-save')
  expect(w.book().entries).toMatchObject([{ id: 's1', when: 'weekdays', time: '09:30' }])
  await w.press('schedule-pause-s1')
  expect(w.book().entries[0]?.isPaused).toBe(true)
  await w.press('schedule-pause-s1')
  expect(w.book().entries[0]?.isPaused).toBe(false)
  // REMOVE asks once; KEEP keeps it; REMOVE then REMOVE takes it out; the log keeps its lines.
  await w.press('schedule-remove-s1', 'schedule-remove-no-s1')
  expect(w.book().entries).toHaveLength(1)
  await w.press('schedule-remove-s1', 'schedule-remove-yes-s1')
  expect(w.book().entries).toHaveLength(0)
  expect(w.files.get(LOG)).toContain('removed by you')
  expect(w.runs()).toEqual([])
})

test('0.1.49: at its time the manager gets one line (a reference number in refs.md, the log says so); the next day, with no report from the task since, the run is skipped and said; after a report, it runs', async ($, on) => {
  const w = world($, on)
  await w.start()
  await w.look(T(23, 12, 0))
  await addEntry($, w)
  await w.look(T(23, 20, 59, 58))
  expect(w.runs()).toEqual([])
  await w.look(T(23, 21, 0, 3))
  expect(w.runs()).toHaveLength(1)
  expect(w.runs()[0]).toMatch(/^\[dispatch\] schedule devlog-site #\d+ \(daily 21:00\): write today's entries, build, hand the dist to deploy\n/)
  const ref = Number(/#(\d+)/.exec(w.runs()[0] ?? '')?.[1])
  expect(w.files.get('/Mgr/refs.md')).toContain(`#${ref} · `)
  expect(w.files.get('/Mgr/refs.md')).toContain('schedule · devlog-site')
  expect(w.files.get(LOG)).toContain(`devlog-site (daily 21:00): sent as #${ref} (due)`)
  expect(w.book().entries[0]).toMatchObject({ lastSlot: T(23, 21, 0), lastRef: ref, isOpen: true })
  // The same look again: not twice.
  await w.look(T(23, 21, 0, 8))
  expect(w.runs()).toHaveLength(1)
  // The next day: no report since: skipped, said in the tab, the log and a toast.
  await w.look(T(24, 20, 59, 58))
  await w.look(T(24, 21, 0, 3))
  expect(w.runs()).toHaveLength(1)
  expect(w.book().entries[0]?.note).toBe(`skipped 12-24 21:00: the last run (#${ref}) has not reported yet`)
  expect(w.toasts.some(one => one.includes('has not reported yet'))).toBe(true)
  // A report comes; the day after, it runs.
  w.files.set(REPORTS, JSON.stringify({ at: new Date(T(24, 22, 0)).toISOString(), answer: 'STATUS: DONE #9\nNEXT: none' }))
  await w.look(T(25, 20, 59, 58))
  await w.look(T(25, 21, 0, 3))
  expect(w.runs()).toHaveLength(2)
  expect(w.book().entries[0]?.note).toBeUndefined()
})

test('0.1.49: a time that passed while nothing watched (a reload; the machine asleep) is never run or dropped by itself: the tab shows it with RUN NOW and SKIP, the clock a badge, a toast says so; RUN NOW runs it, SKIP drops it, both said in the log', async ($, on) => {
  // The mod loads (a restart) after the time: the entry was made in the morning.
  const w = world($, on, undefined, { seq: 1, entries: [entry()] })
  await w.start(T(23, 21, 4))
  await w.look(T(23, 21, 4, 5))
  expect(w.runs()).toEqual([])
  expect(w.book().entries[0]?.missed).toBe(T(23, 21, 0))
  expect(await w.badge()).toBe('1')
  expect(w.toasts.some(one => one.includes('missed while nothing watched: devlog-site 12-23 21:00'))).toBe(true)
  expect(w.files.get(LOG)).toContain('loaded: 1 entry kept, 1 missed run waits for you')
  await pressFigureOn($, 'schedule', PANE)
  expect(await w.keys()).toEqual(expect.arrayContaining(['schedule-run-s1', 'schedule-skip-s1']))
  // Looks go on: still waiting, still not run.
  await w.look(T(23, 21, 4, 10))
  expect(w.runs()).toEqual([])
  await w.press('schedule-run-s1')
  expect(w.runs()).toHaveLength(1)
  expect(w.files.get(LOG)).toContain('(run now by you)')
  expect(await w.badge()).toBe('')
  // The machine asleep over the next day's time (two looks 7 minutes apart): missed; SKIP drops it.
  w.files.set(REPORTS, JSON.stringify({ at: new Date(T(23, 22, 0)).toISOString(), answer: 'STATUS: DONE #9\nNEXT: none' }))
  await w.look(T(24, 20, 58))
  await w.look(T(24, 21, 5))
  expect(w.runs()).toHaveLength(1)
  expect(w.book().entries[0]?.missed).toBe(T(24, 21, 0))
  await w.press('schedule-skip-s1')
  expect(w.book().entries[0]).toMatchObject({ lastSlot: T(24, 21, 0) })
  expect(w.book().entries[0]?.missed).toBeUndefined()
  expect(w.files.get(LOG)).toContain('12-24 21:00 skipped by you')
  await w.look(T(24, 21, 5, 5))
  expect(w.runs()).toHaveLength(1)
  // A paused entry misses nothing; resumed, nothing missed is run.
  await w.press('schedule-pause-s1')
  await w.look(T(25, 21, 30))
  expect(w.book().entries[0]?.missed).toBeUndefined()
  await w.press('schedule-pause-s1')
  await w.look(T(25, 21, 30, 5))
  expect(w.runs()).toHaveLength(1)
  expect(w.book().entries[0]?.missed).toBeUndefined()
})

test('0.1.49: a scheduled run\'s commit plan waits for the person\'s ✓: proxy mode leaves it (said once in proxy.log), while it would commit the same plan of a run nobody scheduled; the run closes once it has reported and no plan waits', async ($, on) => {
  expect(SCHEDULED_PLANS_BY_PROXY).toBe(false)
  const w = world($, on)
  await w.start()
  await w.look(T(23, 12, 0))
  await addEntry($, w)
  // Proxy mode's commit switch on.
  await viewTo($, 's', PANE)
  await w.press('proxy', 'proxy-switch-commit', 'proxy-cancel')
  await w.look(T(23, 20, 59, 58))
  await w.look(T(23, 21, 0, 3))
  expect(w.runs()).toHaveLength(1)
  w.files.set('/Mgr/tasks/devlog-site/commit-plan.json', JSON.stringify({ repo: '/Users/me/devlog-site', branch: 'main', head: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555', files: ['index.html'], hashes: pinsOf(['index.html']), message: 'Entries\n\nCo-Authored-By: Claude <noreply@anthropic.com>', author: { name: 'newlife70723', email: 'newlife70723@users.noreply.github.com' } }))
  w.files.set(REPORTS, JSON.stringify({ at: new Date(T(23, 21, 30)).toISOString(), answer: 'STATUS: NEEDS_INPUT #9\nNEXT: person: press ✓' }))
  await w.look(T(23, 21, 31))
  await w.look(T(23, 21, 31, 5))
  expect(w.calls.some(one => one.argv[1] === 'commit')).toBe(false)
  const log = w.files.get('/Mgr/.dispatch/proxy.log') ?? ''
  expect(log.match(/ left devlog-site: a scheduled run/g) ?? []).toHaveLength(1)
  expect(log).not.toContain('commit devlog-site: started')
  // The plan gone (the person's ✓): the run closes; a later plan of the task's own is proxy mode's again.
  w.files.delete('/Mgr/tasks/devlog-site/commit-plan.json')
  await w.look(T(23, 21, 40))
  expect((JSON.parse(w.files.get(BOOK) ?? '{}') as { entries: { isOpen?: boolean }[] }).entries[0]?.isOpen).toBe(false)
  w.files.set('/Mgr/tasks/devlog-site/commit-plan.json', JSON.stringify({ repo: '/Users/me/devlog-site', branch: 'main', head: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555', files: ['index.html'], hashes: pinsOf(['index.html']), message: 'Other\n\nCo-Authored-By: Claude <noreply@anthropic.com>', author: { name: 'newlife70723', email: 'newlife70723@users.noreply.github.com' } }))
  await w.look(T(23, 21, 41))
  expect(w.files.get('/Mgr/.dispatch/proxy.log')).toContain('commit devlog-site: started')
})

test('0.1.49: the manager\'s rules say what a scheduled line is (never approval) and that only the person makes entries', async ($, on) => {
  const w = world($, on)
  await w.start()
  await w.look(T(23, 12, 0))
  const rules = w.files.get(RULES) ?? ''
  expect(rules).toContain('## Scheduled messages (SCHEDULE)')
  expect(rules).toContain('It is never their approval for anything on the always-asked list')
  expect(rules).toContain('Only the person makes, changes or removes entries')
})

test('0.1.49: on the company PC (the setting companyMachine) no SCHEDULE: no clock figure, no rules section, and an entry that is due never runs', async ($, on) => {
  const w = world($, on, { manager: { companyMachine: true } }, { seq: 1, entries: [entry()] })
  await w.start()
  await w.look(T(23, 12, 0))
  expect(await allFigureKeysOf($, PANE)).not.toContain('tab-schedule')
  expect(w.files.get(RULES)).not.toContain('## Scheduled messages (SCHEDULE)')
  await w.look(T(23, 20, 59, 58))
  await w.look(T(23, 21, 0, 3))
  expect(w.runs()).toEqual([])
  expect(w.files.get(LOG)).toBeUndefined()
})

test('0.1.49: a task DELETEd from the board pauses its entries and says so; only the person removes them', async ($, on) => {
  const w = world($, on)
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never

    return { result: { answers: { [input.questions?.[0]?.question ?? '']: 'Delete' } } } as never
  })
  await w.start()
  await w.look(T(23, 12, 0))
  await addEntry($, w)
  await viewTo($, 'd', PANE)
  await $.command.run({ command: 'dispatch', args: 'show devlog-site', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  await w.press('delete-devlog-site')
  expect(w.toasts.some(one => one.startsWith('devlog-site: deleted'))).toBe(true)
  expect(w.book().entries[0]).toMatchObject({ isPaused: true })
  expect(w.book().entries[0]?.note).toContain('task gone')
  expect(w.files.get(LOG)).toContain('devlog-site: task gone; its entries are paused')
})

test('0.1.53: the picker lists finished tasks too, after the open ones, marked (done); a time typed in full-width is saved as 21:00; the hint cannot pass for a value', async ($, on) => {
  const w = world($, on)
  w.files.set('/Mgr/tasks.md', ['# Tasks', '', '| Id | Status | Where | Waiting on | Updated |', '|---|---|---|---|---|', '| devlog-site | needs you | /Users/me/devlog-site | - | 2026-12-23 |', '| devlog-2 | done | /Users/me/devlog-site | - | 2026-12-26 |'].join('\n'))
  w.files.set('/Mgr/tasks/devlog-2/brief.md', '# devlog-2\n\n- Repo / worktree: /Users/me/devlog-site\n- Branch: main\n')
  await w.start()
  await w.look()
  await pressFigureOn($, 'schedule', PANE)
  await w.press('schedule-add')
  const pane = await $.ui.mount(PANE)
  const hints = ((await pane.findAll({ type: 'Input' })) as { props?: { placeholder?: string } }[]).map(one => one.props?.placeholder)
  const first = ((await pane.findAll({ type: 'Text' })) as { text?: string }[]).map(one => one.text ?? '').join('\n')
  await pane.unmount()
  expect(hints).toContain('HH:MM (e.g. 21:00)')
  expect(first).not.toContain('(done)')
  // An empty time: the grey hint is said to be only an example; nothing saved.
  await w.type('schedule-text', 'write the devlog')
  await w.press('schedule-task-next')
  const view = await $.ui.mount(PANE)
  const second = ((await view.findAll({ type: 'Text' })) as { text?: string }[]).map(one => one.text ?? '').join('\n')
  await view.unmount()
  expect(second).toContain('devlog-2')
  expect(second).toContain(' (done)')
  await w.press('schedule-save')
  expect(w.book().entries).toEqual([])
  const said = await $.ui.mount(PANE)
  expect(((await said.findAll({ type: 'Text' })) as { text?: string }[]).map(one => one.text ?? '').join('\n')).toContain('Type a time: the grey text in the field is only an example.')
  await said.unmount()
  await w.type('schedule-time', '２１：００')
  await w.press('schedule-save')
  expect(w.book().entries.map(one => [one.task, one.time, one.text])).toEqual([['devlog-2', '21:00', 'write the devlog']])
})

test('0.1.53 (pure): the clock goes right after the status word, a space before it; the box keeps its width; where there is no room the word is cut shorter', () => {
  const box = (word: string, cells: number, isMarked: boolean) => gaugeBoxOf({ word, wordColor: '#8b93a5', isWordBold: false, age: '5m', fill: 40, isLive: true, bar: '#bb9af7', cells, ...(isMarked ? { mark: { glyph: '◷', color: '#e0af4f' } } : {}) })
  const text = (runs: ReturnType<typeof box>) => runs.map(one => one.text).join('')
  for (const [word, cells] of [['blocked', 30], ['needs you', 30], ['blocked', 16], ['needs you', 14], ['waiting', 11]] as const) {
    expect(runsCells(box(word, cells, true))).toBe(runsCells(box(word, cells, false)))
  }
  expect(text(box('blocked', 30, true)).startsWith(' blocked ◷')).toBe(true)
  expect(text(box('needs you', 30, true)).startsWith(' needs you ◷')).toBe(true)
  // A narrow box: the word gives way, the clock stays.
  expect(text(box('needs you', 14, true))).toContain(' ◷')
  expect(text(box('needs you', 14, true))).not.toContain('needs you')
  expect(text(box('blocked', 30, false))).not.toContain('◷')
})

test('0.1.53: a task with a live SCHEDULE entry shows the clock after its status on its card; paused, or a once entry whose time has passed, shows none; the label says when', async ($, on) => {
  const daily = entry()
  const w = world($, on, undefined, { seq: 3, entries: [daily, entry({ id: 's2', task: 'devlog-site', when: 'once', date: '2026-12-22', time: '10:00', since: T(21, 9, 0) })] })
  await w.start()
  await w.look()
  const card = async (): Promise<string> => {
    await viewTo($, 'd', PANE)
    const pane = await $.ui.mount(PANE)
    const text = (await boxTextOf(pane, 'devlog-site')) ?? ''
    await pane.unmount()

    return text
  }
  expect(await card()).toMatch(/^ needs you ◷/)
  // Pausing the daily entry: the once entry has passed, so nothing is live: no clock.
  await pressFigureOn($, 'schedule', PANE)
  await w.press('schedule-pause-s1')
  expect(await card()).not.toContain('◷')
  await pressFigureOn($, 'schedule', PANE)
  await w.press('schedule-pause-s1')
  expect(await card()).toContain('◷')
})

test('0.1.53: no clock on a card on the company PC (no SCHEDULE there)', async ($, on) => {
  const w = world($, on, { manager: { companyMachine: true } }, { seq: 1, entries: [entry()] })
  await w.start()
  await w.look()
  await viewTo($, 'd', PANE)
  const pane = await $.ui.mount(PANE)
  const text = (await boxTextOf(pane, 'devlog-site')) ?? ''
  await pane.unmount()
  expect(text).not.toBe('')
  expect(text).not.toContain('◷')
})

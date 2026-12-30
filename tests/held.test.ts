// 0.1.58: on HOLD a held report with no WARNING submits no prompt (the card's ✉, the row, a toast; the manager is told
// once, as hidden context on the person's next prompt); held reports with a WARNING still wake the manager, those that
// arrive within about 5 seconds in one prompt, a line each, none lost. Made-up tasks only.

import { expect } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { Files } from './helpers'
import type { TaskMarks } from '../types'
import { test, sessionEngine, settled, noticesOf, untoldOf, heldToastsOf } from './helpers'

const IDS = ['alpha-tools', 'bravo-pages', 'charlie-queue', 'delta-sync', 'echo-forms', 'foxtrot-maps', 'golf-notes']

/** A manager folder with the seven made-up tasks, all running. */
function filesOf(): Files {
  return new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', ['# Tasks', '', '| Id | Status | Where | Waiting on | Updated |', '|---|---|---|---|---|', ...IDS.map(id => `| ${id} | running | E:\\wt\\${id} | - | 2026-12-30 |`)].join('\n')],
    ...IDS.map(id => [`C:\\Mgr\\tasks\\${id}\\brief.md`, `# ${id}\n\n- Repo / worktree: E:\\wt\\${id}\n- Branch: main\n- Allowed: no\n`] as [string, string]),
  ])
}

const reportOf = (id: string, answer: string): string => `${JSON.stringify({ at: '2026-12-30T01:00:00Z', session: `${id}-session`, answer })}\n`
const add = (files: Files, id: string, answer: string): void => {
  const path = `C:\\Mgr\\tasks\\${id}\\reports.jsonl`
  files.set(path, `${files.get(path) ?? ''}${reportOf(id, answer)}`)
}

/** The world: the engine, the clock the test moves, a look as at a start or a 5-second tick. */
function world($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], files = filesOf(), store = new Map<string, unknown>(), drops?: string[]) {
  const toasts: string[] = []
  const marks: TaskMarks[] = []
  const engine = sessionEngine(on, 'C:\\Mgr', files, { store, toasts, marks, ...(drops === undefined ? {} : { drops }) })
  const clock = { now: 1_000_000 }
  on('clock.now', () => ({ value: clock.now }))
  const look = async (): Promise<void> => {
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }
  const later = async (ms = 5_000): Promise<void> => {
    clock.now += ms
    await look()
  }
  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, ...input } as never)).result ?? '')
  const warningPrompts = (): string[] => engine.prompts.filter(one => one.text.includes('— report held (✉) — WARNING:')).map(one => one.text)

  return { ...engine, files, store, toasts, marks, clock, look, later, warningPrompts, call }
}

test('0.1.58: seven plain reports in a row, seven tasks: no prompt at all; seven marks (✉ on each card, the row, a toast each), each line kept to tell once', async ($, on) => {
  const w = world($, on)
  await w.look()
  for (const [at, id] of IDS.entries()) add(w.files, id, `STATUS: DONE #${at + 10}\nNEXT: manager: look\nResult: done.`)
  await w.look()
  await w.later()
  expect(w.prompts).toEqual([])
  expect(heldToastsOf(w.toasts)).toEqual(IDS.map((_, at) => `STATUS: DONE #${at + 10}`))
  expect(IDS.map(id => w.marks.at(-1)?.tasks[id]?.held)).toEqual(IDS.map(() => 1))
  expect(IDS.map(id => (w.files.get('C:\\Mgr\\tasks.md') ?? '').includes(`| ${id} | needs you |`))).toEqual(IDS.map(() => true))
  expect(untoldOf(w.store)).toHaveLength(7)
  // Read again: nothing twice.
  await w.later()
  expect(heldToastsOf(w.toasts)).toHaveLength(7)
})

test('0.1.58: three warnings close together: one prompt, a line each (task, number, warning word for word); each toasted at once, before the prompt', async ($, on) => {
  const w = world($, on)
  await w.look()
  add(w.files, 'alpha-tools', 'STATUS: NEEDS_INPUT #21\nWARNING: do not deploy before the check\nResult: built.')
  await w.look()
  // At once: the toast; no prompt yet.
  expect(w.toasts).toEqual(['alpha-tools: WARNING: do not deploy before the check'])
  expect(w.warningPrompts()).toEqual([])
  add(w.files, 'bravo-pages', 'STATUS: BLOCKED #22\nWARNING: the login expired\nResult: stopped.')
  add(w.files, 'charlie-queue', 'STATUS: DONE #23\nWARNING: one test skipped\nResult: done.')
  await w.later(2_000)
  expect(w.toasts.filter(one => one.includes(': WARNING: '))).toHaveLength(3)
  expect(w.warningPrompts()).toEqual([])
  await w.later(3_000)
  expect(w.warningPrompts()).toEqual([
    [
      '[dispatch] alpha-tools #21 NEEDS_INPUT — report held (✉) — WARNING: do not deploy before the check',
      '[dispatch] bravo-pages #22 BLOCKED — report held (✉) — WARNING: the login expired',
      '[dispatch] charlie-queue #23 DONE — report held (✉) — WARNING: one test skipped',
    ].join('\n'),
  ])
  expect(w.prompts).toHaveLength(1)
  // Given once; held behind each card's red ✉, nothing left to tell for them.
  await w.later()
  expect(w.prompts).toHaveLength(1)
  expect(['alpha-tools', 'bravo-pages', 'charlie-queue'].map(id => [w.marks.at(-1)?.tasks[id]?.held, w.marks.at(-1)?.tasks[id]?.warning])).toEqual([
    [1, true],
    [1, true],
    [1, true],
  ])
  expect(untoldOf(w.store)).toEqual([])
  expect(w.toasts.filter(one => one.includes(': WARNING: '))).toHaveLength(3)
})

test('0.1.58: a warning alone: its prompt as the held line always was; while it gathers the card is locked and red', async ($, on) => {
  const w = world($, on)
  await w.look()
  add(w.files, 'delta-sync', 'STATUS: NEEDS_INPUT #31\nWARNING: the live copy differs\nResult: half.')
  await w.look()
  expect(await w.call('send_executor', { task: 'delta-sync', message: '[#32] go on' })).toContain('reports held for delta-sync')
  expect(w.marks.at(-1)?.tasks['delta-sync']?.warning).toBe(true)
  await w.later()
  expect(w.prompts.map(one => one.text)).toEqual(['[dispatch] delta-sync #31 NEEDS_INPUT — report held (✉) — WARNING: the live copy differs'])
  expect(JSON.parse(w.files.get('C:\\Mgr\\tasks\\delta-sync\\reports-given.json') ?? '{}')).toEqual({ count: 1, held: [0] })
  expect(w.files.get('C:\\Mgr\\tasks.md')).toContain('| delta-sync | needs you | E:\\wt\\delta-sync | ⚠ ✉ NEEDS_INPUT #31')
})

test('0.1.58: a mix: the warning comes as a prompt, the plain one as a toast and an untold line; a plain one behind a warning in the same task waits for it (the order stays)', async ($, on) => {
  const w = world($, on)
  await w.look()
  add(w.files, 'echo-forms', 'STATUS: DONE #41\nResult: done.')
  add(w.files, 'foxtrot-maps', 'STATUS: NEEDS_INPUT #42\nWARNING: costs money\nResult: priced.')
  add(w.files, 'foxtrot-maps', 'STATUS: DONE #43\nResult: done.')
  await w.look()
  expect(heldToastsOf(w.toasts)).toEqual(['STATUS: DONE #41'])
  expect(w.toasts).toContain('foxtrot-maps: WARNING: costs money')
  expect(untoldOf(w.store)).toEqual(['STATUS: DONE #41'])
  await w.later()
  expect(noticesOf(w.prompts)).toEqual(['STATUS: NEEDS_INPUT #42'])
  // The look after: #43 follows its warning, held quietly.
  await w.later()
  expect(heldToastsOf(w.toasts)).toEqual(['STATUS: DONE #41', 'STATUS: DONE #43'])
  expect(untoldOf(w.store)).toEqual(['STATUS: DONE #41', 'STATUS: DONE #43'])
  expect(w.prompts).toHaveLength(1)
  expect(w.marks.at(-1)?.tasks['foxtrot-maps']?.held).toBe(2)
})

test('0.1.58: a reload in the middle of the 5 seconds: the warning is not counted yet, so the next run gives it (its wait starts again); a failed submit is tried again; none lost', async ($, on) => {
  // What a reload leaves: the report written, nothing counted (the gathering is only in memory).
  const files = filesOf()
  add(files, 'golf-notes', 'STATUS: BLOCKED #51\nWARNING: the key is missing\nResult: stopped.')
  files.set('C:\\Mgr\\tasks\\golf-notes\\reports-given.json', '{"count":0}')
  const drops = ['A popup holds the keys.']
  const w = world($, on, files, new Map([['delivered-reports', { 'golf-notes': 0 }]]), drops)
  await w.look()
  expect(w.prompts).toEqual([])
  expect(JSON.parse(w.files.get('C:\\Mgr\\tasks\\golf-notes\\reports-given.json') ?? '{}')).toEqual({ count: 0 })
  // The submit is dropped: not counted, kept, tried again after the wait.
  await w.later()
  expect(drops).toEqual([])
  expect(w.prompts).toEqual([])
  expect(JSON.parse(w.files.get('C:\\Mgr\\tasks\\golf-notes\\reports-given.json') ?? '{}')).toEqual({ count: 0 })
  await w.later(31_000)
  expect(w.warningPrompts()).toEqual(['[dispatch] golf-notes #51 BLOCKED — report held (✉) — WARNING: the key is missing'])
  expect(JSON.parse(w.files.get('C:\\Mgr\\tasks\\golf-notes\\reports-given.json') ?? '{}')).toEqual({ count: 1, held: [0] })
  // Toasted once in this run, though tried twice.
  expect(w.toasts.filter(one => one.includes('the key is missing'))).toHaveLength(1)
})

test('0.1.58: the untold lines ride on the person\'s next prompt as hidden context, once; a plugin\'s prompt does not take them; ✉ pressed first: nothing left to tell', async ($, on) => {
  const w = world($, on)
  await w.look()
  add(w.files, 'alpha-tools', 'STATUS: DONE #61\nResult: done.')
  add(w.files, 'bravo-pages', 'STATUS: NEEDS_INPUT #62\nQuestions:\n1. [person] Which?\nResult: half.')
  await w.look()
  // A plugin's own prompt carries nothing of it.
  await $.prompt.submit({ text: 'from a plugin', origin: { kind: 'plugin', name: 'other' }, wait: false } as never)
  expect(w.prompts.at(-1)?.context.some(one => one.includes('Reports held since you were last told'))).toBe(false)
  await $.prompt.submit({ text: 'how are things', origin: { kind: 'composer' }, wait: false } as never)
  const told = w.prompts.at(-1)?.context.find(one => one.includes('Reports held since you were last told')) ?? ''
  expect(told.split('\n').slice(1)).toEqual(['[dispatch] alpha-tools #61 DONE — report held (✉)', '[dispatch] bravo-pages #62 NEEDS_INPUT — report held (✉)'])
  expect(told).toContain('Say at most one line to the person about them')
  // Told once.
  await $.prompt.submit({ text: 'and now', origin: { kind: 'composer' }, wait: false } as never)
  expect(w.prompts.at(-1)?.context.some(one => one.includes('Reports held since you were last told'))).toBe(false)
  expect(untoldOf(w.store)).toEqual([])
})

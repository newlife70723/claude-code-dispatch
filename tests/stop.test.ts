// The PROXY panel's stop row (0.1.44, README, Proxy mode: when the loop stops): HOLD (the default, after a reload)
// keeps every report behind ✉; ASK and FLOW give each report to the manager at once, write the row from its NEXT line,
// toast a warning word for word, mark the card, and refuse the manager's message to the task while the report stops
// for the person: ASK for every question of theirs and any warning, FLOW only for a warning, a [person!] question and
// a [person] one with no recommendation. Only the row's own press, in the open panel, changes it.

import { expect } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { Pending } from '../hooks/core/types'
import type { TaskMarks } from '../types'
import { answeredForYouOf, guardRefusalOf, isGuarded, isUntaggedWords, withoutWarningOf, isWaiting, isWarning, loneWaitingOf, pendingOf, promptTaskOf, questionsOf, stoppingOf } from '../hooks/core/pending'
import { chooseStop, closeProxyPanel, isHoldingReports, openProxyPanel, proxyStop, proxyStopKeyOf } from '../hooks/core/proxy'
import { here } from '../hooks/core/constants'
import { managerRules, executorPrompt } from '../hooks/core/rules'
import { test, RUN, PANE as SMALL_PANE, CA_SESSION, sessionEngine, sessionFiles, settled, viewTo } from './helpers'

const PANE = { ...SMALL_PANE, props: { ...SMALL_PANE.props, scroll: { offset: 0, bodyRows: 200 } }, viewport: { columns: 160, rows: 200 } } as const
const REPORTS = 'C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl'
const row = (answer: string): string => `${JSON.stringify({ at: '2026-12-25T05:00:00Z', session: CA_SESSION, answer })}\n`
const LISTED = [{ id: '1a2b3c4d', name: 'dispatch-CA-graphmail', sessionId: CA_SESSION, pid: 9, status: 'idle' }]

const ASKING = [
  'STATUS: NEEDS_INPUT #5',
  'WARNING: the deploy job must wait for the 14:00 check',
  'NEXT: person: answer question 1',
  'Do: answer 1',
  'Result: built and tested.',
  'Questions:',
  '1. [person!] Deploy to the live site now or after the holidays?',
  '2. [manager] Keep the old log file name?',
  'Details: reports\\2026-12-25-1300-r5.md',
].join('\n')

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

/** Presses keys of the DISPATCH pane, on SETTINGS (where PROXY is) or DISPATCH, a fresh mount each. */
async function press($: Engine, ...keys: string[]): Promise<void> {
  for (const key of keys) {
    let pane = await $.ui.mount(PANE)
    for (const to of ['s', 'd'] as const) {
      if ((await pane.findAll({ type: 'Button', key })).length > 0) break
      await pane.unmount()
      await viewTo($, to)
      pane = await $.ui.mount(PANE)
    }
    await pane.press({ key })
    for (let turn = 0; turn < 10; turn++) await settled()
    await pane.unmount()
  }
}

/** The stop row set to `which` (the panel opened, the position pressed, the panel closed again). */
const setStop = async ($: Engine, which: 'hold' | 'ask' | 'flow'): Promise<void> => press($, 'proxy', proxyStopKeyOf(which), 'proxy-cancel')

function world($: Engine, on: On, tab?: { tab: string; isOn: boolean }) {
  const files = sessionFiles()
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\reports\\2026-12-25-1300-r5.md', '# detail')
  const toasts: string[] = []
  const store = new Map<string, unknown>()
  const marks: TaskMarks[] = []
  const sets: { plugin: string; key: string; value: unknown }[] = []
  // The mod's own question (0.1.46): what it asked, and the answer the test gives ("Other" when none is set).
  const asked: string[] = []
  const answers: string[] = []
  const engine = sessionEngine(on, 'C:\\Mgr', files, { store, toasts, marks, sets, listed: LISTED.map(one => ({ ...one })) })
  // The engine's clock, moved by later() (0.1.58: on HOLD a warned report's prompt comes at the look 5 s after it was seen).
  let tick = Date.now()
  on('clock.now', () => ({ value: tick }))
  const later = (): void => {
    tick += 5_000
  }
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: answers.shift() ?? 'something else' } } } as never
  })
  on('state.get', (_, e) => {
    const asked = e as { plugin?: string; key?: string }
    const value = asked.plugin === 'app-look' ? (asked.key === 'tab' ? tab?.tab : asked.key === 'tabs' ? tab?.isOn : undefined) : undefined

    return { value: { value, version: value === undefined ? 0 : 1 } } as never
  })
  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, ...input } as never)).result ?? '')
  // A look as at the start of a turn: the session's start reads the files and gives what waits (the stop row, in memory, stays).
  const look = async (): Promise<void> => {
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
    await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
    await settled()
  }
  const rowOf = (): string => (files.get('C:\\Mgr\\tasks.md') ?? '').split('\n').find(line => line.startsWith('| CA-graphmail |')) ?? ''
  const start = async (): Promise<void> => {
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }

  return { files, toasts, marks, sets, asked, answers, ...engine, call, look, rowOf, start, later }
}

test('0.1.44: the stop row in the PROXY panel: HOLD chosen by default (filled red, dark bold words), ASK and FLOW dim with their dots; a line says what the chosen one does; a press chooses another; the PROXY key carries a yellow (ASK) or green (FLOW) dot; HOLD keeps reports behind ✉', async ($, on) => {
  const w = world($, on)
  await w.start()
  await press($, 'proxy')
  const drawn = async (): Promise<{ texts: { text?: string; color?: string; backgroundColor?: string; weight?: string }[]; says: string }> => {
    const pane = await $.ui.mount(PANE)
    const texts = ((await pane.findAll({ type: 'Text' })) as unknown as { text?: string; props: { color?: string; backgroundColor?: string; weight?: string } }[]).map(one => ({ text: one.text, ...one.props }))
    const says = ((await pane.find({ type: 'Box', key: 'proxy-stop' })) as { text?: string } | undefined)?.text ?? ''
    await pane.unmount()

    return { texts, says }
  }
  let seen = await drawn()
  expect(seen.texts.find(one => one.text === ' ● HOLD ')).toMatchObject({ backgroundColor: '#E5534B', weight: 'bold' })
  expect(seen.texts.filter(one => one.text === '●' && one.backgroundColor === '#2a2e38').map(one => one.color)).toEqual(['#E0AF4F', '#4EC98A'])
  expect(seen.says).toContain('every report waits for you behind ✉, as before')
  expect(proxyStop()).toBe('hold')
  await press($, proxyStopKeyOf('flow'))
  seen = await drawn()
  expect(seen.texts.find(one => one.text === ' ● FLOW ')).toMatchObject({ backgroundColor: '#4EC98A', weight: 'bold' })
  expect(seen.says).toContain('it stops only for warnings and [person!] questions')
  // The key, the panel closed: PROXY with a green dot.
  await press($, 'proxy-cancel')
  {
    const pane = await $.ui.mount(PANE)
    expect(((await pane.findAll({ type: 'Text' })) as unknown as { text?: string; props: { color?: string } }[]).filter(one => one.text === ' ●').map(one => one.props.color)).toEqual(['#4EC98A'])
    await pane.unmount()
  }
  expect(w.files.get('C:\\Mgr\\.dispatch\\proxy.log')).toMatch(/ stop: FLOW\n$/)
  expect((await $.command.run({ command: 'dispatch', args: 'proxy', ...RUN }))?.text).toContain('Stop row: FLOW')
  await setStop($, 'ask')
  {
    const pane = await $.ui.mount(PANE)
    expect(((await pane.findAll({ type: 'Text' })) as unknown as { text?: string; props: { color?: string } }[]).filter(one => one.text === ' ●').map(one => one.props.color)).toEqual(['#E0AF4F'])
    await pane.unmount()
  }
  // Back to HOLD: no dot, and a report waits behind ✉ as before.
  await setStop($, 'hold')
  w.files.set(REPORTS, row(ASKING))
  await w.look()
  w.later()
  await w.look()
  expect(w.prompts.map(one => one.text)).toContain('[dispatch] CA-graphmail #5 NEEDS_INPUT — report held (✉) — WARNING: the deploy job must wait for the 14:00 check')
  expect(w.prompts.filter(one => one.text.startsWith('[dispatch] Report from'))).toEqual([])
})

test('0.1.44: ASK: a report is given whole at once, the warning first; the row from its NEXT line (⚠ in front); the warning toasted word for word; the card\'s red !● mark; the manager\'s message refused until the person answers ("[<id>] …"); then it goes and the mark goes', async ($, on) => {
  const w = world($, on)
  await w.start()
  await setStop($, 'ask')
  w.files.set(REPORTS, row(ASKING))
  await w.look()
  const given = w.prompts.filter(one => one.text.includes('[dispatch] Report from CA-graphmail'))
  expect(given).toHaveLength(1)
  const text = given[0]?.text ?? ''
  expect(text.startsWith('[dispatch] WARNING from CA-graphmail: tell the person first, word for word: the deploy job must wait for the 14:00 check\n[dispatch] Report from CA-graphmail (its executor session):')).toBe(true)
  expect(text.endsWith('[dispatch] Stop row ASK: one question and the warning wait for the person: ask them; CA-graphmail takes no message from you until the person has answered (a prompt starting "[CA-graphmail]", or sent on its tab).')).toBe(true)
  expect(w.prompts.filter(one => one.text.includes('report held (✉)'))).toEqual([])
  expect(w.rowOf()).toContain('| needs you |')
  expect(w.rowOf()).toContain('| ⚠ ✉ NEEDS_INPUT #5 · person: answer question 1 |')
  expect(w.toasts).toContain('CA-graphmail: WARNING: the deploy job must wait for the 14:00 check')
  const kept = (w.store.get('pending-reports') as Record<string, Pending>)['ca-graphmail']
  expect(kept?.red).toEqual(['[person!] Deploy to the live site now or after the holidays?'])
  {
    await viewTo($, 'd')
    const cards = await $.ui.mount(PANE)
    expect((await cards.findAll({ type: 'Text', text: '!● ' })).map(one => one.props.color)).toEqual(['#e5534b'])
    await cards.unmount()
  }
  // The guard.
  expect(await w.call('send_executor', { task: 'CA-graphmail', message: '[#6] after the holidays' })).toContain('Not sent: CA-graphmail #5 has a warning and a question for the person not answered yet')
  expect(await w.call('start_executor', { task: 'CA-graphmail', message: '[#6] go' })).toContain('Not sent:')
  expect(w.sends).toEqual([])
  // A prompt about another task answers nothing; nor does the task's tag sent with no words (0.1.45).
  await $.prompt.submit({ text: '[IUW-2011-secrets] how is it?', origin: { kind: 'composer' }, wait: false } as never)
  await settled()
  await $.prompt.submit({ text: '[CA-graphmail] ', origin: { kind: 'composer' }, wait: false } as never)
  await settled()
  expect(await w.call('send_executor', { task: 'CA-graphmail', message: '[#7] after the holidays' })).toContain('Not sent:')
  // The person answers the task.
  await $.prompt.submit({ text: '[CA-graphmail] after the holidays', origin: { kind: 'composer' }, wait: false } as never)
  await settled()
  const sent = await w.call('send_executor', { task: 'CA-graphmail', message: '[#8] after the holidays' })
  expect(sent).toContain('Delivered to dispatch-CA-graphmail')
  expect(sent).toContain('Its report comes here as "[dispatch] Report from CA-graphmail" when its turn ends.')
  expect(w.rowOf()).toContain('| running |')
  expect((w.store.get('pending-reports') as Record<string, unknown>)['ca-graphmail']).toBeUndefined()
  await setStop($, 'hold')
})

test('0.1.44: FLOW: a [person] question with a recommendation does not stop (the manager answers it by the recommendation and tells the person); one with none, a [person!] one or a warning stops; [manager] ones never', async ($, on) => {
  const w = world($, on)
  await w.start()
  await setStop($, 'flow')
  w.files.set(REPORTS, row('STATUS: NEEDS_INPUT #9\nNEXT: manager: answer 1\nQuestions:\n1. [person] Which colour for the key? Recommended: muted blue.\n2. [manager] Which log name?\nDetails: reports\\2026-12-25-1300-r5.md'))
  await w.look()
  const text = w.prompts.filter(one => one.text.includes('[dispatch] Report from CA-graphmail')).at(-1)?.text ?? ''
  expect(text).not.toContain('wait for the person')
  expect(text.endsWith('[dispatch] Stop row FLOW: one [person] question names a recommendation: answer by it yourself, and tell the person afterwards, one line each under the task\'s tag: "answered for you: <question>: <answer>".')).toBe(true)
  expect(await w.call('send_executor', { task: 'CA-graphmail', message: '[#10] muted blue; the old name' })).toContain('Delivered to dispatch-CA-graphmail')
  // A [person] question with no recommendation stops.
  w.files.set(REPORTS, `${w.files.get(REPORTS) ?? ''}${row('STATUS: NEEDS_INPUT #11\nNEXT: person: answer 1\nQuestions:\n1. [person] Which colour?\nDetails: reports\\2026-12-25-1300-r5.md')}`)
  await w.look()
  expect(await w.call('send_executor', { task: 'CA-graphmail', message: '[#12] blue' })).toContain('Not sent: CA-graphmail #11 has a question for the person not answered yet')
  // The card: amber ●.
  {
    await viewTo($, 'd')
    const pane = await $.ui.mount(PANE)
    expect((await pane.findAll({ type: 'Text', text: ' ● ' })).map(one => one.props.color)).toEqual(['#e0af4f'])
    await pane.unmount()
  }
  // "Commit <id>" from the person answers it too.
  await $.prompt.submit({ text: 'Commit CA-graphmail', origin: { kind: 'composer' }, wait: false } as never)
  await settled()
  expect(await w.call('send_executor', { task: 'CA-graphmail', message: '[#13] Commit CA-graphmail' })).toContain('Delivered')
  await setStop($, 'hold')
})

test('0.1.44: app-look\'s tab: a prompt sent on the task\'s tab answers it without "[<id>]"; the marks carry waits and warning for the tab', async ($, on) => {
  const w = world($, on, { tab: 'ca-graphmail', isOn: true })
  const writes = (): unknown[] => w.marks
  await w.start()
  await setStop($, 'ask')
  w.files.set(REPORTS, row('STATUS: NEEDS_INPUT #12\nWARNING: not tested on Windows\nNEXT: person: answer 1\nQuestions:\n1. [person] Which colour?\nDetails: reports\\2026-12-25-1300-r5.md'))
  await w.look()
  await w.look()
  const marks = writes().at(-1) as { tasks: Record<string, { waits?: boolean; warning?: boolean }> }
  expect(marks.tasks['ca-graphmail']?.waits).toBe(true)
  expect(marks.tasks['ca-graphmail']?.warning).toBe(true)
  expect(await w.call('send_executor', { task: 'CA-graphmail', message: '[#13] blue' })).toContain('Not sent:')
  await $.prompt.submit({ text: 'blue please', origin: { kind: 'composer' }, wait: false } as never)
  await settled()
  expect(await w.call('send_executor', { task: 'CA-graphmail', message: '[#14] blue' })).toContain('Delivered to dispatch-CA-graphmail')
  await setStop($, 'hold')
})

test('0.1.44: reports held behind ✉ on HOLD are given at once when the stop row goes to ASK, as a press would, with their row', async ($, on) => {
  const w = world($, on)
  w.files.set(REPORTS, row('STATUS: DONE #15\nNEXT: none\nResult: done.\nDetails: reports\\2026-12-25-1300-r5.md'))
  await w.start()
  // 0.1.58: held with no warning: a toast, no prompt.
  expect(w.toasts).toContain('CA-graphmail #15 DONE: report held (✉)')
  expect(w.prompts.filter(one => one.text.includes('report held (✉)'))).toEqual([])
  await setStop($, 'ask')
  await w.look()
  expect(w.prompts.filter(one => one.text.startsWith('[dispatch] Report from CA-graphmail'))).toHaveLength(1)
  expect(w.rowOf()).toContain('| done |')
  expect(w.store.get('held-reports')).toEqual({})
  await setStop($, 'hold')
})

test('0.1.44: a reload with the stop row on ASK or FLOW says it is back to HOLD (proxy.log and a toast); a new "on" line with no time counts as on', async ($, on) => {
  const w = world($, on)
  w.files.set('C:\\Mgr\\.dispatch\\proxy.log', '2026-12-25T00:00:00.000Z on: commit push · every task, also new ones\n2026-12-25T00:01:00.000Z stop: FLOW\n')
  await w.start()
  await w.look()
  const log = w.files.get('C:\\Mgr\\.dispatch\\proxy.log') ?? ''
  expect(log).toMatch(/ off: the mod reloaded \(commit push was on; the stop row was FLOW\)\n\S+ stop: HOLD\n$/)
  expect(w.toasts).toContain('proxy: a reload of the mod turned every switch off and the stop row back to HOLD (commit push was on; the stop row was FLOW); set them again in PROXY')
  expect(proxyStop()).toBe('hold')
})

test('0.1.44 (pure): chooseStop only by its own key with the panel open; questions marked [person!] / [person] / [manager], a recommendation; what stops on ASK and FLOW; the guard; a prompt\'s task', async () => {
  const fake = { clock: { now: async () => 1 }, fs: { write: async () => undefined, read: async () => '' } } as never
  closeProxyPanel()
  expect(await chooseStop(fake, { element: proxyStopKeyOf('ask') } as never, 'ask')).toBe('hold')
  openProxyPanel()
  expect(await chooseStop(fake, undefined, 'ask')).toBe('hold')
  expect(await chooseStop(fake, { element: proxyStopKeyOf('flow') } as never, 'ask')).toBe('hold')
  expect(await chooseStop(fake, { element: 'proxy' } as never, 'ask')).toBe('hold')
  expect(await chooseStop(fake, { element: proxyStopKeyOf('ask') } as never, 'ask')).toBe('ask')
  expect(isHoldingReports()).toBe(false)
  expect(await chooseStop(fake, { element: proxyStopKeyOf('hold') } as never, 'hold')).toBe('hold')
  expect(isHoldingReports()).toBe(true)
  closeProxyPanel()
  expect(questionsOf('STATUS: NEEDS_INPUT #1\nQuestions:\n1. [person!] Deploy now?\n2. [manager] Which name?\n3. Colour?\n   Recommended: blue\nDetails: x')).toEqual([
    { text: '[person!] Deploy now?', isRed: true, isRecommended: false, isManager: false },
    { text: '[manager] Which name?', isRed: false, isRecommended: false, isManager: true },
    { text: 'Colour? Recommended: blue', isRed: false, isRecommended: true, isManager: false },
  ])
  expect(questionsOf('Questions: (none)\nDetails: x')).toEqual([])
  const mixed = pendingOf('STATUS: NEEDS_INPUT #3\nNEXT: person: x\nQuestions:\n1. [person!] live?\n2. [person] colour? Recommended: blue\n3. [person] name?\n4. [manager] log?', 3, 1)
  expect([mixed.red, mixed.yellow, mixed.recommended]).toEqual([['[person!] live?'], ['[person] name?'], ['[person] colour? Recommended: blue']])
  expect(stoppingOf(mixed, 'ask')).toHaveLength(3)
  expect(stoppingOf(mixed, 'flow')).toHaveLength(2)
  expect(stoppingOf(mixed, 'hold')).toHaveLength(0)
  expect(answeredForYouOf(mixed, 'flow')).toEqual(['[person] colour? Recommended: blue'])
  expect(answeredForYouOf(mixed, 'ask')).toEqual([])
  const easy = pendingOf('STATUS: NEEDS_INPUT #4\nNEXT: manager: x\nQuestions:\n1. [person] colour? Recommended: blue\n2. [manager] log?', 4, 1)
  expect([isGuarded(easy, 'ask'), isGuarded(easy, 'flow'), isGuarded(easy, 'hold')]).toEqual([true, false, false])
  const warned = pendingOf('STATUS: DONE #5\nWARNING: careful\nNEXT: none', 5, 1)
  expect([isGuarded(warned, 'ask'), isGuarded(warned, 'flow'), isWaiting(warned, 'flow'), isWarning(warned)]).toEqual([true, true, true, true])
  expect(isGuarded({ ...warned, isAnswered: true }, 'flow')).toBe(false)
  here.pending = { 'ca-graphmail': warned }
  expect(guardRefusalOf('CA-graphmail', 'flow')).toContain('CA-graphmail #5 has a warning not answered yet')
  expect(guardRefusalOf('CA-graphmail', 'hold')).toBeUndefined()
  here.pending = {}
  expect(promptTaskOf('[CA-graphmail] yes', undefined, ['CA-graphmail'])).toBe('CA-graphmail')
  expect(promptTaskOf('Push ca-graphmail', undefined, ['CA-graphmail'])).toBe('CA-graphmail')
  expect(promptTaskOf('yes', 'ca-graphmail', ['CA-graphmail'])).toBe('CA-graphmail')
  expect(promptTaskOf('[41] yes', 'ca-graphmail', ['CA-graphmail'])).toBe('CA-graphmail')
  expect(promptTaskOf('[other] yes', 'ca-graphmail', ['CA-graphmail'])).toBeUndefined()
  expect(promptTaskOf('yes', 'general', ['CA-graphmail'])).toBeUndefined()
  // 0.1.45: no words after the tag (the sticky prefix sent alone), or a command or "!" line behind it: no answer.
  expect(promptTaskOf('[CA-graphmail] ', undefined, ['CA-graphmail'])).toBeUndefined()
  expect(promptTaskOf('[CA-graphmail][41]', undefined, ['CA-graphmail'])).toBeUndefined()
  expect(promptTaskOf('[CA-graphmail] /exit', undefined, ['CA-graphmail'])).toBeUndefined()
  expect(promptTaskOf('[CA-graphmail] ! npm run dev', undefined, ['CA-graphmail'])).toBeUndefined()
  expect(promptTaskOf('', 'ca-graphmail', ['CA-graphmail'])).toBeUndefined()
})

test('0.1.44: the rules: the manager learns HOLD / ASK / FLOW and the [person!] / [person] / [manager] marks, sends Commit / Push never on its own; the executor marks each question', () => {
  const rules = managerRules('C:\\Mgr', 'opus', 'session')
  expect(rules).toContain('How reports reach you goes by the stop row the person sets')
  expect(rules).toContain('On ASK or FLOW the mod gives you each final message whole, at once')
  expect(rules).toContain('"[person!]" (it touches a live or production environment')
  expect(rules).toContain('on FLOW a [person] question that names a recommendation: answer it yourself by that recommendation, and tell the person afterwards')
  expect(rules).toContain('Only the person sends "Commit <id>" or "Push <id>"; you never send them on your own.')
  expect(rules).toContain('A prompt that reaches you untagged was not confirmed as an answer: never treat it as one.')
  expect(rules).toContain("Proxy mode (the person's switches in the pane's PROXY panel; no time limit)")
  const executor = executorPrompt('C:\\Mgr')
  expect(executor).toContain('each starting with who answers it: "[person!]"')
  expect(executor).toContain('"[manager]" where the manager can answer')
  expect(executor).toContain('A [person!] question or a WARNING always stops the loop for the person')
})

test('0.1.46: words with no task tag while exactly one task waits for the person: the mod asks "Is this your answer to <id> #<n>?"; only Yes tags the prompt and counts it; No leaves it untagged and the guard on; a tagged prompt, or HOLD, asks nothing', async ($, on) => {
  const w = world($, on)
  await w.start()
  await setStop($, 'ask')
  w.files.set(REPORTS, row(ASKING))
  await w.look()
  const lastPrompt = (): string => w.prompts.filter(one => !one.text.startsWith('[dispatch]')).at(-1)?.text ?? ''
  // No: untagged, still refused.
  w.answers.push('No')
  await $.prompt.submit({ text: 'after the holidays', origin: { kind: 'composer' }, wait: false } as never)
  await settled()
  expect(w.asked).toEqual(['Is this your answer to CA-graphmail #5?'])
  expect(lastPrompt()).toBe('after the holidays')
  expect(await w.call('send_executor', { task: 'CA-graphmail', message: '[#6] after the holidays' })).toContain('Not sent:')
  // Dismissed or typed under Other: the same as No.
  await $.prompt.submit({ text: 'after the holidays', origin: { kind: 'composer' }, wait: false } as never)
  await settled()
  expect(w.asked).toHaveLength(2)
  expect(await w.call('send_executor', { task: 'CA-graphmail', message: '[#7] after the holidays' })).toContain('Not sent:')
  // A command or a tagged prompt: nothing asked.
  await $.prompt.submit({ text: '[IUW-2011-secrets] how is it?', origin: { kind: 'composer' }, wait: false } as never)
  await settled()
  expect(w.asked).toHaveLength(2)
  // Yes: tagged, counted.
  w.answers.push('Yes, it answers CA-graphmail')
  await $.prompt.submit({ text: 'after the holidays, please', origin: { kind: 'composer' }, wait: false } as never)
  await settled()
  expect(w.asked).toHaveLength(3)
  expect(lastPrompt()).toBe('[CA-graphmail] after the holidays, please')
  expect(await w.call('send_executor', { task: 'CA-graphmail', message: '[#9] after the holidays' })).toContain('Delivered')
  // Answered: no more questions.
  await $.prompt.submit({ text: 'thanks', origin: { kind: 'composer' }, wait: false } as never)
  await settled()
  expect(w.asked).toHaveLength(3)
  await setStop($, 'hold')
})

test('0.1.46: pressing a card\'s report mark (red !● or amber ●) asks app-look for that task\'s tab (dispatch\'s value tabWanted, a growing number) and puts the tag in the prompt', async ($, on) => {
  const w = world($, on)
  await w.start()
  await setStop($, 'ask')
  w.files.set(REPORTS, row(ASKING))
  await w.look()
  await viewTo($, 'd')
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'mail-CA-graphmail' })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.press({ key: 'mail-CA-graphmail' })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  const asks = w.sets.filter(one => one.plugin === 'dispatch' && one.key === 'tabWanted').map(one => one.value as { id: string; serial: number })
  expect(asks.map(one => one.id)).toEqual(['CA-graphmail', 'CA-graphmail'])
  expect((asks[1]?.serial ?? 0) > (asks[0]?.serial ?? 0)).toBe(true)
  // The task's name does not ask for the tab (only the mark does).
  await setStop($, 'hold')
})

test('0.1.46 (pure): the one waiting task, or none where none or two wait; words that could be an answer', () => {
  const one = pendingOf('STATUS: NEEDS_INPUT #3\nNEXT: person: x\nQuestions:\n1. [person] colour?', 3, 1)
  const easy = pendingOf('STATUS: NEEDS_INPUT #4\nNEXT: manager: x\nQuestions:\n1. [person] colour? Recommended: blue', 4, 1)
  here.pending = { a: one }
  expect(loneWaitingOf('ask', ['A', 'B'])).toEqual({ id: 'A', number: 3 })
  expect(loneWaitingOf('hold', ['A', 'B'])).toBeUndefined()
  here.pending = { a: one, b: { ...one, number: 5 } }
  expect(loneWaitingOf('ask', ['A', 'B'])).toBeUndefined()
  here.pending = { a: one, b: { ...one, isAnswered: true } }
  expect(loneWaitingOf('ask', ['A', 'B'])).toEqual({ id: 'A', number: 3 })
  // On FLOW a [person] question with a recommendation does not wait.
  here.pending = { a: easy }
  expect(loneWaitingOf('flow', ['A'])).toBeUndefined()
  expect(loneWaitingOf('ask', ['A'])).toEqual({ id: 'A', number: 4 })
  here.pending = {}
  expect([isUntaggedWords('yes'), isUntaggedWords(' '), isUntaggedWords('/exit'), isUntaggedWords('! ls'), isUntaggedWords('[A] yes'), isUntaggedWords('[#12] yes')]).toEqual([true, false, false, false, false, true])
})

test('0.1.48: the person answers a warning: the row\'s Waiting on loses its ⚠ at once; the ✉ stays until the next message goes to the executor', async ($, on) => {
  const w = world($, on)
  await w.start()
  await setStop($, 'flow')
  w.files.set(REPORTS, row(ASKING))
  await w.look()
  expect(w.rowOf()).toContain('| ⚠ ✉ NEEDS_INPUT #5')
  // Untagged words: not an answer (the mod's question gets No), the ⚠ stays.
  w.answers.push('No')
  await $.prompt.submit({ text: 'hmm', origin: { kind: 'composer' }, wait: false } as never)
  await settled()
  expect(w.rowOf()).toContain('| ⚠ ✉ NEEDS_INPUT #5')
  await $.prompt.submit({ text: '[CA-graphmail] seen', origin: { kind: 'composer' }, wait: false } as never)
  await settled()
  expect(w.rowOf()).toContain('| ✉ NEEDS_INPUT #5')
  expect(w.rowOf()).not.toContain('⚠')
  expect(await w.call('send_executor', { task: 'CA-graphmail', message: '[#9] go on' })).toContain('Delivered')
  expect(w.rowOf()).not.toContain('✉')
  await setStop($, 'hold')
})

test('0.1.48 (pure): only a ⚠ in front of the ✉ part goes', () => {
  expect(withoutWarningOf('⚠ ✉ NEEDS_INPUT #5 · person: answer 1')).toBe('✉ NEEDS_INPUT #5 · person: answer 1')
  expect(withoutWarningOf('✉ DONE #3')).toBe('✉ DONE #3')
  expect(withoutWarningOf('⚠ check the logs')).toBe('⚠ check the logs')
})

// 0.1.57: a question is a top-level item of the Questions section; indented sub-points, code blocks and continuation
// lines belong to the item above and take its mark; a deeper line marked [person] or [person!] still counts on its own.
test('0.1.57 (pure): sub-points under a [manager] question are not questions of their own', () => {
  // A [manager] question with three indented commands, then a [person] one with a recommendation.
  const first = [
    'STATUS: NEEDS_INPUT #10',
    'NEXT: manager: run the checks',
    'Questions:',
    '1. [manager] Which of these checks should run before the plan?',
    '   - `npm run lint`',
    '   - `npm run test`',
    '   - `npm run build`',
    '2. [person] Keep the old layout as an option? Recommended: no',
    'Details: x',
  ].join('\n')
  const one = questionsOf(first)
  expect(one.map(each => [each.isManager, each.isRed, each.isRecommended])).toEqual([[true, false, false], [false, false, true]])
  expect(one[0]?.text).toBe('[manager] Which of these checks should run before the plan? `npm run lint` `npm run test` `npm run build`')
  const pending = pendingOf(first, 10, 1)
  expect([pending.red, pending.yellow, pending.recommended.length]).toEqual([[], [], 1])
  expect(stoppingOf(pending, 'flow')).toEqual([])
  expect(stoppingOf(pending, 'ask')).toHaveLength(1)
  // Only a [manager] question with three indented commands: nothing for the person.
  const second = ['STATUS: NEEDS_INPUT #11', 'Questions:', '1. [manager] Run these, each about 40 s?', '   - `make one` (about 40 s)', '   - `make two` (about 40 s)', '   - `make three` (about 40 s)'].join('\n')
  expect(questionsOf(second)).toHaveLength(1)
  expect(stoppingOf(pendingOf(second, 11, 1), 'ask')).toEqual([])
  expect(isGuarded(pendingOf(second, 11, 1), 'ask')).toBe(false)
})

test('0.1.57 (pure): the neighbours: dashes, blank lines, tabs, code blocks; a marked sub-point still counts; unmarked top-level items still the person\'s', () => {
  const marks = (answer: string) => questionsOf(answer).map(one => (one.isManager ? 'm' : one.isRed ? 'r' : one.isRecommended ? 'rec' : 'p'))
  // Dashes instead of numbers, sub-points as "*".
  expect(marks('Questions:\n- [manager] Which log?\n  * the short one\n  * the long one\n- Which colour?')).toEqual(['m', 'p'])
  // A blank line between items, and between an item and its sub-points.
  expect(marks('Questions:\n1. [manager] Which log?\n\n   - the short one\n\n2. Which colour?')).toEqual(['m', 'p'])
  // Tabs as the indent.
  expect(marks('Questions:\n1. [manager] Which log?\n\t- the short one\n\t- the long one')).toEqual(['m'])
  // A code block under a question: its lines, list-like or not, are words of that question.
  expect(marks('Questions:\n1. [manager] Run this?\n   ```\n   - step one\n   1. step two\n   recommended\n   ```\n2. [person] Name?')).toEqual(['m', 'p'])
  // A sub-point marked [person] or [person!] is a question of its own; its own mark counts.
  expect(marks('Questions:\n1. [manager] Which check?\n   - [person!] or deploy first?\n   - [person] or rename it?')).toEqual(['m', 'r', 'p'])
  // A sub-point's words never change the mark of the item above: no [manager], no recommendation from below.
  expect(marks('Questions:\n1. Which colour?\n   - [manager] said blue\n   - recommended by the old notes')).toEqual(['p'])
  // Unmarked top-level items: the person's, as before; a plain continuation line still carries a recommendation.
  expect(marks('Questions:\n1. Colour?\n   Recommended: blue\n2. Size?')).toEqual(['rec', 'p'])
  // An item one cell off the others is still top level.
  expect(marks('Questions:\n1. [manager] One?\n 2. Two?')).toEqual(['m', 'p'])
  // Numbered sub-points.
  expect(marks('Questions:\n1. [manager] Order?\n   1. first\n   2. second')).toEqual(['m'])
  // Nested a level further.
  expect(marks('Questions:\n- [manager] Which?\n  - one\n    - one a')).toEqual(['m'])
})

test('0.1.58: ASK and FLOW unchanged by the HOLD change: each report given whole at once (a warning first and its toast), no held line, nothing kept untold', async ($, on) => {
  const w = world($, on)
  await w.start()
  let text = ''
  for (const [at, which] of (['ask', 'flow'] as const).entries()) {
    await setStop($, which)
    text += row(`STATUS: NEEDS_INPUT #${70 + at}\nWARNING: wait for check ${at}\nNEXT: person: look\nQuestions:\n1. [person] Go?\nResult: half.`)
    w.files.set(REPORTS, text)
    await w.look()
    expect(w.prompts.filter(one => one.text.startsWith(`[dispatch] WARNING from CA-graphmail: tell the person first, word for word: wait for check ${at}`))).toHaveLength(1)
    expect(w.prompts.filter(one => one.text.includes('report held (✉)'))).toEqual([])
    expect(w.toasts).toContain(`CA-graphmail: WARNING: wait for check ${at}`)
    expect(w.store.get('untold-held-reports') ?? []).toEqual([])
    // The person answers on the task's tab, so the next report is not held back by this one's warning.
    await $.prompt.submit({ text: '[CA-graphmail] noted', origin: { kind: 'composer' }, wait: false } as never)
  }
})

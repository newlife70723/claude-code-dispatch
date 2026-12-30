// The Manager's tests: tasks, cards, executors, reports, ✓ ↑, notes (the shell's in shell.test.ts, the Secretary's in secretary.test.ts, Hand-off's in handoff.test.ts; shared parts in helpers.ts).

import { expect } from 'claude-code/testing'
import { RED } from '../hooks/core/board'
import { EXECUTOR_SANDBOX, looseningOf, writePreset, mergedOf, presetNoteOf, presetRulesOf, presetSettingsOf, rulePathOf } from '../hooks/core/permissions'
import { startDifferenceOf } from '../hooks/core/sessions'
import type { TaskMarks } from '../types'
import { here, TABLE_RULE } from '../hooks/core/constants'
import { pixelLinesOf } from '../hooks/core/draw'
import { MANAGER_ICON } from '../hooks/manager/view'
import type { CheckStandIn, Files, Repo, TwoRepo, WorktreeWorld } from './helpers'
import { figurePartsOf, heldToastsOf, untoldOf } from './helpers'
import { executorPrompt } from '../hooks/core/rules'
import { ENV_TEMPLATES, engineRefusalOf, envTemplateProblemOf, gitFailureOf, planFileProblemOf, readCommitPlan, readPushPlan, statusEntriesOf, worktreeBaseOf } from '../hooks/core/plans'
import { isNotFound } from '../hooks/core/checks'
import type { CheckRun } from '../hooks/core/checks'
import { drawableOf, drawableText } from '../hooks/shell/pane'
import { lookOf, nextOf, rankOf, rowOfNext, rowWithStatusOf, STALE_MS, withMailOf, withoutMailOf } from '../hooks/core/board'
import { grownOf, isInToolCallOf, staleOf, STUCK_MS, STUCK_TOOL_MS, stuckStateOf } from '../hooks/core/reports'
import type { Task } from '../hooks/core/types'
import { ageOf, barColourOf, BASE, chipCellsOf, chipGroundOf, chipTextOf, contrastOf, faintOf, FAINT_SHARE, gaugeBoxOf, INFO_BANDED, INFO_LABEL_INK, infoLookOf, INK as INK_LIGHT, inkOn, KEPT, mix, PANEL_MUTED, movedAtOf, runsCells, statusOf } from '../hooks/manager/cardrow'
import { cellsOf } from '../hooks/core/util'
import { shortPathOf, wrapCellsOf } from '../hooks/core/draw'
import { coloursOf, idColourOf, TASK_COLOURS } from '../hooks/core/marks'
import type { CommitAnswer } from './helpers'
import { test, AGENT_DEFAULTS, RUN, PANE, viewTo, TASKS, PROGRESS, lastOpen, edgeColourOf, engine, CONFIG, briefFiles, git, settled, gitKeys, blobOf, pinsOf, planGit, handoffFiles, refEngine, CA_SESSION, sessionEngine, sessionFiles, noticesOf, stateWrites, twoRepoGit, worktreeGit, rowTextOf, boxTextOf, mergedTextsOf } from './helpers'

test('setup <folder> keeps the folder, lays out the task files, and keeps a file already there', async ($, on) => {
  const files: Files = new Map([['C:\\Mgr\\tasks.md', 'mine']])
  const agents: string[] = []
  engine(on, files, 'C:\\Mgr', agents)

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const ran = await $.command.run({ command: 'dispatch', args: 'setup C:\\Mgr', ...RUN })

  expect(JSON.parse(files.get('C:\\Home\\.claude\\dispatch.json') ?? '{}')).toEqual({ folder: 'C:\\Mgr' })
  expect(files.get('C:\\Mgr\\tasks.md')).toBe('mine')
  expect(files.get('C:\\Mgr\\tasks\\_template\\brief.md')).toContain('## Done when')
  expect(files.get('C:\\Mgr\\tasks\\_template\\progress.md')).toContain('## Questions')
  expect(JSON.stringify(ran)).toContain('This session is the manager.')
  expect(agents).toEqual(['executor'])
})

test('the manager folder keeps the rules in a file its CLAUDE.md imports; the person\'s CLAUDE.md keeps what it says', async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:/Mgr/' })],
    ['C:\\Mgr\\CLAUDE.md', '# My rules\n- never push'],
  ])
  const agents: string[] = []
  engine(on, files, 'c:\\mgr', agents)

  await $.session.start({ cwd: 'c:\\mgr', surface: 'terminal', isInteractive: true })
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('dispatch:executor')
  const claude = files.get('C:\\Mgr\\CLAUDE.md') ?? ''
  expect(claude.startsWith('# My rules\n- never push\n')).toBe(true)
  expect(claude).toContain('\n@.dispatch/manager.md\n')
  expect(agents).toEqual(['executor'])

  // A second session adds the import no second time.
  await $.session.start({ cwd: 'c:\\mgr', surface: 'terminal', isInteractive: true })
  expect((files.get('C:\\Mgr\\CLAUDE.md') ?? '').split('@.dispatch/manager.md').length).toBe(2)
})

test('a manager folder with no CLAUDE.md gets one that imports the rules', async ($, on) => {
  const files: Files = new Map([['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })]])
  engine(on, files, 'C:\\Mgr')

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  expect(files.get('C:\\Mgr\\CLAUDE.md')).toContain('@.dispatch/manager.md')
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('# Dispatch: this session is the manager')
})

test('task colours come from a pool of 12: a colour one task holds is given to no other, kept in colours.json, given back when the task goes', async ($, on) => {
  // The pure rule first. Five tasks whose ids give four the same colour: the first in the list keeps it, the others take free ones.
  const five = [
    { id: 'claude-tools', status: 'running' },
    { id: 'IUW-2012', status: 'blocked' },
    { id: 'IUW-2013', status: 'blocked' },
    { id: 'fe-keys', status: 'blocked' },
    { id: 'IUW-1995', status: 'done' },
  ]
  expect(['claude-tools', 'IUW-2013', 'fe-keys', 'IUW-1995'].map(idColourOf)).toEqual(['#bb9af7', '#bb9af7', '#bb9af7', '#bb9af7'])
  const first = coloursOf(five, {})
  expect(first['claude-tools']).toBe('#bb9af7')
  expect(first['iuw-2012']).toBe('#2ac3de')
  expect(new Set(Object.values(first)).size).toBe(5)
  expect(Object.values(first).every(colour => (TASK_COLOURS as readonly string[]).includes(colour))).toBe(true)
  // Kept colours stay, whatever the order; a task gone gives its colour back, and a new one may take it.
  expect(coloursOf([...five].reverse(), first)).toEqual(Object.fromEntries(Object.entries(first).reverse()))
  const freed = first['fe-keys'] ?? ''
  const next = coloursOf([...five.filter(one => one.id !== 'fe-keys'), { id: 'zz-new', status: 'running' }], first)
  expect(Object.keys(next)).not.toContain('fe-keys')
  expect(new Set(Object.values(next)).size).toBe(5)
  // Over the pool: twelve tasks take the twelve colours; the thirteenth takes a done task's, never a running one's.
  const many = Array.from({ length: 12 }, (_, at) => ({ id: `t-${at}`, status: at === 5 ? 'done' : 'running' }))
  const twelve = coloursOf(many, {})
  expect(new Set(Object.values(twelve)).size).toBe(12)
  const thirteen = coloursOf([...many, { id: 't-12', status: 'running' }], twelve)
  expect(thirteen['t-12']).toBe(twelve['t-5'])
  // None done: the least used (each used once: the pool's first).
  const busy = coloursOf([...many.map(one => ({ ...one, status: 'running' })), { id: 't-12', status: 'running' }], twelve)
  expect(busy['t-12']).toBe(TASK_COLOURS[0])
  // A hand-written colour in the file is kept; anything else in it is not a colour.
  expect(coloursOf([{ id: 'a', status: 'running' }, { id: 'b', status: 'running' }], { a: '#ABCDEF', b: 'red' })).toEqual({ a: '#abcdef', b: idColourOf('b') === '#abcdef' ? TASK_COLOURS[0] : idColourOf('b') })

  // In the pane: the manager writes colours.json beside tasks.md, and the chips take its colours.
  const rowOf = (id: string, status: string) => `| ${id} | ${status} | E:\\wt\\${id} | - | 2026-12-16 |`
  const tasksOf = (rows: string[]) => ['# Tasks', '', '| Id | Status | Where | Waiting on | Updated |', '|---|---|---|---|---|', ...rows].join('\n')
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', tasksOf(five.map(one => rowOf(one.id, one.status)))],
  ])
  engine(on, files, 'C:\\Mgr')
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const kept = JSON.parse(files.get('C:\\Mgr\\colours.json') ?? '{}') as Record<string, string>
  expect(kept).toEqual(Object.fromEntries(five.map(one => [one.id, first[one.id.toLowerCase()]])))
  const chipsOf = async () => {
    const pane = await $.ui.mount(PANE)
    const chips = (await pane.findAll({ type: 'Text' })).filter(one => one.props.backgroundColor !== undefined && /^ (claude-|IUW-|fe-|zz-)/.test(one.text ?? ''))
    const found = Object.fromEntries(chips.map(one => [(one.text ?? '').trim(), one.props.backgroundColor]))
    await pane.unmount()

    return found
  }
  const shown = await chipsOf()
  expect([shown['claude-tools'], shown['IUW-2012'], shown['IUW-2013'], shown['fe-keys']]).toEqual([first['claude-tools'], first['iuw-2012'], first['iuw-2013'], first['fe-keys']])
  // The file is the memory: a new session (a restart, a /clear) reads it; a colour changed by hand is used.
  files.set('C:\\Mgr\\colours.json', JSON.stringify({ ...kept, 'fe-keys': '#ff6ac1' }))
  await $.session.start({ cwd: 'C:\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  expect((await chipsOf())['fe-keys']).toBe('#ff6ac1')
  // A task gone from tasks.md (DELETE, ARCHIVE) gives its colour back; the file no longer names it.
  files.set('C:\\Mgr\\tasks.md', tasksOf([...five.filter(one => one.id !== 'IUW-2013').map(one => rowOf(one.id, one.status)), rowOf('zz-new', 'running')]))
  await $.session.start({ cwd: 'C:\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const after = JSON.parse(files.get('C:\\Mgr\\colours.json') ?? '{}') as Record<string, string>
  expect(Object.keys(after)).toEqual(['claude-tools', 'IUW-2012', 'fe-keys', 'IUW-1995', 'zz-new'])
  expect(after['fe-keys']).toBe('#ff6ac1')
  expect(new Set(Object.values(after)).size).toBe(5)
  expect(Object.values(after)).not.toContain(undefined)
})

test('outside the manager folder no executor is defined', async ($, on) => {
  const files: Files = new Map([['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })]])
  const agents: string[] = []
  engine(on, files, 'C:\\Work', agents)

  await $.session.start({ cwd: 'C:\\Work', surface: 'terminal', isInteractive: true })
  expect(agents).toEqual([])
  const ran = await $.command.run({ command: 'dispatch', args: '', ...RUN })
  expect(JSON.stringify(ran)).toContain('Start Claude there')
})

test('the pane lists the tasks as closed cards, and the chevron of a card opens and closes its detail', async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\CA-graphmail\\progress.md', PROGRESS],
  ])
  engine(on, files, 'C:\\Mgr')

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const pane = await $.ui.mount(PANE)

  // Each task is a row to click: what needs the person first, what is done last.
  const rows = await pane.findAll({ type: 'Button' })
  expect(rows.map(row => row.key).filter(key => key?.startsWith('task-'))).toEqual(['task-CA-graphmail', 'task-IUW-2011-secrets', 'task-hand-off-repos'])
  // A card is one row (README, Design: a card row): the chip (the name on the task's colour, a done card's greyed), the gauge
  // box with the status word, then the keys and ▾ at the far right. No light, no colour square.
  const chips = (await pane.findAll({ type: 'Text' })).filter(one => one.props.backgroundColor !== undefined && /^ (CA-graphmail|IUW-2011-|hand-off-)/.test(one.text ?? ''))
  expect(chips.map(one => (one.text ?? '').trim())).toEqual(['CA-graphmail', 'IUW-2011-se…', 'hand-off-re…'])
  expect(chips.map(one => one.props.backgroundColor).slice(0, 2)).toEqual([edgeColourOf('CA-graphmail'), edgeColourOf('IUW-2011-secrets')])
  expect(chips[2]?.props.backgroundColor).not.toBe(edgeColourOf('hand-off-repos'))
  expect(chips.every(one => one.props.weight === 'bold' && (one.text ?? '').length === 14)).toBe(true)
  expect(await pane.find({ type: 'Text', text: /^● $/ })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: /^■ $/ })).toBeUndefined()
  expect(await boxTextOf(pane, 'CA-graphmail')).toMatch(/^ needs you /)
  expect(await boxTextOf(pane, 'IUW-2011-secrets')).toMatch(/^ running /)
  expect(await boxTextOf(pane, 'hand-off-repos')).toMatch(/^ done /)
  expect(await rowTextOf(pane, 'CA-graphmail')).toMatch(/▾ $/)
  // The counts above the list.
  expect(await pane.find({ type: 'Text', text: 'need you' })).toBeDefined()
  // A closed card has no frame; one row each, all as wide as the list.
  const cards = (await pane.findAll({ type: 'Box' })).filter(box => box.key?.startsWith('card-'))
  expect(cards.map(card => [card.key, card.props.borderStyle])).toEqual([
    ['card-CA-graphmail', undefined],
    ['card-IUW-2011-secrets', undefined],
    ['card-hand-off-repos', undefined],
  ])
  // Every card starts closed: its row and nothing more.
  expect((await pane.findAll({ type: 'Text', text: /^ ▾ $/ })).length).toBe(3)
  expect(await pane.find({ type: 'Text', text: /^ NOW $/ })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: 'E:\\wt\\CA-be' })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: /see more/ })).toBeUndefined()
  // The chevron opens the card: where and updated in its TASK panel; NOW, NEXT and ASK as the tabs of a second panel, NOW shown, ASK with its count, amber.
  await pane.press({ key: 'task-CA-graphmail' })
  for (let turn = 0; turn < 50; turn++) await Promise.resolve()
  await pane.unmount()
  let open = await $.ui.mount(PANE)
  expect(await open.find({ type: 'Text', text: /^ ▴ $/ })).toBeDefined()
  expect((await open.findAll({ type: 'Text', text: /^ ▾ $/ })).length).toBe(2)
  // Open: the panels right under its row, no box round them (a box in a box), so a panel has the card's whole width.
  expect((await open.find({ type: 'Box', key: 'card-open-CA-graphmail' }))?.props.borderStyle).toBeUndefined()
  const facts = mergedTextsOf(await open.findAll({ type: 'Text' }))
  expect(facts).toContain('where    E:\\wt\\CA-be')
  expect(facts).toContain('updated  2026-12-04')
  // Both panels on the card's faint ground (the gauge box's past its fill), no frame line; closed above and below with a whole row of the ground, no half blocks (README, Design: no seams).
  const ground = faintOf(edgeColourOf('CA-graphmail'))
  for (const key of ['task-panel-CA-graphmail', 'progress-panel-CA-graphmail']) {
    const panel = await open.find({ type: 'Box', key })
    expect(panel?.props.borderStyle).toBeUndefined()
    const body = (panel?.children ?? []).find(child => (child as { type?: string }).type === 'Box') as { props: { backgroundColor?: string; borderStyle?: string; paddingX?: number } } | undefined
    expect([body?.props.backgroundColor, body?.props.borderStyle, body?.props.paddingX, (body?.props as { paddingY?: number } | undefined)?.paddingY, panel?.children?.length]).toEqual([ground, undefined, 2, 1, 1])
  }
  // (The NOTES board's wooden frame, 0.1.23, is drawn in half blocks: not the card's.)
  expect((await open.findAll({ type: 'Text', text: /^[\u2580-\u259f]{9,}$/ })).filter(one => !['#8a5a36', '#5a3820'].includes(String(one.props.color)))).toEqual([])
  // One empty row after the open card where no rule follows it (here the rule does: it is the last loud one).
  expect(await open.find({ type: 'Box', key: 'open-gap-CA-graphmail' })).toBeUndefined()
  expect(await open.find({ type: 'Text', text: /^─{49}$/ })).toBeDefined()
  // The ground holds 12 % of the task's colour (#2109 ②), so cards can be told apart; on it the panels' grey rows read at 4.5:1 and the kept grey at 3:1, on every colour of the pool.
  expect(ground).toBe(mix(edgeColourOf('CA-graphmail'), BASE, 1 - FAINT_SHARE))
  expect(FAINT_SHARE).toBeGreaterThanOrEqual(0.1)
  for (const colour of TASK_COLOURS) {
    expect(contrastOf(PANEL_MUTED, faintOf(colour))).toBeGreaterThanOrEqual(4.5)
    expect(contrastOf(KEPT, faintOf(colour))).toBeGreaterThanOrEqual(3)
  }
  // The facts as a table of grounds only (README, Design: info tables): a checkerboard of 24 % and 14 % of the task's colour (#2279): the first row's label deep and its value light, the next row the other way round; labels a light grey, values the light ink; 4.5:1 on every pool colour.
  const look = infoLookOf(edgeColourOf('CA-graphmail'))
  const [deep, light] = [mix(edgeColourOf('CA-graphmail'), BASE, 0.76), mix(edgeColourOf('CA-graphmail'), BASE, 0.86)]
  expect([look.labels, look.bands]).toEqual([[deep, light], [light, deep]])
  expect(INFO_BANDED).toBe(true)
  expect([infoLookOf(edgeColourOf('CA-graphmail'), false).labels, infoLookOf(edgeColourOf('CA-graphmail'), false).bands]).toEqual([[deep], [light]])
  const cells = await open.findAll({ type: 'Text' })
  // Each table line: its label cell (9 cells) and the value cell after it.
  const pairs = cells.flatMap((one, at) => ((one.text ?? '').length === 9 && look.labels.includes(String(one.props.backgroundColor)) ? [[one, cells[at + 1]] as const] : []))
  const rowsSeen = pairs.filter(([label]) => (label.text ?? '').trim() !== '')
  expect(rowsSeen.length).toBeGreaterThan(2)
  for (const [at, [label, value]] of rowsSeen.entries()) {
    expect([label.props.backgroundColor, label.props.color, value?.props.backgroundColor]).toEqual([look.labels[at % 2], INFO_LABEL_INK, look.bands[at % 2]])
    // In a row the label and its value never share a ground.
    expect(label.props.backgroundColor).not.toBe(value?.props.backgroundColor)
  }
  // A value of several lines: its continuation lines keep the row's two grounds (the label cell blank).
  for (const [at, [label, value]] of pairs.entries()) {
    if ((label.text ?? '').trim() !== '') continue
    const owner = pairs.slice(0, at).reverse().find(([one]) => (one.text ?? '').trim() !== '')
    expect([label.props.backgroundColor, value?.props.backgroundColor]).toEqual([owner?.[0].props.backgroundColor, owner?.[1]?.props.backgroundColor])
  }
  for (const colour of TASK_COLOURS) {
    const each = infoLookOf(colour)
    for (const ground of each.labels) expect(contrastOf(each.labelInk, ground)).toBeGreaterThanOrEqual(4.5)
    for (const band of each.bands) expect(contrastOf(each.ink, band)).toBeGreaterThanOrEqual(4.5)
    expect(contrastOf(INK_LIGHT, mix(colour, BASE, 0.76))).toBeGreaterThanOrEqual(4.5)
  }
  // Every line of the table is as wide as the panel's inside: a label cell of 9 and its value cell (wide characters counted two).
  const tableLines = pairs.map(([label, value]) => cellsOf(label.text ?? '') + cellsOf(value?.text ?? ''))
  expect(tableLines.length).toBeGreaterThan(1)
  expect(new Set(tableLines)).toEqual(new Set([53 - 4 - 4]))
  // A value of several lines keeps its indent: each line fits the value column (a wide character counts two), breaks after a space where it can, nothing lost.
  const long = 'Eric：重開看新外觀後按 ✓；答 hand-off 模組、秘書修正兩題 and more words here'
  const wrapped = wrapCellsOf(long, 20)
  expect(wrapped.length).toBeGreaterThan(2)
  expect(wrapped.every(line => cellsOf(line) <= 20)).toBe(true)
  expect(wrapped.join('').replace(/ /g, '')).toBe(long.replace(/ /g, ''))
  expect(wrapCellsOf('', 10)).toEqual([''])
  // A path with wide characters (CJK, full-width brackets) counts them two cells: cut from the left, it never runs past its room.
  const wide = 'C:\\Users\\me\\shop.NextJS\uff08\u552f\u8b80\uff09'
  expect(cellsOf(wide)).toBe(wide.length + 4)
  expect(shortPathOf(wide, cellsOf(wide))).toBe(wide)
  for (const room of [10, 15, 20, cellsOf(wide) - 1]) {
    const cut = shortPathOf(wide, room)
    expect(cellsOf(cut)).toBeLessThanOrEqual(room)
    expect(cut.startsWith('\u2026')).toBe(true)
    expect(cut.endsWith('\uff09')).toBe(true)
  }
  // One empty row between the facts and the actions.
  const order = cells.map(one => one.text ?? '')
  expect(order[order.findIndex(text => /^ (SNAPSHOT|ARCHIVE|DELETE) *$/.test(text)) - 1]).toBe(' ')
  // The gauge box's fill: 40 % of the colour at its left (a red bar's 26 %).
  const fullBox = (bar: string) => gaugeBoxOf({ word: 'running', wordColor: '#4ec98a', isWordBold: false, age: '', fill: 100, isLive: true, bar, cells: 22 })[0]?.ground
  expect(fullBox('#7aa2f7')).toBe(mix('#7aa2f7', BASE, 0.6))
  expect(fullBox(barColourOf('#7aa2f7', 90, false))).toBe(mix(barColourOf('#7aa2f7', 90, false), BASE, 0.74))
  expect((await open.find({ type: 'Text', text: ' NOW ' }))?.props?.backgroundColor).toBeDefined()
  expect((await open.find({ type: 'Text', text: ' NEXT ' }))?.props?.backgroundColor).toBeUndefined()
  expect((await open.find({ type: 'Text', text: ' ASK 1 ' }))?.props?.color).toBe('#e0af4f')
  expect(await open.find({ type: 'Text', text: 'Waiting for the time to rotate.' })).toBeDefined()
  expect(await open.find({ type: 'Text', text: '1. Rotate now or on Friday?' })).toBeUndefined()
  // NEXT and ASK show their items; the tab is kept for the card.
  const tabTo = async (key: string) => {
    await open.press({ key })
    for (let turn = 0; turn < 50; turn++) await Promise.resolve()
    await open.unmount()
    open = await $.ui.mount(PANE)
  }
  await tabTo('progress-tab-next-CA-graphmail')
  expect(await open.find({ type: 'Text', text: '1. Rotate the ClientSecret' })).toBeDefined()
  expect(await open.find({ type: 'Text', text: 'Waiting for the time to rotate.' })).toBeUndefined()
  await tabTo('progress-tab-ask-CA-graphmail')
  expect(await open.find({ type: 'Text', text: '1. Rotate now or on Friday?' })).toBeDefined()
  expect((await open.find({ type: 'Text', text: ' ASK 1 ' }))?.props?.backgroundColor).toBe('#e0af4f')
  await tabTo('progress-tab-now-CA-graphmail')
  expect(await open.find({ type: 'Text', text: 'Waiting for the time to rotate.' })).toBeDefined()
  // Pressed again, it closes.
  await open.press({ key: 'task-CA-graphmail' })
  for (let turn = 0; turn < 50; turn++) await Promise.resolve()
  await open.unmount()
  const closed = await $.ui.mount(PANE)
  expect(await closed.find({ type: 'Text', text: /^ NOW $/ })).toBeUndefined()
  expect((await closed.findAll({ type: 'Text', text: /^ ▾ $/ })).length).toBe(3)
  await closed.unmount()
})

test('a session started elsewhere shows the manager folder and, under it, the work', async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\CA-graphmail\\progress.md', PROGRESS],
  ])
  const opened: string[] = []
  engine(on, files, 'C:\\Work', [], new Map(), opened)

  await $.session.start({ cwd: 'C:\\Work', surface: 'terminal', isInteractive: true })
  for (let turn = 0; turn < 50; turn++) await Promise.resolve()
  // Not the manager: the pane waits for /dispatch.
  expect(opened).toEqual([])
  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ type: 'Text', text: /Manager assigned/ })).toBeDefined()
  // The work is an area of its own, saying what waits for the person.
  expect(await pane.find({ type: 'Text', text: ' TASKS ' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: '1 waiting for you' })).toBeDefined()
  const rows = await pane.findAll({ type: 'Button' })
  expect(rows.map(row => row.key)).toEqual(['task-CA-graphmail', 'task-IUW-2011-secrets', 'task-hand-off-repos'])
  // The cards start closed here too.
  expect(await pane.find({ type: 'Text', text: '1. Rotate now or on Friday?' })).toBeUndefined()
  await pane.unmount()
})

test("the open card shows its executor's agent id from the brief, whole, under updated; none without the line", async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\CA-graphmail\\progress.md', PROGRESS],
    ['C:\\Mgr\\tasks\\CA-graphmail\\brief.md', '# CA-graphmail\n\n- Branch: main\n- Executor: adba238dda4236fd6 (earlier: a111, a222)\n- Allowed: no\n'],
    ['C:\\Mgr\\tasks\\IUW-2011-secrets\\brief.md', '# IUW\n\n- Branch: main\n- Executor: <agentId>\n'],
  ])
  engine(on, files, 'C:\\Mgr')

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const opened = async (id: string) => {
    await $.command.run({ command: 'dispatch', args: `show ${id}`, ...RUN })
    const pane = await $.ui.mount(PANE)
    const texts = mergedTextsOf(await pane.findAll({ type: 'Text' })).filter(text => /^(updated|agent) /.test(text))
    await pane.unmount()

    return texts
  }
  expect(await opened('CA-graphmail')).toEqual(['updated  2026-12-04', 'agent    adba238dda4236fd6'])
  // A placeholder, or no brief at all: no agent line.
  expect(await opened('IUW-2011-secrets')).toEqual(['updated  2026-12-04'])
  expect(await opened('hand-off-repos')).toEqual(['updated  2026-12-03'])
})

test('opening one card closes the other', async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\CA-graphmail\\progress.md', PROGRESS],
    ['C:\\Mgr\\tasks\\IUW-2011-secrets\\progress.md', '## Now\nWriting the pull script'],
  ])
  engine(on, files, 'C:\\Mgr')

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'task-CA-graphmail' })
  for (let turn = 0; turn < 50; turn++) await Promise.resolve()
  await pane.unmount()
  const first = await $.ui.mount(PANE)
  expect(await first.find({ type: 'Text', text: /^ ASK 1 $/ })).toBeDefined()
  await first.press({ key: 'task-IUW-2011-secrets' })
  for (let turn = 0; turn < 50; turn++) await Promise.resolve()
  await first.unmount()
  const again = await $.ui.mount(PANE)
  expect(await again.find({ type: 'Text', text: 'Writing the pull script' })).toBeDefined()
  expect(await again.find({ type: 'Text', text: /^ ASK \d+ $/ })).toBeUndefined()
  expect((await again.findAll({ type: 'Text', text: /^ ▴ $/ })).length).toBe(1)
  await again.unmount()
})

test('/dispatch show opens the card of that task', async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\IUW-2011-secrets\\progress.md', '## Now\nWriting the pull script\n## Questions\n- (none)'],
  ])
  engine(on, files, 'C:\\Mgr')

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: 'show iuw-2011-secrets', ...RUN })
  const pane = await $.ui.mount(PANE)

  expect(await pane.find({ type: 'Text', text: 'Writing the pull script' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /^ ASK \d+ $/ })).toBeUndefined()
  await pane.unmount()
})

test('installed and not assigned: the pane opens by itself with the choice, and "Use this folder" assigns', async ($, on) => {
  const files: Files = new Map()
  const opened: string[] = []
  engine(on, files, 'C:\\Proj', [], new Map(), opened)

  await $.session.start({ cwd: 'C:\\Proj', surface: 'terminal', isInteractive: true })
  for (let turn = 0; turn < 50; turn++) await Promise.resolve()
  expect(opened).toEqual(['dispatch'])
  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ type: 'Text', text: /Not assigned/ })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'C:\\Proj' })).toBeDefined()
  await pane.press({ key: 'use-here' })
  for (let turn = 0; turn < 200 && !files.has(CONFIG); turn++) await Promise.resolve()
  expect(JSON.parse(files.get(CONFIG) ?? '{}')).toEqual({ folder: 'C:\\Proj' })
  expect(files.has('C:\\Proj\\tasks.md')).toBe(true)
  await pane.unmount()
})

test('"Choose a folder…" assigns the folder picked in the folder window', async ($, on) => {
  const files: Files = new Map()
  engine(on, files, 'C:\\Proj')
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'D:\\Mgr\r\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))

  await $.session.start({ cwd: 'C:\\Proj', surface: 'terminal', isInteractive: true })
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'browse' })
  for (let turn = 0; turn < 400 && !files.has(CONFIG); turn++) await Promise.resolve()
  expect(JSON.parse(files.get(CONFIG) ?? '{}')).toEqual({ folder: 'D:\\Mgr' })
  await pane.unmount()
  // Assigned elsewhere: this session's pane says where to start the manager.
  const again = await $.ui.mount(PANE)
  expect(await again.find({ type: 'Text', text: /Manager assigned/ })).toBeDefined()
  expect(await again.find({ type: 'Text', text: 'D:\\Mgr' })).toBeDefined()
  await again.unmount()
})

test('once the person has closed it while not assigned, the pane opens by itself no more', async ($, on) => {
  // Kept from an earlier session: the person closed the unassigned pane.
  const store = new Map<string, unknown>([['unassigned-pane-closed', true]])
  const opened: string[] = []
  engine(on, new Map(), 'C:\\Proj', [], store, opened)

  await $.session.start({ cwd: 'C:\\Proj', surface: 'terminal', isInteractive: true })
  for (let turn = 0; turn < 50; turn++) await Promise.resolve()
  expect(opened).toEqual([])
  // /dispatch still opens it.
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  expect(opened).toEqual(['dispatch'])
})

test('in the manager, NEW TASK starts the request in the prompt, and the FOLDER panel\'s manager ✎ shows the choice', async ($, on) => {
  const fills: string[] = []
  const files: Files = new Map([['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })]])
  engine(on, files, 'C:\\Mgr')
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ type: 'Text', text: /Press NEW TASK/ })).toBeDefined()
  await pane.press({ key: 'new-task' })
  for (let turn = 0; turn < 50; turn++) await Promise.resolve()
  expect(fills).toEqual(['New task: '])
  // The FOLDER panel is always shown in SETTINGS (no ≡ FOLDER key); its manager ✎ shows the choice.
  expect(await pane.find({ type: 'Button', key: 'setup' })).toBeUndefined()
  expect(await pane.find({ type: 'Button', key: 'folder-manager-edit' })).toBeUndefined()
  await pane.unmount()
  await viewTo($, 's')
  const settings = await $.ui.mount(PANE)
  await settings.press({ key: 'folder-manager-edit' })
  await settings.unmount()
  const again = await $.ui.mount(PANE)
  expect(await again.find({ type: 'Text', text: /Move the manager/ })).toBeDefined()
  await again.unmount()
})

test('the git keys: pressable on a done task with work, dim on an open task, none without a repo', async ($, on) => {
  const calls: string[][] = []
  engine(on, briefFiles(), 'C:\\Mgr')
  git(on, { changes: ['hooks/register.tsx'], ahead: 2 }, calls)

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const pane = await $.ui.mount(PANE)
  expect(gitKeys(await pane.findAll({ type: 'Button' }))).toEqual(['commit-hand-off-repos', 'push-hand-off-repos'])
  // The running task's keys are drawn dim; the task with no brief has none.
  const dim = (await pane.findAll({ type: 'Text', text: /^ [✓↑] $/ })).filter(one => one.props.color === '#4a5060')
  expect(dim.length).toBe(2)
  expect((await pane.findAll({ type: 'Text', text: /^ ✓ $/ })).length).toBe(2)
  // Git is read once, read-only, for the done task's repo alone.
  expect(calls).toEqual([['git', 'status', '--porcelain=v2', '--branch', 'C:\\Users\\me\\claude-code-hand-off']])
  await pane.unmount()
})

test('the git keys light on a task that needs you (the commit and push flow ends in NEEDS_INPUT), as on a done one; running or blocked keeps them dim', async ($, on) => {
  const files = briefFiles()
  const calls: string[][] = []
  engine(on, files, 'C:\\Mgr')
  git(on, { changes: ['hooks/register.tsx'], ahead: 2 }, calls)
  const look = async (status: string): Promise<string[]> => {
    files.set('C:\\Mgr\\tasks.md', TASKS.replace('| hand-off-repos | done |', `| hand-off-repos | ${status} |`))
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const keys = gitKeys(await pane.findAll({ type: 'Button' }))
    await pane.unmount()

    return keys
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  expect(await look('needs you')).toEqual(['commit-hand-off-repos', 'push-hand-off-repos'])
  expect(await look('running')).toEqual([])
  expect(await look('blocked')).toEqual([])
  expect(await look('done')).toEqual(['commit-hand-off-repos', 'push-hand-off-repos'])
  // Git is read for the repo of a task that is done or needs you, never of one running (IUW-2011-secrets).
  expect(calls.every(one => one.at(-1) === 'C:\\Users\\me\\claude-code-hand-off')).toBe(true)
})

test('↑ is dim with nothing to push, ✓ with nothing to commit; a pressable ✓ puts "Commit <id>" in the prompt', async ($, on) => {
  const fills: string[] = []
  engine(on, briefFiles(), 'C:\\Mgr')
  git(on, { changes: ['hooks/register.tsx'], ahead: 0 })
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const pane = await $.ui.mount(PANE)
  expect(gitKeys(await pane.findAll({ type: 'Button' }))).toEqual(['commit-hand-off-repos'])
  await pane.press({ key: 'commit-hand-off-repos' })
  for (let turn = 0; turn < 200 && fills.length === 0; turn++) await Promise.resolve()
  expect(fills).toEqual(['Commit hand-off-repos'])
  await pane.unmount()
})

test('after a commit, /dispatch reads git again: ↑ turns pressable and puts "Push <id>" in the prompt; nothing left, a toast', async ($, on) => {
  const fills: string[] = []
  const toasts: string[] = []
  const repo: Repo = { changes: [], ahead: 0 }
  engine(on, briefFiles(), 'C:\\Mgr', [], new Map(), [], toasts)
  git(on, repo)
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const clean = await $.ui.mount(PANE)
  expect(gitKeys(await clean.findAll({ type: 'Button' }))).toEqual([])
  await clean.unmount()
  // The executor commits: one commit ahead.
  repo.ahead = 1
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const ahead = await $.ui.mount(PANE)
  expect(gitKeys(await ahead.findAll({ type: 'Button' }))).toEqual(['push-hand-off-repos'])
  await ahead.press({ key: 'push-hand-off-repos' })
  for (let turn = 0; turn < 200 && fills.length === 0; turn++) await Promise.resolve()
  expect(fills).toEqual(['Push hand-off-repos'])
  // Pushed elsewhere since the last read: pressed, the key reads git again and says so.
  repo.ahead = 0
  await ahead.press({ key: 'push-hand-off-repos' })
  for (let turn = 0; turn < 200 && toasts.length === 0; turn++) await Promise.resolve()
  expect(toasts).toEqual(['hand-off-repos: nothing to push: C:\\Users\\me\\claude-code-hand-off has no commits that are not on the remote'])
  expect(fills).toEqual(['Push hand-off-repos'])
  await ahead.unmount()
})

test('a branch never pushed has commits to push', async ($, on) => {
  engine(on, briefFiles(), 'C:\\Mgr')
  git(on, { changes: [], ahead: 'no upstream' })

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const pane = await $.ui.mount(PANE)
  expect(gitKeys(await pane.findAll({ type: 'Button' }))).toEqual(['push-hand-off-repos'])
  await pane.unmount()
})

test('a branch pushed without an upstream (as ↑ pushes) is compared with origin\'s branch of its name: nothing ahead, ↑ dim; commits after it, ↑ lit', async ($, on) => {
  const repo: Repo = { changes: [], ahead: 'no upstream', onOrigin: 0 }
  engine(on, briefFiles(), 'C:\\Mgr')
  git(on, repo)

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  let pane = await $.ui.mount(PANE)
  expect(gitKeys(await pane.findAll({ type: 'Button' }))).toEqual([])
  await pane.unmount()
  repo.onOrigin = 2
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  pane = await $.ui.mount(PANE)
  expect(gitKeys(await pane.findAll({ type: 'Button' }))).toEqual(['push-hand-off-repos'])
  await pane.unmount()
})

test('the manager is told to relay Commit and Push to the executor and wait for the yes', async ($, on) => {
  const files: Files = new Map([['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })]])
  engine(on, files, 'C:\\Mgr')

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('"Commit <id>" or "Push <id>"')
  expect(rules).toContain('tell the person to press ✓ (or ↑) on the task\'s card')
  expect(rules).toContain('Never relay a "yes" for a commit or a push to the executor')
})

test('✓ and ↑ with the executor\'s plan: the plan is shown in a question; on yes the mod commits or pushes exactly that, else nothing; a moved repo or a bad file is refused', async ($, on) => {
  const files = briefFiles()
  const toasts: string[] = []
  const fills: string[] = []
  const asked: { question: string; options: unknown }[] = []
  let answer = 'Commit'
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const state: Parameters<typeof planGit>[1] = { head: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555', branch: 'main', ahead: 0, changes: ['hooks/register.tsx', 'README.md'], pushed: false }
  const calls: { argv: string[]; stdin?: string }[] = []
  planGit(on, state, calls)
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string; options: unknown }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const one = input.questions?.[0]
    asked.push({ question: one?.question ?? '', options: one?.options })

    return { result: { answers: { [one?.question ?? '']: answer } } } as never
  })
  const plan = {
    repo: 'C:\\Users\\me\\claude-code-hand-off',
    branch: 'main',
    head: state.head,
    files: ['hooks/register.tsx', 'README.md'],
    hashes: pinsOf(['hooks/register.tsx', 'README.md']),
    message: 'Reports-given count\n\nCo-Authored-By: Claude <noreply@anthropic.com>',
    author: { name: 'newlife70723', email: 'newlife70723@users.noreply.github.com' },
  }
  const planPath = 'C:\\Mgr\\tasks\\hand-off-repos\\commit-plan.json'
  const press = async (key: string): Promise<void> => {
    const pane = await $.ui.mount(PANE)
    const before = toasts.length + fills.length
    await pane.press({ key })
    for (let turn = 0; turn < 400 && toasts.length + fills.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  const gitRuns = (): string[] => calls.map(one => one.argv.filter((part, at, all) => part !== '-c' && all[at - 1] !== '-c').slice(1, 2).join(''))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // No plan: as before, the request goes to the prompt.
  await press('commit-hand-off-repos')
  expect(fills).toEqual(['Commit hand-off-repos'])
  expect(asked).toHaveLength(0)

  // A plan whose HEAD moved since: refused, nothing asked, nothing run.
  files.set(planPath, JSON.stringify({ ...plan, head: '9999999999999999999999999999999999999999' }))
  await press('commit-hand-off-repos')
  expect(toasts.at(-1)).toContain('hand-off-repos: not committed: the repo moved since the plan')
  // A refusal leaves ✗ commit on the card.
  {
    const shown = await $.ui.mount(PANE)
    expect(await boxTextOf(shown, 'hand-off-repos')).toMatch(/^ ✗ commit /)
    await shown.unmount()
  }
  expect(asked).toHaveLength(0)
  // A file outside the repo, or a .env file: refused.
  files.set(planPath, JSON.stringify({ ...plan, files: ['..\\other\\x.ts', '.env.local'] }))
  await press('commit-hand-off-repos')
  expect(toasts.at(-1)).toContain('..\\other\\x.ts: outside the repo')
  expect(toasts.at(-1)).toContain('.env.local: a local-only file (.env)')
  expect(asked).toHaveLength(0)
  // No "hashes": refused, saying how to pin the files.
  files.set(planPath, JSON.stringify({ ...plan, hashes: undefined }))
  await press('commit-hand-off-repos')
  expect(toasts.at(-1)).toContain('"hashes" missing ({"<path>": "<its git hash-object sha>" or null for a deleted file}')
  // A hash that is no sha: refused.
  files.set(planPath, JSON.stringify({ ...plan, hashes: { 'README.md': 'later' } }))
  await press('commit-hand-off-repos')
  expect(toasts.at(-1)).toContain('"hashes" is not {"<path>"')
  // A changed file the plan does not pin: refused, naming it.
  files.set(planPath, JSON.stringify({ ...plan, hashes: pinsOf(['hooks/register.tsx']) }))
  await press('commit-hand-off-repos')
  expect(toasts.at(-1)).toBe('hand-off-repos: not committed: not in the plan\'s "hashes": README.md. Ask the executor for a new plan.')
  // A file edited after the plan was written (paths matched ignoring case and slashes): refused, naming it.
  state.blobs = { 'README.md': 'f'.repeat(40) }
  files.set(planPath, JSON.stringify({ ...plan, hashes: { 'hooks\\Register.tsx': blobOf('hooks/register.tsx'), 'README.md': blobOf('README.md') } }))
  await press('commit-hand-off-repos')
  expect(toasts.at(-1)).toBe('hand-off-repos: not committed: changed since the plan: README.md. Ask the executor for a new plan.')
  expect(asked).toHaveLength(0)
  expect(gitRuns()).not.toContain('add')
  delete state.blobs

  // The person says no: nothing is committed.
  files.set(planPath, JSON.stringify(plan))
  answer = 'Not now'
  await press('commit-hand-off-repos')
  expect(asked).toHaveLength(1)
  expect(asked[0]?.question).toContain('Commit in C:\\Users\\me\\claude-code-hand-off (main)?')
  expect(asked[0]?.question).toContain(' M hooks/register.tsx')
  expect(asked[0]?.question).toContain('Reports-given count')
  expect(asked[0]?.question).toContain('Author and committer: newlife70723 <newlife70723@users.noreply.github.com>')
  expect(asked[0]?.question).toContain('Contents: as planned (2 checked by git hash-object)')
  expect(toasts.at(-1)).toBe('hand-off-repos: not committed (your answer)')
  expect(gitRuns()).not.toContain('commit')

  // Yes: exactly those files, that message on stdin, that author and committer; the plan is marked done.
  answer = 'Commit'
  await press('commit-hand-off-repos')
  const commit = calls.find(one => one.argv.includes('commit'))
  expect(commit?.argv).toEqual(['git', '-c', 'user.name=newlife70723', '-c', 'user.email=newlife70723@users.noreply.github.com', 'commit', '--only', '-F', '-', '--', 'hooks/register.tsx', 'README.md'])
  expect(commit?.stdin).toBe(`${plan.message}\n`)
  expect(calls.find(one => one.argv[1] === 'add')?.argv).toEqual(['git', 'add', '--', 'hooks/register.tsx', 'README.md'])
  expect(toasts.at(-1)).toBe('hand-off-repos: committed c0ffee1')
  // The card says it for a while: ✓ commit.
  {
    const shown = await $.ui.mount(PANE)
    expect(await boxTextOf(shown, 'hand-off-repos')).toMatch(/^ ✓ commit /)
    await shown.unmount()
  }
  expect(fills.at(-1)).toBe('[hand-off-repos] committed c0ffee1 "Reports-given count" (by ✓, not pushed)')
  expect(JSON.parse(files.get(planPath) ?? '{}').done).toBe('c0ffee1234567890c0ffee1234567890c0ffee12')
  expect(gitRuns()).not.toContain('push')

  // ↑ with a push plan: remote, owner, account and commits shown; yes pushes that branch, never forced.
  files.set('C:\\Mgr\\tasks\\hand-off-repos\\push-plan.json', JSON.stringify({ repo: plan.repo, branch: 'main', remote: 'origin' }))
  answer = 'Push'
  await press('push-hand-off-repos')
  const question = asked.at(-1)?.question ?? ''
  expect(question).toContain('Push main of C:\\Users\\me\\claude-code-hand-off?')
  expect(question).toContain('Remote: origin https://github.com/newlife70723/claude-code-hand-off.git')
  expect(question).toContain('Owner: newlife70723')
  expect(question).toContain('Account (git config): newlife70723')
  expect(calls.find(one => one.argv[1] === 'push')?.argv).toEqual(['git', 'push', 'origin', 'refs/heads/main:refs/heads/main'])
  // Its upstream was origin/main already: left as it is, and the line says nothing of it.
  expect(gitRuns()).not.toContain('branch')
  expect(state.pushed).toBe(true)
  expect(fills.at(-1)).toBe('[hand-off-repos] pushed main to origin (by ↑)')
  // The card says it for a while: ✓ pushed.
  {
    const shown = await $.ui.mount(PANE)
    expect(await boxTextOf(shown, 'hand-off-repos')).toMatch(/^ ✓ pushed /)
    await shown.unmount()
  }
})

test('checks inside ✓: the brief\'s "- Checks:" commands and the plan\'s own run in the repo through the shell before the question (shown in it, all output in a log); one failing, or a command not found, or a check that changes a planned file: nothing asked, nothing committed, the reason and the first lines in the prompt; none set: the question says so', async ($, on) => {
  const files = briefFiles()
  const briefPath = 'C:\\Mgr\\tasks\\hand-off-repos\\brief.md'
  files.set(briefPath, '# hand-off-repos\n\n- Repo / worktree: C:\\Users\\me\\claude-code-hand-off (the hand-off mod)\n- Branch: main\n- Checks: npx -p typescript tsc --noEmit -p tsconfig.json ; 2: dotnet build (timeout 600)\n')
  const toasts: string[] = []
  const fills: string[] = []
  const asked: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const timeouts: Record<string, number | undefined> = {}
  const results: Record<string, { code: number; out?: string; err?: string }> = {}
  const state: Parameters<typeof planGit>[1] = {
    head: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555',
    branch: 'main',
    ahead: 0,
    changes: ['hooks/register.tsx', 'README.md'],
    pushed: false,
    check: {
      answer: (command, _cwd, timeoutMs) => {
        timeouts[command] = timeoutMs

        return results[command] ?? { code: 0, out: 'ok' }
      },
    },
  }
  const calls: { argv: string[]; stdin?: string; cwd?: string }[] = []
  planGit(on, state, calls)
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: 'Not now' } } } as never
  })
  const plan = {
    repo: 'C:\\Users\\me\\claude-code-hand-off',
    branch: 'main',
    head: state.head,
    files: ['hooks/register.tsx', 'README.md'],
    hashes: pinsOf(['hooks/register.tsx', 'README.md']),
    message: 'Checks',
    author: { name: 'newlife70723', email: 'newlife70723@users.noreply.github.com' },
    checks: ['npm test', 'npx -p typescript tsc --noEmit -p tsconfig.json'],
    checksTimeoutS: 120,
  }
  const planPath = 'C:\\Mgr\\tasks\\hand-off-repos\\commit-plan.json'
  const press = async (): Promise<void> => {
    const pane = await $.ui.mount(PANE)
    const before = toasts.length + asked.length
    await pane.press({ key: 'commit-hand-off-repos' })
    for (let turn = 0; turn < 400 && toasts.length + asked.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  const checkRuns = () => calls.filter(one => one.argv[0] !== 'git').map(one => `${one.cwd} | ${one.argv.join(' ')}`)
  const gitRuns = (): string[] => calls.filter(one => one.argv[0] === 'git').map(one => one.argv.filter((part, at, all) => part !== '-c' && all[at - 1] !== '-c')[1] ?? '')
  const logs = () => [...files.keys()].filter(path => /^C:\\Mgr\\tasks\\hand-off-repos\\checks\\\d{4}-\d{2}-\d{2}-\d{4}\.log$/.test(path))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // All pass: the brief's repo-1 check, then the plan's own (the one it repeats runs once), through sh in the repo; repo 2's is not this repo's.
  files.set(planPath, JSON.stringify(plan))
  await press()
  expect(checkRuns()).toEqual(['C:\\Users\\me\\claude-code-hand-off | sh -c npx -p typescript tsc --noEmit -p tsconfig.json', 'C:\\Users\\me\\claude-code-hand-off | sh -c npm test'])
  // The plan's checksTimeoutS for each that names none of its own.
  expect(timeouts['npm test']).toBe(120_000)
  expect(asked).toHaveLength(1)
  expect(asked[0]).toContain('Checks: passed: npx -p typescript tsc --noEmit -p tsconfig.json (0 s); npm test (0 s); output in C:\\Mgr\\tasks\\hand-off-repos\\checks\\')
  expect(logs()).toHaveLength(1)
  expect(files.get(logs()[0] ?? '')).toContain('## npm test\nrepo: C:\\Users\\me\\claude-code-hand-off\nresult: passed')
  expect(toasts).toContain('dispatch: running 2 check(s) for hand-off-repos…')

  // One fails: nothing asked, nothing committed; the reason and the first lines in the prompt, all of it in the log.
  calls.length = 0
  results['npm test'] = { code: 1, out: 'FAIL tests/a.test.ts\n  expected 1, got 2\n' }
  await press()
  expect(asked).toHaveLength(1)
  expect(gitRuns()).not.toContain('commit')
  expect(gitRuns()).not.toContain('add')
  expect(toasts.at(-1)).toMatch(/^hand-off-repos: not committed: check failed: npm test \(exit 1\); output in C:\\Mgr\\tasks\\hand-off-repos\\checks\\.+\.log$/)
  expect(fills.at(-1)).toMatch(/^\[hand-off-repos\] not committed: check failed: npm test \(exit 1\); output in .+ \(by ✓\)\nFAIL tests\/a\.test\.ts\n {2}expected 1, got 2$/)
  // The first failing check stops the rest.
  expect(checkRuns()).toEqual(['C:\\Users\\me\\claude-code-hand-off | sh -c npx -p typescript tsc --noEmit -p tsconfig.json', 'C:\\Users\\me\\claude-code-hand-off | sh -c npm test'])

  // A command not found: said, with how to fix it.
  results['npm test'] = { code: 127, err: 'sh: npm: command not found' }
  await press()
  expect(toasts.at(-1)).toContain('check failed: npm test (exit 127) (the command was not found: is it installed, and on PATH for Claude?)')
  // A failing test run whose output holds the words (a test titled "… a command not found …"): exit 1, no guess about PATH.
  results['npm test'] = { code: 1, out: '(pass) checks inside ✓: … or a command not found …\n(fail) the pane lists the tasks [20255.94ms]\n', err: 'error: test "the pane lists the tasks" timed out after 20000 ms\n' }
  await press()
  expect(toasts.at(-1)).toContain('check failed: npm test (exit 1); output in ')
  expect(toasts.at(-1)).not.toContain('the command was not found')
  delete results['npm test']

  // A check that changes a planned file (a formatter): refused, naming it.
  state.check = { ...state.check, edit: command => (command === 'npm test' ? (state.blobs = { 'README.md': 'f'.repeat(40) }) && undefined : undefined) }
  await press()
  expect(toasts.at(-1)).toContain('not committed: a check changed README.md in C:\\Users\\me\\claude-code-hand-off')
  expect(asked).toHaveLength(1)
  delete state.blobs
  state.check = { answer: state.check.answer }

  // On Windows (ComSpec set) through cmd: covered by shellOf; here none set. No checks anywhere: the question says so.
  files.set(briefPath, '# hand-off-repos\n\n- Repo / worktree: C:\\Users\\me\\claude-code-hand-off\n- Branch: main\n')
  files.set(planPath, JSON.stringify({ ...plan, checks: undefined, checksTimeoutS: undefined }))
  calls.length = 0
  await press()
  expect(checkRuns()).toEqual([])
  expect(asked.at(-1)).toContain('Checks: none set (the brief has no "- Checks:" line and the plan no "checks")')

  // A bad "checks" or timeout: the plan is refused, naming the key.
  files.set(planPath, JSON.stringify({ ...plan, checks: 'npm test', checksTimeoutS: 900 }))
  await press()
  expect(toasts.at(-1)).toContain('"checks" is not a list of command lines')
  expect(toasts.at(-1)).toContain('"checksTimeoutS" is not a whole number of seconds from 1 to 600')

  // The rules: the manager asks for the checks and writes the line; the executor may add its own to the plan; the template has the line.
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('write them on the brief\'s "- Checks:" line')
  expect(executorPrompt('C:\\Mgr')).toContain('optionally "checks": ["<command>", ...] with the checks you ran that the brief\'s "- Checks:" line lacks')
})

test('checks inside ✓ for a plan of several repos: each repo\'s own checks (by its number on the brief\'s Repo line), in repo order, before the one question; one failing in any repo: nothing asked, nothing committed anywhere; on Windows they run through cmd', async ($, on) => {
  const [front, back] = ['E:\\wt\\IUW-2012-client-ip', 'E:\\wt\\IUW-2012-backend']
  const files = briefFiles()
  files.set('C:\\Mgr\\tasks\\hand-off-repos\\brief.md', `# hand-off-repos\n\n- Repo / worktree:\n  1. ${front}\n  2. ${back}\n- Branch: main\n- Checks: 1: npx tsc --noEmit ; 2: dotnet build\n`)
  const toasts: string[] = []
  const asked: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts, [], [], { ComSpec: 'C:\\Windows\\system32\\cmd.exe' })
  const repos: Record<string, TwoRepo> = {
    [front]: { head: 'aaaa'.repeat(10), branch: 'main', changes: ['src/ip.ts'], ahead: 0 },
    [back]: { head: 'bbbb'.repeat(10), branch: 'main', changes: ['api/ip.cs'], ahead: 0 },
  }
  const calls: { argv: string[]; cwd?: string }[] = []
  const failure: { check?: CheckStandIn } = { check: { answer: command => (command === 'dotnet build' ? { code: 1, out: 'error CS1002: ; expected' } : { code: 0 }) } }
  twoRepoGit(on, repos, calls, failure)
  on('prompt.fill', () => ({ isFilled: true }))
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: 'Commit' } } } as never
  })
  files.set('C:\\Mgr\\tasks\\hand-off-repos\\commit-plan.json', JSON.stringify([front, back].map((repo, at) => ({ repo, branch: 'main', head: repos[repo]?.head, files: [at === 0 ? 'src/ip.ts' : 'api/ip.cs'], hashes: pinsOf([at === 0 ? 'src/ip.ts' : 'api/ip.cs']), message: 'IP', author: 'Pat <pat@example.com>' }))))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const press = async (): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const before = toasts.length
    await pane.press({ key: 'commit-hand-off-repos' })
    for (let turn = 0; turn < 400 && toasts.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  await press()
  expect(calls.filter(one => one.argv[0] !== 'git').map(one => `${one.cwd} | ${one.argv.join(' ')}`)).toEqual([`${front} | C:\\Windows\\system32\\cmd.exe /d /s /c npx tsc --noEmit`, `${back} | C:\\Windows\\system32\\cmd.exe /d /s /c dotnet build`])
  expect(asked).toEqual([])
  expect(calls.some(one => one.argv.includes('commit'))).toBe(false)
  expect(toasts.at(-1)).toContain(`hand-off-repos: not committed: check failed in ${back}: dotnet build (exit 1); output in`)

  // Fixed: both pass, one question names them, both committed.
  failure.check = undefined
  await press()
  expect(asked).toHaveLength(1)
  expect(asked[0]).toContain('Checks: passed: npx tsc --noEmit (0 s); dotnet build (0 s); output in')
  expect(toasts.at(-1)).toMatch(/^hand-off-repos: committed /)
})

test('.env templates (.env.example, .sample, .template, .dist) may be committed when they hold names only: a value, a commented-out value or a line that is no NAME= is refused, naming the line and the NAME, never the value; every other .env name stays refused, in a planned folder too; a template may be deleted', async ($, on) => {
  // The content rule alone.
  const names = ['# The API, from the dashboard', '', 'API_KEY=', 'export DB_URL=', 'EMPTY=""', "QUOTED=''", 'NOTE=   # set by hand', '#   commented, no value: OLD_KEY='].join('\r\n')
  expect(envTemplateProblemOf('.env.example', `\uFEFF${names}`)).toBeUndefined()
  expect(envTemplateProblemOf('.env.example', 'A=\nAPI_KEY=sk-live-123\n')).toBe('.env.example: line 2 (API_KEY) has a value; a template may hold names only')
  expect(envTemplateProblemOf('.env.example', 'PORT=3000')).toBe('.env.example: line 1 (PORT) has a value; a template may hold names only')
  expect(envTemplateProblemOf('.env.example', 'KEY=<your key>')).toBe('.env.example: line 1 (KEY) has a value; a template may hold names only')
  expect(envTemplateProblemOf('.env.example', 'A=\n# SECRET=hunter2')).toBe('.env.example: line 2 (SECRET, in a comment) has a value; a template may hold names only')
  expect(envTemplateProblemOf('.env.example', 'A=\n\nsk-live-123')).toBe('.env.example: line 3 is not NAME= (a template may hold names only)')
  // The value is never in a refusal.
  for (const text of ['API_KEY=sk-live-123', '# API_KEY=sk-live-123', 'sk-live-123']) expect(envTemplateProblemOf('.env.example', text) ?? '').not.toContain('sk-live')
  // Names: the fixed list only, case ignored, in any folder; every other .env name refused by name.
  expect(ENV_TEMPLATES).toEqual(['.env.example', '.env.sample', '.env.template', '.env.dist'])
  for (const file of ['.env.example', 'web/.env.Sample', 'api\\.ENV.TEMPLATE', '.env.dist']) expect(planFileProblemOf(file)).toBeUndefined()
  for (const file of ['.env', '.env.local', 'web/.env.production', '.env.example.local', '.env.development.local']) expect(planFileProblemOf(file)).toBe(`${file}: a local-only file (.env)`)

  // Through ✓.
  const files = briefFiles()
  const toasts: string[] = []
  const asked: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const repo = 'C:\\Users\\me\\claude-code-hand-off'
  const state: Parameters<typeof planGit>[1] = { head: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555', branch: 'main', ahead: 0, changes: ['.env.example'], pushed: false }
  const calls: { argv: string[]; stdin?: string; cwd?: string }[] = []
  planGit(on, state, calls)
  on('prompt.fill', () => ({ isFilled: true }))
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: 'Not now' } } } as never
  })
  const planPath = 'C:\\Mgr\\tasks\\hand-off-repos\\commit-plan.json'
  const planOf = (planned: string[], pins: Record<string, string | null>) => JSON.stringify({ repo, branch: 'main', head: state.head, files: planned, hashes: pins, message: 'Env', author: 'Pat <pat@example.com>' })
  const press = async (): Promise<void> => {
    const pane = await $.ui.mount(PANE)
    const before = toasts.length + asked.length
    await pane.press({ key: 'commit-hand-off-repos' })
    for (let turn = 0; turn < 400 && toasts.length + asked.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // Names only: asked.
  files.set(`${repo}\\.env.example`, 'API_KEY=\nexport DB_URL=\n')
  files.set(planPath, planOf(['.env.example'], pinsOf(['.env.example'])))
  await press()
  expect(asked).toHaveLength(1)
  expect(asked[0]).toContain(' M .env.example')

  // A value: refused, naming line and NAME, not the value; nothing asked.
  files.set(`${repo}\\.env.example`, 'API_KEY=\nDB_URL=postgres://pat:hunter2@db\n')
  await press()
  expect(asked).toHaveLength(1)
  expect(toasts.at(-1)).toBe('hand-off-repos: not committed: .env.example: line 2 (DB_URL) has a value; a template may hold names only')
  expect(toasts.at(-1)).not.toContain('hunter2')

  // A folder named in the plan that holds a .env.local: refused by name (the folder's files are checked too).
  state.changes = ['config/.env.local', 'config/app.json']
  files.set(planPath, planOf(['config'], pinsOf(['config/.env.local', 'config/app.json'])))
  await press()
  expect(toasts.at(-1)).toBe('hand-off-repos: not committed: config/.env.local: a local-only file (.env)')
  expect(asked).toHaveLength(1)

  // A template deleted: no content to check, asked.
  state.changes = []
  state.removed = ['.env.sample']
  files.set(planPath, planOf(['.env.sample'], { '.env.sample': null }))
  await press()
  expect(asked).toHaveLength(2)
  expect(asked[1]).toContain(' D .env.sample')
  expect(calls.some(one => one.argv.includes('commit'))).toBe(false)
})

test('a plan may name any repo on the brief\'s Repo line: the waiting plan lights ✓ though the first repo is clean, and git runs in the named repo; a repo not on the line is refused', async ($, on) => {
  const files = briefFiles()
  files.set('C:\\Mgr\\tasks\\hand-off-repos\\brief.md', '# hand-off-repos\n\n- Repo / worktree: C:\\Users\\me\\claude-code-hand-off, E:\\claude-tools\\claude-code-app-look\n- Branch: main\n')
  const toasts: string[] = []
  const asked: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const state = { head: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555', branch: 'main', ahead: 0, changes: ['hooks/register.tsx'], pushed: false }
  const calls: { argv: string[]; stdin?: string; cwd?: string }[] = []
  planGit(on, state, calls, 'C:\\Users\\me\\claude-code-hand-off')
  on('prompt.fill', () => ({ isFilled: true }))
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: 'Commit' } } } as never
  })
  const plan = {
    repo: 'e:/claude-tools/claude-code-app-look/',
    branch: 'main',
    head: state.head,
    files: ['hooks/register.tsx'],
    hashes: pinsOf(['hooks/register.tsx']),
    message: "Tag lines in the theme's blue",
    author: { name: 'newlife70723', email: 'newlife70723@users.noreply.github.com' },
  }
  const planPath = 'C:\\Mgr\\tasks\\hand-off-repos\\commit-plan.json'
  const press = async (): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const before = toasts.length
    await pane.press({ key: 'commit-hand-off-repos' })
    for (let turn = 0; turn < 400 && toasts.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // No plan, first repo clean: every repo of the line is read, and the second has changes, so ✓ lights.
  let pane = await $.ui.mount(PANE)
  expect(gitKeys(await pane.findAll({ type: 'Button' }))).toEqual(['commit-hand-off-repos'])
  await pane.unmount()

  // A plan naming a repo that is not on the line: the key lights, the press refuses, nothing asked.
  files.set(planPath, JSON.stringify({ ...plan, repo: 'E:\\other\\repo' }))
  await press()
  expect(toasts.at(-1)).toBe('hand-off-repos: not committed: the plan names E:\\other\\repo, which is not on the brief\'s Repo line (C:\\Users\\me\\claude-code-hand-off, E:\\claude-tools\\claude-code-app-look), nor a worktree under one of its repos\' .claude/worktrees folder')
  expect(asked).toHaveLength(0)

  // The second repo of the line (written with other case and slashes): asked, and git runs there.
  files.set(planPath, JSON.stringify(plan))
  await press()
  expect(asked[0]).toContain('Commit in E:\\claude-tools\\claude-code-app-look (main)?')
  const commit = calls.find(one => one.argv.includes('commit'))
  expect(commit?.cwd).toBe('E:\\claude-tools\\claude-code-app-look')
  expect(calls.find(one => one.argv[1] === 'add')?.cwd).toBe('E:\\claude-tools\\claude-code-app-look')
  expect(toasts.at(-1)).toBe('hand-off-repos: committed c0ffee1')
  // The plan is done: the keys follow git in every repo of the line again: nothing left to commit (✓ dim), the new commit to push (↑ lit).
  pane = await $.ui.mount(PANE)
  expect(gitKeys(await pane.findAll({ type: 'Button' }))).toEqual(['push-hand-off-repos'])
  await pane.unmount()
})

test('✓ with a path that is not ASCII (docs/設計.md): git status is read with -z, so the path matches the plan as written (not git\'s octal escapes) and the question shows it; a rename gives its new path', async ($, on) => {
  const files = briefFiles()
  const toasts: string[] = []
  const asked: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const changed = ['docs/設計.md', 'README.md']
  const state: Parameters<typeof planGit>[1] = { head: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555', branch: 'main', ahead: 0, changes: changed, pushed: false }
  const calls: { argv: string[]; stdin?: string }[] = []
  planGit(on, state, calls)
  on('prompt.fill', () => ({ isFilled: true }))
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    asked.push(input.questions?.[0]?.question ?? '')

    return { result: { answers: { [input.questions?.[0]?.question ?? '']: 'Not now' } } } as never
  })
  files.set('C:\\Mgr\\tasks\\hand-off-repos\\commit-plan.json', JSON.stringify({
    repo: 'C:\\Users\\me\\claude-code-hand-off', branch: 'main', head: state.head, files: changed, hashes: pinsOf(changed),
    message: 'Design notes\n\nCo-Authored-By: Claude <noreply@anthropic.com>', author: { name: 'newlife70723', email: 'newlife70723@users.noreply.github.com' },
  }))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'commit-hand-off-repos' })
  for (let turn = 0; turn < 400 && asked.length + toasts.length === 0; turn++) await Promise.resolve()
  await settled()
  await pane.unmount()
  // Asked (the answer "Not now" leaves it uncommitted), never refused for its paths.
  expect(toasts).toEqual(['hand-off-repos: not committed (your answer)'])
  expect(asked).toHaveLength(1)
  expect(asked[0]).toContain(' M docs/設計.md')
  expect(calls.some(one => one.argv.includes('status') && one.argv.includes('-z'))).toBe(true)

  // The parser alone: entries as written, a rename's new path (its old one skipped), deletions kept.
  expect(statusEntriesOf(' M docs/設計.md\0R  new name.md\0old name.md\0D  gone.txt\0?? "odd".md\0')).toEqual([
    { xy: ' M', path: 'docs/設計.md' },
    { xy: 'R ', path: 'new name.md' },
    { xy: 'D ', path: 'gone.txt' },
    { xy: '??', path: '"odd".md' },
  ])
  expect(statusEntriesOf('')).toEqual([])
})

test('a commit plan with deletions: one removed by git rm (HEAD only) is left out of git add and committed by commit --only, one removed on disk is added; a path nowhere is refused unasked', async ($, on) => {
  const files = briefFiles()
  const toasts: string[] = []
  const asked: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const state = { head: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555', branch: 'main', ahead: 0, changes: ['src/app.ts'], pushed: false, staged: ['docker/work.key'], removed: ['docker/old.pem'] }
  const calls: { argv: string[]; stdin?: string; cwd?: string }[] = []
  planGit(on, state, calls)
  on('prompt.fill', () => ({ isFilled: true }))
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: 'Commit' } } } as never
  })
  const plan = {
    repo: 'C:\\Users\\me\\claude-code-hand-off',
    branch: 'main',
    head: state.head,
    files: ['src/app.ts', 'docker/work.key', 'docker/old.pem'],
    hashes: pinsOf(['src/app.ts'], ['docker/work.key', 'docker/old.pem']),
    message: 'Take the keys out of the repo',
    author: { name: 'work-account', email: 'work@example.com' },
  }
  const planPath = 'C:\\Mgr\\tasks\\hand-off-repos\\commit-plan.json'
  const press = async (): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const before = toasts.length
    await pane.press({ key: 'commit-hand-off-repos' })
    for (let turn = 0; turn < 400 && toasts.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // A path in neither HEAD, the index nor the working tree: refused, nothing asked, nothing added.
  files.set(planPath, JSON.stringify({ ...plan, files: [...plan.files, 'docker/nope.key'] }))
  await press()
  expect(toasts.at(-1)).toBe('hand-off-repos: not committed: not in HEAD, the index or the working tree: docker/nope.key')
  expect(asked).toHaveLength(0)
  expect(calls.some(one => one.argv[1] === 'add')).toBe(false)

  // A file pinned with content but deleted since (and the other way round, below in pinsOf): changed since the plan.
  files.set(planPath, JSON.stringify({ ...plan, hashes: { ...plan.hashes, 'docker/old.pem': blobOf('docker/old.pem') } }))
  await press()
  expect(toasts.at(-1)).toBe('hand-off-repos: not committed: changed since the plan: docker/old.pem. Ask the executor for a new plan.')
  expect(asked).toHaveLength(0)

  // Both deletions shown and committed: git add skips the one git rm staged, commit --only names all three.
  files.set(planPath, JSON.stringify(plan))
  await press()
  expect(asked[0]).toContain('D  docker/work.key')
  expect(asked[0]).toContain(' D docker/old.pem')
  expect(calls.find(one => one.argv[1] === 'add')?.argv).toEqual(['git', 'add', '--', 'src/app.ts', 'docker/old.pem'])
  expect(calls.find(one => one.argv.includes('commit'))?.argv.slice(-4)).toEqual(['--', 'src/app.ts', 'docker/work.key', 'docker/old.pem'])
  expect(toasts.at(-1)).toBe('hand-off-repos: committed c0ffee1')

  // Only staged deletions: no git add at all.
  calls.length = 0
  state.staged = ['docker/work.key']
  files.set(planPath, JSON.stringify({ ...plan, head: state.head, files: ['docker/work.key'], hashes: pinsOf([], ['docker/work.key']) }))
  await press()
  expect(calls.some(one => one.argv[1] === 'add')).toBe(false)
  expect(calls.find(one => one.argv.includes('commit'))?.argv.slice(-2)).toEqual(['--', 'docker/work.key'])
  expect(toasts.at(-1)).toBe('hand-off-repos: committed c0ffee1')
})

test('a malformed plan lights the key and its press says what is wrong, naming the key; "Name <email>", a short head that starts HEAD and an equal committer are taken, other keys said in the question', async ($, on) => {
  const files = briefFiles()
  const toasts: string[] = []
  const fills: string[] = []
  const asked: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const state = { head: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555', branch: 'main', ahead: 0, changes: ['src/app.ts'], pushed: false }
  const calls: { argv: string[]; stdin?: string; cwd?: string }[] = []
  planGit(on, state, calls)
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: 'Commit' } } } as never
  })
  const planPath = 'C:\\Mgr\\tasks\\hand-off-repos\\commit-plan.json'
  const base = { repo: 'C:\\Users\\me\\claude-code-hand-off', branch: 'main', files: ['src/app.ts'], hashes: pinsOf(['src/app.ts']), message: 'Fix it' }
  const press = async (key = 'commit-hand-off-repos'): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const before = toasts.length
    await pane.press({ key })
    for (let turn = 0; turn < 400 && toasts.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // Not JSON: said, nothing filled, nothing asked.
  files.set(planPath, '{ "repo": ')
  await press()
  expect(toasts.at(-1)).toContain('hand-off-repos: not committed: commit-plan.json is wrong: not valid JSON')
  // A bad author, a head that is no sha, a committer other than the author, files missing: each named.
  files.set(planPath, JSON.stringify({ repo: base.repo, branch: 'main', message: 'Fix it', head: 'HEAD', author: 'just a name', committer: 'no email here' }))
  await press()
  const said = toasts.at(-1) ?? ''
  expect(said).toContain('"head" is not a commit sha (7 to 40 hex digits), nor null for a repo with no commit yet: "HEAD"')
  expect(said).toContain('"files" missing')
  expect(said).toContain('"author" is neither {"name": "...", "email": "..."} nor "Name <email>"')
  expect(said).toContain('"committer" is neither')
  expect(said).toContain('Ask the executor for a new plan.')
  expect(fills).toEqual([])
  expect(asked).toHaveLength(0)
  // A short head that does not start HEAD: the repo moved.
  files.set(planPath, JSON.stringify({ ...base, head: 'bbbb1111b', author: 'newlife70723 <n@users.noreply.github.com>' }))
  await press()
  expect(toasts.at(-1)).toContain('not committed: the repo moved since the plan')
  // A committer other than the author: refused.
  files.set(planPath, JSON.stringify({ ...base, head: state.head, author: 'newlife70723 <n@users.noreply.github.com>', committer: { name: 'work-account', email: 'w@example.com' } }))
  await press()
  expect(toasts.at(-1)).toContain('"committer" differs from "author" (the mod commits with the author as committer too)')
  expect(asked).toHaveLength(0)

  // As IUW-2011 wrote it: author "Name <email>", a 9-digit head, an equal committer, and a push key: taken, the push key said.
  files.set(planPath, JSON.stringify({ ...base, head: 'AAAA1111B', author: 'newlife70723 <n@users.noreply.github.com>', committer: 'newlife70723 <N@users.noreply.github.com>', push: false }))
  await press()
  expect(asked[0]).toContain('Author and committer: newlife70723 <n@users.noreply.github.com>')
  expect(asked[0]).toContain('Not used from the plan: push (the mod commits only; a push needs its own plan and ↑)')
  expect(calls.find(one => one.argv.includes('commit'))?.argv.slice(0, 5)).toEqual(['git', '-c', 'user.name=newlife70723', '-c', 'user.email=n@users.noreply.github.com'])
  expect(toasts.at(-1)).toBe('hand-off-repos: committed c0ffee1')

  // A push plan with no branch: said, naming the key.
  files.set('C:\\Mgr\\tasks\\hand-off-repos\\push-plan.json', JSON.stringify({ repo: base.repo, remote: 'origin' }))
  await press('push-hand-off-repos')
  expect(toasts.at(-1)).toBe('hand-off-repos: not pushed: push-plan.json is wrong: "branch" missing. Ask the executor for a new plan.')
  expect(state.pushed).toBe(false)
})

test('the executor\'s permission mode comes from executor-settings.json (defaultMode), auto without one; bypassPermissions is never passed on', async ($, on) => {
  const files = sessionFiles()
  const { runs } = sessionEngine(on, 'C:\\Mgr', files)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const modeOf = (): string | undefined => {
    const argv = runs.filter(run => run.argv.includes('--bg')).at(-1)?.argv ?? []

    return argv[argv.indexOf('--permission-mode') + 1]
  }
  await $.tool.call({ tool: 'mcp__dispatch__start_executor', task: 'CA-graphmail', message: '[#5] go' } as never)
  expect(modeOf()).toBe('auto')
  const settingsPath = 'C:\\Mgr\\.dispatch\\executor-settings.json'
  for (const [mode, expected] of [['acceptEdits', 'acceptEdits'], ['bypassPermissions', 'auto'], ['default', 'default']] as const) {
    const settings = JSON.parse(files.get(settingsPath) ?? '{}') as { permissions: Record<string, unknown> }
    settings.permissions.defaultMode = mode
    files.set(settingsPath, JSON.stringify(settings))
    await $.tool.call({ tool: 'mcp__dispatch__stop_executor', task: 'CA-graphmail' } as never)
    await $.tool.call({ tool: 'mcp__dispatch__start_executor', task: 'CA-graphmail', message: '[#6] go' } as never)
    expect(modeOf()).toBe(expected)
  }
  expect((JSON.parse(files.get(settingsPath) ?? '{}') as { permissions: Record<string, unknown> }).permissions.defaultMode).toBe('default')
})

test("a live executor's context fill shows on its task's card; a finished one, or one not seen, shows none", async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
  ])
  const agents = [
    { id: 'a1', name: 'CA-graphmail', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'running' as const, description: 'CA-graphmail' },
    { id: 'a2', name: 'IUW-2011-secrets', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'completed' as const, description: 'IUW' },
    { id: 'a3', name: 'hand-off-repos', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'running' as const, description: 'hand-off' },
  ]
  engine(on, files, 'C:\\Mgr')
  on('agent.list', () => ({ value: agents }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000 }, rateLimits: [] } }))
  // The engine beneath: a model response with its usage.
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: { input_tokens: 10_000, cache_read_input_tokens: 75_000, cache_creation_input_tokens: 5_000, output_tokens: 500, model: e.model } }
  })

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  // a1 and a2 answered once each; a3 not yet; the main loop's own step counts for no card.
  for (const agentId of ['a1', 'a2', undefined]) {
    const step = $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1, ...(agentId === undefined ? {} : { agentId }) })
    for await (const _ of step) {
      // no chunks
    }
  }
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const pane = await $.ui.mount(PANE)
  // 90,000 of 200,000 tokens.
  const shown = await pane.findAll({ type: 'Text', text: /^\d+%$/ })
  expect(shown.map(one => one.text)).toEqual(['45%'])
  await pane.unmount()
})

test('an executor that reports keeps its last fill in ctx.json; the card shows it dim, then live again when it answers, and after a restart', async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
  ])
  const agents = [{ id: 'a1', name: 'CA-graphmail', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'running' as 'running' | 'idle' | 'completed', description: 'CA-graphmail' }]
  let tokens = 90_000
  engine(on, files, 'C:\\Mgr')
  on('agent.list', () => ({ value: agents }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000 }, rateLimits: [] } }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: { input_tokens: tokens, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 10, model: e.model } }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const step = async (): Promise<void> => {
    for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1, agentId: 'a1' })) {
      // no chunks
    }
  }
  const ctxShown = async () => {
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const shown = (await pane.findAll({ type: 'Text', text: /^\d+%$/ })).map(one => ({ text: one.text, color: one.props.color }))
    await pane.unmount()

    return shown
  }

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await step()
  // Live: grey.
  expect(await ctxShown()).toEqual([{ text: '45%', color: '#8b93a5' }])
  // It reports (NEEDS_INPUT) and waits: the fill is kept beside its progress.md, and shown dim.
  await $.turn.complete({ answer: 'STATUS: NEEDS_INPUT', durationMs: 1, isAborted: false, turnId: 't', agentId: 'a1', reason: 'answer' })
  agents[0]!.status = 'idle'
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\ctx.json') ?? '{}').ctx).toBe(45)
  expect(await ctxShown()).toEqual([{ text: '45%', color: KEPT }])
  // Resumed, it answers again: live once more.
  tokens = 120_000
  agents[0]!.status = 'running'
  await step()
  expect(await ctxShown()).toEqual([{ text: '60%', color: '#8b93a5' }])
  // Its run ends: the new number is kept, the executor is done.
  await $.turn.complete({ answer: 'STATUS: DONE', durationMs: 1, isAborted: false, turnId: 't', agentId: 'a1', reason: 'answer' })
  agents[0]!.status = 'completed'
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\ctx.json') ?? '{}').ctx).toBe(60)
  expect(await ctxShown()).toEqual([{ text: '60%', color: KEPT }])
  // Only that file was written in the task folders.
  expect([...files.keys()].filter(path => path.startsWith('C:\\Mgr\\tasks\\') && !path.includes('_template'))).toEqual(['C:\\Mgr\\tasks\\CA-graphmail\\ctx.json'])
})

test('after a restart, with no executor, the card shows the fill kept in ctx.json, dim', async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\hand-off-repos\\ctx.json', JSON.stringify({ ctx: 37, at: '2026-12-04T10:00:00.000Z' })],
    ['C:\\Mgr\\tasks\\CA-graphmail\\ctx.json', 'not json'],
  ])
  engine(on, files, 'C:\\Mgr')
  on('agent.list', () => ({ value: [] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000 }, rateLimits: [] } }))

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const pane = await $.ui.mount(PANE)
  const shown = await pane.findAll({ type: 'Text', text: /^\d+%$/ })
  expect(shown.map(one => [one.text, one.props.color])).toEqual([['37%', KEPT]])
  await pane.unmount()
})

test('executors run on opus by default; /dispatch model shows it, changes it, keeps it, and the rules name it', async ($, on) => {
  const files: Files = new Map([['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })]])
  const store = new Map<string, unknown>()
  const models: (string | undefined)[] = []
  engine(on, files, 'C:\\Mgr', [], store, [], [], models)
  const rules = () => files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  const run = async (args: string) => JSON.stringify(await $.command.run({ command: 'dispatch', args, ...RUN }))

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  // Nothing kept yet: opus, registered and named in the rules' step 4.
  expect(models).toEqual(['opus'])
  expect(rules()).toContain('name "<id>" where the Agent tool takes one, in the background. Its prompt is the task folder\'s full path plus anything the person just said. Pass model "opus" (the dispatch model setting). So for every executor you start.')
  expect(await run('model')).toContain('Executors run on opus. /dispatch model opus|sonnet|haiku|fable|inherit changes it (default opus).')

  // A name it does not know changes nothing.
  expect(await run('model gpt')).toContain('dispatch: no model \\"gpt\\".')
  expect(store.has('model')).toBe(false)
  expect(models).toEqual(['opus'])

  // sonnet: kept, registered again, the rules rewritten, and the manager told at once.
  const changed = (await $.command.run({ command: 'dispatch', args: 'model Sonnet', ...RUN })) as { text?: string; context?: readonly string[] }
  expect(store.get('model')).toBe('sonnet')
  expect(models).toEqual(['opus', 'sonnet'])
  expect(rules()).toContain('Pass model "sonnet" (the dispatch model setting).')
  expect(changed.text).toBe('Executors run on sonnet from now on: the ones started after this. Running executors keep the model they started on.')
  expect(changed.context).toEqual(['The dispatch model setting is now sonnet. When you start an executor: Pass model "sonnet" (the dispatch model setting).'])
  expect(await run('model')).toContain('Executors run on sonnet.')

  // inherit: registered as inherit, and the rules say to leave the model out.
  await run('model inherit')
  expect(models.at(-1)).toBe('inherit')
  expect(rules()).toContain('Leave its model out (the dispatch model setting is inherit).')
  expect(rules()).not.toContain('Pass model')

  // The next start reads the kept choice.
  store.set('model', 'haiku')
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  expect(models.at(-1)).toBe('haiku')
  expect(rules()).toContain('Pass model "haiku" (the dispatch model setting).')

  // A kept value that is no model falls back to opus.
  store.set('model', 'gpt')
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  expect(models.at(-1)).toBe('opus')
})

test("an executor's fill is measured against its own model's window, not the session's", async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
  ])
  const agents = [
    { id: 'a1', name: 'CA-graphmail', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'running' as const, description: 'CA-graphmail' },
    { id: 'a2', name: 'IUW-2011-secrets', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'running' as const, description: 'IUW' },
    { id: 'a3', name: 'hand-off-repos', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'running' as const, description: 'hand-off' },
  ]
  // The session (the main loop) runs on a 200,000 model.
  const modelOf: Record<string, string> = { main: 'claude-sonnet-4-5', a1: 'claude-opus-5-5', a2: 'claude-sonnet-4-5', a3: 'some-new-model' }
  engine(on, files, 'C:\\Mgr')
  on('agent.list', () => ({ value: agents }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000 }, rateLimits: [] } }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: { input_tokens: 90_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 10, model: e.model } }
  })

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  for (const agentId of ['main', 'a1', 'a2', 'a3']) {
    const step = $.turn.step({ turnId: 't', index: 0, model: modelOf[agentId] ?? '', messageCount: 1, ...(agentId === 'main' ? {} : { agentId }) })
    for await (const _ of step) {
      // no chunks
    }
  }
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const pane = await $.ui.mount(PANE)
  const shown = (await pane.findAll({ type: 'Text', text: /^\d+%$/ })).map(one => one.text)
  // Sorted as the pane sorts (needs you, running, done): a1 on opus 5.5 has a million (9%); a2 shares the session's model (45%); a3's model is unknown: the session's (45%).
  expect(shown).toEqual(['9%', '45%', '45%'])
  await pane.unmount()
})

test("the manager records each executor's agent id in the brief and resumes by it before starting a new one", async ($, on) => {
  const files: Files = new Map([['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })]])
  engine(on, files, 'C:\\Mgr')

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('"- Executor: <agentId>" under the Branch line')
  expect(rules).toContain('"- Executor: <new id> (earlier: <old ids>)"')
  expect(rules).toContain('first resume it: SendMessage to the agent id')
  expect(rules).toContain('Only where that fails')
  // A template laid out by the mod has the line, under Branch.
  await $.command.run({ command: 'dispatch', args: 'setup C:\\Mgr', ...RUN })
  const brief = files.get('C:\\Mgr\\tasks\\_template\\brief.md') ?? ''
  expect(brief).toMatch(/- Branch: <name>\n- Executor: /)
})

test('an executor started with no name is found by its agent id (the Agent result, else the brief): live ctx, ctx.json at its report, the auto hand-off note', async ($, on) => {
  const files = handoffFiles()
  const places = 'C:\\Home\\.claude\\hand-off-places.json'
  files.set(places, JSON.stringify({ 'e:\\wt\\ca-be': { folder: 'E:\\wt\\CA-be\\hand-off', exchanges: 10, commits: 5, auto: 50 } }))
  const store = new Map<string, unknown>([['handoff', 'on']])
  let tokens = 90_000
  engine(on, files, 'C:\\Mgr', [], store)
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' as const }] }))
  // No names: u1 was started by an Agent call this session saw; adba238dda4236fd6 is the one on CA-graphmail's brief.
  const agents = [
    { id: 'u1', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'running' as 'running' | 'idle', description: 'IUW' },
    { id: 'adba238dda4236fd6', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'running' as 'running' | 'idle', description: 'CA' },
    { id: 'u9', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'running' as 'running' | 'idle', description: 'unknown' },
  ]
  on('agent.list', () => ({ value: agents }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000 }, rateLimits: [] } }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('state.set', () => ({ value: { isSet: true as const, version: 1 } }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use' as const, usage: { input_tokens: tokens, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 10, model: e.model } }
  })
  on('tool.call', (_, e) => ({ result: e.tool === 'Agent' ? { status: 'async_launched', agentId: 'u1' } : {} }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const step = async (agentId: string): Promise<void> => {
    for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1, agentId })) {
      // no chunks
    }
  }
  const ctxShown = async () => {
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const shown = (await pane.findAll({ type: 'Text', text: /^\d+%$/ })).map(one => one.text)
    await pane.unmount()

    return shown
  }

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  // The manager starts IUW-2011-secrets' executor with no name: the task comes from the prompt's folder, the id from the result.
  await $.tool.call({ tool: 'Agent', subagent_type: 'dispatch:executor', description: 'IUW', prompt: '[#1] C:\\Mgr\\tasks\\IUW-2011-secrets' } as never)
  await settled()
  for (const id of ['u1', 'adba238dda4236fd6', 'u9']) await step(id)
  // Live numbers on both cards (IUW-2011-secrets, then CA-graphmail); the unknown agent counts for no task.
  expect(await ctxShown()).toEqual(['45%', '45%'])
  // The auto hand-off note reaches CA-graphmail's executor (its repo has auto 50%) over the fill.
  tokens = 110_000
  await step('adba238dda4236fd6')
  const done = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'adba238dda4236fd6' } as never)
  expect((done.context ?? []).join('\n')).toContain('[dispatch] Your context is 55% full')
  // Each reports: its fill is kept in its own task's ctx.json.
  await $.turn.complete({ answer: 'STATUS: DONE #1', durationMs: 1, isAborted: false, turnId: 't', agentId: 'u1', reason: 'answer' })
  await $.turn.complete({ answer: 'STATUS: NEEDS_INPUT', durationMs: 1, isAborted: false, turnId: 't', agentId: 'adba238dda4236fd6', reason: 'answer' })
  await $.turn.complete({ answer: 'STATUS: DONE', durationMs: 1, isAborted: false, turnId: 't', agentId: 'u9', reason: 'answer' })
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\IUW-2011-secrets\\ctx.json') ?? '{}').ctx).toBe(45)
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\ctx.json') ?? '{}').ctx).toBe(55)
  expect([...files.keys()].filter(path => path.endsWith('ctx.json')).length).toBe(2)
  // The rule tells the manager to name an executor only where the Agent tool takes a name.
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md') ?? '').toContain('name "<id>" where the Agent tool takes one')
})

test("in the manager, a task's name puts \"[<id>] \" in front of the prompt, keeping the draft; the chevron alone opens the card", async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\CA-graphmail\\progress.md', PROGRESS],
  ])
  const fills: string[] = []
  let draft = ''
  engine(on, files, 'C:\\Mgr')
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('prompt.fill', (_, e) => {
    fills.push(e.text)
    draft = e.text

    return { isFilled: true }
  })

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const pane = await $.ui.mount(PANE)
  // Each card has two keys on its title line: the name (with its light), then the chevron.
  const keys = (await pane.findAll({ type: 'Button' })).map(one => one.key ?? '').filter(key => /^(name|task)-/.test(key))
  expect(keys).toEqual(['name-CA-graphmail', 'task-CA-graphmail', 'name-IUW-2011-secrets', 'task-IUW-2011-secrets', 'name-hand-off-repos', 'task-hand-off-repos'])
  // An empty prompt: the prefix alone.
  await pane.press({ key: 'name-CA-graphmail' })
  await settled()
  expect(fills).toEqual(['[CA-graphmail] '])
  // A draft for another task: its prefix is replaced, the words kept.
  draft = '[IUW-2011-secrets] rotate it today'
  await pane.press({ key: 'name-hand-off-repos' })
  await settled()
  expect(fills[1]).toBe('[hand-off-repos] rotate it today')
  // A draft with no prefix: the prefix goes in front.
  draft = 'what is left?'
  await pane.press({ key: 'name-CA-graphmail' })
  await settled()
  expect(fills[2]).toBe('[CA-graphmail] what is left?')
  await pane.unmount()
  // The name did not open the card.
  const still = await $.ui.mount(PANE)
  expect(await still.find({ type: 'Text', text: /^ ▴ $/ })).toBeUndefined()
  await still.unmount()
  // The rules: a "[<id>]" message goes to that task's executor.
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('A message that starts with "[<id>]"')
  expect(rules).toContain('is for that task. Admin work (see Admin work and task work) you answer yourself')
  expect(rules).toContain('Task work: send the rest to its executor with SendMessage')
})

test('the manager does admin work itself and leaves task work, commit, push and hand-off to the executors', async ($, on) => {
  const files: Files = new Map([['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })]])
  engine(on, files, 'C:\\Mgr')
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('- Does not do task work itself, and does admin work itself (see Admin work and task work).')
  expect(rules).not.toContain('Small lookups to answer the person (a task\'s files, git status, git log) are fine.')
  expect(rules).toContain('## Admin work and task work')
  expect(rules).toContain("- Task work needs the task's repo or the task's context")
  expect(rules).toContain('The manager does admin work itself, without waking an executor.')
  expect(rules).toContain("never to a task's executor")
  expect(rules).toContain("write what came of it into that task's progress.md")
  expect(rules).toContain("still need the person's yes first")
  expect(rules).toContain("- Commit, push and hand-off are always the executor's (see below).")
  expect(rules).toContain('- Unsure which it is: ask the person.')
  // The section comes before the steps that use it, and the old "executors do the work" is narrowed.
  expect(rules.indexOf('## Admin work and task work')).toBeLessThan(rules.indexOf('## A message for a task'))
  expect(rules).toContain('executors do the task work.')
})

test('the manager gives each task a fixed edge colour and its status light in $.state; another session gives nothing', async ($, on) => {
  const files = handoffFiles()
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\brief.md', '# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n- Executor: a3new (earlier: a2old, a1first). After a restart, resume it.\n')
  engine(on, files, 'C:\\Mgr')
  on('agent.list', () => ({ value: [{ id: 'b1', name: 'IUW-2011-secrets', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'running' as const, description: 'IUW' }] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  const writes = stateWrites(on)

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  expect(writes.length).toBe(1)
  const kept = writes.at(-1)
  expect(kept?.tasks['ca-graphmail']).toEqual({ id: 'CA-graphmail', colour: kept?.tasks['ca-graphmail']?.colour, light: '#e0af4f', status: 'needs you' })
  expect(kept?.tasks['iuw-2011-secrets']?.light).toBe('#4ec98a')
  expect(kept?.tasks['hand-off-repos']?.status).toBe('done')
  // The edge colour comes from the id alone: the same on every read, a status change or not.
  expect(kept?.tasks['ca-graphmail']?.colour).toMatch(/^#[0-9a-f]{6}$/)
  // Every executor id the briefs name, and a live executor by its name; the words around them are not ids.
  expect(kept?.agents).toEqual({ a3new: 'ca-graphmail', a2old: 'ca-graphmail', a1first: 'ca-graphmail', a999: 'hand-off-repos', b1: 'iuw-2011-secrets' })
  // The rules ask for one tag line per task part.
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('every part about a task starts with its own tag line, "── [<id>] #<n> ──"')

  // A status change repaints the light, not the edge.
  const before = kept?.tasks['ca-graphmail']?.colour
  files.set('C:\\Mgr\\tasks.md', (files.get('C:\\Mgr\\tasks.md') ?? '').replace('| CA-graphmail | needs you |', '| CA-graphmail | blocked |'))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const after = writes.at(-1)?.tasks['ca-graphmail']
  // blocked only waits for someone else: grey-blue, its word still "blocked" for app-look.
  expect(after?.light).toBe('#6f8db5')
  expect(after?.status).toBe('blocked')
  expect(after?.colour).toBe(before)
  // Nothing changed: nothing written again.
  const count = writes.length
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(writes.length).toBe(count)
})

test('after a /clear the marks are written again: the new session\'s store holds none, and the next look compares with the store, not with a copy in memory (else every tag line stays plain text, not clickable)', async ($, on) => {
  engine(on, handoffFiles(), 'C:\\Mgr')
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  const held: { value?: TaskMarks } = {}
  const writes = stateWrites(on, held)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  expect(writes.length).toBe(1)
  const kept = writes[0]

  // /clear: no session.start, the store is empty; nothing about the tasks changed.
  held.value = undefined
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(writes.length).toBe(2)
  expect(writes[1]).toEqual(kept)
  expect(held.value).toEqual(kept)
  // Stored again: the next look writes nothing.
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(writes.length).toBe(2)
})

test('a session outside the manager folder keeps no marks', async ($, on) => {
  engine(on, handoffFiles(), 'C:\\elsewhere')
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  const writes = stateWrites(on)
  await $.session.start({ cwd: 'C:\\elsewhere', surface: 'terminal', isInteractive: true })
  await settled()
  expect(writes).toEqual([])
})

test('reference numbers: the person\'s message gets the next number and the numbers for this turn\'s dispatches; the manager writes them, the mod never changes a call; reports get no line beside them but a "from" line in refs.md; refs.md keeps a line each', async ($, on) => {
  const store = new Map<string, unknown>()
  const files = handoffFiles()
  const { prompts, calls } = refEngine(on, 'C:\\Mgr', store, files)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const notesOf = async (input: Record<string, unknown>): Promise<string> => ((await $.tool.call(input as never)).context ?? []).join('\n')

  // The person's message: #1, beside it for the model; the text itself unchanged; dispatches in this turn start at #2.
  await $.prompt.submit({ text: 'How is   CA-graphmail\ndoing these days, is it finished yet?', origin: { kind: 'composer' }, wait: false } as never)
  expect(prompts.at(-1)?.text).toBe('How is   CA-graphmail\ndoing these days, is it finished yet?')
  expect(prompts.at(-1)?.context.join('\n')).toContain('Reference number of this exchange: #1')
  expect(prompts.at(-1)?.context.join('\n')).toContain('#2 for the first in this turn')

  // The manager writes "[#2] " itself: the call goes through unchanged, and its result names the next number.
  expect(await notesOf({ tool: 'SendMessage', to: 'ca-graphmail', message: '[#2] Rotate on Friday.' })).toContain('starts with "[#3] "')
  expect(calls.at(-1)?.message).toBe('[#2] Rotate on Friday.')
  // An executor started for a task with "[#3] ": unchanged; its agent id (from the result) is kept for its report.
  expect(await notesOf({ tool: 'Agent', subagent_type: 'dispatch:executor', name: 'IUW-2011-secrets', description: 'IUW', prompt: '[#3] C:\\Mgr\\tasks\\IUW-2011-secrets' })).toContain('"[#4] "')
  expect(calls.at(-1)?.prompt).toBe('[#3] C:\\Mgr\\tasks\\IUW-2011-secrets')
  // A message to an executor without a number: still unchanged; the result says so and names the next one.
  const missing = await notesOf({ tool: 'SendMessage', to: 'ca-graphmail', message: 'Also check the logs.' })
  expect(calls.at(-1)?.message).toBe('Also check the logs.')
  expect(missing).toContain('carried no "[#<n>]"')
  expect(missing).toContain('"[#4] "')
  // A message to someone else, or another agent: unchanged, nothing said.
  expect(await notesOf({ tool: 'SendMessage', to: 'main', message: 'hello' })).toBe('')
  expect(calls.at(-1)?.message).toBe('hello')
  expect(await notesOf({ tool: 'Agent', subagent_type: 'Explore', description: 'look', prompt: 'look around' })).toBe('')

  // A hand-back or a task notification gets no line beside it (in this build none reaches the model): the number comes back on the executor's STATUS line.
  await $.prompt.submit({ text: '<agent-message from="c7new">STATUS: DONE #3</agent-message>', origin: { kind: 'peer' }, isMeta: true, wait: false } as never)
  expect(prompts.at(-1)?.context).toEqual([])
  await $.prompt.submit({ text: '<task-notification><task-id>adba238dda4236fd6</task-id><status>completed</status></task-notification>', origin: { kind: 'task-notification' }, wait: false } as never)
  expect(prompts.at(-1)?.context).toEqual([])
  // The executors' turns end with their reports: refs.md gets a "from" line each. IUW's (started above, its agent id from the Agent result) by its STATUS line's #3;
  await $.turn.complete({ answer: 'STATUS: DONE #3\nSummary: done.', durationMs: 1, isAborted: false, turnId: 't', agentId: 'c7new', reason: 'answer' })
  // CA-graphmail's (by the agent id in its brief) names no number: the one last sent there, #2.
  await $.turn.complete({ answer: 'STATUS: NEEDS_INPUT\nQuestions: 1. Friday?', durationMs: 1, isAborted: false, turnId: 't', agentId: 'adba238dda4236fd6', reason: 'answer' })
  // A turn that ends without a STATUS line (not a report), or another agent's: nothing.
  await $.turn.complete({ answer: 'thinking out loud', durationMs: 1, isAborted: false, turnId: 't', agentId: 'c7new', reason: 'answer' })
  await $.turn.complete({ answer: 'STATUS: DONE #9', durationMs: 1, isAborted: false, turnId: 't', agentId: 'zz-stranger', reason: 'answer' })

  const refs = files.get('C:\\Mgr\\refs.md') ?? ''
  const lines = refs.split('\n').filter(line => line.startsWith('- #'))
  expect(lines.map(line => line.replace(/ · \d{4}-\d\d-\d\d \d\d:\d\d · /, ' · ')).join('\n')).toBe(
    [
      '- #1 · person · How is CA-graphmail doing these days, is…',
      '- #2 · to CA-graphmail · Rotate on Friday.',
      '- #3 · to IUW-2011-secrets · C:\\Mgr\\tasks\\IUW-2011-secrets',
      '- #3 · from IUW-2011-secrets · report DONE',
      '- #2 · from CA-graphmail · report NEEDS_INPUT',
    ].join('\n'),
  )
  expect(store.get('ref-counter')).toBe(3)

  // The count outlives the session: the next one goes on at #4.
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.prompt.submit({ text: 'next', origin: { kind: 'composer' }, wait: false } as never)
  expect(prompts.at(-1)?.context.join('\n')).toContain('Reference number of this exchange: #4')
  // The rules say how the numbers are used; the executor writes the number back.
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('## Reference numbers')
  expect(rules).toContain('The mod never changes what you send')
  expect(rules).toContain('C:\\Mgr\\refs.md')
  expect(rules).toContain('"[<id>][<n>]"')
  expect(rules).toContain('carries its number on its own STATUS line')
  expect(rules).not.toContain('This report answers')
})

test('reference numbers: another session numbers nothing', async ($, on) => {
  const store = new Map<string, unknown>()
  const files = handoffFiles()
  const { prompts, calls } = refEngine(on, 'C:\\elsewhere', store, files)
  await $.session.start({ cwd: 'C:\\elsewhere', surface: 'terminal', isInteractive: true })
  await settled()
  await $.prompt.submit({ text: 'hi', origin: { kind: 'composer' }, wait: false } as never)
  expect(prompts.at(-1)?.context).toEqual([])
  await $.tool.call({ tool: 'SendMessage', to: 'ca-graphmail', message: 'x' } as never)
  expect(calls.at(-1)?.message).toBe('x')
  expect(store.has('ref-counter')).toBe(false)
  expect(files.has('C:\\Mgr\\refs.md')).toBe(false)
})

// ---- executors as Claude sessions of their own ------------------------------

test('session mode (the default): the manager starts and messages executors through the dispatch tools; their rules and permissions are written for them', async ($, on) => {
  const files = sessionFiles()
  const { tools } = sessionEngine(on, 'C:\\Mgr', files, { store: new Map() })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  expect(tools).toEqual(['start_executor', 'send_executor', 'stop_executor', 'open_trust_window', 'request_secretary', 'propose_capability', 'send_file', 'snapshot_task'])
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('mcp__dispatch__start_executor with task "<id>"')
  expect(rules).toContain('mcp__dispatch__send_executor (task "<id>")')
  expect(rules).toContain('mcp__dispatch__open_trust_window')
  expect(rules).toContain('"[dispatch] Report from <id> (its executor session)"')
  expect(rules).toContain('outlives your /clear and restart')
  expect(rules).not.toContain('subagent_type "dispatch:executor"')
  // The executor's rules: an executor's, and how a session of its own differs; its permissions: commit and push still asked.
  const executor = files.get('C:\\Mgr\\.dispatch\\executor.md') ?? ''
  expect(executor).toContain('You are an executor.')
  expect(executor).toContain('## You run as a Claude session of your own')
  // 0.1.51: a sandbox-excluded command runs outside the sandbox only alone.
  expect(executor).toContain('- A command your settings run outside the sandbox (sandbox.excludedCommands) runs outside it only when it is the whole command, exactly as listed: run it alone, with no pipe, `;`, `&&`, prefix (cd, env, sleep) or redirection, and read or filter its output in a later command. Wrapped, it silently runs inside the sandbox and fails.')
  // 0.1.35: the writing rule (0.1.30's, its tables now box tables in chat) in the manager's rules and the executor's, on the files written.
  expect(rules).toContain(`## Writing\n- ${TABLE_RULE} Relay an executor's table the same way: a box table in a code block, or a list where its cells are sentences.`)
  expect(executor).toContain(`Writing: ${TABLE_RULE}`)
  expect(TABLE_RULE).toContain('Markdown tables are not used in chat: Claude Code draws no line between rows')
  expect(TABLE_RULE).toContain('draw it inside a code block with box characters and a line between every row (┌─┬─┐ │ ├─┼─┤ └─┴─┘, ═ under the header: ╞═╪═╡)')
  expect(TABLE_RULE).toContain('padded by display width (a CJK character counts 2), at most about 80 columns wide')
  expect(TABLE_RULE).toContain('use a numbered or bulleted list instead: a bold heading line per item, the details under it')
  expect(TABLE_RULE).toContain('Files for the person (reports, details files) may keep plain Markdown tables, only for short cells')
  expect(TABLE_RULE).not.toContain('Tables only for short cells')
  // Several repos: plans as lists, one unit; the manager lists the repos numbered under the Repo line.
  expect(executor).toContain('writes commit-plan.json as a list, one such object per repo')
  expect(executor).toContain('all or none')
  expect(executor).toContain('for several repos, a list of such objects, one per repo')
  expect(rules).toContain('lists them numbered under "- Repo / worktree:"')
  const settings = JSON.parse(files.get('C:\\Mgr\\.dispatch\\executor-settings.json') ?? '{}') as { permissions: { allow: string[]; ask: string[] } }
  expect(settings.permissions.ask).toEqual(['Bash(git commit:*)', 'Bash(git push:*)'])
  // Edit and Write are granted per task by its preset, not in the shared list.
  expect(settings.permissions.allow).not.toContain('Edit')
  expect(settings.permissions.allow).toContain('Read')
  // The repos' CLAUDE.md through --add-dir: one env key, on by default.
  expect((settings as unknown as { env: Record<string, string> }).env).toEqual({ CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1' })
  // The person's own changes to the settings are kept; only that key follows /dispatch repomd.
  files.set('C:\\Mgr\\.dispatch\\executor-settings.json', '{"mine":true}')
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  expect(JSON.parse(files.get('C:\\Mgr\\.dispatch\\executor-settings.json') ?? '{}')).toEqual({ mine: true, env: { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1' } })
  expect(JSON.stringify(await $.command.run({ command: 'dispatch', args: 'repomd off', ...RUN }))).toContain('CLAUDE.md: off')
  expect(JSON.parse(files.get('C:\\Mgr\\.dispatch\\executor-settings.json') ?? '{}')).toEqual({ mine: true })
  await $.command.run({ command: 'dispatch', args: 'repomd on', ...RUN })
  expect(JSON.parse(files.get('C:\\Mgr\\.dispatch\\executor-settings.json') ?? '{}')).toEqual({ mine: true, env: { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1' } })
  // /dispatch executors subagent: the rules go back to the Agent tool.
  const ran = await $.command.run({ command: 'dispatch', args: 'executors subagent', ...RUN })
  expect(JSON.stringify(ran)).toContain('subagents of the manager')
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('subagent_type "dispatch:executor"')
})

test('start_executor starts a background session in the task\'s repo, keeps it on the brief and gives it the message; send_executor wakes a stopped one from the brief first; stop_executor stops it', async ($, on) => {
  const files = sessionFiles()
  const { runs, sends, listed } = sessionEngine(on, 'C:\\Mgr', files)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, ...input } as never)).result ?? '')

  const started = await call('start_executor', { task: 'ca-graphmail', message: '[#5] Rotate on Friday.' })
  // The preset goes into the task's settings file in the manager's .dispatch folder, given with --settings (nothing in the repo).
  expect(started).toContain('Started dispatch-CA-graphmail (session 1a2b3c4d-1111-2222-3333-444455556666, in E:\\wt\\CA-be; permissions: code, writes only in its folders, Bash not confined: no sandbox on Windows (C:\\Mgr\\.dispatch\\presets\\CA-graphmail.json))')
  expect(started).toContain('"[#6] "')
  const bg = runs.find(run => run.argv.includes('--bg'))
  expect(bg?.cwd).toBe('E:\\wt\\CA-be')
  expect(bg?.argv).toEqual([
    'claude',
    '--bg',
    // Its task folder is inside the manager folder, the session runs in the repo: the task folder is added, so its file tools may write there.
    '--add-dir',
    'C:\\Mgr\\tasks\\CA-graphmail',
    '--name',
    'dispatch-CA-graphmail',
    '--permission-mode',
    'auto',
    '--settings',
    'C:\\Mgr\\.dispatch\\presets\\CA-graphmail.json',
    '--append-system-prompt-file',
    'C:\\Mgr\\.dispatch\\executor.md',
    '--model',
    'opus',
  ])
  expect(files.get('C:\\Mgr\\tasks\\CA-graphmail\\brief.md')).toContain(`- Branch: main\n- Session: ${CA_SESSION}; conversations: ${CA_SESSION}\n`)
  expect(sends).toEqual([{ to: 'dispatch-CA-graphmail', text: '[#5] Rotate on Friday.\n\nTask folder: C:\\Mgr\\tasks\\CA-graphmail' }])
  expect(files.get('C:\\Mgr\\refs.md')).toContain('#5 · ')
  // Running already: a second start says to send instead.
  expect(await call('start_executor', { task: 'CA-graphmail', message: '[#6] again' })).toContain('already running')

  // Running: the message goes straight to it by its name.
  expect(await call('send_executor', { task: 'CA-graphmail', message: '[#7] Friday it is.' })).toContain('Delivered to dispatch-CA-graphmail.')
  expect(sends.at(-1)).toEqual({ to: 'dispatch-CA-graphmail', text: '[#7] Friday it is.' })
  // Stopped: woken by its full first id, no other flag (a flag or a short id starts a copy), then the message.
  expect(await call('stop_executor', { task: 'CA-graphmail' })).toContain('Stopped dispatch-CA-graphmail')
  expect(runs.at(-1)?.argv).toEqual(['claude', 'stop', '1a2b3c4d'])
  // The options it was started with are kept in its task folder (hidden: snapshots leave it out).
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\.dispatch-start.json') ?? '{}')).toMatchObject({ mode: 'auto', model: 'opus', pluginDir: '', settings: 'C:\\Mgr\\.dispatch\\presets\\CA-graphmail.json' })
  let woken = await call('send_executor', { task: 'CA-graphmail', message: '[#8] And the logs.' })
  expect(woken).toContain('woken from its saved session first')
  // Nothing changed since its start: nothing more is said.
  expect(woken).not.toContain('still runs with')
  expect(runs.find(run => run.argv.includes('--resume'))?.argv).toEqual(['claude', '--bg', '--resume', CA_SESSION])
  expect(sends.at(-1)?.text).toBe('[#8] And the logs.')
  expect(listed[0]?.pid).toBe(7)
  // The model changed since its start: the wake keeps the old one (a wake passes no flag) and says so, and how to get the new one.
  await $.command.run({ command: 'dispatch', args: 'model sonnet', ...RUN })
  await call('stop_executor', { task: 'CA-graphmail' })
  woken = await call('send_executor', { task: 'CA-graphmail', message: '[#9] One more.' })
  expect(woken).toContain('It still runs with the options it was started with: model opus (now sonnet). A wake cannot change them; to use the new ones, have it hand off, stop it, and start a new executor from the note')
  expect(runs.filter(run => run.argv.includes('--resume')).at(-1)?.argv).toEqual(['claude', '--bg', '--resume', CA_SESSION])
  await $.command.run({ command: 'dispatch', args: 'model opus', ...RUN })
  // A task with no session yet: start one first.
  expect(await call('send_executor', { task: 'IUW-2011-secrets', message: '[#9] hi' })).toContain('has no executor session yet')

  // The open card names the session and what it does.
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  const pane = await $.ui.mount(PANE)
  expect(mergedTextsOf(await pane.findAll({ type: 'Text' })).filter(text => /^session /.test(text))).toEqual(['session  1a2b3c4d · waiting in its session'])
  await pane.unmount()
})

test('DISPATCH_FOLDER names the manager folder: dispatch.json is neither read nor written, the old folder gets nothing, executors get the same plugin dir and the variable', async ($, on) => {
  const files = sessionFiles()
  for (const [path, text] of [...files]) if (path.startsWith('C:\\Mgr\\')) files.set(path.replace('C:\\Mgr\\', 'C:\\New\\'), text)
  files.delete('C:\\Mgr\\tasks\\CA-graphmail\\brief.md')
  const dispatchJson = files.get('C:\\Home\\.claude\\dispatch.json')
  const { runs } = sessionEngine(on, 'C:\\New', files, { env: { DISPATCH_FOLDER: 'C:\\New\\' } })
  await $.session.start({ cwd: 'C:\\New', surface: 'terminal', isInteractive: true })
  await settled()

  // The new folder is the manager; the old one (dispatch.json's folder) is not touched.
  expect(files.get('C:\\New\\.dispatch\\manager.md')).toContain('mcp__dispatch__start_executor')
  expect([...files.keys()].filter(path => path.startsWith('C:\\Mgr\\.dispatch') || path === 'C:\\Mgr\\CLAUDE.md' || path === 'C:\\Mgr\\refs.md')).toEqual([])
  const settings = JSON.parse(files.get('C:\\New\\.dispatch\\executor-settings.json') ?? '{}') as { env: Record<string, string> }
  expect(settings.env).toEqual({ CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1', DISPATCH_FOLDER: 'C:\\New' })
  // Settings go to the folder's own config.json.
  await $.command.run({ command: 'dispatch', args: 'taskroot D:\\Tasks', ...RUN })
  expect(files.get('C:\\Home\\.claude\\dispatch.json')).toBe(dispatchJson)
  expect(JSON.parse(files.get('C:\\New\\.dispatch\\config.json') ?? '{}')).toEqual({ taskRoot: 'D:\\Tasks' })

  // The executor starts with this copy of the mod.
  await $.tool.call({ tool: 'mcp__dispatch__start_executor', task: 'CA-graphmail', message: '[#5] go' } as never)
  const bg = runs.find(run => run.argv.includes('--bg'))?.argv ?? []
  const at = bg.indexOf('--plugin-dir')
  expect(at).toBeGreaterThan(0)
  // The mod's own folder, wherever this copy is (the worktree or the installed copy), written the way of the system it runs on.
  const own = bg[at + 1] ?? ''
  expect(own).toMatch(/^(?:[A-Za-z]:\\|\/)./)
  expect(own).not.toContain(own.startsWith('/') ? '\\' : '/')
  expect(files.get('C:\\Home\\.claude\\dispatch.json')).toBe(dispatchJson)
})

test('the panel top to bottom: SETTINGS holds the manager row (PROXY; no ≡ MAP key since 0.1.21: the MAP block opens the map) and the FOLDER panel (always shown, no ≡ FOLDER key); DISPATCH the counters, the status strip, then + NEW TASK and ≡ RESTORE, then the cards; one width, labels left-aligned one cell in, solid blocks with no frame, the whole block the key; no ≡ TASKS; whole keys wrap when narrower', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\manager-task' }))
  sessionEngine(on, 'C:\\Mgr', files)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  // Two views since 0.1.22: SETTINGS (the manager row, FOLDER) and DISPATCH (the counters, the keys, the cards); the order read in each, SETTINGS first.
  const look = async (columns: number): Promise<{ rows: number; managerRows: number; labels: { text: string; backgroundColor?: string }[]; order: string[] }> => {
    const mount = { ...PANE, props: { ...PANE.props, bodyColumns: columns } }
    const kinds: [RegExp, string][] = [[/^ ≡ MAP +$/, 'map'], [/^ +PROXY +$/, 'proxy'], [/^ FOLDER $/, 'folder'], [/^tasks {4}E:\\manager-task$/, 'root'], [/^need you$/, 'counters'], [/^ {9,}$/, 'strip'], [/\+ NEW TASK/, 'new'], [/≡ RESTORE/, 'restore'], [/^ CA-gra/, 'card']]
    const orderOf = async (pane: { findAll: (query: { type: 'Text' }) => Promise<unknown> }): Promise<string[]> =>
      ((await pane.findAll({ type: 'Text' })) as { text?: string; props?: { backgroundColor?: string } }[]).flatMap(one => kinds.filter(([pattern, kind]) => pattern.test(one.text ?? '') && (kind !== 'strip' || one.props?.backgroundColor !== undefined)).map(([, kind]) => kind))
    await viewTo($, 's', mount)
    let pane = await $.ui.mount(mount)
    expect(await pane.findAll({ type: 'Button', key: 'proxy' })).toHaveLength(1)
    for (const key of ['new-task', 'restore']) expect(await pane.findAll({ type: 'Button', key })).toHaveLength(0)
    let managerRows = 0
    while ((await pane.findAll({ type: 'Box', key: `manager-row-${managerRows}` })).length > 0) managerRows++
    const order = await orderOf(pane)
    await pane.unmount()
    await viewTo($, 'd', mount)
    pane = await $.ui.mount(mount)
    for (const key of ['new-task', 'restore']) expect((await pane.findAll({ type: 'Button', key })).length).toBe(1)
    for (const key of ['proxy', 'map', 'setup', 'tasks-root', 'folder-manager-edit']) expect(await pane.findAll({ type: 'Button', key })).toHaveLength(0)
    let rows = 0
    while ((await pane.findAll({ type: 'Box', key: `top-keys-${rows}` })).length > 0) rows++
    const labels = (await pane.findAll({ type: 'Text', text: /^ *(\+ NEW TASK|≡ RESTORE) *$/ })).map(one => ({ text: one.text ?? '', backgroundColor: one.props?.backgroundColor as string | undefined }))
    order.push(...(await orderOf(pane)))
    await pane.unmount()

    return { rows, managerRows, labels, order: order.filter((kind, at) => order.indexOf(kind) === at) }
  }
  // The pane asks for 53 dock columns and a transparent background, so the dock under its frame shows the terminal's.
  expect([lastOpen?.columns, lastOpen?.backgroundColor]).toEqual([53, 'transparent'])
  const narrow = await look(44)
  // No status strip under the counters since 0.1.26.
  expect(narrow.order).toEqual(['proxy', 'folder', 'root', 'counters', 'new', 'restore', 'card'])
  // NEW TASK and RESTORE above the cards, ≡ MAP and PROXY above FOLDER: 12 cells each (the longest label, a cell each side) with no frame, two to a row with the gap.
  expect([narrow.rows, narrow.managerRows]).toEqual([1, 1])
  expect(narrow.labels.map(one => one.text)).toEqual([' + NEW TASK ', ' ≡ RESTORE  '])
  expect(narrow.labels.map(one => one.backgroundColor)).toEqual(['#4ec98a', '#7aa2f7'])
  // Inside the pane's gap (4 cells) two fit 29 columns (12 + 1 + 12 = 25); at 28, one a row.
  for (const columns of [55, 42, 29]) expect([columns, (await look(columns)).rows, (await look(columns)).managerRows]).toEqual([columns, 1, 1])
  const least = await look(28)
  expect([least.rows, least.managerRows]).toEqual([2, 1])
  expect(least.labels.map(one => one.text)).toEqual([' + NEW TASK ', ' ≡ RESTORE  '])
})

for (const [from, to] of [[28, 45], [46, 62], [63, 80]] as const) test(`the counters, panes of ${from} to ${to} columns (0.1.26: no status strip under them): the three together as wide as the pane's inside, even from both sides; one empty row under them`, async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\manager-task' }))
  sessionEngine(on, 'C:\\Mgr', files)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  for (let columns = from; columns <= to; columns++) {
    const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columns } })
    // No strip; inside the pane's gap (4 cells).
    expect(await pane.findAll({ type: 'Box', key: 'strip' })).toHaveLength(0)
    const cells = columns - 4
    expect((await pane.find({ type: 'Box', key: 'work-keys' }))?.props.marginTop).toBe(1)
    const tiles = await Promise.all(['need you', 'working', 'done'].map(async word => Number((await pane.find({ type: 'Box', key: `tile-${word}` }))?.props.width)))
    // The 0.1.25 rounded boxes (0.1.26 kept them).
    expect(await Promise.all(['need you', 'working', 'done'].map(async word => (await pane.find({ type: 'Box', key: `tile-${word}` }))?.props.borderStyle))).toEqual(['round', 'round', 'round'])
    const gap = Number((await pane.find({ type: 'Box', key: 'tiles' }))?.props.columnGap)
    expect([columns, tiles.reduce((sum, one) => sum + one, 0) + 2 * gap]).toEqual([columns, cells])
    // Even from both sides: the outer two alike, the middle one a cell wider at most.
    const [first = 0, middle = 0, last = 0] = tiles
    expect([first === last, middle - first === 0 || middle - first === 1, gap === 1 || gap === 2]).toEqual([true, true, true])
    await pane.unmount()
  }
})

test('the FOLDER panel is always shown in SETTINGS: the manager folder and the task root, each with ✎ (tasks ✎ chooses the root); SNAPSHOT sits in the open card', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\some\\very\\long\\path\\to\\the\\manager-task' }))
  const fills: string[] = []
  sessionEngine(on, 'C:\\Mgr', files, { picked: 'E:\\manager-task' })
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await viewTo($, 's')
  let pane = await $.ui.mount(PANE)
  // No ≡ FOLDER key; the panel is there at once, each path's end kept with … where long.
  expect(await pane.findAll({ type: 'Button', key: 'setup' })).toHaveLength(0)
  expect(await pane.findAll({ type: 'Button', key: 'folder-tasks-edit' })).toHaveLength(1)
  const lines = (await pane.findAll({ type: 'Text', text: /^(manager|tasks) / })).map(one => one.text)
  expect(lines[0]).toBe('manager  C:\\Mgr')
  expect(lines[1]).toBe('tasks    …\\long\\path\\to\\the\\manager-task')
  // The name, the path, the frame and padding, the ✎: within 49 cells.
  for (const line of lines) expect(line.length).toBeLessThanOrEqual(49 - 4 - 4)
  // tasks ✎ is what ≡ TASKS was: the folder window, then the root kept.
  await pane.press({ key: 'folder-tasks-edit' })
  await settled()
  expect(JSON.parse(files.get('C:\\Home\\.claude\\dispatch.json') ?? '{}').taskRoot).toBe('E:\\manager-task')
  await pane.unmount()
  pane = await $.ui.mount(PANE)
  expect(await pane.find({ type: 'Text', text: 'tasks    E:\\manager-task' })).toBeDefined()
  await pane.unmount()
  await viewTo($, 'd')
  pane = await $.ui.mount(PANE)
  // SNAPSHOT in the open card (once 📸 on the row) puts "Snapshot <id>" in the prompt; the row has no snapshot key.
  expect(await pane.findAll({ type: 'Button', key: 'snapshot-CA-graphmail' })).toHaveLength(0)
  await pane.press({ key: 'task-CA-graphmail' })
  await settled()
  await pane.unmount()
  pane = await $.ui.mount(PANE)
  await pane.press({ key: 'snapshot-CA-graphmail' })
  await settled()
  expect(fills.at(-1)).toBe('Snapshot CA-graphmail')
  // Still there after that: no expand / collapse.
  await pane.unmount()
  await viewTo($, 's')
  pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Button', key: 'folder-manager-edit' })).toHaveLength(1)
  await pane.unmount()
})

test('with DISPATCH_FOLDER, manager ✎ says the folder is set by it and opens no choice', async ($, on) => {
  const files = sessionFiles()
  for (const [path, text] of [...files]) if (path.startsWith('C:\\Mgr\\')) files.set(path.replace('C:\\Mgr\\', 'C:\\New\\'), text)
  sessionEngine(on, 'C:\\New', files, { env: { DISPATCH_FOLDER: 'C:\\New' } })
  await $.session.start({ cwd: 'C:\\New', surface: 'terminal', isInteractive: true })
  await settled()
  await viewTo($, 's')
  let pane = await $.ui.mount(PANE)
  await pane.press({ key: 'folder-manager-edit' })
  await pane.unmount()
  pane = await $.ui.mount(PANE)
  expect(await pane.find({ type: 'Text', text: /set by DISPATCH_FOLDER \(C:\\New\)/ })).toBeDefined()
  expect(await pane.findAll({ type: 'Text', text: /Move the manager/ })).toHaveLength(0)
  await pane.unmount()
})

test('without DISPATCH_FOLDER, executors get no --plugin-dir and their settings no DISPATCH_FOLDER (one left from a pinned run is taken out, the person\'s keys kept)', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Mgr\\.dispatch\\executor-settings.json', JSON.stringify({ permissions: { defaultMode: 'acceptEdits', allow: ['Read'] }, env: { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1', DISPATCH_FOLDER: 'C:\\Mgr' } }))
  const { runs } = sessionEngine(on, 'C:\\Mgr', files)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.tool.call({ tool: 'mcp__dispatch__start_executor', task: 'CA-graphmail', message: '[#5] go' } as never)
  expect(runs.find(run => run.argv.includes('--bg'))?.argv).not.toContain('--plugin-dir')
  expect(JSON.parse(files.get('C:\\Mgr\\.dispatch\\executor-settings.json') ?? '{}')).toEqual({ permissions: { defaultMode: 'acceptEdits', allow: ['Read'] }, env: { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1' } })
  expect(files.has('C:\\Mgr\\.dispatch\\config.json')).toBe(false)
})

test('start_executor in a folder Claude does not trust yet says so and how to ask; open_trust_window opens Claude there for its own trust question', async ($, on) => {
  const files = sessionFiles()
  const { runs, sends } = sessionEngine(on, 'C:\\Mgr', files, { isTrusted: false })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, ...input } as never)).result ?? '')

  const refused = await call('start_executor', { task: 'CA-graphmail', message: '[#5] go' })
  expect(refused).toContain('Claude does not trust E:\\wt\\CA-be yet')
  expect(refused).toContain('mcp__dispatch__open_trust_window')
  expect(sends).toEqual([])
  expect(files.get('C:\\Mgr\\tasks\\CA-graphmail\\brief.md')).not.toContain('Session:')
  expect(await call('open_trust_window', { task: 'CA-graphmail' })).toContain('A window opened in E:\\wt\\CA-be running Claude')
  expect(runs.at(-1)?.argv).toEqual(['powershell.exe', '-NoProfile', '-Command', "Start-Process powershell.exe -WorkingDirectory 'E:\\wt\\CA-be' -ArgumentList '-NoExit','-Command','claude'"])
  // A task with no brief yet cannot start; nor one inside the manager folder whose brief names no repo.
  expect(await call('start_executor', { task: 'IUW-2011-secrets', message: '[#6] go' })).toContain('has no brief.md in C:\\Mgr\\tasks\\IUW-2011-secrets yet')
  files.set('C:\\Mgr\\tasks\\IUW-2011-secrets\\brief.md', '# IUW\n\n- Branch: main\n')
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  expect(await call('start_executor', { task: 'IUW-2011-secrets', message: '[#7] go' })).toContain('names no "Repo / worktree:" path')
})

test('Windows: an executor start or wake that would land in Windows session 0 is refused (the service there, or none and this manager there); from the desktop session it goes on; a check that says nothing stops nothing', async ($, on) => {
  const files = sessionFiles()
  let sessions = 'self=0 service=none\r\n'
  const toasts: string[] = []
  const { runs } = sessionEngine(on, 'C:\\Mgr', files, { windowsSessions: () => sessions, toasts })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, ...input } as never)).result ?? '')
  const bgRuns = (): number => runs.filter(run => run.argv[0] === 'claude' && run.argv.includes('--bg')).length

  // This manager in session 0 (over SSH), no service running: not started, said why.
  let said = await call('start_executor', { task: 'CA-graphmail', message: '[#5] go' })
  expect(said).toContain('Not started: this manager runs in Windows session 0 (over SSH)')
  expect(bgRuns()).toBe(0)
  expect(toasts.at(-1)).toBe('CA-graphmail: not started, session 0')
  // The service itself in session 0: not started either, whoever asks.
  sessions = 'self=1 service=0\r\n'
  said = await call('start_executor', { task: 'CA-graphmail', message: '[#5] go' })
  expect(said).toContain("Not started: Claude Code's background service on this PC runs in Windows session 0")
  expect(bgRuns()).toBe(0)
  // From the desktop session: started. (Over SSH with the service in the desktop session it would land there too: also started.)
  sessions = 'self=1 service=none\r\n'
  expect(await call('start_executor', { task: 'CA-graphmail', message: '[#5] go' })).toContain('Started dispatch-CA-graphmail')
  expect(bgRuns()).toBe(1)
  // Stopped, then a wake while the service runs in session 0: not delivered, nothing run.
  expect(await call('stop_executor', { task: 'CA-graphmail' })).toContain('Stopped dispatch-CA-graphmail')
  sessions = 'self=0 service=0\r\n'
  expect(await call('send_executor', { task: 'CA-graphmail', message: '[#6] more' })).toContain('Not delivered: dispatch-CA-graphmail is stopped, and waking it now would put it in Windows session 0')
  expect(runs.filter(run => run.argv.includes('--resume'))).toHaveLength(0)
  // A check that answers nothing usable stops nothing (no evidence of session 0).
  sessions = ''
  expect(await call('send_executor', { task: 'CA-graphmail', message: '[#7] more' })).not.toContain('session 0')
  expect(runs.filter(run => run.argv.includes('--resume')).length).toBeGreaterThan(0)
})

test('permission presets: code (default) lets the executor edit its repos, read-only only its task folder; the NEVER list and the manager\'s .dispatch folder are denied in both; written to <manager>\\.dispatch\\presets\\<id>.json with the person\'s executor-settings.json kept, given with --settings; again on a wake; the card says it', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\Tasks' }))
  files.delete('C:\\Mgr\\tasks\\CA-graphmail\\brief.md')
  files.set('E:\\Tasks\\CA-graphmail\\brief.md', '# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n- Branch: main\n')
  files.set('E:\\Tasks\\CA-graphmail\\progress.md', PROGRESS)
  files.set('C:\\Mgr\\.dispatch\\executor-settings.json', JSON.stringify({ model: 'opus', env: { X: '1' }, permissions: { defaultMode: 'auto', allow: ['Bash(my-tool:*)'], deny: ['Bash(shutdown:*)'] } }))
  const listed: Record<string, unknown>[] = []
  const { runs } = sessionEngine(on, 'C:\\Mgr', files, { listed })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, ...input } as never)).result ?? '')
  const presetPath = 'C:\\Mgr\\.dispatch\\presets\\CA-graphmail.json'
  const preset = (): { model?: string; env?: unknown; permissions: { defaultMode?: string; allow: string[]; deny: string[] } } => JSON.parse(files.get(presetPath) ?? '{}')

  // code (no Permissions line): edits in the task folder and the repo, tests and builds; the NEVER list denied.
  expect(await call('start_executor', { task: 'CA-graphmail', message: '[#5] go' })).toContain(`permissions: code, writes only in its folders, Bash not confined: no sandbox on Windows (${presetPath})`)
  expect(runs.find(run => run.argv.includes('--bg'))?.argv).toEqual(expect.arrayContaining(['--settings', presetPath]))
  let settings = preset()
  expect([settings.model, settings.env, settings.permissions.defaultMode]).toEqual(['opus', { X: '1', CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1' }, 'auto'])
  expect(settings.permissions.allow).toEqual(expect.arrayContaining(['Bash(my-tool:*)', 'Edit(//e/Tasks/CA-graphmail/**)', 'Edit(//e/wt/CA-be/**)', 'Bash(npm test:*)', 'Bash(git -C * log:*)']))
  expect(settings.permissions.deny).toEqual(expect.arrayContaining(['Bash(shutdown:*)', 'Bash(git push:*)', 'Bash(git commit:*)', 'Bash(rm:*)', 'Bash(az:*)', 'Bash(curl:*)', 'Bash(npm install:*)', 'mcp__claude_ai_Atlassian_Rovo__editJiraIssue', 'mcp__claude_ai_Gmail__send_message', 'Edit(//c/Mgr/.dispatch/**)']))
  expect(settings.permissions.allow).not.toContain('Bash(npm install:*)')
  // Writes only in its working directories (task folder, repo), every mode; no Write(path) rules (Claude Code ignores them and warns).
  expect((settings.permissions as Record<string, unknown>).blockWritesOutsideWorkingDirectories).toBe(true)
  expect([...settings.permissions.allow, ...settings.permissions.deny].filter(rule => rule.startsWith('Write('))).toEqual([])
  // Windows: no sandbox to ask for (it would stop the start), and the note says Bash is not confined.
  expect(settings).not.toHaveProperty('sandbox')
  expect(JSON.parse(files.get('E:\\Tasks\\CA-graphmail\\.dispatch-permissions.json') ?? '{}')).toMatchObject({ bash: 'not confined: no sandbox on Windows' })
  // Nothing in a .claude folder (Claude Code refuses those writes); the person's executor-settings.json unchanged.
  expect([...files.keys()].filter(path => /\\\.claude\\settings/i.test(path) && !path.startsWith('C:\\Home'))).toEqual([])
  expect(JSON.parse(files.get('C:\\Mgr\\.dispatch\\executor-settings.json') ?? '{}').permissions.allow).toEqual(['Bash(my-tool:*)'])
  expect(JSON.parse(files.get('E:\\Tasks\\CA-graphmail\\.dispatch-permissions.json') ?? '{}')).toMatchObject({ preset: 'code', file: presetPath, isApplied: true })

  // read-only, on a wake: the repo's edits leave allow and are denied; the person's rules stay, nothing doubled.
  files.set('E:\\Tasks\\CA-graphmail\\brief.md', `${files.get('E:\\Tasks\\CA-graphmail\\brief.md') ?? ''}- Permissions: read-only\n`)
  for (const one of listed) delete one.pid
  listed.length = 0
  await call('send_executor', { task: 'CA-graphmail', message: '[#6] look only' })
  settings = preset()
  expect(settings.permissions.allow).not.toContain('Edit(//e/wt/CA-be/**)')
  expect(settings.permissions.allow).not.toContain('Bash(npm test:*)')
  expect(settings.permissions.deny).toEqual(expect.arrayContaining(['Edit(//e/wt/CA-be/**)', 'Bash(git push:*)']))
  expect(settings.permissions.allow).toEqual(expect.arrayContaining(['Bash(my-tool:*)', 'Edit(//e/Tasks/CA-graphmail/**)']))
  expect(settings.permissions.deny.filter(rule => rule === 'Bash(git push:*)')).toHaveLength(1)
  expect(settings.permissions.deny).toContain('Bash(shutdown:*)')
  // The card: read-only, in force.
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  await settled()
  const pane = await $.ui.mount(PANE)
  expect(((await pane.findAll({ type: 'Text' })) as { text?: string }[]).map(one => one.text ?? '').join('\n')).toContain('read-only · enforced · Bash')
  await pane.unmount()

  // The person's settings for this task (<manager>\.dispatch\task-settings\<id>.json) are merged in on the next wake: lists joined, nothing loosened.
  files.set('C:\\Mgr\\.dispatch\\task-settings\\CA-graphmail.json', JSON.stringify({ permissions: { allow: ['Bash(win-run:*)'], blockWritesOutsideWorkingDirectories: false }, sandbox: { excludedCommands: ['C:\\tools\\win.cmd'] } }))
  for (const one of listed) delete one.pid
  listed.length = 0
  await call('send_executor', { task: 'CA-graphmail', message: '[#7] again' })
  settings = preset()
  expect(settings.permissions.allow).toEqual(expect.arrayContaining(['Bash(win-run:*)', 'Bash(my-tool:*)', 'Edit(//e/Tasks/CA-graphmail/**)']))
  expect((settings.permissions as Record<string, unknown>).blockWritesOutsideWorkingDirectories).toBe(true)
  expect(settings.permissions.deny).toEqual(expect.arrayContaining(['Edit(//c/Mgr/.dispatch/**)', 'Bash(git push:*)']))
  expect((settings as Record<string, unknown>).sandbox).toEqual({ excludedCommands: ['C:\\tools\\win.cmd'] })
  // Task settings that are no JSON object: not applied, said (the woken session keeps the file as it was).
  files.set('C:\\Mgr\\.dispatch\\task-settings\\CA-graphmail.json', '[1]')
  for (const one of listed) delete one.pid
  listed.length = 0
  await call('send_executor', { task: 'CA-graphmail', message: '[#8] again' })
  expect(JSON.parse(files.get('E:\\Tasks\\CA-graphmail\\.dispatch-permissions.json') ?? '{}')).toMatchObject({ isApplied: false, reason: expect.stringContaining('task-settings\\CA-graphmail.json is not a JSON object') })

  // Its own brief: denied to its file tools (its shell too, where there is a sandbox).
  files.delete('C:\\Mgr\\.dispatch\\task-settings\\CA-graphmail.json')
  for (const one of listed) delete one.pid
  listed.length = 0
  await call('send_executor', { task: 'CA-graphmail', message: '[#9] again' })
  settings = preset()
  expect(settings.permissions.deny).toContain('Edit(//e/Tasks/CA-graphmail/brief.md)')
  expect(files.get('C:\\Mgr\\.dispatch\\presets\\CA-graphmail.inputs.json')).toContain('"preset": "read-only"')
  // The brief loosened (read-only taken away, a repo added), then a wake: kept as the last start applied, said, red on the card.
  files.set('E:\\Tasks\\CA-graphmail\\brief.md', (files.get('E:\\Tasks\\CA-graphmail\\brief.md') ?? '').replace('- Permissions: read-only\n', '').replace('- Repo / worktree: E:\\wt\\CA-be', '- Repo / worktree: E:\\wt\\CA-be, C:\\Users'))
  for (const one of listed) delete one.pid
  listed.length = 0
  // (The stand-in claude wakes a session once per test: what the wake wrote is checked, not the delivery.)
  await call('send_executor', { task: 'CA-graphmail', message: '[#10] again' })
  settings = preset()
  expect(settings.permissions.deny).toContain('Edit(//e/wt/CA-be/**)')
  expect(settings.permissions.allow).not.toContain('Edit(//c/Users/**)')
  expect(JSON.parse(files.get('E:\\Tasks\\CA-graphmail\\.dispatch-permissions.json') ?? '{}')).toMatchObject({ preset: 'read-only', isApplied: true, held: ['read-only became code', 'repo C:\\Users added'] })
  expect(files.get('C:\\Mgr\\.dispatch\\presets\\CA-graphmail.inputs.json')).toContain('"preset": "read-only"')
  // A start takes the brief as it is (the manager writes it): stopped, then started again.
  await call('stop_executor', { task: 'CA-graphmail' })
  for (const one of listed) delete one.pid
  listed.length = 0
  expect(await call('start_executor', { task: 'CA-graphmail', message: '[#11] go' })).toContain('permissions: code')
  expect(preset().permissions.allow).toContain('Edit(//c/Users/**)')
})

test('where an executor may write (pure): every preset blocks file-tool writes outside the working directories; on macOS and Linux Bash runs in a sandbox that must start and is never left; task settings add to it or turn it off; the card says how Bash is held; its own brief is locked and a wake never loosens', async () => {
  const rules = presetRulesOf('code', '/Users/me/tasks/x', ['/Users/me/repo'])
  const guard = ['Edit(//Users/me/mgr/.dispatch/**)']
  const read = (made: { text: string } | undefined): Record<string, any> => JSON.parse(made?.text ?? '{}')
  // A Mac: the sandbox on, failIfUnavailable, no unsandboxed retries; the file tools held to the working directories.
  const mac = presetSettingsOf(JSON.stringify({ env: { A: '1' }, permissions: { allow: ['Read'] } }), rules, guard, { isWindows: false })
  expect(mac?.bash).toBe('sandboxed')
  expect(read(mac).sandbox).toEqual({ ...EXECUTOR_SANDBOX })
  expect(read(mac).permissions.blockWritesOutsideWorkingDirectories).toBe(true)
  expect(read(mac).env).toEqual({ A: '1' })
  expect(read(mac).permissions.allow).toEqual(expect.arrayContaining(['Read', 'Edit(//Users/me/tasks/x/**)', 'Edit(//Users/me/repo/**)']))
  expect(read(mac).permissions.deny).toEqual(expect.arrayContaining(guard))
  expect([...read(mac).permissions.allow, ...read(mac).permissions.deny].filter((rule: string) => rule.startsWith('Write('))).toEqual([])
  // sengoku's case: ssh to the home PC from listed commands, its key readable; the sandbox stays on and is never left by a retry.
  const ssh = { sandbox: { excludedCommands: ['/Users/me/tasks/_windows-ssh/win.sh', 'echo *'], filesystem: { allowRead: ['~/.ssh/windows-pc'] }, allowUnsandboxedCommands: true, failIfUnavailable: false } }
  const withSsh = presetSettingsOf('{}', rules, guard, { isWindows: false, task: JSON.stringify(ssh) })
  expect(withSsh?.bash).toBe('sandboxed')
  expect(read(withSsh).sandbox).toEqual({ enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, excludedCommands: ['/Users/me/tasks/_windows-ssh/win.sh', 'echo *'], filesystem: { allowRead: ['~/.ssh/windows-pc'] } })
  // The person's settings and the task's add to each other's lists.
  const both = presetSettingsOf(JSON.stringify({ sandbox: { excludedCommands: ['a'] } }), rules, guard, { isWindows: false, task: JSON.stringify({ sandbox: { excludedCommands: ['b', 'a'] } }) })
  expect(read(both).sandbox.excludedCommands).toEqual(['a', 'b'])
  // Turned off for a task: said (red on the card); the file tools stay held.
  const off = presetSettingsOf('{}', rules, guard, { isWindows: false, task: JSON.stringify({ sandbox: { enabled: false }, permissions: { blockWritesOutsideWorkingDirectories: false } }) })
  expect(off?.bash).toBe('not confined: sandbox off in the task settings')
  expect(read(off).sandbox).toEqual({ enabled: false, failIfUnavailable: true, allowUnsandboxedCommands: false })
  expect(read(off).permissions.blockWritesOutsideWorkingDirectories).toBe(true)
  // Windows: no sandbox asked for (none there; it would stop the start).
  const win = presetSettingsOf('{}', presetRulesOf('code', 'E:\\Tasks\\x', ['E:\\wt\\r']), ['Edit(//c/Mgr/.dispatch/**)'], { isWindows: true })
  expect(win?.bash).toBe('not confined: no sandbox on Windows')
  expect(read(win)).not.toHaveProperty('sandbox')
  expect(read(win).permissions.blockWritesOutsideWorkingDirectories).toBe(true)
  // Not JSON objects: undefined (the start is stopped and says why).
  expect(presetSettingsOf('[]', rules, guard)).toBeUndefined()
  expect(presetSettingsOf('{}', rules, guard, { isWindows: false, task: 'nope' })).toBeUndefined()
  // mergedOf: objects key by key, lists joined once, other values from the second.
  expect(mergedOf({ a: { b: [1, 2], c: 1 }, d: 1 }, { a: { b: [2, 3], c: 2 }, e: 1 })).toEqual({ a: { b: [1, 2, 3], c: 2 }, d: 1, e: 1 })
  // The card: in force and how Bash is held; a note from before 0.1.15 (no "bash") is red and says to stop it.
  expect(presetNoteOf(JSON.stringify({ preset: 'code', isApplied: true, bash: 'sandboxed' }), true)).toEqual({ text: 'code · enforced · Bash sandboxed', isBad: false })
  expect(presetNoteOf(JSON.stringify({ preset: 'code', isApplied: true, bash: 'not confined: no sandbox on Windows' }), true)).toEqual({ text: 'code · enforced · Bash not confined: no sandbox on Windows', isBad: false })
  expect(presetNoteOf(JSON.stringify({ preset: 'code', isApplied: true, bash: 'not confined: sandbox off in the task settings' }), true)?.isBad).toBe(true)
  // Its brief locked: the file tools by a deny rule; its shell by the sandbox (a Mac), added to what the settings list; Windows has no sandbox.
  expect(rules.deny).toContain('Edit(//Users/me/tasks/x/brief.md)')
  const locked = presetSettingsOf(JSON.stringify({ sandbox: { filesystem: { denyWrite: ['/x'] } } }), rules, guard, { isWindows: false, locked: ['/Users/me/tasks/x/brief.md'] })
  expect(read(locked).sandbox.filesystem.denyWrite).toEqual(['/x', '/Users/me/tasks/x/brief.md'])
  expect(read(presetSettingsOf('{}', rules, guard, { isWindows: true, locked: ['E:\\t\\brief.md'] }))).not.toHaveProperty('sandbox')
  // What a wake does not take: read-only to code, a repo more (paths matched ignoring case and slashes); narrowing is no loosening.
  expect(looseningOf({ preset: 'read-only', repos: ['E:\\wt\\a'] }, { preset: 'code', repos: ['e:/WT/a/', 'E:\\wt\\b'] })).toEqual(['read-only became code', 'repo E:\\wt\\b added'])
  expect(looseningOf({ preset: 'code', repos: ['E:\\wt\\a', 'E:\\wt\\b'] }, { preset: 'read-only', repos: ['E:\\wt\\a'] })).toEqual([])
  expect(presetNoteOf(JSON.stringify({ preset: 'read-only', isApplied: true, bash: 'sandboxed', held: ['read-only became code'] }), true)).toEqual({ text: 'read-only · enforced · Bash sandboxed · the brief asks for more (read-only became code), not taken on a wake: stop it and start it again if that was meant', isBad: true })
  expect(executorPrompt('C:\\Mgr')).toContain('never your brief.md')
  // A Mac start through writePreset: the brief in the rules and in the sandbox's denyWrite.
  const macFiles = new Map<string, string>([['/Mgr/.dispatch/executor-settings.json', '{}']])
  const fakeMac = { fs: { read: async (path: string) => { if (!macFiles.has(path)) throw new Error('no such file'); return macFiles.get(path) }, write: async (path: string, text: string) => { macFiles.set(path, text) } } } as never
  expect((await writePreset(fakeMac, '/Mgr', 'x', '/Users/me/tasks/x', ['/Users/me/repo'], '# x\n')).isApplied).toBe(true)
  const written = JSON.parse(macFiles.get('/Mgr/.dispatch/presets/x.json') ?? '{}')
  expect(written.sandbox.filesystem.denyWrite).toEqual(['/Users/me/tasks/x/brief.md'])
  expect(written.permissions.deny).toContain('Edit(//Users/me/tasks/x/brief.md)')
  // The executor's rules say where it writes, and not to work around a refusal.
  expect(executorPrompt('C:\\Mgr')).toContain('You write only in your task folder and the task\'s repos')
  expect(executorPrompt('C:\\Mgr')).toContain('a shell command cannot write to $CLAUDE_JOB_DIR here')
  expect(presetNoteOf(JSON.stringify({ preset: 'code', isApplied: true }), true)).toEqual({ text: 'code · writes outside its folders not blocked (set before 0.1.15): stop it; the next message wakes it with the new rules', isBad: true })
})

test('permission presets are never silently missing: a settings file that cannot be written stops the start (no claude run; said in the answer, a toast and in red on the card); a session started before 0.1.13 is named on its card and on a wake as running without its preset; on a Mac the rules\' paths are absolute (//Users/…)', async ($, on) => {
  class Refusing extends Map<string, string> {
    isRefusing = true
    isGarbling = false
    override set(path: string, text: string): this {
      if (this.isRefusing && /\\presets\\/i.test(path)) throw new Error('EACCES: refused')

      // A write that lands otherwise (another program's change, a sync tool): read back, it is not what was written.
      return super.set(path, this.isGarbling && /\\presets\\/i.test(path) ? `${text}{}` : text)
    }
  }
  const files = new Refusing(sessionFiles())
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\Tasks' }))
  const toasts: string[] = []
  const listed: Record<string, unknown>[] = []
  const { runs } = sessionEngine(on, 'C:\\Mgr', files, { listed, toasts })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, ...input } as never)).result ?? '')
  const said = await call('start_executor', { task: 'CA-graphmail', message: '[#5] go' })
  expect(said).toContain('Not started: dispatch-CA-graphmail would run without its permission preset: permissions: code NOT APPLIED (C:\\Mgr\\.dispatch\\presets\\CA-graphmail.json could not be written: ')
  expect(runs.filter(run => run.argv.includes('--bg'))).toHaveLength(0)
  expect(toasts.some(one => one.includes('CA-graphmail: not started, permissions: code NOT APPLIED'))).toBe(true)
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  await settled()
  let pane = await $.ui.mount(PANE)
  let red = ((await pane.findAll({ type: 'Text' })) as { text?: string; props?: { color?: string } }[]).find(one => (one.text ?? '').includes('NOT APPLIED'))
  expect(red?.props?.color).toBe(RED)
  await pane.unmount()

  // Written, but it reads back otherwise: no start either.
  files.isRefusing = false
  files.isGarbling = true
  expect(await call('start_executor', { task: 'CA-graphmail', message: '[#5] go' })).toContain('C:\\Mgr\\.dispatch\\presets\\CA-graphmail.json reads back otherwise than written')
  expect(runs.filter(run => run.argv.includes('--bg'))).toHaveLength(0)
  files.isGarbling = false

  // A session started before 0.1.13 (its start file has no settings file): the card and a wake say it runs without its preset.
  files.delete('C:\\Mgr\\tasks\\CA-graphmail\\.dispatch-permissions.json')
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\.dispatch-start.json', JSON.stringify({ mode: 'auto', model: 'opus', pluginDir: '' }))
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\brief.md', `${files.get('C:\\Mgr\\tasks\\CA-graphmail\\brief.md') ?? ''}`.replace('- Branch: main\n', `- Branch: main\n- Session: ${CA_SESSION}\n`))
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  await settled()
  pane = await $.ui.mount(PANE)
  red = ((await pane.findAll({ type: 'Text' })) as { text?: string; props?: { color?: string } }[]).find(one => (one.text ?? '').includes('not enforced:'))
  expect(red?.props?.color).toBe(RED)
  await pane.unmount()
  // A wake of it says so too (what differs from a start now).
  const now = { mode: 'auto', model: 'opus', pluginDir: '', settings: 'C:\\Mgr\\.dispatch\\presets\\CA-graphmail.json' }
  expect(startDifferenceOf({ mode: 'auto', model: 'opus', pluginDir: '' }, now)).toBe('no permission preset in force (it was started before 0.1.13)')
  expect(startDifferenceOf({ ...now }, now)).toBe('')

  // A Mac: absolute rule paths have two slashes (one slash is read from the settings file's folder and matched nothing).
  expect(rulePathOf('/Users/me/tasks/x')).toBe('//Users/me/tasks/x/**')
  expect(rulePathOf('E:\\wt\\x')).toBe('//e/wt/x/**')
  expect(presetRulesOf('read-only', '/Users/me/tasks/x', ['/Users/me/repo']).deny).toEqual(expect.arrayContaining(['Edit(//Users/me/repo/**)']))
})

test('task root: a new task gets <root>\\<id>; its executor session starts there with the repo by --add-dir, a CLAUDE.md of its own, hand-off settings from the repo, the person\'s rules copied to the root; trust is asked for the root', async ($, on) => {
  const files = sessionFiles()
  // The task's folder is under the root, not the manager's tasks folder.
  files.delete('C:\\Mgr\\tasks\\CA-graphmail\\brief.md')
  files.delete('C:\\Mgr\\tasks\\CA-graphmail\\progress.md')
  files.set('E:\\Tasks\\CA-graphmail\\brief.md', '# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be, E:\\wt\\CA-fe\n- Branch: main\n')
  files.set('E:\\Tasks\\CA-graphmail\\progress.md', PROGRESS)
  files.set('C:\\Mgr\\my-rules.md', '# My rules\n\n- Talk briefly.\n')
  files.set('C:\\Mgr\\CLAUDE.md', '# Manager\n\n@.dispatch/manager.md\n')
  files.set('C:\\Home\\.claude\\hand-off-places.json', JSON.stringify({ 'e:\\wt\\ca-be': { folder: 'E:\\wt\\CA-be\\hand-off', exchanges: 20, commits: 3, auto: 60 } }))
  const { runs, sends } = sessionEngine(on, 'C:\\Mgr', files)
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'hand off' }] as never }))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, ...input } as never)).result ?? '')

  // No root yet: the rules ask the person to choose one before the first new task.
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('no task folder is chosen yet')
  expect(JSON.stringify(await $.command.run({ command: 'dispatch', args: 'taskroot', ...RUN }))).toContain('No task folder root yet')
  expect(JSON.stringify(await $.command.run({ command: 'dispatch', args: 'taskroot E:\\Tasks\\', ...RUN }))).toContain('New task folders go to E:\\\\Tasks\\\\<task id>')
  expect(JSON.parse(files.get('C:\\Home\\.claude\\dispatch.json') ?? '{}')).toEqual({ folder: 'C:\\Mgr', taskRoot: 'E:\\Tasks' })
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('2. Create E:\\Tasks\\<id>\\brief.md from C:\\Mgr\\tasks\\_template\\brief.md')
  expect(rules).toContain('tasks.md and refs.md stay in this folder')
  expect(rules).not.toContain('no task folder is chosen yet')
  // The person's rules: the manager's CLAUDE.md imports them, the root's CLAUDE.md is a copy.
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(files.get('C:\\Mgr\\CLAUDE.md')).toContain('\n@my-rules.md\n')
  expect(files.get('E:\\Tasks\\CLAUDE.md')).toContain('- Talk briefly.')
  expect(files.get('E:\\Tasks\\CLAUDE.md')).toContain('a copy of C:\\Mgr\\my-rules.md')

  // Started in the task folder, each repo by its own --add-dir right after --bg.
  expect(await call('start_executor', { task: 'CA-graphmail', message: '[#5] go' })).toContain('in E:\\Tasks\\CA-graphmail, with E:\\wt\\CA-be, E:\\wt\\CA-fe')
  const bg = runs.find(run => run.argv.includes('--bg'))
  expect(bg?.cwd).toBe('E:\\Tasks\\CA-graphmail')
  expect(bg?.argv.slice(0, 7)).toEqual(['claude', '--bg', '--add-dir', 'E:\\wt\\CA-be', '--add-dir', 'E:\\wt\\CA-fe', '--name'])
  expect(sends.at(-1)?.text).toContain('Task folder: E:\\Tasks\\CA-graphmail')
  expect(files.get('E:\\Tasks\\CA-graphmail\\brief.md')).toContain(`- Session: ${CA_SESSION}`)
  const own = files.get('E:\\Tasks\\CA-graphmail\\CLAUDE.md') ?? ''
  expect(own).toContain('You are the executor of task CA-graphmail')
  expect(own).toContain('read brief.md and progress.md in this folder')
  expect(own).not.toContain('@')
  expect(own).not.toContain('Read the CLAUDE.md of')
  // Its hand-off settings: the repo's, notes in the task folder, marked as made by the mod (not set by the person yet).
  expect(JSON.parse(files.get('C:\\Home\\.claude\\hand-off-places.json') ?? '{}')['e:\\tasks\\ca-graphmail']).toEqual({ folder: 'E:\\Tasks\\CA-graphmail\\hand-off', exchanges: 20, commits: 3, auto: 60, madeBy: 'dispatch' })

  // Not trusted: the root is the folder to trust (it covers every task folder), and the window opens there.
  runs.length = 0
  await call('stop_executor', { task: 'CA-graphmail' })
  const engineTrust = files.get('C:\\Mgr\\tasks\\CA-graphmail\\brief.md')
  expect(engineTrust).toBeUndefined()
  expect(await call('open_trust_window', { task: 'CA-graphmail' })).toContain('A window opened in E:\\Tasks running Claude')

  // With the repos' CLAUDE.md off, the task's CLAUDE.md asks it to be read.
  await $.command.run({ command: 'dispatch', args: 'repomd off', ...RUN })
  files.set('E:\\Tasks\\CA-graphmail\\brief.md', '# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n- Branch: main\n')
  await call('start_executor', { task: 'CA-graphmail', message: '[#6] again' })
  expect(files.get('E:\\Tasks\\CA-graphmail\\CLAUDE.md')).toContain('Read the CLAUDE.md of the repo too')

  // A second root later: the task keeps its folder; new tasks go to the new root.
  await $.command.run({ command: 'dispatch', args: 'taskroot D:\\Other', ...RUN })
  expect(JSON.parse(files.get('C:\\Home\\.claude\\dispatch.json') ?? '{}')).toEqual({ folder: 'C:\\Mgr', taskRoot: 'D:\\Other', taskRoots: ['E:\\Tasks'] })
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('2. Create D:\\Other\\<id>\\brief.md')
  await call('send_executor', { task: 'CA-graphmail', message: '[#7] still here' })
  expect(sends.at(-1)?.text).toBe('[#7] still here')
})

test('task root in the pane: the FOLDER panel\'s tasks row shows it (amber while not chosen); NEW TASK with none chosen opens the folder window first, then starts the request', async ($, on) => {
  const files = sessionFiles()
  const fills: string[] = []
  sessionEngine(on, 'C:\\Mgr', files, { picked: 'E:\\manager-task' })
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await viewTo($, 's')
  let pane = await $.ui.mount(PANE)
  expect((await pane.find({ type: 'Text', text: 'tasks    not chosen yet' }))?.props?.color).toBe('#e0af4f')
  await pane.unmount()
  await viewTo($, 'd')
  pane = await $.ui.mount(PANE)
  await pane.press({ key: 'new-task' })
  await settled()
  expect(JSON.parse(files.get('C:\\Home\\.claude\\dispatch.json') ?? '{}').taskRoot).toBe('E:\\manager-task')
  expect(fills).toEqual(['New task: '])
  await pane.unmount()
  await viewTo($, 's')
  pane = await $.ui.mount(PANE)
  expect(await pane.find({ type: 'Text', text: 'tasks    E:\\manager-task' })).toBeDefined()
  await pane.unmount()
  await viewTo($, 'd')
  pane = await $.ui.mount(PANE)
  // Chosen: NEW TASK goes straight to the prompt.
  await pane.press({ key: 'new-task' })
  await settled()
  expect(fills).toEqual(['New task: ', 'New task: '])
  await pane.unmount()
})

test('task root: untrusted start names the root to trust', async ($, on) => {
  const files = sessionFiles()
  files.delete('C:\\Mgr\\tasks\\CA-graphmail\\brief.md')
  files.set('E:\\Tasks\\CA-graphmail\\brief.md', '# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n')
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\Tasks' }))
  sessionEngine(on, 'C:\\Mgr', files, { isTrusted: false })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const answer = String((await $.tool.call({ tool: 'mcp__dispatch__start_executor', task: 'CA-graphmail', message: '[#5] go' } as never)).result ?? '')
  expect(answer).toContain('Claude does not trust E:\\Tasks yet')
})

test('an executor session: each prompt says whose task it is; each answer goes to reports.jsonl, its fill to ctx.json; a new conversation goes first on the Session line; after HANDED_OFF it clears and goes on from the note', async ($, on) => {
  const NEW = 'abcdef01-0000-0000-0000-000000000000'
  const files = sessionFiles(`# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n- Branch: main\n- Session: ${CA_SESSION}; conversations: ${CA_SESSION}\n`)
  const listed = [{ id: '1a2b3c4d', name: 'dispatch-CA-graphmail', sessionId: NEW, pid: 9, status: 'busy' }]
  const { prompts, commands } = sessionEngine(on, 'E:\\wt\\CA-be', files, { sessionId: NEW, listed })
  await $.session.start({ cwd: 'E:\\wt\\CA-be', surface: 'terminal', isInteractive: true })
  await settled()

  await $.prompt.submit({ text: '<cross-session-message>[#5] go</cross-session-message>', origin: { kind: 'peer' }, wait: false } as never)
  expect(prompts.at(-1)?.context.join('\n')).toContain('[dispatch] You are the executor of task CA-graphmail')
  expect(prompts.at(-1)?.context.join('\n')).toContain('Task folder: C:\\Mgr\\tasks\\CA-graphmail')
  // Its conversation (after a /clear, a new one) goes first; the id it is woken by stays.
  expect(files.get('C:\\Mgr\\tasks\\CA-graphmail\\brief.md')).toContain(`- Session: ${CA_SESSION}; conversations: ${NEW} (earlier: ${CA_SESSION})`)

  await $.turn.complete({ answer: 'STATUS: DONE #5\nSummary: rotated.', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  const rows = (files.get('C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl') ?? '').trim().split('\n').map(line => JSON.parse(line) as { answer: string; session: string })
  expect(rows.map(row => [row.answer, row.session])).toEqual([['STATUS: DONE #5\nSummary: rotated.', NEW]])
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\ctx.json') ?? '{}').ctx).toBe(30)
  expect(commands).toEqual([])

  // A hand-off: the report goes on too, then the conversation is cleared and the work goes on from the note.
  await $.turn.complete({ answer: 'STATUS: HANDED_OFF #6\nNote: E:\\wt\\CA-be\\hand-off\\2026-12-08-1200-rotate.md', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  await settled()
  expect((files.get('C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl') ?? '').trim().split('\n')).toHaveLength(2)
  expect(commands).toEqual(['clear'])
  expect(prompts.at(-1)?.text).toContain('Continue task CA-graphmail from the hand-off note E:\\wt\\CA-be\\hand-off\\2026-12-08-1200-rotate.md')
})

test('a session that is no executor writes nothing and adds nothing', async ($, on) => {
  const files = sessionFiles()
  const listed = [{ id: '99999999', name: 'my own work', sessionId: 'f0000000-0000-0000-0000-000000000000', pid: 3, status: 'busy' }]
  const { prompts } = sessionEngine(on, 'E:\\elsewhere', files, { listed })
  await $.session.start({ cwd: 'E:\\elsewhere', surface: 'terminal', isInteractive: true })
  await settled()
  await $.prompt.submit({ text: 'hello', origin: { kind: 'composer' }, wait: false } as never)
  expect(prompts.at(-1)?.context).toEqual([])
  await $.turn.complete({ answer: 'STATUS: DONE #1', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  expect(files.has('C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl')).toBe(false)
  expect(files.has('C:\\Mgr\\tasks\\CA-graphmail\\ctx.json')).toBe(false)
})

test('the manager is given one line for each new report of an executor session once (held on the card), with its "from" line in refs.md, also one written while it was closed; ✉ gives the held reports whole, oldest first', async ($, on) => {
  const files = sessionFiles()
  const row = (answer: string): string => JSON.stringify({ at: '2026-12-08T01:00:00Z', session: CA_SESSION, answer })
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl', `${row('STATUS: NEEDS_INPUT #5\nQuestions: 1. Friday?')}\n`)
  const store = new Map<string, unknown>()
  const toasts: string[] = []
  const { prompts } = sessionEngine(on, 'C:\\Mgr', files, { store, toasts, listed: [{ id: '1a2b3c4d', name: 'dispatch-CA-graphmail', sessionId: CA_SESSION, pid: 9, status: 'busy' }] })
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\ctx.json', '{"ctx":41}')
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  const reports = () => prompts.filter(one => one.text.startsWith('[dispatch] Report from'))
  // 0.1.58: held with no warning: no prompt at all; a toast, and the line kept to tell the manager with the person's next prompt.
  expect(noticesOf(prompts)).toEqual([])
  expect(toasts).toEqual(['CA-graphmail #5 NEEDS_INPUT: report held (✉)'])
  expect(untoldOf(store)).toEqual(['STATUS: NEEDS_INPUT #5'])
  expect(reports()).toEqual([])
  // Read again: nothing new, nothing given twice.
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  expect(toasts).toHaveLength(1)
  expect(untoldOf(store)).toHaveLength(1)
  // The next report, and a restart: only the new one.
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl', `${files.get('C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl') ?? ''}${row('STATUS: DONE #7\nSummary: done.')}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  expect(noticesOf(prompts)).toEqual([])
  expect(untoldOf(store)).toEqual(['STATUS: NEEDS_INPUT #5', 'STATUS: DONE #7'])
  expect(reports()).toEqual([])
  expect(store.get('delivered-reports')).toEqual({ 'ca-graphmail': 2 })
  expect(store.get('held-reports')).toEqual({ 'ca-graphmail': [0, 1] })
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\reports-given.json') ?? '{}')).toEqual({ count: 2, held: [0, 1] })
  const refs = (files.get('C:\\Mgr\\refs.md') ?? '').split('\n').filter(line => line.includes('from CA-graphmail'))
  expect(refs.map(line => line.replace(/ · \d{4}-\d\d-\d\d \d\d:\d\d · /, ' · '))).toEqual(['- #5 · from CA-graphmail · report NEEDS_INPUT', '- #7 · from CA-graphmail · report DONE'])
  // The card: the session works, so its fill shows live.
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  const pane = await $.ui.mount(PANE)
  expect((await pane.findAll({ type: 'Text', text: /^41%$/ })).length).toBeGreaterThan(0)
  expect((await pane.findAll({ type: 'Text', text: /^session / })).map(one => one.text)).toEqual([])
  // ✉ 2 in amber on the row; pressed, the two reports whole, oldest first, and nothing held any more (neither has a NEXT line: the mod says so after each).
  expect((await pane.findAll({ type: 'Text', text: '●2 ' })).map(one => one.props.color)).toEqual(['#e0af4f'])
  await pane.press({ key: 'mail-CA-graphmail' })
  await settled()
  const noNext = "\n\n[dispatch] No NEXT line in this report: the mod left the row's status; write it and its Waiting on yourself."
  expect(reports().map(one => one.text)).toEqual([
    `[dispatch] Report from CA-graphmail (its executor session):\n\nSTATUS: NEEDS_INPUT #5\nQuestions: 1. Friday?${noNext}`,
    `[dispatch] Report from CA-graphmail (its executor session):\n\nSTATUS: DONE #7\nSummary: done.${noNext}`,
  ])
  await pane.unmount()
  const after = await $.ui.mount(PANE)
  expect(await after.findAll({ type: 'Text', text: / ✉ / })).toEqual([])
  await after.unmount()
  // The count is kept beside reports.jsonl too; nothing held.
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\reports-given.json') ?? '{}')).toEqual({ count: 2 })
  expect(store.get('held-reports')).toEqual({})
  // Given by ✉: nothing left to tell.
  expect(untoldOf(store)).toEqual([])
  // Given once: a new look gives neither again; refs.md got no second line.
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(reports()).toHaveLength(2)
  expect((files.get('C:\\Mgr\\refs.md') ?? '').split('\n').filter(line => line.includes('from CA-graphmail'))).toHaveLength(2)
})

test('a report a hook drops is not counted: the card says it waits and why, the next pass after the wait gives it once, then the count moves', async ($, on) => {
  const files = sessionFiles()
  const reportsPath = 'C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl'
  const givenPath = 'C:\\Mgr\\tasks\\CA-graphmail\\reports-given.json'
  // 0.1.58: on HOLD only a report with a WARNING still comes as a prompt (gathered for a few seconds first).
  const row = (n: number): string => JSON.stringify({ at: '2026-12-08T06:57:30Z', session: CA_SESSION, answer: `STATUS: NEEDS_INPUT #${n}\nWARNING: look first\nSummary: ${n}.` })
  files.set(reportsPath, `${row(480)}\n`)
  files.set(givenPath, '{"count":1}')
  const store = new Map<string, unknown>([['delivered-reports', { 'ca-graphmail': 1 }]])
  const drops = ['The hand-off setup is open: it has the keys until Save or Cancel.']
  const { prompts } = sessionEngine(on, 'C:\\Mgr', files, { store, drops })
  const given = (): string[] => noticesOf(prompts)
  // A look as at a start or a tick (the reports are passed in as prompts of their own, outside a command).
  const look = async (): Promise<void> => {
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }
  // The engine's clock, moved by the test.
  let now = 1_000_000
  on('clock.now', () => ({ value: now }))
  {
    await look()

    // #481 is written while a hook drops prompts: seen, its warnings gathering (no prompt yet); then tried, dropped: not given, not counted.
    files.set(reportsPath, `${row(480)}\n${row(481)}\n`)
    await look()
    expect(drops).toHaveLength(1)
    now += 5_000
    await look()
    expect(given()).toEqual([])
    expect(drops).toEqual([])
    expect(JSON.parse(files.get(givenPath) ?? '{}')).toEqual({ count: 1 })
    expect(store.get('delivered-reports')).toEqual({ 'ca-graphmail': 1 })
    // The card says it in place of the fill; open, it says why and that it is tried again.
    await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
    const pane = await $.ui.mount(PANE)
    expect(await boxTextOf(pane, 'CA-graphmail')).toMatch(/^ 1 unsent /)
    const why = (await pane.findAll({ type: 'Text', text: /not given to the manager yet/ })).map(one => one.text)
    expect(why[0]).toContain('1 report(s) not given to the manager yet (last try dropped by a hook: The hand-off setup is open')
    expect(why[0]).toContain('tried again every 30 s')
    await pane.unmount()

    // Within the wait: not tried again (the hook is not asked every few seconds).
    now += 10_000
    await look()
    expect(given()).toEqual([])
  }
  now += 21_000

  // After the wait: given once, counted in both places, the sign gone.
  await look()
  expect(given()).toEqual(['STATUS: NEEDS_INPUT #481'])
  expect(JSON.parse(files.get(givenPath) ?? '{}')).toEqual({ count: 2, held: [1] })
  expect(store.get('delivered-reports')).toEqual({ 'ca-graphmail': 2 })
  await look()
  expect(given()).toEqual(['STATUS: NEEDS_INPUT #481'])
  const pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Text', text: /unsent|not given to the manager/ })).toEqual([])
  await pane.unmount()
})

test('a report for an older number than the last message sent to the task says so; the newest one does not', async ($, on) => {
  const files = sessionFiles()
  const row = (answer: string): string => JSON.stringify({ at: '2026-12-09T01:00:00Z', session: CA_SESSION, answer })
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl', `${row('STATUS: DONE #659\nSummary: the old one.')}\n`)
  const store = new Map<string, unknown>([['ref-sent', { 'ca-graphmail': 660 }]])
  const { prompts } = sessionEngine(on, 'C:\\Mgr', files, { store })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const reports = (): string[] => prompts.filter(one => one.text.startsWith('[dispatch] Report from')).map(one => one.text.split('\n')[0] ?? '')
  // Held, then given by ✉ on the card.
  const release = async (): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
    const pane = await $.ui.mount(PANE)
    await pane.press({ key: 'mail-CA-graphmail' })
    await settled()
    await pane.unmount()
  }
  await release()
  expect(reports()).toEqual(['[dispatch] Report from CA-graphmail (its executor session) for #659 (older: #660 was sent to it since; its answer comes in a report of its own):'])
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl', `${files.get('C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl') ?? ''}${row('STATUS: NEEDS_INPUT #660\nQuestions: 1. ok?')}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await release()
  expect(reports().at(-1)).toBe('[dispatch] Report from CA-graphmail (its executor session):')
  // The manager's rules say how to read one.
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('answers an older message: handle it as that answer, and wait for the report to #<m>')
})

test('the count of given reports is kept in the store and in the task folder; the larger trusted one wins and goes back to both; a count above the lines is not trusted', async ($, on) => {
  const files = sessionFiles()
  const reportsPath = 'C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl'
  const givenPath = 'C:\\Mgr\\tasks\\CA-graphmail\\reports-given.json'
  const row = (n: number): string => JSON.stringify({ at: '2026-12-08T01:00:00Z', session: CA_SESSION, answer: `STATUS: DONE #${n}\nSummary: ${n}.` })
  const lines = (...numbers: number[]): string => numbers.map(n => `${row(n)}\n`).join('')
  const store = new Map<string, unknown>()
  // 0.1.58: a held report with no warning is shown by a toast, not a prompt.
  const toasts: string[] = []
  sessionEngine(on, 'C:\\Mgr', files, { store, toasts })
  const given = (): string[] => heldToastsOf(toasts)
  // A look as at a start (the reports are passed in as prompts of their own, outside a command).
  const look = async (): Promise<void> => {
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }
  const both = (): [unknown, unknown] => [(store.get('delivered-reports') as Record<string, number> | undefined)?.['ca-graphmail'], JSON.parse(files.get(givenPath) ?? '{}').count]
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // A new install: its store is empty, the task folder says 2 were given: none of them again.
  files.set(reportsPath, lines(1, 2))
  files.set(givenPath, '{"count":2}')
  await look()
  expect(given()).toEqual([])
  expect(both()).toEqual([2, 2])

  // The two differ: the larger wins (the store's 3 over the folder's 1), only the 4th is given, both get 4.
  files.set(reportsPath, lines(1, 2, 3, 4))
  store.set('delivered-reports', { 'ca-graphmail': 3 })
  files.set(givenPath, '{"count":1}')
  await look()
  expect(given()).toEqual(['STATUS: DONE #4'])
  expect(both()).toEqual([4, 4])

  // Larger the other way round: the folder's 5 over the store's 4.
  files.set(reportsPath, lines(1, 2, 3, 4, 5, 6))
  files.set(givenPath, '{"count":5}')
  await look()
  expect(given()).toEqual(['STATUS: DONE #4', 'STATUS: DONE #6'])
  expect(both()).toEqual([6, 6])

  // A count above the lines is not trusted: the store's 9 with 3 lines; the folder's 2 is, so the 3rd is given.
  files.set(reportsPath, lines(7, 8, 9))
  store.set('delivered-reports', { 'ca-graphmail': 9 })
  files.set(givenPath, '{"count":2}')
  await look()
  expect(given().at(-1)).toBe('STATUS: DONE #9')
  expect(given()).toHaveLength(3)
  expect(both()).toEqual([3, 3])

  // Neither trusted (the file was replaced by a shorter one): nothing old is given, both count its lines.
  files.set(reportsPath, lines(10))
  await look()
  expect(given()).toHaveLength(3)
  expect(both()).toEqual([1, 1])

  // No count anywhere: every report is given; a broken file counts as none.
  store.delete('delivered-reports')
  files.set(givenPath, 'not json')
  files.set(reportsPath, lines(11, 12))
  await look()
  expect(given().slice(3)).toEqual(['STATUS: DONE #11', 'STATUS: DONE #12'])
  expect(both()).toEqual([2, 2])
})

test('a warning does not hide behind ✉: a held report with WARNING lines makes ✉ red with "!" and puts the warnings in the one line the manager gets; one without stays amber; the rules say how to write one and what the manager does with it', async ($, on) => {
  const files = sessionFiles()
  const reportsPath = 'C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl'
  const row = (answer: string): string => `${JSON.stringify({ at: '2026-12-14T01:00:00Z', session: CA_SESSION, answer })}\n`
  const { prompts, store } = sessionEngine(on, 'C:\\Mgr', files, { listed: [{ id: '1a2b3c4d', name: 'dispatch-CA-graphmail', sessionId: CA_SESSION, pid: 9, status: 'idle' }] })
  // The engine's clock, moved by the test: warnings gather a few seconds before their prompt (0.1.58).
  let now = 1_000_000
  on('clock.now', () => ({ value: now }))
  const look = async (): Promise<void> => {
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }
  // A look, then the next one 5 s later (the gathered warnings are given there).
  const looks = async (): Promise<void> => {
    await look()
    now += 5_000
    await look()
  }
  const mail = async (): Promise<{ text: string; color: unknown }[]> => {
    const pane = await $.ui.mount(PANE)
    const found = (await pane.findAll({ type: 'Text', text: /^[●!]\d $/ })).map(one => ({ text: one.text, color: one.props.color }))
    await pane.unmount()

    return found
  }
  const notices = (): string[] => prompts.filter(one => one.text.includes('— report held (✉)')).map(one => one.text)
  await look()

  // No warning: amber, the line as before.
  files.set(reportsPath, row('STATUS: DONE #30\nSummary: built.'))
  await look()
  // 0.1.58: no prompt for it; its line waits for the person's next prompt.
  expect(notices()).toEqual([])
  expect(untoldOf(store)).toEqual(['STATUS: DONE #30'])
  expect(await mail()).toEqual([{ text: '●1 ', color: '#e0af4f' }])

  // A report with two warnings (the case that started it: IUW-2012 #1366): red "!✉", both warnings in the line.
  files.set(reportsPath, `${files.get(reportsPath) ?? ''}${row('STATUS: NEEDS_INPUT #31\nWARNING: confirm the live bin is at master before copying the DLLs\n  WARNING: the deploy step was denied\nSummary: built.')}`)
  await look()
  // Seen: red at once, while its warnings gather (no prompt yet); the next look gives them.
  expect(notices()).toEqual([])
  expect(await mail()).toEqual([{ text: '!1 ', color: '#e5534b' }])
  now += 5_000
  await look()
  expect(notices().at(-1)).toBe('[dispatch] CA-graphmail #31 NEEDS_INPUT — report held (✉) — WARNING: confirm the live bin is at master before copying the DLLs | the deploy step was denied')
  expect(await mail()).toEqual([{ text: '!2 ', color: '#e5534b' }])

  // ✉ pressed: the reports are given, nothing held, no red.
  {
    const pane = await $.ui.mount(PANE)
    await pane.press({ key: 'mail-CA-graphmail' })
    await settled()
    await pane.unmount()
  }
  expect(await mail()).toEqual([])

  // A very long warning is cut in the line.
  files.set(reportsPath, `${files.get(reportsPath) ?? ''}${row(`STATUS: DONE #32\nWARNING: ${'x'.repeat(400)}`)}`)
  await looks()
  expect(notices().at(-1)?.endsWith(`WARNING: ${'x'.repeat(299)}…`)).toBe(true)

  // The rules: the executor writes WARNING lines under STATUS by its own judgement; the manager tells the person at once.
  const executor = files.get('C:\\Mgr\\.dispatch\\executor.md') ?? ''
  expect(executor).toContain('WARNING: <one line>: right under the STATUS line, one line per warning, only where you judge one is needed')
  const manager = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(manager).toContain('Each line that ends "— WARNING: <text>" (the card\'s ✉ is then red, "!✉"): tell the person that warning at once, word for word, under its task\'s tag line, before anything else')
})

test('0.1.42: the marks app-look\'s task tabs read: a task\'s reports held behind ✉ (held, the count) and a WARNING among them (warning); a press on ✉ takes both away', async ($, on) => {
  const files = sessionFiles()
  const reportsPath = 'C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl'
  const row = (answer: string): string => `${JSON.stringify({ at: '2026-12-14T01:00:00Z', session: CA_SESSION, answer })}\n`
  const writes: TaskMarks[] = []
  sessionEngine(on, 'C:\\Mgr', files, { listed: [{ id: '1a2b3c4d', name: 'dispatch-CA-graphmail', sessionId: CA_SESSION, pid: 9, status: 'idle' }], marks: writes })
  let now = 1_000_000
  on('clock.now', () => ({ value: now }))
  const look = async (): Promise<void> => {
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }
  const markOf = (): TaskMarks['tasks'][string] | undefined => writes.at(-1)?.tasks['ca-graphmail']
  await look()
  expect(markOf()).toBeDefined()
  expect(markOf()?.held).toBeUndefined()
  expect(markOf()?.warning).toBeUndefined()

  files.set(reportsPath, row('STATUS: DONE #30\nSummary: built.'))
  await look()
  expect(markOf()?.held).toBe(1)
  expect(markOf()?.warning).toBeUndefined()

  files.set(reportsPath, `${files.get(reportsPath) ?? ''}${row('STATUS: NEEDS_INPUT #31\nWARNING: the deploy step was denied')}`)
  await look()
  // 0.1.58: the warning marks the tab at once, while its prompt gathers; held counts it once given.
  expect(markOf()?.warning).toBe(true)
  now += 5_000
  await look()
  expect(markOf()?.held).toBe(2)
  expect(markOf()?.warning).toBe(true)

  {
    const pane = await $.ui.mount(PANE)
    await pane.press({ key: 'mail-CA-graphmail' })
    await settled()
    await pane.unmount()
  }
  await look()
  expect(markOf()?.held).toBeUndefined()
  expect(markOf()?.warning).toBeUndefined()
})

test('reports: a short head names its full detail in a file (Details: <path>); the mod says where that file is missing, in the held line and in the report given; the rules ask for the head and the file, and tell the manager to relay the head only and answer from the file', async ($, on) => {
  const files = sessionFiles()
  const reportsPath = 'C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl'
  const row = (answer: string): string => `${JSON.stringify({ at: '2026-12-14T02:00:00Z', session: CA_SESSION, answer })}\n`
  const { prompts, store } = sessionEngine(on, 'C:\\Mgr', files, { listed: [{ id: '1a2b3c4d', name: 'dispatch-CA-graphmail', sessionId: CA_SESSION, pid: 9, status: 'idle' }] })
  const look = async (): Promise<void> => {
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }
  // 0.1.58: no prompt for a held report with no warning: its line waits for the person's next prompt.
  const notices = (): string[] => ((store.get('untold-held-reports') as { text: string }[] | undefined) ?? []).map(one => one.text)
  await look()

  // The file is there (full path): the line as before.
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\reports\\2026-12-14-0900-r40.md', '# Report #40\n\nAll of it.')
  files.set(reportsPath, row('STATUS: DONE #40\nDo: nothing\nResult: built.\nDetails: C:\\Mgr\\tasks\\CA-graphmail\\reports\\2026-12-14-0900-r40.md'))
  await look()
  expect(notices()).toEqual(['[dispatch] CA-graphmail #40 DONE — report held (✉)'])

  // Named but not there (here a relative path, the task folder's): said in the line.
  files.set(reportsPath, `${files.get(reportsPath) ?? ''}${row('STATUS: NEEDS_INPUT #41\nDo: answer 1\nResult: half.\nQuestions:\n1. Yes?\nDetails: `reports\\2026-12-14-0910-r41.md`')}`)
  await look()
  expect(notices().at(-1)).toBe('[dispatch] CA-graphmail #41 NEEDS_INPUT — report held (✉) — details file missing: reports\\2026-12-14-0910-r41.md')
  // No Details line (a report under older rules): nothing said.
  files.set(reportsPath, `${files.get(reportsPath) ?? ''}${row('STATUS: DONE #42\nSummary: old style.')}`)
  await look()
  expect(notices().at(-1)).toBe('[dispatch] CA-graphmail #42 DONE — report held (✉)')
  // A relative path is the task folder's: there, nothing said.
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\reports\\2026-12-14-0920-r43.md', 'All.')
  files.set(reportsPath, `${files.get(reportsPath) ?? ''}${row('STATUS: DONE #43\nDo: nothing\nResult: ok.\nDetails: reports\\2026-12-14-0920-r43.md')}`)
  await look()
  expect(notices().at(-1)).toBe('[dispatch] CA-graphmail #43 DONE — report held (✉)')

  // ✉ pressed: #41's file is still missing, so the report given says it too.
  {
    const pane = await $.ui.mount(PANE)
    await pane.press({ key: 'mail-CA-graphmail' })
    await settled()
    await pane.unmount()
  }
  const given = prompts.filter(one => one.text.startsWith('[dispatch] Report from CA-graphmail')).map(one => one.text.split('\n')[0])
  expect(given).toEqual([
    '[dispatch] Report from CA-graphmail (its executor session) (details file missing: reports\\2026-12-14-0910-r41.md):',
    '[dispatch] Report from CA-graphmail (its executor session):',
    '[dispatch] Report from CA-graphmail (its executor session):',
  ])

  // The rules: the executor writes the file first, then the head in a fixed order; the manager relays the head only.
  const executor = files.get('C:\\Mgr\\.dispatch\\executor.md') ?? ''
  expect(executor).toContain('First write the full detail to a file in your task folder: reports\\<yyyy-MM-dd>-<HHmm>-r<n>.md')
  const order = ['STATUS: DONE | NEEDS_INPUT | BLOCKED', 'WARNING: <one line>', 'Do: what the person must decide or do now', 'Result: 1-3 lines', 'Questions: only for NEEDS_INPUT or BLOCKED', 'Details: <the full path of that file>'].map(part => executor.indexOf(part))
  expect(order.every(at => at >= 0)).toBe(true)
  expect([...order].sort((a, b) => a - b)).toEqual(order)
  expect(executor).not.toContain('Summary: 2-5 lines')
  const manager = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(manager).toContain('Relay the head only, never more. When the person asks for more, read that file and answer from it; never rebuild the detail from memory or from the head.')
})

test('held reports lock the card: only ✉ works (its slot kept blank on every row, so the row never shifts; ✓ ↑ 🤝 and the open card\'s keys dim, send_executor and start_executor refuse); the newest 3 are held; a HANDED_OFF report comes whole while nothing is held, held behind others; the secretary is never held', async ($, on) => {
  const files = sessionFiles()
  const reportsPath = 'C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl'
  const row = (answer: string): string => `${JSON.stringify({ at: '2026-12-11T01:00:00Z', session: CA_SESSION, answer })}\n`
  // A commit plan waits: the ✓ key is live while nothing is held.
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\commit-plan.json', JSON.stringify({ repo: 'E:\\wt\\CA-be', branch: 'main', head: 'abcdef1', files: ['a'], message: 'm', author: 'a <a@b>' }))
  // Hand-off on (its mod is there): 🤝 on the row while unlocked.
  const store = new Map<string, unknown>([['handoff', 'on']])
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' as const }] }))
  const toasts: string[] = []
  const { prompts, sends } = sessionEngine(on, 'C:\\Mgr', files, { store, toasts, listed: [{ id: '1a2b3c4d', name: 'dispatch-CA-graphmail', sessionId: CA_SESSION, pid: 9, status: 'idle' }] })
  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, ...input } as never)).result ?? '')
  const look = async (): Promise<void> => {
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }
  const reports = (): string[] => prompts.filter(one => one.text.startsWith('[dispatch] Report from')).map(one => one.text.split('\n')[2] ?? '')
  const keysOf = async (): Promise<string[]> => {
    await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
    const pane = await $.ui.mount(PANE)
    const keys = (await pane.findAll({ type: 'Button' })).map(one => one.key ?? '').filter(key => key.endsWith('-CA-graphmail'))
    await pane.unmount()

    return keys
  }
  // The name's cells on the row: the ✉ slot is kept on every card, so they never change.
  const nameText = async (): Promise<string> => {
    const pane = await $.ui.mount(PANE)
    const name = (await pane.findAll({ type: 'Text' })).map(one => one.text).find(text => /^ CA-graphmail *$/.test(text)) ?? ''
    await pane.unmount()

    return name
  }
  const press = async (key: string): Promise<void> => {
    const pane = await $.ui.mount(PANE)
    await pane.press({ key })
    await settled()
    await pane.unmount()
  }
  await look()

  // Nothing held: no ✉; ✓ and SNAPSHOT live (the card open).
  let keys = await keysOf()
  expect(keys).not.toContain('mail-CA-graphmail')
  expect(keys).toContain('commit-CA-graphmail')
  expect(keys).toContain('snapshot-CA-graphmail')
  expect(keys).toContain('handoff-CA-graphmail')
  const unlocked = await nameText()
  expect(unlocked.length).toBeGreaterThan('CA-graphmail'.length)
  // The blank ✉ slot, drawn in the dim colour on every card; ✉ takes its place on a held card.
  const blanks = async (): Promise<number> => {
    const pane = await $.ui.mount(PANE)
    // Exactly a blank slot (a dim action row's strip holds runs of spaces too).
    const count = (await pane.findAll({ type: 'Text', text: '   ' })).filter(one => one.text === '   ' && one.props.color === '#4a5060').length
    await pane.unmount()

    return count
  }
  const blanksUnlocked = await blanks()

  // A HANDED_OFF report while nothing is held comes whole, at once.
  files.set(reportsPath, row('STATUS: HANDED_OFF #20\nNote: C:\\Mgr\\tasks\\CA-graphmail\\hand-off\\n.md'))
  await look()
  expect(reports()).toEqual(['STATUS: HANDED_OFF #20'])

  // Five reports; then a HANDED_OFF behind them: all held (one line each), the newest 3 kept.
  files.set(reportsPath, `${files.get(reportsPath) ?? ''}${[21, 22, 23, 24, 25].map(n => row(`STATUS: DONE #${n}\nSummary: ${n}.`)).join('')}${row('STATUS: HANDED_OFF #26\nNote: x.md')}`)
  await look()
  // 0.1.58: the plain ones a toast each, no prompt; the HANDED_OFF behind them its line as before (a module's STATUS word).
  expect(heldToastsOf(toasts)).toEqual(['STATUS: DONE #21', 'STATUS: DONE #22', 'STATUS: DONE #23', 'STATUS: DONE #24', 'STATUS: DONE #25'])
  expect(noticesOf(prompts)).toEqual(['STATUS: HANDED_OFF #26'])
  expect(reports()).toHaveLength(1)
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\reports-given.json') ?? '{}')).toEqual({ count: 7, held: [4, 5, 6] })

  // Locked: only ✉ (with its count) and the chevron and name; ✓, SNAPSHOT, DELETE, HAND-OFF dim.
  keys = await keysOf()
  expect(keys.filter(key => !/^(name|task|panel-tab|progress-tab|handoff-setup)-/.test(key))).toEqual(['mail-CA-graphmail'])
  // 🤝's slot blank while locked (an emoji cannot be drawn dim), its width kept.
  {
    const pane = await $.ui.mount(PANE)
    // » is a plain glyph: locked, it stays in its cell, dim, with no press.
    expect((await pane.findAll({ type: 'Text', text: ' » ' })).every(one => one.props.color === '#4a5060')).toBe(true)
    expect(await pane.findAll({ type: 'Button', key: 'handoff-CA-graphmail' })).toEqual([])
    await pane.unmount()
  }
  {
    const pane = await $.ui.mount(PANE)
    expect((await pane.findAll({ type: 'Text', text: '●3 ' })).length).toBe(1)
    expect((await pane.findAll({ type: 'Text', text: ' ✓ ' })).map(one => one.props.color)).toEqual(['#4a5060'])
    await pane.unmount()
  }
  expect(await nameText()).toBe(unlocked)
  expect(await blanks()).toBe(blanksUnlocked - 1)
  // The tools refuse, and nothing is sent.
  const sentBefore = sends.length
  expect(await call('send_executor', { task: 'CA-graphmail', message: '[#30] Go on.' })).toContain('reports held for CA-graphmail: press ✉ first')
  expect(await call('start_executor', { task: 'CA-graphmail', message: '[#31] Start.' })).toContain('reports held for CA-graphmail: press ✉ first')
  expect(sends).toHaveLength(sentBefore)

  // ✉: the 3 held, whole, oldest first; the card unlocked; the tools work again.
  await press('mail-CA-graphmail')
  expect(reports()).toEqual(['STATUS: HANDED_OFF #20', 'STATUS: DONE #24', 'STATUS: DONE #25', 'STATUS: HANDED_OFF #26'])
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\reports-given.json') ?? '{}')).toEqual({ count: 7 })
  keys = await keysOf()
  expect(keys).not.toContain('mail-CA-graphmail')
  expect(keys).toContain('commit-CA-graphmail')
  expect(keys).toContain('snapshot-CA-graphmail')
  expect(await nameText()).toBe(unlocked)
  expect(await call('send_executor', { task: 'CA-graphmail', message: '[#32] Go on.' })).toContain('Delivered to dispatch-CA-graphmail')

  // The secretary's report is never held: it comes whole.
  files.set('C:\\Mgr\\secretary\\reports.jsonl', `${JSON.stringify({ at: 'x', session: 's', answer: 'STATUS: DONE request r1\nRead.' })}\n`)
  await look()
  expect(prompts.filter(one => one.text.startsWith('[dispatch] Report from secretary')).length).toBe(1)
  expect(prompts.filter(one => one.text.startsWith('[dispatch] secretary'))).toEqual([])

  // The manager's rules say how a held report reaches it.
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('"[dispatch] <id> #<n> <STATUS> — report held (✉)"')
  expect(rules).toContain('Say at most one line to the person')
  expect(rules).toContain('reports held for <id>: press ✉ first')
})

test('a card like test-dispatch (a session line, two hand-off notes, its own hand-off settings, a repo with no commits) opens and draws at every width; /dispatch close closes it', async ($, on) => {
  // test-dispatch's files as they were when its open card blanked the pane (2026-12-08 15:28).
  const d = {"brief":"# test-dispatch: smoke-test the standalone-executors dispatch mod\n\n- Jira: none\n- Repo / worktree: E:\\manager-task\\test-dispatch\\sandbox (new empty git repo, throwaway)\n- Branch: main\n- Executor: (set by start_executor)\n- Session: caef30cc-68f2-4182-b6e9-ad51cda2e1c3; conversations: d1d9911f-6a4f-48ba-94e2-22cc19e5e98c (earlier: caef30cc-68f2-4182-b6e9-ad51cda2e1c3)\n- Allowed: commit locally: yes (sandbox only) / push: no\n\n## Goal\nProve the manager ↔ executor loop works: executor starts in the sandbox, does a trivial change, asks one question, reports DONE.\n\n## References\n- none\n\n## Constraints\n- Work only inside E:\\manager-task\\test-dispatch\\sandbox. Touch nothing else.\n- Talk to the person in Traditional Chinese, briefly; tables with short cells.\n- Never print secret values; don't test credentials found in code.\n- Commit/push only as allowed above, and only after the person's yes.\n- Hard-to-undo or outward-facing actions need the person's yes first.\n- Never commit local-only changes in C:\\Users\\me\\shop.NextJS ($projects.ts, .env.local) or the InternalApiKey line in Web.config.\n- Explain the approach before changing things the person hasn't approved.\n- GitHub: WorkOrg repos → work-account; newlife70723 repos → personal account.\n\n## Done when\n- sandbox/hello.txt exists with one line \"dispatch ok\".\n- Executor sent one NEEDS_INPUT (ask the person which word to add as a 2nd line), applied the answer, then reported STATUS: DONE.\n- progress.md updated by the executor.\n","progress":"# Progress: test-dispatch\n\n## Now\nTask done. hello.txt has 2 lines; not committed (commit only on the person's request).\n\n## Done\n- 2026-12-08 11:25 Brief and progress created by manager.\n- 2026-12-08 Executor started (msg #6). Created sandbox/hello.txt with \"dispatch ok\".\n- 2026-12-08 Asked the person for 2nd-line word (NEEDS_INPUT). Answer (msg #8): \"done\". Added as line 2.\n\n## Next\n- None. Handed off (msg #10): note in hand-off/2026-12-08-1126-test-dispatch-smoke-test-done.md. Commit locally only if the person asks.\n- 2026-12-08 11:37 Resumed from that note, checked hello.txt and found it unchanged. Handed off again (msg #12): note in hand-off/2026-12-08-1137-test-dispatch-handed-off-again.md.\n\n## Questions\n- (none)\n","ctx":"{\"ctx\":7,\"at\":\"2026-12-08T03:37:58.006Z\"}\n","reports":"{\"at\":\"2026-12-08T03:24:44.730Z\",\"session\":\"caef30cc-68f2-4182-b6e9-ad51cda2e1c3\",\"answer\":\"STATUS: NEEDS_INPUT #6\\nSummary:\\n- I created `E:\\\\manager-task\\\\test-dispatch\\\\sandbox\\\\hello.txt`. It has one line: \\\"dispatch ok\\\", and I checked it with cat.\\n- Nothing is committed yet.\\n- `progress.md` is updated, and the question below is also under \\\"## Questions\\\".\\n\\nQuestions:\\n1. 第 2 行要加哪個字？請回一個字（英文或中文都可以）。\"}\n{\"at\":\"2026-12-08T03:25:15.950Z\",\"session\":\"caef30cc-68f2-4182-b6e9-ad51cda2e1c3\",\"answer\":\"STATUS: DONE #8\\nSummary:\\n- `sandbox\\\\hello.txt` now has two lines: \\\"dispatch ok\\\" and \\\"done\\\". I checked the file contents with cat.\\n- I asked one NEEDS_INPUT question (#6) and added the person's answer (#8) as the second line, as the brief asks.\\n- `progress.md` is updated: the task is done and there are no open questions.\\n- Nothing is committed. The brief allows a local commit in the sandbox only after the person says yes; send \\\"Commit test-dispatch\\\" if he wants one.\"}\n{\"at\":\"2026-12-08T03:26:52.446Z\",\"session\":\"caef30cc-68f2-4182-b6e9-ad51cda2e1c3\",\"answer\":\"STATUS: HANDED_OFF #10\\nSummary:\\n- Hand-off note: `E:\\\\manager-task\\\\test-dispatch\\\\hand-off\\\\2026-12-08-1126-test-dispatch-smoke-test-done.md`\\n- The task was already done before the hand-off: `sandbox\\\\hello.txt` has two lines, \\\"dispatch ok\\\" and \\\"done\\\".\\n- `hello.txt` is not committed, and the sandbox repo has no commits yet.\\n- `progress.md` is updated with a pointer to the note.\\n- Nothing is left to do unless the person asks for a local commit. Push is not allowed by the brief.\"}\n{\"at\":\"2026-12-08T03:38:00.476Z\",\"session\":\"d1d9911f-6a4f-48ba-94e2-22cc19e5e98c\",\"answer\":\"STATUS: HANDED_OFF #12\\nSummary: The task was already done and nothing changed. `sandbox/hello.txt` has two lines, \\\"dispatch ok\\\" and \\\"done\\\", and is not committed yet. I updated progress.md and wrote the hand-off note.\\nNote: E:\\\\manager-task\\\\test-dispatch\\\\hand-off\\\\2026-12-08-1137-test-dispatch-handed-off-again.md\"}\n","given":"{\"count\":4}\n","claude":"# Task test-dispatch\n\n(Written by the dispatch mod each time the executor starts; changes here are not kept.)\n\nYou are the executor of task test-dispatch. This folder is its task folder: brief.md, progress.md, hand-off notes and reports.\n\nBefore anything else, read brief.md and progress.md in this folder, and the newest note in hand-off\\ if there is one.\n\nThe task's repo, added to this session: E:\\manager-task\\test-dispatch\\sandbox. Work there.\n","n1":"TASK: Smoke-test the dispatch mod: write sandbox/hello.txt, ask the person one question, apply the answer, report DONE.\n# Hand-off: test-dispatch smoke test done\n\n- Written: 2026-12-08 11:26, from the last 3 exchanges (all of them)\n- Project folder: E:\\manager-task\\test-dispatch\\sandbox\n- Task folder: E:\\manager-task\\test-dispatch\n- Git branch: main (no commits yet)\n\n## Where the work stands\nDone. sandbox/hello.txt has 2 lines: \"dispatch ok\", \"done\". NEEDS_INPUT (#6) was asked and answered (#8: \"done\"). STATUS: DONE was reported (#8). progress.md is up to date.\n\n## Next step\nNothing. If the person asks \"Commit test-dispatch\": prepare a local commit of hello.txt in the sandbox, return NEEDS_INPUT \"Commit?\", and commit only after his yes. Push is not allowed.\n\n## What the person wants\nA working manager ↔ executor loop proven in a throwaway sandbox. Reply in Traditional Chinese, brief, short tables.\n\n## Watch out\n- Touch nothing outside the sandbox (and the task folder's progress/hand-off files).\n- Commit only after the person's yes; never push.\n\n## Last 5 commits\n(none — the repo has no commits yet)\n\n## Not committed yet\n- ?? hello.txt\n\n## Files changed in these exchanges\n- sandbox/hello.txt (new)\n- progress.md (task folder)\n\n## SDD files\nNone (sandbox has no docs/sdd).\n","n2":"TASK: Smoke-test the dispatch mod: write sandbox/hello.txt, ask the person one question, apply the answer, report DONE.\n# Hand-off: test-dispatch handed off again\n\n- Written: 2026-12-08 11:37, from the last 2 exchanges (all of this session's)\n- Project folder: E:\\manager-task\\test-dispatch\\sandbox\n- Task folder: E:\\manager-task\\test-dispatch\n- Git branch: main (no commits yet)\n\n## Where the work stands\nDone, unchanged since the previous note (2026-12-08-1126-test-dispatch-smoke-test-done.md). This session resumed from that note, checked sandbox/hello.txt (2 lines: \"dispatch ok\", \"done\"; untracked) and did nothing else. Then the manager asked for a hand-off (#12).\n\n## Next step\nNothing. If the person asks \"Commit test-dispatch\": prepare a local commit of hello.txt in the sandbox, return NEEDS_INPUT \"Commit?\", and commit only after his yes. Push is not allowed.\n\n## What the person wants\nA working manager ↔ executor loop proven in a throwaway sandbox. Reply in Traditional Chinese, briefly, with short tables.\n\n## Watch out\n- Touch nothing outside the sandbox (and the task folder's progress/hand-off files).\n- Commit only after the person's yes; never push.\n\n## Last 5 commits\n(none: the repo has no commits yet)\n\n## Not committed yet\n- ?? hello.txt\n\n## Files changed in these exchanges\n- progress.md (task folder)\n- this note\n\n## SDD files\nNone (the sandbox has no docs/sdd).\n","tasks":"# Tasks\n\n| Id | Status | Where | Waiting on | Updated |\n|---|---|---|---|---|\n| test-dispatch | done | E:\\manager-task\\test-dispatch | — | 2026-12-08 11:40 |\n| IUW-2008 | needs you | E:\\wt\\IUW-2008（ES.NextJS.MemberSite，CA） | 暫停，延到下週（12/14 週）；Sam 回覆 + #14 問題 1–7 | 2026-12-08 12:02 |\n| IUW-2011 | running | E:\\wt\\IUW-2011-secrets | executor：在暫時 worktree 合併 staging-master 後跑 tsc、next build、docker build（#514，不動真分支）；合併前事項 Pat 跟 Sam 談 | 2026-12-08 22:40 |\n| jira-tidy | needs you | Jira IUW-2004/2008/2011–2016 | IUW-2011 票已精簡重寫，草稿已同步；Pat：下一張審哪張（2012–2016） | 2026-12-08 20:25 |\n| claude-tools | running | E:\\claude-tools\\claude-code-dispatch-standalone（+ claude-code-app-look） | executor：查「展開 test-dispatch 卡片後面板全空」（#519，急）；版面待 ✓；刪除任務 #512 問題 2–4 待答 | 2026-12-08 23:05 |\n\nStatus: `running`, `needs you`, `blocked`, `done`.\nEach task's details are in `tasks/<id>/` (`brief.md`, `progress.md`).\n"} as Record<string, string>
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\manager-task' })],
    ['C:\\Mgr\\tasks.md', d.tasks ?? ''],
    ['E:\\manager-task\\test-dispatch\\brief.md', d.brief ?? ''],
    ['E:\\manager-task\\test-dispatch\\progress.md', d.progress ?? ''],
    ['E:\\manager-task\\test-dispatch\\ctx.json', d.ctx ?? ''],
    ['E:\\manager-task\\test-dispatch\\reports.jsonl', d.reports ?? ''],
    ['E:\\manager-task\\test-dispatch\\reports-given.json', d.given ?? ''],
    ['E:\\manager-task\\test-dispatch\\CLAUDE.md', d.claude ?? ''],
    ['E:\\manager-task\\test-dispatch\\hand-off\\2026-12-08-1126-test-dispatch-smoke-test-done.md', d.n1 ?? ''],
    ['E:\\manager-task\\test-dispatch\\hand-off\\2026-12-08-1137-test-dispatch-handed-off-again.md', d.n2 ?? ''],
    ['C:\\Home\\.claude\\hand-off-places.json', JSON.stringify({ 'e:\\manager-task\\test-dispatch': { folder: 'E:\\manager-task\\test-dispatch\\hand-off', exchanges: 10, commits: 5, pending: true, files: true, sdd: true, sddFolder: 'docs/sdd', auto: 0 } })],
  ])
  const store = new Map<string, unknown>([['handoff', 'on'], ['delivered-reports', { 'test-dispatch': 4 }]])
  sessionEngine(on, 'C:\\Mgr', files, { store })
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' as const }] }))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  let pane = await $.ui.mount(PANE)
  await pane.press({ key: 'task-test-dispatch' })
  await settled()
  await pane.unmount()
  pane = await $.ui.mount(PANE)
  // Open: its panel on TASK (the session row), the keys, NOW / NEXT; on HAND-OFF, its settings.
  const taskShown = mergedTextsOf(await pane.findAll({ type: 'Text' }))
  for (const part of [' TASK ', ' HAND-OFF ', 'session  caef30cc · stopped', ' NOW ', ' NEXT ']) expect(taskShown).toContain(part)
  await pane.press({ key: 'panel-tab-handoff-test-dispatch' })
  await settled()
  await pane.unmount()
  pane = await $.ui.mount(PANE)
  const shown = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
  for (const part of [' » ', ' HAND-OFF ', 'notes    …\\test-dispatch\\hand-off', 'steps    last 10 steps', 'commits  5 commits', 'auto     off', ' NOW ', ' NEXT ']) expect(shown).toContain(part)
  expect(shown.some(one => one.startsWith('This card could not be drawn'))).toBe(false)
  await pane.unmount()
  const bad: string[] = []
  // A few widths (the narrowest the pane draws, the old and the new default, wide ones), focused and not: each mount is a full draw.
  for (const columns of [20, 44, 53, 80, 200]) {
    for (const isFocused of [false, true]) {
      const one = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columns, isFocused } })
      await one.drawn().catch(error => bad.push(columns + ' ' + isFocused + ' ' + String(error)))
      await one.unmount()
    }
  }
  expect(bad).toEqual([])

  // /dispatch close: no card open.
  await $.command.run({ command: 'dispatch', args: 'close', ...RUN })
  await settled()
  pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Text', text: ' NOW ' })).toEqual([])
  expect(await pane.find({ type: 'Text', text: ' ▾ ' })).toBeDefined()
  expect(await pane.findAll({ type: 'Text', text: ' ▴ ' })).toEqual([])
  await pane.unmount()
})

test('DELETE in the open card (once 🗑 on the row): dim while delete would be refused; pressed, one question with the repo warning; yes stops the idle session, moves the folder to _trash, takes the row out, clears the counts and the mod-made hand-off entry, never the repo', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl', `${JSON.stringify({ at: '2026-12-08T01:00:00Z', session: CA_SESSION, answer: 'STATUS: DONE #5' })}\n`)
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\reports-given.json', '{"count":1}')
  const places = { 'c:\\mgr\\tasks\\ca-graphmail': { folder: 'C:\\Mgr\\tasks\\CA-graphmail\\hand-off', madeBy: 'dispatch' }, 'e:\\wt\\ca-be': 'E:\\wt\\CA-be\\hand-off' }
  files.set('C:\\Home\\.claude\\hand-off-places.json', JSON.stringify(places))
  const store = new Map<string, unknown>([['delivered-reports', { 'ca-graphmail': 1 }], ['ref-sent', { 'ca-graphmail': 5, 'iuw-2011-secrets': 3 }]])
  const listed: Record<string, unknown>[] = [{ id: '1a2b3c4d', name: 'dispatch-CA-graphmail', sessionId: CA_SESSION, pid: 9, status: 'busy' }]
  const toasts: string[] = []
  const { runs } = sessionEngine(on, 'C:\\Mgr', files, { store, listed, toasts })
  const fills: string[] = []
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  const asked: string[] = []
  let answer = 'Not now'
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: answer } } } as never
  })
  const look = async (): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
    await settled()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // The card rows keep only 🤝, ✓ and ↑: no 📸, no 🗑, no delete key on any closed card.
  let pane = await $.ui.mount(PANE)
  const rowTexts = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
  expect(rowTexts.filter(text => text === ' 📸 ' || text === ' 🗑 ')).toEqual([])
  expect(await pane.findAll({ type: 'Button', key: 'delete-hand-off-repos' })).toHaveLength(0)
  // No frame line round the sections (each has its own); the gap it took stays: two cells each side, a row above and below.
  const frame = (await pane.find({ type: 'Box', key: 'pane-frame' }))?.props
  expect([frame?.borderStyle, frame?.paddingX, frame?.paddingY]).toEqual([undefined, 2, 1])
  await pane.unmount()
  // Its session works: open, its card's DELETE is dim, no press; another open card's is a key.
  await look()
  pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Button', key: 'delete-CA-graphmail' })).toHaveLength(0)
  // Dim: the whole row grey (chip and glyph), no key.
  expect((await pane.findAll({ type: 'Text', text: ' DELETE   ' })).map(one => one.props.backgroundColor)).toEqual(['#4a5060'])
  await pane.unmount()
  await $.command.run({ command: 'dispatch', args: 'show hand-off-repos', ...RUN })
  await settled()
  pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Button', key: 'delete-hand-off-repos' })).toHaveLength(1)
  // A live DELETE: its chip red (a destructive action), its glyph ✕ red.
  const deleteLabel = await pane.find({ type: 'Text', text: ' DELETE   ' })
  expect(deleteLabel?.props?.backgroundColor).toBe('#e5534b')
  expect((await pane.find({ type: 'Text', text: ' \u2715 ' }))?.props?.color).toBe('#e5534b')
  await pane.unmount()

  // A commit plan waiting: still dim, though the session is idle now.
  listed[0] = { ...listed[0], status: 'idle' }
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\commit-plan.json', JSON.stringify({ repo: 'E:\\wt\\CA-be', branch: 'main', head: 'abcdef1', files: ['a'], message: 'm', author: 'a <a@b>' }))
  await look()
  pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Button', key: 'delete-CA-graphmail' })).toHaveLength(0)
  await pane.unmount()

  // No plan: pressable. "Not now": nothing changes.
  files.delete('C:\\Mgr\\tasks\\CA-graphmail\\commit-plan.json')
  await look()
  pane = await $.ui.mount(PANE)
  await pane.press({ key: 'delete-CA-graphmail' })
  await settled()
  await pane.unmount()
  expect(asked[0]).toContain('Delete the task CA-graphmail?')
  expect(asked[0]).toContain('Its executor session (dispatch-CA-graphmail) is stopped.')
  expect(asked[0]).toMatch(/Its folder moves to C:\\Mgr\\tasks\\_trash\\CA-graphmail-\d{4}-\d\d-\d\d-\d{4} /)
  expect(asked[0]).toContain('Never touched: the repo, worktree and branches, refs.md, the snapshots.')
  expect(asked[0]).toContain('E:\\wt\\CA-be: git could not read it')
  expect(toasts.at(-1)).toBe('CA-graphmail: not deleted (your answer)')
  expect(files.has('C:\\Mgr\\tasks\\CA-graphmail\\brief.md')).toBe(true)

  // Yes: the session stopped, the folder in the trash, the row gone, the counts and the mod's entry cleared; the repo's entry and the others' counts kept.
  answer = 'Delete'
  pane = await $.ui.mount(PANE)
  await pane.press({ key: 'delete-CA-graphmail' })
  await settled()
  await pane.unmount()
  expect(runs.some(one => one.argv[0] === 'claude' && one.argv[1] === 'stop' && one.argv[2] === '1a2b3c4d')).toBe(true)
  expect(files.has('C:\\Mgr\\tasks\\CA-graphmail\\brief.md')).toBe(false)
  const moved = [...files.keys()].filter(path => /^C:\\Mgr\\tasks\\_trash\\CA-graphmail-\d{4}-\d\d-\d\d-\d{4}\\/.test(path)).map(path => path.replace(/^.*\\/, '')).sort()
  expect(moved).toEqual(['brief.md', 'progress.md', 'reports-given.json', 'reports.jsonl'])
  expect(files.get('C:\\Mgr\\tasks.md')).not.toContain('CA-graphmail')
  expect(files.get('C:\\Mgr\\tasks.md')).toContain('| hand-off-repos |')
  expect(JSON.parse(files.get('C:\\Home\\.claude\\hand-off-places.json') ?? '{}')).toEqual({ 'e:\\wt\\ca-be': 'E:\\wt\\CA-be\\hand-off' })
  expect(store.get('delivered-reports')).toEqual({})
  expect(store.get('ref-sent')).toEqual({ 'iuw-2011-secrets': 3 })
  expect(fills.at(-1)).toMatch(/^\[CA-graphmail\] deleted: folder moved to C:\\Mgr\\tasks\\_trash\\CA-graphmail-\d{4}-\d\d-\d\d-\d{4} \(by DELETE\)$/)
  expect(toasts.at(-1)).toMatch(/^CA-graphmail: deleted, folder in /)
  // git was only read; nothing ran in the repo but status.
  expect(runs.filter(one => one.argv[0] === 'git').every(one => one.argv[1] === 'status')).toBe(true)
  pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Button', key: 'delete-CA-graphmail' })).toHaveLength(0)
  await pane.unmount()
})

test('ARCHIVE in the open card, for a done task only (dim otherwise, and where delete would be refused): one question with the archive.md row; yes stops the session, moves the folder to _archive, adds the row (Jira link, branch, outcome from the brief, else progress.md, else the Waiting on cell), takes the task row out', async ($, on) => {
  const files = sessionFiles()
  const dir = 'C:\\Mgr\\tasks\\hand-off-repos'
  files.set(`${dir}\\brief.md`, '# hand-off-repos\n\n- Jira: https://example.atlassian.net/browse/HO-7\n- Repo / worktree: C:\\Users\\me\\claude-code-hand-off\n- Branch: hand-off-repos-fix (merged into staging-master and master 12-09; worktree removed)\n')
  files.set(`${dir}\\progress.md`, '# Progress\n\n## Now\n- Released v2 | both repos; nothing left.\n- second line\n\n## Next\n- none\n')
  const toasts: string[] = []
  sessionEngine(on, 'C:\\Mgr', files, { toasts })
  const fills: string[] = []
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  const asked: string[] = []
  let answer = 'Not now'
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: answer } } } as never
  })
  const show = async (id: string): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: `show ${id}`, ...RUN })
    await settled()
  }
  const press = async (key: string): Promise<void> => {
    const pane = await $.ui.mount(PANE)
    const before = toasts.length
    await pane.press({ key })
    for (let turn = 0; turn < 400 && toasts.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // CA-graphmail is not done: its open card's ARCHIVE is dim, no press; SNAPSHOT and DELETE are keys.
  await show('CA-graphmail')
  let pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Button', key: 'archive-CA-graphmail' })).toHaveLength(0)
  expect((await pane.findAll({ type: 'Text', text: ' ARCHIVE  ' })).map(one => one.props.backgroundColor)).toEqual(['#4a5060'])
  expect(await pane.findAll({ type: 'Button', key: 'snapshot-CA-graphmail' })).toHaveLength(1)
  expect(await pane.findAll({ type: 'Button', key: 'delete-CA-graphmail' })).toHaveLength(1)
  // The keys sit right under the card's header: before its folder line and the rest.
  const order = mergedTextsOf(await pane.findAll({ type: 'Text' }))
  expect(order.indexOf(' SNAPSHOT ')).toBeGreaterThan(-1)
  expect(order.indexOf('where    E:\\wt\\CA-be')).toBeGreaterThan(-1)
  expect(order.indexOf('where    E:\\wt\\CA-be')).toBeLessThan(order.indexOf(' SNAPSHOT '))
  // SNAPSHOT, ARCHIVE and DELETE: a row each, in that order, each with the folder it sends the task to (the snapshots under the task root, _archive and _trash beside the task folder) and its glyph.
  const rowAt = (name: string) => order.indexOf(name)
  expect([rowAt(' SNAPSHOT '), rowAt(' ARCHIVE  '), rowAt(' DELETE   ')]).toEqual([rowAt(' SNAPSHOT '), rowAt(' SNAPSHOT ') + 3, rowAt(' SNAPSHOT ') + 6])
  expect([order[rowAt(' SNAPSHOT ') + 2], order[rowAt(' ARCHIVE  ') + 2], order[rowAt(' DELETE   ') + 2]]).toEqual([' \u25ce ', ' \u25a4 ', ' \u2715 '])
  expect(order[rowAt(' ARCHIVE  ') + 1]?.trim()).toBe('C:\\Mgr\\tasks\\_archive')
  expect(order[rowAt(' DELETE   ') + 1]?.trim()).toBe('C:\\Mgr\\tasks\\_trash')
  await pane.unmount()

  // hand-off-repos is done: a key. No "- Outcome:" line yet: the question's row takes progress.md's first Now line (a pipe made safe for the table).
  await show('hand-off-repos')
  await press('archive-hand-off-repos')
  expect(asked[0]).toContain('Archive the finished task hand-off-repos?')
  expect(asked[0]).toMatch(/Its folder moves to C:\\Mgr\\tasks\\_archive\\hand-off-repos-\d{4}-\d\d-\d\d-\d{4}\./)
  expect(asked[0]).toContain('This row is added to C:\\Mgr\\archive.md:')
  expect(asked[0]).toContain('| [HO-7](https://example.atlassian.net/browse/HO-7) | hand-off-repos-fix | Released v2 / both repos; nothing left. |')
  expect(toasts.at(-1)).toBe('hand-off-repos: not archived (your answer)')
  expect(files.has(`${dir}\\brief.md`)).toBe(true)
  // No progress.md either: the tasks.md "Waiting on" cell ("-" here).
  files.delete(`${dir}\\progress.md`)
  await show('hand-off-repos')
  await press('archive-hand-off-repos')
  expect(asked.at(-1)).toContain('| hand-off-repos-fix | - |')

  // With "- Outcome:" in the brief, and yes: the folder in _archive, the row added under a new archive.md's head, the task row gone, the prompt says it.
  files.set(`${dir}\\brief.md`, `${files.get(`${dir}\\brief.md`) ?? ''}- Outcome: Hand-off notes per repo, shipped in v2\n`)
  answer = 'Archive'
  await show('hand-off-repos')
  await press('archive-hand-off-repos')
  expect(files.has(`${dir}\\brief.md`)).toBe(false)
  const moved = [...files.keys()].find(path => /^C:\\Mgr\\tasks\\_archive\\hand-off-repos-\d{4}-\d\d-\d\d-\d{4}\\brief\.md$/.test(path)) ?? ''
  expect(moved).not.toBe('')
  const archive = files.get('C:\\Mgr\\archive.md') ?? ''
  expect(archive.startsWith('# Archive\n')).toBe(true)
  expect(archive).toContain('| Id | Closed | Ticket | Branch | Outcome | Folder |')
  // The Branch cell is the branch name alone: the brief line's notes ("(merged into …)") are left out.
  expect(archive).not.toContain('merged into')
  expect(archive).toMatch(/\| hand-off-repos \| \d{4}-\d\d-\d\d \d\d:\d\d \| \[HO-7\]\(https:\/\/example\.atlassian\.net\/browse\/HO-7\) \| hand-off-repos-fix \| Hand-off notes per repo, shipped in v2 \| C:\\Mgr\\tasks\\_archive\\hand-off-repos-\d{4}-\d\d-\d\d-\d{4} \|\n$/)
  expect(files.get('C:\\Mgr\\tasks.md')).not.toContain('| hand-off-repos |')
  expect(fills.at(-1)).toMatch(/^\[hand-off-repos\] archived: folder moved to C:\\Mgr\\tasks\\_archive\\hand-off-repos-\d{4}-\d\d-\d\d-\d{4} \(by ARCHIVE\)$/)
  expect(toasts.at(-1)).toMatch(/^hand-off-repos: archived, folder in /)
  // The manager's rules say what ARCHIVE and DELETE do, and to write "- Outcome:" when a task is done.
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('ARCHIVE in a done task\'s open card')
  expect(rules).toContain('DELETE in a task\'s open card')
  expect(rules).toContain('- Outcome: <one line')
  expect(rules).toContain('the SNAPSHOT key in a task\'s open card')
})

test('notes: notes.md parsed (date, task, 📌, text; other lines left out); NOTES, in its own box under the FOLDER panel, shows its count and the pinned ones, ▼ opens the rest, ＋ starts /dispatch note; 📌 pins, ✕ moves a note to notes-deleted.md, a press shows it whole; a task with a note gets 📝; /dispatch note adds one', async ($, on) => {
  const files = sessionFiles()
  const long = 'the rotation runbook for the ClientSecret, with every step written out so it is far too long for one row of the pane'
  files.set('C:\\Mgr\\notes.md', ['# Notes', '', 'Some words that are not a note.', '- 2026-12-09 [CA-graphmail] 📌 主管的執行時取 key 腳本（容器/docker/node 三層），晚點討論', `- 2026-12-08 ${long}`, '- not a date line', ''].join('\n'))
  sessionEngine(on, 'C:\\Mgr', files)
  const fills: string[] = []
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  const texts = async (): Promise<string[]> => {
    const pane = await $.ui.mount(PANE)
    const found = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
    await pane.unmount()

    return found
  }
  const press = async (key: string): Promise<void> => {
    const pane = await $.ui.mount(PANE)
    await pane.press({ key })
    await settled()
    await pane.unmount()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // Closed: the header with both notes counted, the pinned note alone; the card of its task carries 📝.
  let shown = await texts()
  expect(shown).toContain('NOTES (2) ▼')
  // The CJK note: one row at the real width (53 columns: its text has 35 cells), cut by terminal cells, not characters, with … and a ▸ key; its text is no key (no inverted block under the pointer).
  const cells = (text: string): number => [...text].reduce((sum, char) => sum + (/[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿가-힣＀-｠]/u.test(char) ? 2 : 1), 0)
  const cjk = shown.find(one => one.startsWith('12-09 CA-graphmail · 主管')) ?? ''
  expect(cjk.endsWith('…')).toBe(true)
  expect(cells(cjk)).toBeLessThanOrEqual(35)
  expect(cells(cjk)).toBeGreaterThanOrEqual(33)
  const keys = await $.ui.mount(PANE)
  expect(((await keys.findAll({ type: 'Button' })) as unknown as { key?: string }[]).map(one => one.key).filter(key => key?.startsWith('note-'))).toEqual(['note-pin-0', 'note-text-0', 'note-delete-0'])
  expect((await keys.find({ type: 'Text', text: ' ▸ ' }))).toBeDefined()
  await keys.unmount()
  expect(shown.some(one => one.includes('rotation runbook'))).toBe(false)
  expect(shown.some(one => /^ CA-gra.*✎ $/.test(one))).toBe(true)
  expect(shown.some(one => /^ hand-off.*✎ $/.test(one))).toBe(false)
  // The notes sit right under the FOLDER panel, above the task part (counters, strip, NEW TASK and RESTORE, cards), in a dim rounded box of their own.
  const notesAt = shown.findIndex(one => one.startsWith('NOTES'))
  expect(notesAt).toBeGreaterThan(shown.indexOf(' FOLDER '))
  expect(notesAt).toBeLessThan(shown.indexOf('need you'))
  expect(notesAt).toBeLessThan(shown.findIndex(one => one.includes('NEW TASK')))
  const box = await $.ui.mount(PANE)
  // 0.1.23: a blackboard: a wooden frame in two tones (half blocks above and below, a cell each side), the board's ground, a chalk stroke under the title, a tray with chalk and an eraser.
  expect((await box.find({ type: 'Box', key: 'notes' }))?.props.borderStyle).toBeUndefined()
  for (const key of ['notes-frame-top', 'notes-head', 'notes-stroke', 'notes-dust', 'notes-tray', 'notes-frame-bottom']) expect(await box.find({ type: 'Box', key })).toBeDefined()
  expect((await box.findAll({ type: 'Box' })).filter(one => one.props.backgroundColor === '#1e2a24').length).toBeGreaterThan(3)
  expect((await box.find({ type: 'Box', key: 'notes-head-l' }))?.props.backgroundColor).toBe('#8a5a36')
  expect((await box.find({ type: 'Box', key: 'notes-head-r' }))?.props.backgroundColor).toBe('#5a3820')
  const tray = ((await box.findAll({ type: 'Text' })) as { text?: string; props: { color?: string; backgroundColor?: string } }[]).filter(one => one.props.backgroundColor === '#8a5a36').map(one => [one.text, one.props.color])
  expect(tray).toEqual([['▀▀▀▀▀▀', '#f0efe6'], ['▀▀▀▀', '#77716a']])
  // Every glyph of the board is one cell (half blocks, shades, a box-drawing stroke): no emoji, nothing full-width.
  const board = ((await box.findAll({ type: 'Text' })) as { text?: string; props: { color?: string } }[]).filter(one => ['#8a5a36', '#5a3820', '#33433a', '#f0efe6', '#77716a'].includes(String(one.props.color))).map(one => one.text ?? '').join('')
  expect(board).toMatch(/[░▒]/)
  expect([...board].every(char => cellsOf(char) <= 1)).toBe(true)
  // ＋ on the header puts "/dispatch note " in the prompt for the person to finish.
  await box.press({ key: 'notes-add' })
  await settled()
  await box.unmount()
  expect(fills.at(-1)).toBe('/dispatch note ')

  // ▼: the unpinned note too, cut to one row; pressed, whole.
  await press('notes-toggle')
  const pane = await $.ui.mount(PANE)
  expect((await pane.find({ type: 'Text', text: 'NOTES (2) ▲' }))).toBeDefined()
  expect(await pane.find({ type: 'Text', text: `12-08 · ${long}` })).toBeUndefined()
  expect((await pane.find({ type: 'Text', text: /^12-08 · the rotation runbook.*…$/ }))).toBeDefined()
  // 0.1.23: each note starts with its pushpin ●, red while pinned, chalk-gray when not.
  expect((await pane.findAll({ type: 'Text', text: ' ● ' })).map(one => one.props.color)).toEqual(['#d9584a', '#98a39a'])
  await pane.unmount()
  await press('note-text-1')
  const whole = await $.ui.mount(PANE)
  expect((await whole.find({ type: 'Text', text: `12-08 · ${long}` }))?.props.wrap).toBe('wrap')
  await whole.unmount()

  // 📌 on the second: pinned in notes.md; ✕ on the first: out of notes.md, into notes-deleted.md with the time.
  await press('note-pin-1')
  expect(files.get('C:\\Mgr\\notes.md')).toContain(`- 2026-12-08 📌 ${long}`)
  await press('note-delete-0')
  expect(files.get('C:\\Mgr\\notes.md')).not.toContain('主管')
  expect(files.get('C:\\Mgr\\notes.md')).toContain('Some words that are not a note.')
  expect(files.get('C:\\Mgr\\notes-deleted.md')).toMatch(/\n- \d{4}-\d\d-\d\d \d\d:\d\d \| 2026-12-09 \[CA-graphmail\] 📌 主管的執行時取 key 腳本/)
  shown = await texts()
  expect(shown).toContain('NOTES (1) ▲')
  expect(shown.some(one => /^ CA-gra.*✎ $/.test(one))).toBe(false)

  // Closed again: the pinned note still shows.
  await press('notes-toggle')
  shown = await texts()
  expect(shown.some(one => one.includes('rotation runbook'))).toBe(true)

  // /dispatch note, with a task and without.
  const said = ((await $.command.run({ command: 'dispatch', args: 'note [hand-off-repos] check the README', ...RUN })) as { text?: string }).text ?? ''
  expect(said).toMatch(/^Noted in C:\\Mgr\\notes\.md: \d{4}-\d\d-\d\d \[hand-off-repos\] check the README$/)
  await $.command.run({ command: 'dispatch', args: 'note call Sam', ...RUN })
  expect(files.get('C:\\Mgr\\notes.md')).toMatch(/\n- \d{4}-\d\d-\d\d call Sam\n$/)
  shown = await texts()
  expect(shown).toContain('NOTES (3) ▼')
  expect(shown.some(one => /^ hand-off.*✎ $/.test(one))).toBe(true)

  // The manager's rules say where notes are and what 記一下 means.
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('C:\\Mgr\\notes.md')
  expect(rules).toContain('記一下')
  expect(rules).toContain('C:\\Mgr\\notes-deleted.md')
})

test('an open card whose progress.md is huge (a 50,000-character Now, 120 questions, as claude-tools\' was when its card blanked the pane) stays far under the engine\'s 100,000-character drawing bound: NOW cut to its first lines, ASK to its first 5 questions', async ($, on) => {
  const files = sessionFiles()
  const now = Array.from({ length: 400 }, (_, at) => `2026-12-09 [#${700 + at}]: step ${at} done; tests pass, the install matches, nothing pushed, waiting for the person.`).join('\n')
  const questions = Array.from({ length: 120 }, (_, at) => `- ${at}. Press ✓ to commit step ${at}? ${'x'.repeat(150)}`).join('\n')
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\progress.md', `# Progress: CA-graphmail\n\n## Now\n${now}\n\n## Next\n- More.\n\n## Questions\n${questions}\n`)
  expect(now.length).toBeGreaterThan(40_000)
  sessionEngine(on, 'C:\\Mgr', files)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  await settled()
  let pane = await $.ui.mount(PANE)
  const tree = await pane.drawn()
  const shown = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
  expect(JSON.stringify(tree).length).toBeLessThan(40_000)
  const nowText = shown.find(one => one.startsWith('2026-12-09 [#700]')) ?? ''
  expect(nowText.length).toBeLessThanOrEqual(602)
  expect(nowText.endsWith(' …')).toBe(true)
  expect(shown).toContain(' ASK 120 ')
  // The ASK tab: its first 5 questions and how many more.
  await pane.press({ key: 'progress-tab-ask-CA-graphmail' })
  await settled()
  await pane.unmount()
  pane = await $.ui.mount(PANE)
  const asked = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
  expect(JSON.stringify(await pane.drawn()).length).toBeLessThan(40_000)
  await pane.unmount()
  expect(asked.filter(one => /^\d+\. \d+\. Press ✓/.test(one))).toHaveLength(5)
  expect(asked).toContain('… 115 more questions in progress.md')

  // The ways back without a restart: /dispatch show <no such task> and /dispatch close both close every card, and say so.
  const run = async (args: string): Promise<string> => ((await $.command.run({ command: 'dispatch', args, ...RUN })) as { text?: string }).text ?? ''
  const isOpen = async (): Promise<boolean> => {
    const one = await $.ui.mount(PANE)
    const open = (await one.findAll({ type: 'Text', text: ' ▴ ' })).length > 0
    await one.unmount()

    return open
  }
  expect(await isOpen()).toBe(true)
  expect(await run('show none')).toBe('No task "none": every card is closed.')
  expect(await isOpen()).toBe(false)
  expect(await run('show CA-graphmail')).toBe('The pane shows CA-graphmail, its card open.')
  expect(await isOpen()).toBe(true)
  expect(await run('close')).toBe('Every card is closed.')
  expect(await isOpen()).toBe(false)
})

test('a control character in a task\'s files (a form feed from "E:\\wt\\fe-keys" written with one backslash, an escape, a bell) never blanks the pane: every text drawn is made drawable (shown as U+FFFD; a CRLF\'s CR dropped), the open card is drawn and its keys still work', async ($, on) => {
  // The rule alone.
  expect(drawableText('E:\\wt\fe-keys\r\nnext \u001b[31mred\u0007\tend\r')).toBe('E:\\wt\uFFFDe-keys\nnext \uFFFD[31mred\uFFFD\tend')
  const kept = { type: 'Text', props: { color: '#fff' }, children: ['plain'] }
  expect(drawableOf(kept)).toBe(kept)
  expect(drawableOf({ type: 'Button', props: { label: 'a\fb' }, children: [{ type: 'Text', children: ['c\u0000d'] }] })).toEqual({ type: 'Button', props: { label: 'a\uFFFDb' }, children: [{ type: 'Text', children: ['c\uFFFDd'] }] })

  // As on 2026-12-14: the card of a task whose progress.md holds form feeds, opened.
  const files = sessionFiles()
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\progress.md', '# Progress: CA-graphmail\r\n\r\n## Now\r\n- E:\\wt\fe-keys-broker, branch fe-keys/broker (local test only).\r\n- E:\\wt\fe-keys-env \u001b[1mready\u0007\r\n\r\n## Next\r\n- Commit\f it.\r\n\r\n## Questions\r\n- Push\u000b now?\r\n')
  sessionEngine(on, 'C:\\Mgr', files)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  await settled()
  const texts = async (): Promise<string[]> => {
    const pane = await $.ui.mount(PANE)
    const found = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
    await pane.unmount()

    return found
  }
  const control = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/
  let shown = await texts()
  expect(shown.filter(one => control.test(one))).toEqual([])
  expect(shown.some(one => one.includes('E:\\wt\uFFFDe-keys-broker'))).toBe(true)
  expect(shown).toContain(' ▴ ')
  // The keys of the cleaned drawing still work: the ASK tab, then its question, cleaned too.
  {
    const pane = await $.ui.mount(PANE)
    await pane.press({ key: 'progress-tab-ask-CA-graphmail' })
    await settled()
    await pane.unmount()
  }
  shown = await texts()
  expect(shown.filter(one => control.test(one))).toEqual([])
  expect(shown.some(one => one.includes('Push\uFFFD now?'))).toBe(true)
})

test('one read of the session list serves each look: the cards and the secretary tab share it; stopping reads it fresh, and the next look reads it again', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Mgr\\secretary\\session.json', JSON.stringify({ sessionId: 'abcd0000-0000-0000-0000-000000000001' }))
  const listed: Record<string, unknown>[] = [
    { id: '5ec00001', name: 'dispatch-secretary', sessionId: 'abcd0000-0000-0000-0000-000000000001', pid: 3, status: 'idle' },
    { id: '1a2b3c4d', name: 'dispatch-CA-graphmail', sessionId: CA_SESSION, pid: 9, status: 'idle' },
  ]
  const { runs } = sessionEngine(on, 'C:\\Mgr', files, { listed })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'tab secretary', ...RUN })
  await settled()
  const reads = (): number => runs.filter(run => run.argv[0] === 'claude' && run.argv[1] === 'agents').length

  // /dispatch looks at the cards' sessions and refreshes the secretary tab: one read for both, each time.
  let before = reads()
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(reads() - before).toBe(1)
  before = reads()
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(reads() - before).toBe(1)

  // Stopping reads the list fresh, and its `claude stop` clears the shared one: the next look reads again at once.
  before = reads()
  expect(String((await $.tool.call({ tool: 'mcp__dispatch__stop_executor', task: 'CA-graphmail' } as never)).result ?? '')).toContain('Stopped dispatch-CA-graphmail')
  expect(reads() - before).toBe(1)
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(reads() - before).toBe(2)
})

test('a task with several repos: the brief lists them numbered under the Repo line (old one-path and comma forms still read); a plan as a list commits them as one unit: all checked first, asked once, committed in order', async ($, on) => {
  const [front, back] = ['E:\\wt\\IUW-2012-client-ip', 'E:\\wt\\IUW-2012-backend']
  const files = briefFiles()
  files.set('C:\\Mgr\\tasks\\hand-off-repos\\brief.md', `# hand-off-repos\n\n- Repo / worktree:\n  1. ${front}\n  2. ${back} (the API)\n- Branch: main\n`)
  const toasts: string[] = []
  const asked: string[] = []
  const fills: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const repos: Record<string, TwoRepo> = {
    [front]: { head: 'aaaa'.repeat(10), branch: 'main', changes: ['src/ip.ts'], ahead: 0 },
    [back]: { head: 'bbbb'.repeat(10), branch: 'main', changes: ['api/ip.cs'], ahead: 0 },
  }
  const calls: { argv: string[]; cwd?: string }[] = []
  twoRepoGit(on, repos, calls)
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: 'Commit' } } } as never
  })
  const entry = (repo: string, file: string, message: string) => ({ repo, branch: 'main', head: repos[repo]?.head ?? '', files: [file], hashes: pinsOf([file]), message, author: { name: 'newlife70723', email: 'newlife70723@users.noreply.github.com' } })
  const planPath = 'C:\\Mgr\\tasks\\hand-off-repos\\commit-plan.json'
  const press = async (): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const before = toasts.length
    await pane.press({ key: 'commit-hand-off-repos' })
    for (let turn = 0; turn < 400 && toasts.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // Both repos of the numbered list are read (the words after a path left out): ✓ lights from their changes.
  const read = new Set(calls.filter(one => one.argv.join(' ') === 'git status --porcelain=v2 --branch').map(one => one.cwd))
  expect([...read].sort()).toEqual([back, front].sort())

  // One entry that does not check out (the backend moved since the plan): nothing asked, nothing committed in either repo.
  files.set(planPath, JSON.stringify([entry(front, 'src/ip.ts', 'Client IP: front'), { ...entry(back, 'api/ip.cs', 'Client IP: API'), head: 'dddd'.repeat(10) }]))
  await press()
  expect(toasts.at(-1)).toBe(`hand-off-repos: not committed (in no repo; the plan's repos are one unit): ${back}: the repo moved since the plan (plan main at dddddddd, repo main at bbbbbbbb). Ask the executor for a new plan.`)
  expect(asked).toHaveLength(0)
  expect(calls.some(one => one.argv.includes('commit'))).toBe(false)

  // A repo named twice, or a list entry that is not a plan: the file is wrong.
  files.set(planPath, JSON.stringify([entry(front, 'src/ip.ts', 'a'), { ...entry(front, 'src/ip.ts', 'b'), repo: front.toLowerCase() }]))
  await press()
  expect(toasts.at(-1)).toContain('a repo named twice')
  files.set(planPath, JSON.stringify([entry(front, 'src/ip.ts', 'a'), 'not a plan']))
  await press()
  expect(toasts.at(-1)).toContain('repo 2: not a JSON object')

  // Both good: asked once with both repos, committed in the plan's order, the record keeps both shas.
  files.set(planPath, JSON.stringify([entry(front, 'src/ip.ts', 'Client IP: front'), entry(back, 'api/ip.cs', 'Client IP: API')]))
  await press()
  expect(asked).toHaveLength(1)
  expect(asked[0]).toContain('Commit in 2 repos, as one unit (all or none)?')
  expect(asked[0]).toContain(`Repo 1: ${front} (main)`)
  expect(asked[0]).toContain(`Repo 2: ${back} (main)`)
  expect(calls.filter(one => one.argv.includes('commit')).map(one => one.cwd)).toEqual([front, back])
  expect(toasts.at(-1)).toBe(`hand-off-repos: committed c0ffee1 in ${front}, c0ffee2 in ${back}`)
  expect(fills.at(-1)).toBe(`[hand-off-repos] committed c0ffee1 in ${front}, c0ffee2 in ${back} "Client IP: front" (by ✓, not pushed)`)
  expect(JSON.parse(files.get(planPath) ?? '{}').done).toEqual([`c0ffee1`.padEnd(40, '0'), `c0ffee2`.padEnd(40, '0')])
})

test('a plan of several repos is all or nothing: a commit failing part-way undoes the commits this press made (git reset --soft to the planned head, only while HEAD is still this press\'s commit); never a reset where it moved', async ($, on) => {
  const [front, back] = ['E:\\wt\\IUW-2012-client-ip', 'E:\\wt\\IUW-2012-backend']
  const files = briefFiles()
  files.set('C:\\Mgr\\tasks\\hand-off-repos\\brief.md', `# hand-off-repos\n\n- Repo / worktree:\n  1. ${front}\n  2. ${back}\n`)
  const toasts: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const fresh = (): Record<string, TwoRepo> => ({
    [front]: { head: 'aaaa'.repeat(10), branch: 'main', changes: ['src/ip.ts'], ahead: 0 },
    [back]: { head: 'bbbb'.repeat(10), branch: 'main', changes: ['api/ip.cs'], ahead: 0 },
  })
  let repos = fresh()
  const calls: { argv: string[]; cwd?: string }[] = []
  const failure: { step?: 'commit' | 'push' | 'dry-run'; repo?: string; moveHeadOf?: string } = { step: 'commit', repo: back }
  twoRepoGit(on, new Proxy({} as Record<string, TwoRepo>, { get: (_, key) => repos[key as string] }), calls, failure)
  on('prompt.fill', () => ({ isFilled: true }))
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''

    return { result: { answers: { [question]: 'Commit' } } } as never
  })
  const plan = () => JSON.stringify([front, back].map((repo, at) => ({ repo, branch: 'main', head: repos[repo]?.head ?? '', files: [at === 0 ? 'src/ip.ts' : 'api/ip.cs'], hashes: pinsOf([at === 0 ? 'src/ip.ts' : 'api/ip.cs']), message: 'Client IP', author: { name: 'newlife70723', email: 'newlife70723@users.noreply.github.com' } })))
  const planPath = 'C:\\Mgr\\tasks\\hand-off-repos\\commit-plan.json'
  const press = async (): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const before = toasts.length
    await pane.press({ key: 'commit-hand-off-repos' })
    for (let turn = 0; turn < 400 && toasts.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // The backend's commit fails: the frontend's commit of this press is undone, soft, to its planned head.
  files.set(planPath, plan())
  await press()
  expect(calls.filter(one => one.argv[1] === 'reset').map(one => [one.cwd, ...one.argv.slice(2)])).toEqual([[front, '--soft', 'aaaa'.repeat(10)]])
  expect(repos[front]?.head).toBe('aaaa'.repeat(10))
  expect(toasts.at(-1)).toBe(`hand-off-repos: not committed: git commit failed (exit 1): error: hook declined the commit in ${back}; ${front}: commit c0ffee1 undone (reset --soft to aaaaaaa; its files stay changed, staged)`)
  // The plan still waits (no done record), so the person can press again once the cause is fixed.
  expect(JSON.parse(files.get(planPath) ?? '{}')).not.toHaveProperty('done')

  // Again, but the frontend's HEAD moved meanwhile (another commit landed): it is not reset, and the toast says so.
  repos = fresh()
  calls.length = 0
  failure.moveHeadOf = front
  files.set(planPath, plan())
  await press()
  expect(calls.some(one => one.argv[1] === 'reset')).toBe(false)
  expect(toasts.at(-1)).toContain(`${front}: commit c0ffee2 kept (its HEAD is beef000 now, not this press's commit; not reset)`)

  // A first commit (the frontend had no commit; its plan's head null), undone: its branch has no commit again (the ref deleted while it names this press's commit), never a reset.
  repos = fresh()
  calls.length = 0
  delete failure.moveHeadOf
  repos[front] = { head: '', branch: 'main', changes: ['src/ip.ts'], ahead: 0, unborn: true }
  files.set(planPath, JSON.stringify((JSON.parse(plan()) as Record<string, unknown>[]).map((one, at) => (at === 0 ? { ...one, head: null } : one))))
  await press()
  const third = 'c0ffee3'.padEnd(40, '0')
  expect(calls.filter(one => one.argv[1] === 'update-ref').map(one => [one.cwd, ...one.argv.slice(2)])).toEqual([[front, '-d', 'refs/heads/main', third]])
  expect(calls.some(one => one.argv[1] === 'reset')).toBe(false)
  expect(repos[front]?.unborn).toBe(true)
  expect(toasts.at(-1)).toContain(`${front}: commit c0ffee3 undone (no commit again; its files stay changed, staged)`)
})

test('a push plan of several repos: a repo already on its remote is skipped; the others are tried with git push --dry-run first (one failing: nothing pushed), then pushed in order; a push failing part-way stops there and says what stays pushed (never forced)', async ($, on) => {
  const [front, back] = ['E:\\wt\\IUW-2012-client-ip', 'E:\\wt\\IUW-2012-backend']
  const files = briefFiles()
  files.set('C:\\Mgr\\tasks\\hand-off-repos\\brief.md', `# hand-off-repos\n\n- Repo / worktree: ${front}, ${back}\n`)
  const toasts: string[] = []
  const asked: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const fresh = (): Record<string, TwoRepo> => ({
    [front]: { head: 'aaaa'.repeat(10), branch: 'main', changes: [], ahead: 1 },
    [back]: { head: 'bbbb'.repeat(10), branch: 'main', changes: [], ahead: 1 },
  })
  let repos = fresh()
  const calls: { argv: string[]; cwd?: string }[] = []
  const failure: { step?: 'commit' | 'push' | 'dry-run'; repo?: string } = { step: 'dry-run', repo: back }
  twoRepoGit(on, new Proxy({} as Record<string, TwoRepo>, { get: (_, key) => repos[key as string] }), calls, failure)
  on('prompt.fill', () => ({ isFilled: true }))
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: 'Push' } } } as never
  })
  const planPath = 'C:\\Mgr\\tasks\\hand-off-repos\\push-plan.json'
  files.set(planPath, JSON.stringify([front, back].map(repo => ({ repo, branch: 'main', remote: 'origin' }))))
  const press = async (): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const before = toasts.length
    await pane.press({ key: 'push-hand-off-repos' })
    for (let turn = 0; turn < 400 && toasts.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  const pushes = () => calls.filter(one => one.argv[1] === 'push').map(one => [one.cwd, ...one.argv.slice(2)].join(' '))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // The backend's dry run fails: nothing pushed anywhere.
  await press()
  expect(asked[0]).toContain('Push 2 repos, in order?')
  expect(pushes()).toEqual([`${front} --dry-run origin refs/heads/main:refs/heads/main`, `${back} --dry-run origin refs/heads/main:refs/heads/main`])
  expect(toasts.at(-1)).toBe(`hand-off-repos: not pushed (in no repo): in ${back}: git push --dry-run failed (exit 1): ! [rejected] main -> main (fetch first)`)

  // The dry runs pass but the backend's push fails: the frontend's push stays, the toast says which is which; no --force anywhere.
  calls.length = 0
  failure.step = 'push'
  await press()
  expect(pushes()).toEqual([`${front} --dry-run origin refs/heads/main:refs/heads/main`, `${back} --dry-run origin refs/heads/main:refs/heads/main`, `${front} origin refs/heads/main:refs/heads/main`, `${back} origin refs/heads/main:refs/heads/main`])
  expect(toasts.at(-1)).toBe(`hand-off-repos: push stopped at ${back}: git push failed (exit 1): ! [rejected] main -> main (fetch first). Pushed (stays; a push is not taken back without forcing): ${front}. Not pushed: ${back}`)
  expect(calls.some(one => one.argv.some(arg => arg.startsWith('--force') || arg === '-f'))).toBe(false)

  // Pressed again once fixed: the frontend is already on its remote (skipped, said), the backend is pushed.
  calls.length = 0
  failure.step = undefined
  await press()
  expect(asked.at(-1)).toContain(`Already on the remote, skipped: ${front}`)
  expect(pushes()).toEqual([`${back} --dry-run origin refs/heads/main:refs/heads/main`, `${back} origin refs/heads/main:refs/heads/main`])
  expect(toasts.at(-1)).toBe(`hand-off-repos: pushed main of ${back} to origin`)
  repos = fresh()
})

test('after ↑ pushes a branch, its upstream is <remote>/<same name>: set where it had none or tracked another branch, said in the pushed line; left alone after a failed push; per repo for a list', async ($, on) => {
  const files = briefFiles()
  const toasts: string[] = []
  const fills: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  // IUW-2012-client-ip was made from origin/staging-master and still tracks it.
  const state: Parameters<typeof planGit>[1] = { head: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555', branch: 'IUW-2012-client-ip', ahead: 3, changes: [], pushed: false, upstream: 'origin/staging-master', failPush: true }
  const calls: { argv: string[]; stdin?: string; cwd?: string }[] = []
  planGit(on, state, calls)
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''

    return { result: { answers: { [question]: 'Push' } } } as never
  })
  const press = async (): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const before = toasts.length
    await pane.press({ key: 'push-hand-off-repos' })
    for (let turn = 0; turn < 400 && toasts.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  const planPath = 'C:\\Mgr\\tasks\\hand-off-repos\\push-plan.json'
  const branchRuns = () => calls.filter(one => one.argv[1] === 'branch').map(one => one.argv.slice(1).join(' '))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // The push fails: the upstream is not touched.
  files.set(planPath, JSON.stringify({ repo: 'C:\\Users\\me\\claude-code-hand-off', branch: 'IUW-2012-client-ip', remote: 'origin' }))
  await press()
  expect(toasts.at(-1)).toBe('hand-off-repos: not pushed: git push failed (exit 1): ! [rejected] (fetch first)')
  expect(branchRuns()).toEqual([])
  expect(state.upstream).toBe('origin/staging-master')

  // It works: the push goes to the branch of the same name (never the tracked one), then the upstream is set to it.
  state.failPush = false
  await press()
  expect(calls.filter(one => one.argv[1] === 'push').at(-1)?.argv).toEqual(['git', 'push', 'origin', 'refs/heads/IUW-2012-client-ip:refs/heads/IUW-2012-client-ip'])
  expect(branchRuns()).toEqual(['branch --set-upstream-to=origin/IUW-2012-client-ip IUW-2012-client-ip'])
  expect(state.upstream).toBe('origin/IUW-2012-client-ip')
  expect(fills.at(-1)).toBe('[hand-off-repos] pushed IUW-2012-client-ip to origin (upstream now origin/IUW-2012-client-ip, was origin/staging-master) (by ↑)')
  expect(toasts.at(-1)).toBe('hand-off-repos: pushed IUW-2012-client-ip to origin (upstream now origin/IUW-2012-client-ip, was origin/staging-master)')
})

test('a push plan as a list: each pushed repo gets its own upstream (none before: set, said "was none"; right already: left alone)', async ($, on) => {
  const [front, back] = ['E:\\wt\\IUW-2012-client-ip', 'E:\\wt\\IUW-2012-backend']
  const files = briefFiles()
  files.set('C:\\Mgr\\tasks\\hand-off-repos\\brief.md', `# hand-off-repos\n\n- Repo / worktree:\n  1. ${front}\n  2. ${back}\n- Branch: IUW-2012\n`)
  const toasts: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const repos: Record<string, TwoRepo> = {
    [front]: { head: 'aaaa'.repeat(10), branch: 'IUW-2012', changes: [], ahead: 1, upstream: 'origin/IUW-2012' },
    [back]: { head: 'bbbb'.repeat(10), branch: 'IUW-2012', changes: [], ahead: 1, upstream: null },
  }
  const calls: { argv: string[]; cwd?: string }[] = []
  twoRepoGit(on, repos, calls)
  on('prompt.fill', () => ({ isFilled: true }))
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''

    return { result: { answers: { [question]: 'Push' } } } as never
  })
  files.set('C:\\Mgr\\tasks\\hand-off-repos\\push-plan.json', JSON.stringify([front, back].map(repo => ({ repo, branch: 'IUW-2012', remote: 'origin' }))))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const pane = await $.ui.mount(PANE)
  const before = toasts.length
  await pane.press({ key: 'push-hand-off-repos' })
  for (let turn = 0; turn < 400 && toasts.length === before; turn++) await Promise.resolve()
  await settled()
  await pane.unmount()
  expect(calls.filter(one => one.argv[1] === 'branch').map(one => [one.cwd, ...one.argv.slice(1)].join(' '))).toEqual([`${back} branch --set-upstream-to=origin/IUW-2012 IUW-2012`])
  expect(repos[back]?.upstream).toBe('origin/IUW-2012')
  expect(toasts.at(-1)).toBe(`hand-off-repos: pushed IUW-2012 of ${front} to origin, IUW-2012 of ${back} to origin (upstream now origin/IUW-2012, was none)`)
})

test('the stale check and the status word the mod writes (pure): staleOf waits STALE_MS from the later of first seen quiet and the last message; working or a question in its own session is not stale; no session is "stopped", an idle one "idle"; rowWithStatusOf sets one row, keeps a BOM, CRLF and the other rows', () => {
  const row = (id: string, status: string): Task => ({ id, status, where: '', waiting: '', updated: '' })
  const tasks = [row('A', 'running'), row('B', 'running'), row('C', 'running'), row('D', 'running'), row('E', 'needs you'), row('F', 'done'), row('G', 'blocked'), row('H', '')]
  const live = { B: { status: 'idle' }, C: { status: 'busy' }, D: { status: 'idle', state: 'blocked' }, E: { status: 'idle' } }
  here.quietSince = {}
  here.sentAt = {}
  const t0 = 1_000_000
  // First look: the quiet ones (no session, idle; a row with no word is running) are seen, nothing stale yet; needs you, done, blocked are never looked at.
  expect(staleOf(tasks, live, t0)).toEqual({})
  expect(Object.keys(here.quietSince).sort()).toEqual(['A', 'B', 'H'])
  expect(staleOf(tasks, live, t0 + STALE_MS - 1)).toEqual({})
  // The quiet time is kept across looks: STALE_MS after it was first seen.
  expect(staleOf(tasks, live, t0 + STALE_MS)).toEqual({ A: 'stopped', B: 'idle', H: 'stopped' })
  // A message just given (or a hand-off): STALE_MS of grace from then.
  here.sentAt.A = t0 + STALE_MS
  expect(staleOf(tasks, live, t0 + STALE_MS + 1000)).toEqual({ B: 'idle', H: 'stopped' })
  expect(staleOf(tasks, live, t0 + 2 * STALE_MS)).toEqual({ A: 'stopped', B: 'idle', H: 'stopped' })
  // B works again: no longer stale, and its quiet time starts over when it stops working.
  expect(staleOf(tasks, { ...live, B: { status: 'busy' } }, t0 + 2 * STALE_MS + 1)).toEqual({ A: 'stopped', H: 'stopped' })
  expect(here.quietSince.B).toBeUndefined()
  expect(staleOf(tasks, live, t0 + 2 * STALE_MS + 2)).toEqual({ A: 'stopped', H: 'stopped' })
  expect(here.quietSince.B).toBe(t0 + 2 * STALE_MS + 2)
  here.quietSince = {}
  here.sentAt = {}

  // rowWithStatusOf: the row named (case ignored) gets the word and today's date; Waiting on only where given, a "|" in it made "/".
  const at = new Date(2026, 11, 15, 10, 0)
  const text = '\uFEFF# Tasks\r\n\r\n| Id | Status | Where | Waiting on | Updated |\r\n|---|---|---|---|---|\r\n| IUW-1 | needs you | E:\\wt\\a | Pat | 2026-12-01 |\r\n| CA-x | running | E:\\wt\\b | - | 2026-12-02 |\r\n'
  expect(rowWithStatusOf(text, 'iuw-1', 'running', undefined, at)).toBe(text.replace('| IUW-1 | needs you | E:\\wt\\a | Pat | 2026-12-01 |', '| IUW-1 | running | E:\\wt\\a | Pat | 2026-12-15 |'))
  expect(rowWithStatusOf(text, 'CA-x', 'needs you', '✉ DONE | #5', at)).toBe(text.replace('| CA-x | running | E:\\wt\\b | - | 2026-12-02 |', '| CA-x | needs you | E:\\wt\\b | ✉ DONE / #5 | 2026-12-15 |'))
  // Nothing to change, or no such row: undefined (the file is not written).
  expect(rowWithStatusOf(text, 'CA-x', 'running', undefined, at)).toBeUndefined()
  expect(rowWithStatusOf(text, 'IUW-2', 'running', undefined, at)).toBeUndefined()
  // LF files stay LF; a short row is filled out to five cells.
  expect(rowWithStatusOf('| Id | Status |\n| T | done |\n', 'T', 'running', undefined, at)).toBe('| Id | Status |\n| T | running |  |  | 2026-12-15 |\n')
})

test('the mod writes running and needs you itself: a delivered start_executor or send_executor sets the row to running, a held report sets needs you with "✉ <STATUS> #<n>" ("⚠ ✉ …" with a warning); a message not delivered changes nothing; a stale running row (staleOf) is drawn red, "stopped?" or "idle?"; the rules say who writes what', async ($, on) => {
  const files = sessionFiles()
  const reportsPath = 'C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl'
  const report = (answer: string): string => `${JSON.stringify({ at: '2026-12-15T01:00:00Z', session: CA_SESSION, answer })}\n`
  sessionEngine(on, 'C:\\Mgr', files)
  // 0.1.58: a held report's warnings gather a few seconds before their prompt: each look is two, 5 s apart on the engine's clock.
  let tick = Date.now()
  on('clock.now', () => ({ value: tick }))
  const look = async (): Promise<void> => {
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
    tick += 5_000
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }
  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, ...input } as never)).result ?? '')
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const rowOf = (id: string): string => (files.get('C:\\Mgr\\tasks.md') ?? '').split('\n').find(line => line.startsWith(`| ${id} |`)) ?? ''
  await look()

  // The rules: the mod writes running and needs you; the manager blocked, done and Waiting on.
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('the mod writes running (a message delivered to the executor by start_executor or send_executor; the ✉ part of Waiting on goes) and needs you (a report held behind ✉) itself')
  expect(rules).toContain('"stopped?" (no session) or "idle?"')
  expect(rules).toContain('The mod sets the row back to running once your message is delivered')
  expect(rules).toContain('Update its Waiting on; the mod sets running once the message is delivered.')
  expect(rules).not.toContain('Update the row (status, waiting on, updated)')

  // CA-graphmail says needs you; a delivered start makes it running, dated today, its Waiting on kept.
  expect(rowOf('CA-graphmail')).toBe('| CA-graphmail | needs you | E:\\wt\\CA-be | Pat | 2026-12-04 |')
  expect(await call('start_executor', { task: 'CA-graphmail', message: '[#5] go' })).toContain('gave it the message')
  expect(rowOf('CA-graphmail')).toBe(`| CA-graphmail | running | E:\\wt\\CA-be | Pat | ${today} |`)

  // A held report (no NEXT line): needs you, "✉ DONE #5" in front of the Waiting on the row had, by the mod.
  files.set(reportsPath, report('STATUS: DONE #5\nResult: built.'))
  await look()
  expect(rowOf('CA-graphmail')).toBe(`| CA-graphmail | needs you | E:\\wt\\CA-be | ✉ DONE #5 · Pat | ${today} |`)
  // ✉ pressed (the report given), then a delivered send_executor: running again.
  {
    const pane = await $.ui.mount(PANE)
    await pane.press({ key: 'mail-CA-graphmail' })
    await settled()
    await pane.unmount()
  }
  expect(await call('send_executor', { task: 'CA-graphmail', message: '[#6] more' })).toContain('Delivered to dispatch-CA-graphmail.')
  expect(rowOf('CA-graphmail')).toBe(`| CA-graphmail | running | E:\\wt\\CA-be | Pat | ${today} |`)
  // A report with a WARNING line: "⚠ ✉ NEEDS_INPUT #6".
  files.set(reportsPath, `${files.get(reportsPath) ?? ''}${report('STATUS: NEEDS_INPUT #6\nWARNING: do not deploy yet\nResult: built.')}`)
  await look()
  expect(rowOf('CA-graphmail')).toBe(`| CA-graphmail | needs you | E:\\wt\\CA-be | ⚠ ✉ NEEDS_INPUT #6 · Pat | ${today} |`)
  // A message not delivered changes nothing (here: refused while the report is held).
  expect(await call('send_executor', { task: 'CA-graphmail', message: '[#7] again' })).toContain('reports held')
  expect(rowOf('CA-graphmail')).toBe(`| CA-graphmail | needs you | E:\\wt\\CA-be | ⚠ ✉ NEEDS_INPUT #6 · Pat | ${today} |`)

  // The card's look for a stale running row (staleOf's answer, kept in here.stale by the 5 s look): red "stopped?" / "idle?"; a row with another word keeps its own.
  const task = (status: string): Task => ({ id: 'T', status, where: '', waiting: '', updated: '' })
  here.stale = { T: 'stopped' }
  expect(lookOf(task('running'))).toEqual({ kind: 'blocked', word: 'stopped?', color: '#e5534b' })
  here.stale = { T: 'idle' }
  expect(lookOf(task('running'))).toEqual({ kind: 'blocked', word: 'idle?', color: '#e5534b' })
  expect(lookOf(task('needs you')).word).toBe('needs you')
  expect(lookOf(task('done')).word).toBe('done')
  here.stale = {}
  expect(lookOf(task('running'))).toEqual({ kind: 'running', word: 'running', color: '#4ec98a' })
  // The other rows are as they were.
  expect(rowOf('hand-off-repos')).toBe('| hand-off-repos | done | C:\\Users\\me\\claude-code-hand-off | - | 2026-12-03 |')
})

test('a report\'s NEXT line (pure): nextOf reads "<who>: <what>" or none; rowOfNext gives the person (the word, or a name in personNames) and the manager needs you, the executor running, anyone else blocked, none done; the ✉ part goes in front of Waiting on, replaced not stacked, and comes off alone', () => {
  // nextOf: one line, anywhere in the head; who up to 40 characters before the first colon.
  expect(nextOf('STATUS: DONE #4\nNEXT: Rex: fix the 13 names\nDo: x')).toEqual({ who: 'Rex', what: 'fix the 13 names' })
  expect(nextOf('STATUS: DONE #4\nNEXT:   person :  delete the 10 names: then rebuild  \n')).toEqual({ who: 'person', what: 'delete the 10 names: then rebuild' })
  expect(nextOf('STATUS: DONE #4\nNEXT: none\n')).toBe('none')
  expect(nextOf('STATUS: DONE #4\nNEXT: None.\n')).toBe('none')
  expect(nextOf('STATUS: DONE #4\nDo: nothing\n')).toBeUndefined()
  expect(nextOf('STATUS: DONE #4\nNEXT: wait for it\n')).toBeUndefined()
  expect(nextOf('STATUS: DONE #4\nNEXT: Rex:\n')).toBeUndefined()
  // rowOfNext: who decides the status word; Waiting on "<who>: <what>", the person by the first name in personNames.
  const names = ['Pat', 'P. Smith']
  expect(rowOfNext({ who: 'person', what: 'choose' }, names)).toEqual({ status: 'needs you', waiting: 'Pat: choose' })
  expect(rowOfNext({ who: 'PERSON', what: 'choose' }, [])).toEqual({ status: 'needs you', waiting: 'PERSON: choose' })
  expect(rowOfNext({ who: 'p. smith', what: 'choose' }, names)).toEqual({ status: 'needs you', waiting: 'Pat: choose' })
  expect(rowOfNext({ who: 'Manager', what: 'ask Rex' }, names)).toEqual({ status: 'needs you', waiting: 'Manager: ask Rex' })
  expect(rowOfNext({ who: 'executor', what: 'rebuild' }, names)).toEqual({ status: 'running', waiting: 'executor: rebuild' })
  expect(rowOfNext({ who: 'Rex', what: 'fix the 13 names' }, names)).toEqual({ status: 'blocked', waiting: 'Rex: fix the 13 names' })
  expect(rowOfNext({ who: 'Pat', what: 'choose' }, [])).toEqual({ status: 'blocked', waiting: 'Pat: choose' })
  expect(rowOfNext('none', names)).toEqual({ status: 'done', waiting: '-' })
  // The ✉ part: in front, after " · "; alone where Waiting on says nothing; an older one replaced, never stacked; withoutMailOf takes only it away.
  expect(withMailOf('✉ DONE #5', 'Rex: fix the names')).toBe('✉ DONE #5 · Rex: fix the names')
  expect(withMailOf('✉ DONE #5', '-')).toBe('✉ DONE #5')
  expect(withMailOf('✉ DONE #5', '')).toBe('✉ DONE #5')
  expect(withMailOf('⚠ ✉ BLOCKED #6', '✉ DONE #5 · Rex: fix the names')).toBe('⚠ ✉ BLOCKED #6 · Rex: fix the names')
  expect(withMailOf('✉ report', '✉ DONE #5')).toBe('✉ report')
  expect(withoutMailOf('⚠ ✉ NEEDS_INPUT #6 · Pat: choose')).toBe('Pat: choose')
  expect(withoutMailOf('✉ report')).toBe('')
  expect(withoutMailOf('Pat: answer ✉ DONE #5 · later')).toBe('Pat: answer ✉ DONE #5 · later')
  expect(withoutMailOf('✉mail Rex')).toBe('✉mail Rex')
  // rowWithStatusOf takes Waiting on as a function of the old one, and a status left out keeps the row's.
  const text = '| Id | Status | Where | Waiting on | Updated |\n|---|---|---|---|---|\n| T | needs you | E:\\wt\\t | ✉ DONE #5 · Rex: a b | 2026-12-01 |\n'
  expect(rowWithStatusOf(text, 'T', undefined, withoutMailOf, new Date(2026, 11, 15))).toBe(text.replace('| ✉ DONE #5 · Rex: a b | 2026-12-01 |', '| Rex: a b | 2026-12-15 |'))
})

test('stuck? (pure): a conversation whose last turn entry is a tool call with no result is inside a tool call (a sidechain, other entry kinds and a half-written line skipped); growth starts again whenever size or time change; quiet 10 min: look once, then stuck, or 30 min inside a tool call; never counted from before the last message', () => {
  const line = (entry: Record<string, unknown>): string => JSON.stringify(entry)
  const toolUse = line({ type: 'assistant', message: { content: [{ type: 'text', text: 'running the tests' }, { type: 'tool_use', id: 't1', name: 'Bash' }] } })
  const toolResult = line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } })
  const text = line({ type: 'assistant', message: { content: [{ type: 'text', text: 'thinking aloud' }] } })
  const others = [line({ type: 'attachment' }), line({ type: 'api-request', id: 'r' }), line({ type: 'user', isSidechain: true, message: { content: [{ type: 'tool_result' }] } }), '{"type":"user","mess']
  expect(isInToolCallOf([toolResult, toolUse, ...others, ''].join('\n'))).toBe(true)
  expect(isInToolCallOf([toolUse, toolResult, ...others].join('\n'))).toBe(false)
  expect(isInToolCallOf([toolUse, text].join('\r\n'))).toBe(false)
  expect(isInToolCallOf('')).toBe(false)
  // grownOf: the same record while nothing changed; a new one from now on any change.
  const first = grownOf(undefined, 100, 5, 1000)
  expect(first).toEqual({ size: 100, mtimeMs: 5, since: 1000 })
  const looked = { ...first, inTool: false }
  expect(grownOf(looked, 100, 5, 9000)).toBe(looked)
  expect(grownOf(looked, 120, 5, 9000)).toEqual({ size: 120, mtimeMs: 5, since: 9000 })
  expect(grownOf(looked, 100, 6, 9000)).toEqual({ size: 100, mtimeMs: 6, since: 9000 })
  // stuckStateOf: STUCK_MS 10 min, STUCK_TOOL_MS 30 min.
  expect([STUCK_MS, STUCK_TOOL_MS]).toEqual([600_000, 1_800_000])
  const at = (minutes: number): number => 1000 + minutes * 60_000
  expect(stuckStateOf(first, 0, at(9.9))).toBe('fine')
  expect(stuckStateOf(first, 0, at(10))).toBe('look')
  expect(stuckStateOf({ ...first, inTool: false }, 0, at(10))).toBe('stuck')
  expect(stuckStateOf({ ...first, inTool: true }, 0, at(29.9))).toBe('fine')
  expect(stuckStateOf({ ...first, inTool: true }, 0, at(30))).toBe('stuck')
  // A message sent later: counted from it.
  expect(stuckStateOf({ ...first, inTool: false }, at(5), at(14.9))).toBe('fine')
  expect(stuckStateOf({ ...first, inTool: false }, at(5), at(15))).toBe('stuck')
})

test('stuck?: a running row whose executor session says busy while its conversation file has not grown for 10 minutes is drawn red "stuck?"; 30 minutes while a tool call has not returned; any growth, a question open in its session, or an idle session clears it; the file is read only once per quiet spell', async ($, on) => {
  const files = sessionFiles()
  const conversation = 'C:\\Home\\.claude\\projects\\C--Mgr-tasks-IUW-2011-secrets\\s-2011.jsonl'
  const line = (entry: Record<string, unknown>): string => `${JSON.stringify(entry)}\n`
  const toolUse = line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash' }] } })
  const toolResult = line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } })
  files.set(conversation, toolUse + toolResult)
  const session = { id: '2011aaaa', name: 'dispatch-IUW-2011-secrets', sessionId: 's-2011', pid: 7, status: 'busy', state: 'idle', cwd: 'C:\\Mgr\\tasks\\IUW-2011-secrets' }
  const { listed } = sessionEngine(on, 'C:\\Mgr', files, { listed: [session] })
  let now = 50_000_000
  on('clock.now', () => ({ value: now }))
  const look = async (minutes: number): Promise<string> => {
    now += minutes * 60_000
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const label = String((await pane.find({ key: 'name-IUW-2011-secrets' }))?.props.label ?? '')
    await pane.unmount()
    return label
  }
  // Quiet under 10 minutes: running.
  expect(await look(0)).toBe('Write to IUW-2011-secrets (running)')
  expect(await look(9)).toBe('Write to IUW-2011-secrets (running)')
  // 10 minutes, its last entry a tool result (the model's turn): read once, stuck?, red.
  expect(await look(1)).toBe('Write to IUW-2011-secrets (stuck?)')
  // Read once per quiet spell: the same size and time with a tool call last now is not read again (it would say running).
  files.set(conversation, toolResult + toolUse)
  expect(await look(1)).toBe('Write to IUW-2011-secrets (stuck?)')
  // It grows: running again at once.
  files.set(conversation, (files.get(conversation) ?? '') + toolUse)
  expect(await look(0)).toBe('Write to IUW-2011-secrets (running)')
  // Now inside a tool call: no alarm at 10 or 29 minutes, stuck? at 30.
  expect(await look(10)).toBe('Write to IUW-2011-secrets (running)')
  expect(await look(19)).toBe('Write to IUW-2011-secrets (running)')
  expect(await look(1)).toBe('Write to IUW-2011-secrets (stuck?)')
  // A question open in its own session: waiting on the person, not stuck.
  session.state = 'blocked'
  expect(await look(1)).toBe('Write to IUW-2011-secrets (running)')
  // Busy again on a file that has not grown: the quiet spell starts again from now.
  session.state = 'idle'
  expect(await look(0)).toBe('Write to IUW-2011-secrets (running)')
  // Gone from the list: the stale check's own word, never stuck?.
  listed.splice(0, listed.length)
  expect(await look(60)).not.toContain('stuck?')
  // The rules name it.
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('"stuck?" (the session says it works, but its conversation has not grown for 10 minutes, 30 while a tool call runs)')
})

test('colours: red only for what may be wrong (failed, stopped?, idle?); blocked only waits for someone else and is drawn grey-blue "waiting", after running and before done; tasks.md keeps the word blocked; the rules say both words', async ($, on) => {
  const task = (id: string, status: string): Task => ({ id, status, where: '', waiting: '', updated: '' })
  here.stale = {}
  expect(lookOf(task('T', 'blocked'))).toEqual({ kind: 'waiting', word: 'waiting', color: '#6f8db5' })
  expect(lookOf(task('T', 'Blocked (Rex)'))).toEqual({ kind: 'waiting', word: 'waiting', color: '#6f8db5' })
  expect(lookOf(task('T', 'failed'))).toEqual({ kind: 'blocked', word: 'failed', color: '#e5534b' })
  expect(lookOf(task('T', 'blocked, build failed'))).toEqual({ kind: 'blocked', word: 'failed', color: '#e5534b' })
  // A stale running row stays red; needs you amber, done grey as before.
  here.stale = { T: 'idle' }
  expect(lookOf(task('T', 'running')).color).toBe('#e5534b')
  here.stale = {}
  expect(lookOf(task('T', 'needs you')).color).toBe('#e0af4f')
  expect(lookOf(task('T', 'done')).color).toBe('#8b93a5')
  // Order: needs you, red, running, waiting, done.
  const order = [task('d', 'done'), task('w', 'blocked'), task('r', 'running'), task('f', 'failed'), task('n', 'needs you')].sort((a, b) => rankOf(a) - rankOf(b)).map(one => one.id)
  expect(order).toEqual(['n', 'f', 'r', 'w', 'd'])

  // On the card: its row says "waiting", quiet (grey, not red; only loud words have colour), after running; open, its frame is grey-blue; tasks.md still says blocked.
  const files = sessionFiles()
  files.set('C:\\Mgr\\tasks.md', (files.get('C:\\Mgr\\tasks.md') ?? '').replace('| CA-graphmail | needs you |', '| CA-graphmail | blocked |'))
  sessionEngine(on, 'C:\\Mgr', files)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const pane = await $.ui.mount(PANE)
  expect((await pane.find({ key: 'name-CA-graphmail' }))?.props.label).toBe('Write to CA-graphmail (waiting)')
  expect(await boxTextOf(pane, 'CA-graphmail')).toMatch(/^ waiting /)
  expect((await pane.findAll({ type: 'Text', text: 'waiting' })).map(one => one.props.color)).not.toContain('#e5534b')
  await pane.unmount()
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  await settled()
  const open = await $.ui.mount(PANE)
  expect((await open.findAll({ type: 'Text', text: 'waiting' })).map(one => one.props.color)).toContain('#6f8db5')
  await open.unmount()
  expect(files.get('C:\\Mgr\\tasks.md')).toContain('| CA-graphmail | blocked |')
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('blocked (it waits for someone else; the card says "waiting", quiet, not red), failed (something went wrong that someone must look at; red)')
})

test('the mod writes the row from a report\'s NEXT line when the person presses ✉: the person (personNames from dispatch.json) or the manager needs you, a name blocked, the executor running, none done; held, the ✉ part goes in front of the NEXT text; no NEXT line: only the ✉ part goes and the manager is told; the rules ask for the line', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', settings: { manager: { personNames: ['Pat'] } } }))
  const reportsPath = 'C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl'
  const report = (answer: string): void => {
    files.set(reportsPath, `${files.get(reportsPath) ?? ''}${JSON.stringify({ at: '2026-12-15T01:00:00Z', session: CA_SESSION, answer })}\n`)
  }
  const { prompts } = sessionEngine(on, 'C:\\Mgr', files)
  // 0.1.58: a held report's warnings gather a few seconds before their prompt: each look is two, 5 s apart on the engine's clock.
  let tick = Date.now()
  on('clock.now', () => ({ value: tick }))
  const look = async (): Promise<void> => {
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
    tick += 5_000
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }
  const press = async (): Promise<void> => {
    const pane = await $.ui.mount(PANE)
    await pane.press({ key: 'mail-CA-graphmail' })
    await settled()
    await pane.unmount()
  }
  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, ...input } as never)).result ?? '')
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const rowOf = (): string => (files.get('C:\\Mgr\\tasks.md') ?? '').split('\n').find(line => line.startsWith('| CA-graphmail |')) ?? ''
  const row = (status: string, waiting: string): string => `| CA-graphmail | ${status} | E:\\wt\\CA-be | ${waiting} | ${today} |`
  const given = (): string => [...prompts].reverse().find(one => one.text.startsWith('[dispatch] Report from CA-graphmail'))?.text ?? ''
  await look()
  expect(await call('start_executor', { task: 'CA-graphmail', message: '[#5] go' })).toContain('gave it the message')

  // NEXT names the person by a name in personNames: held, the ✉ part in front of "Pat: …"; pressed, needs you with "Pat: …".
  report('STATUS: NEEDS_INPUT #5\nNEXT: pat: choose the names\nDo: choose')
  await look()
  expect(rowOf()).toBe(row('needs you', '✉ NEEDS_INPUT #5 · Pat: choose the names'))
  await press()
  expect(rowOf()).toBe(row('needs you', 'Pat: choose the names'))
  expect(given()).not.toContain('No NEXT line')
  // A delivered message: running, Waiting on kept.
  expect(await call('send_executor', { task: 'CA-graphmail', message: '[#6] these' })).toContain('Delivered')
  expect(rowOf()).toBe(row('running', 'Pat: choose the names'))

  // Someone else by name: blocked. Two held at once: the newest one's NEXT counts, its ✉ part replaced the older one's.
  report('STATUS: NEEDS_INPUT #6\nNEXT: person: look\nDo: look')
  report('STATUS: BLOCKED #6\nWARNING: do not deploy\nNEXT: Rex: fix the 13 names\nDo: nothing')
  await look()
  expect(rowOf()).toBe(row('needs you', '⚠ ✉ BLOCKED #6 · Rex: fix the 13 names'))
  await press()
  expect(rowOf()).toBe(row('blocked', 'Rex: fix the 13 names'))

  // The manager: needs you. The executor: running. None: done.
  for (const [next, status, waiting] of [['manager: ask Rex', 'needs you', 'manager: ask Rex'], ['executor: rebuild', 'running', 'executor: rebuild'], ['none', 'done', '-']] as const) {
    report(`STATUS: DONE #7\nNEXT: ${next}\nDo: nothing`)
    await look()
    await press()
    expect(rowOf()).toBe(row(status, waiting))
  }

  // No NEXT line (an executor on older rules): held as before, the ✉ part in front of what the row said; pressed, only the ✉ part goes, the status stays, and the manager is told to write the row.
  await call('send_executor', { task: 'CA-graphmail', message: '[#8] more' })
  expect(rowOf()).toBe(row('running', '-'))
  report('STATUS: DONE #8\nDo: nothing')
  await look()
  expect(rowOf()).toBe(row('needs you', '✉ DONE #8'))
  await press()
  expect(rowOf()).toBe(row('needs you', ''))
  expect(given()).toContain("[dispatch] No NEXT line in this report: the mod left the row's status; write it and its Waiting on yourself.")
  // A ✉ part left in Waiting on (a manager that copied it, or a row write that failed) goes once a message is delivered; the rest stays.
  files.set('C:\\Mgr\\tasks.md', (files.get('C:\\Mgr\\tasks.md') ?? '').replace(row('needs you', ''), row('needs you', '✉ DONE #8 · Rex: names')))
  await look()
  expect(await call('send_executor', { task: 'CA-graphmail', message: '[#9] go on' })).toContain('Delivered')
  expect(rowOf()).toBe(row('running', 'Rex: names'))

  // The rules: the executor writes the line; the manager knows the mod writes the row from it.
  expect(executorPrompt('C:\\Mgr')).toContain('NEXT: <who>: <what>: one line, after the WARNING lines')
  expect(executorPrompt('C:\\Mgr')).toContain('"NEXT: none" where nothing is left')
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('the mod writes the row the newest report\'s NEXT line asks for')
  expect(rules).toContain('never copy that ✉ part when you write Waiting on')
})

test('a card is one row: the chip in the task colour (one width), the gauge box (status, age, % at its right end; its ground the fill, a fading tint, red from 80 %), the keys and ▾ outside; loud cards first, one rule; Waiting on only in the open card', async ($, on) => {
  // The chip: one width for all (the longest name, 12 cells at most, a cell each side; 8 at least), a long name cut, 📝 inside.
  expect(chipCellsOf(['claude-tools', 'IUW-2012', 'fe-keys'].map(id => ({ id, hasNote: false })))).toBe(14)
  expect(chipCellsOf([{ id: 'a-much-longer-task-id', hasNote: false }])).toBe(14)
  expect(chipCellsOf([{ id: 'ab', hasNote: false }])).toBe(8)
  expect(chipTextOf('a-much-longer-task-id', false, 14)).toBe(' a-much-long… ')
  expect(chipTextOf('CA-graphmail', true, 14)).toBe(' CA-graphma…✎ ')
  expect(cellsOf(chipTextOf('CA-graphmail', true, 14))).toBe(14)
  // Its ink reads on every task colour (the mod's six), done cards too (greyed and darkened, light ink).
  for (const edge of ['#7aa2f7', '#bb9af7', '#2ac3de', '#f7768e', '#73daca', '#e6a0c4']) {
    for (const isDone of [false, true]) {
      const ground = chipGroundOf(edge, isDone)
      expect(contrastOf(inkOn(ground), ground)).toBeGreaterThanOrEqual(4.5)
    }
    expect(chipGroundOf(edge, false)).toBe(edge)
  }

  // The gauge box: exactly its width; the word and age at the left, the % at the right end, a cell in.
  const box = (fill: number | undefined, extra: Partial<Parameters<typeof gaugeBoxOf>[0]> = {}) => gaugeBoxOf({ word: 'running', wordColor: '#8b93a5', isWordBold: false, age: '5m', fill, isLive: true, bar: '#bb9af7', cells: 20, ...extra })
  const textOf = (runs: { text: string }[]): string => runs.map(run => run.text).join('')
  for (const cells of [15, 18, 19, 20, 29, 40]) expect(runsCells(box(63, { cells }))).toBe(cells)
  expect(textOf(box(63))).toMatch(/^ running +5m +63% $/)
  // Narrower than word + age + %: the age goes first.
  expect(textOf(box(63, { cells: 18 }))).toMatch(/^ running +63% $/)
  // No fill known: a dash, no tint (one faint ground all along).
  expect(textOf(box(undefined))).toMatch(/ – $/)
  expect(new Set(box(undefined).map(run => run.ground)).size).toBe(1)
  // The fill is a gradient: strongest at the left, each cell no stronger than the one before, the faint ground after it.
  const grounds = box(63).flatMap(run => [...run.text].map(() => run.ground ?? ''))
  expect(new Set(grounds.slice(0, 12)).size).toBeGreaterThanOrEqual(8)
  const depth = grounds.map(one => contrastOf(one, BASE))
  for (let at = 1; at < depth.length; at++) expect(depth[at] ?? 0).toBeLessThanOrEqual((depth[at - 1] ?? 0) + 1e-9)
  expect(new Set(grounds.slice(13)).size).toBe(1)
  // Every text reads on its ground (3:1), at every fill, on every bar, whatever its colour; the kept grey and the age too.
  for (const bar of ['#7aa2f7', '#bb9af7', '#2ac3de', '#f7768e', '#73daca', '#e6a0c4', '#e5534b']) {
    for (let fill = 0; fill <= 100; fill += 10) {
      for (const [wordColor, isLive] of [['#8b93a5', true], ['#e0af4f', false], ['#e5534b', true], ['#4ec98a', false], ['#6f8db5', true]] as const) {
        for (const run of box(fill, { bar, wordColor, isLive })) if (run.text.trim() !== '' && run.color !== undefined) expect(contrastOf(run.color, run.ground ?? BASE)).toBeGreaterThanOrEqual(3)
      }
    }
  }
  expect(contrastOf(KEPT, BASE)).toBeGreaterThanOrEqual(3)
  // Red from 80 % (not on a done card); a loud red word on the red tint stays red (lifted lighter only where it must).
  expect([barColourOf('#bb9af7', 79, false), barColourOf('#bb9af7', 80, false), barColourOf('#bb9af7', 95, true)]).toEqual(['#bb9af7', '#e5534b', '#bb9af7'])
  const failed = box(100, { word: 'failed', wordColor: '#e5534b', isWordBold: true, bar: '#e5534b' }).filter(run => /[a-z]/.test(run.text)).slice(0, 6)
  expect(failed.map(run => run.text).join('')).toBe('failed')
  for (const run of failed) {
    const [r, g, b] = [1, 3, 5].map(at => Number.parseInt((run.color ?? '#000000').slice(at, at + 2), 16)) as [number, number, number]
    expect(r > g + 60 && r > b + 60 && run.isBold === true).toBe(true)
  }
  // The status column: reports not given yet first, then a loud word, then a git mark a while, then the quiet word (grey).
  const needs = { kind: 'needs', word: 'needs you', color: '#e0af4f' }
  const running = { kind: 'running', word: 'running', color: '#4ec98a' }
  expect(statusOf(needs, 2, { text: '✓ pushed', isOk: true }).word).toBe('2 unsent')
  expect(statusOf(needs, 0, { text: '✓ pushed', isOk: true })).toEqual({ word: 'needs you', color: '#e0af4f', isBold: true })
  expect(statusOf(running, 0, { text: '✗ commit', isOk: false })).toEqual({ word: '✗ commit', color: '#e5534b', isBold: false })
  // Quiet words in their own colour, not bold (#2058): running green, as the working count; waiting grey-blue; done grey.
  expect(statusOf(running, 0, undefined)).toEqual({ word: 'running', color: '#4ec98a', isBold: false })
  expect(statusOf({ kind: 'waiting', word: 'waiting', color: '#6f8db5' }, 0, undefined)).toEqual({ word: 'waiting', color: '#6f8db5', isBold: false })
  // A running row gone stale is loud: its red mark, not the green word.
  expect(statusOf({ kind: 'blocked', word: 'idle?', color: '#e5534b' }, 0, undefined)).toEqual({ word: 'idle?', color: '#e5534b', isBold: true })
  // The age: the later of tasks.md's Updated and ctx.json's at; short.
  const now = Date.parse('2026-12-16T12:00:00Z')
  expect([ageOf(now - 5 * 60_000, now), ageOf(now - 3 * 3_600_000, now), ageOf(now - 2 * 86_400_000, now), ageOf(now - 400 * 86_400_000, now), ageOf(undefined, now)]).toEqual(['5m', '3h', '2d', '99d', ''])
  expect(movedAtOf('2026-12-01', now - 60_000)).toBe(now - 60_000)
  expect(movedAtOf('-', undefined)).toBe(undefined)

  // In the pane: each card one row of the list's width (49 at the dock); the loud card first, one rule, then the others;
  // the kept fill red from 80 % with its age; no Waiting on in a row; open, the TASK panel says it.
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\CA-graphmail\\progress.md', PROGRESS],
    ['C:\\Mgr\\tasks\\IUW-2011-secrets\\ctx.json', JSON.stringify({ ctx: 85, at: new Date(Date.now() - 3 * 3_600_000).toISOString() })],
  ])
  engine(on, files, 'C:\\Mgr')
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const pane = await $.ui.mount(PANE)
  for (const id of ['CA-graphmail', 'IUW-2011-secrets', 'hand-off-repos']) expect(cellsOf((await rowTextOf(pane, id)) ?? '')).toBe(49)
  expect(await boxTextOf(pane, 'IUW-2011-secrets')).toMatch(/^ running +3h +85% $/)
  const texts = (await pane.findAll({ type: 'Text' })).map(one => one.text ?? '')
  const rule = texts.findIndex(text => /^─{49}$/.test(text))
  expect(rule).toBeGreaterThan(texts.findIndex(text => text.startsWith(' CA-graphmail')))
  expect(rule).toBeLessThan(texts.findIndex(text => text.startsWith(' IUW-2011-se')))
  expect(texts.filter(text => /^─{49}$/.test(text))).toHaveLength(1)
  expect(texts.some(text => text.includes('Pat'))).toBe(false)
  await pane.unmount()
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  await settled()
  const open = await $.ui.mount(PANE)
  expect(mergedTextsOf(await open.findAll({ type: 'Text' }))).toContain('waiting  Pat')
  await open.unmount()
})

test('one grid, one-cell glyphs (#2056): no emoji and no text-default emoji drawn anywhere in the pane; every card key three cells in fixed columns (a key a card has not keeps its cells, dim); every framed key one width; NOTES keys three cells', async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\CA-graphmail\\progress.md', PROGRESS],
    ['C:\\Mgr\\notes.md', '# Notes\n\n- 2026-12-16 [CA-graphmail] 📌 pinned one\n- 2026-12-16 a loose one\n'],
  ])
  engine(on, files, 'C:\\Mgr')
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  await settled()
  const pane = await $.ui.mount(PANE)
  const all = await pane.findAll({ type: 'Text' })
  // Emoji (two cells, drawn at a width of their own), text-default emoji that Windows Terminal draws as emoji (✉ ⚠ ▶ 🗑),
  // variation selectors and full-width forms: none drawn (notes.md keeps 📌 in its text; the pane draws ●).
  const risky = /[\u{1F300}-\u{1FAFF}\u2709\u26A0\u25B6\u{1F5D1}\uFE0F\uFF00-\uFF60]/u
  expect(all.map(one => one.text ?? '').filter(text => risky.test(text))).toEqual([])
  // The card keys stand in the same columns on every row: the chevron at the same cell, the row as wide as the list.
  const rows = await Promise.all(['CA-graphmail', 'IUW-2011-secrets', 'hand-off-repos'].map(async id => (await rowTextOf(pane, id)) ?? ''))
  expect(rows.map(row => cellsOf(row))).toEqual([49, 49, 49])
  expect(new Set(rows.map(row => cellsOf(row.slice(0, Math.max(row.lastIndexOf('▾'), row.lastIndexOf('▴'))))))).toEqual(new Set([47]))
  expect(rows.every(row => / [▾▴] $/.test(row))).toBe(true)
  // The main keys one width: + NEW TASK and ≡ RESTORE, blocks of 12 cells (≡ RESTORE only in session mode).
  const labels = all.filter(one => one.props.backgroundColor !== undefined).map(one => one.text ?? '').filter(text => /^ *(\+ NEW TASK|≡ RESTORE) *$/.test(text))
  expect(labels.length).toBeGreaterThanOrEqual(1)
  expect(new Set(labels.map(text => text.length))).toEqual(new Set([12]))
  // The open card's actions are rows, not framed keys: their chips one width (SNAPSHOT and a cell each side), no frame.
  const actionChips = all.filter(one => one.props.backgroundColor !== undefined && /^ (SNAPSHOT|ARCHIVE|DELETE) *$/.test(one.text ?? ''))
  expect(actionChips.length).toBeGreaterThanOrEqual(2)
  expect(new Set(actionChips.map(one => (one.text ?? '').length))).toEqual(new Set([10]))
  expect(all.some(one => /│ *(SNAPSHOT|ARCHIVE|DELETE) *│/.test(one.text ?? ''))).toBe(false)
  // NOTES: the pushpin keys ●, the + key, three cells each; the header without an emoji.
  expect(all.map(one => one.text ?? '').filter(text => /^ [●+✕] $/.test(text)).length).toBeGreaterThanOrEqual(2)
  expect(all.some(one => /^NOTES \(2\) [▲▼]$/.test(one.text ?? ''))).toBe(true)
  await pane.unmount()
})

/** sessionFiles on a Mac: the manager in /Users/me/Mgr, the task's repo in a folder whose name needs quoting. */
const macFiles = (): Files =>
  new Map([
    ['/Users/me/.claude/dispatch.json', JSON.stringify({ folder: '/Users/me/Mgr' })],
    ['/Users/me/Mgr/tasks.md', TASKS],
    ['/Users/me/Mgr/tasks/CA-graphmail/brief.md', "# CA-graphmail\n\n- Repo / worktree: /Users/me/wt/it's-be\n- Branch: main\n- Allowed: no\n"],
    ['/Users/me/Mgr/tasks/CA-graphmail/progress.md', PROGRESS],
  ])

for (const moveFails of [false, true]) {
  test(`macOS: DELETE ${moveFails ? 'changes nothing else where mv fails, and says why' : 'moves the folder to _trash with mkdir and mv, never PowerShell'}`, async ($, on) => {
    const files = macFiles()
    const toasts: string[] = []
    const { runs } = sessionEngine(on, '/Users/me/Mgr', files, { toasts, moveFails })
    on('prompt.fill', () => ({ isFilled: true }))
    on('tool.call', (_, e) => {
      const question = (e as unknown as { questions?: { question: string }[] }).questions?.[0]?.question ?? ''

      return { result: { answers: { [question]: 'Delete' } } } as never
    })
    await $.session.start({ cwd: '/Users/me/Mgr', surface: 'terminal', isInteractive: true })
    await settled()
    await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    await pane.press({ key: 'delete-CA-graphmail' })
    await settled()
    await pane.unmount()

    expect(runs.some(one => one.argv[0] === 'powershell.exe')).toBe(false)
    expect(runs.find(one => one.argv[0] === '/bin/mkdir')?.argv).toEqual(['/bin/mkdir', '-p', '/Users/me/Mgr/tasks/_trash'])
    expect(files.has('/Users/me/Mgr/tasks/CA-graphmail/brief.md')).toBe(moveFails)
    expect((files.get('/Users/me/Mgr/tasks.md') ?? '').includes('CA-graphmail')).toBe(moveFails)
    expect([...files.keys()].some(path => /^\/Users\/me\/Mgr\/tasks\/_trash\/CA-graphmail-\d{4}-\d\d-\d\d-\d{4}\/brief\.md$/.test(path))).toBe(!moveFails)
    expect(toasts.at(-1)).toContain(moveFails ? 'not deleted: the folder could not be moved (mv: Permission denied)' : 'CA-graphmail: deleted, folder in /Users/me/Mgr/tasks/_trash/')
  })
}

test('macOS: open_trust_window opens Terminal, the folder given as an argument and never pasted into the script', async ($, on) => {
  const { runs } = sessionEngine(on, '/Users/me/Mgr', macFiles(), { isTrusted: false })
  await $.session.start({ cwd: '/Users/me/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const said = String((await $.tool.call({ tool: 'mcp__dispatch__open_trust_window', task: 'CA-graphmail' } as never)).result ?? '')
  expect(said).toContain("A window opened in /Users/me/wt/it's-be running Claude")
  const argv = runs.find(one => one.argv[0] === 'osascript')?.argv ?? []
  expect([argv[0], argv.at(-1)]).toEqual(['osascript', "/Users/me/wt/it's-be"])
  expect(argv.slice(1, -1).join('\n')).not.toContain('/Users/me')
})

for (const [what, pickFails, root, note] of [
  ['the folder picked is kept, the question\'s backslash escaped for AppleScript', undefined, '/Users/me/My Tasks', false],
  ['closed by the person (-128): nothing changes and nothing is said', '0:99: execution error: User canceled. (-128)\n', undefined, false],
  ['any other osascript error shows the note', '50:51: syntax error: Expected “"” but found unknown token. (-2741)\n', undefined, true],
] as const) {
  for (const key of ['folder-tasks-edit', 'new-task']) {
    test(`macOS: the folder window (${key}): ${what}`, async ($, on) => {
      const files = macFiles()
      const fills: string[] = []
      const { runs } = sessionEngine(on, '/Users/me/Mgr', files, { picked: '/Users/me/My Tasks', pickFails })
      on('prompt.fill', (_, e) => {
        fills.push(e.text)

        return { isFilled: true }
      })
      await $.session.start({ cwd: '/Users/me/Mgr', surface: 'terminal', isInteractive: true })
      await settled()
      // tasks ✎ is in SETTINGS (0.1.22); NEW TASK on DISPATCH.
      if (key === 'folder-tasks-edit') await viewTo($, 's')
      let pane = await $.ui.mount(PANE)
      await pane.press({ key })
      await settled()
      await pane.unmount()
      expect(runs.filter(one => one.argv[0] === 'osascript').map(one => one.argv)).toEqual([
        ['osascript', '-e', 'POSIX path of (choose folder with prompt "Where should new task folders go? (each task gets <this folder>\\\\<task id>)")'],
      ])
      expect(JSON.parse(files.get('/Users/me/.claude/dispatch.json') ?? '{}').taskRoot).toBe(root)
      expect(fills).toEqual(key === 'new-task' && root !== undefined ? ['New task: '] : [])
      pane = await $.ui.mount(PANE)
      expect(await pane.findAll({ type: 'Text', text: /No folder window could be opened here: use \/dispatch taskroot/ })).toHaveLength(note ? 1 : 0)
      await pane.unmount()
    })
  }
}

for (const one of [
  { on: 'macOS', home: '/Users/me', manager: '/Users/me/Mgr', root: '/Users/me/tasks', repos: ['/Users/me/my repos/v1. be', "/Users/me/wt/it's-fe"], sep: '/' },
  { on: 'Windows', home: 'C:\\Home', manager: 'C:\\Mgr', root: 'E:\\Tasks', repos: ['E:\\my repos\\v1. be', "E:\\wt\\it's-fe"], sep: '\\' },
]) {
  for (const way of ['start', 'wake'] as const) {
    test(`${one.on}: a ${way} refused for a repo given with --add-dir names that repo and open_trust_window opens there, one repo after another; with none named, the task root`, async ($, on) => {
      const dir = [one.root, 'CA-graphmail'].join(one.sep)
      const files: Files = new Map([
        [[one.home, '.claude', 'dispatch.json'].join(one.sep), JSON.stringify({ folder: one.manager, taskRoot: one.root })],
        [[one.manager, 'tasks.md'].join(one.sep), TASKS],
        [[dir, 'brief.md'].join(one.sep), `# CA-graphmail\n\n- Repo / worktree: ${one.repos.join(', ')}\n- Branch: main\n${way === 'wake' ? `- Session: ${CA_SESSION}; conversations: ${CA_SESSION}\n` : ''}`],
      ])
      const options = { isTrusted: true, untrustedRepos: [...one.repos], listed: way === 'wake' ? [{ id: '1a2b3c4d', name: 'dispatch-CA-graphmail', sessionId: CA_SESSION }] : [] }
      const { runs, sends } = sessionEngine(on, one.manager, files, options)
      await $.session.start({ cwd: one.manager, surface: 'terminal', isInteractive: true })
      await settled()
      const call = async (tool: string, input: Record<string, unknown> = {}): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, task: 'CA-graphmail', ...input } as never)).result ?? '')
      const go = (): Promise<string> => call(way === 'start' ? 'start_executor' : 'send_executor', { message: '[#5] go' })
      const opensAt = async (folder: string): Promise<void> => {
        expect(await call('open_trust_window')).toContain(`A window opened in ${folder} running Claude`)
        const argv = runs.at(-1)?.argv ?? []
        if (one.on === 'macOS') expect([argv[0], argv.at(-1)]).toEqual(['osascript', folder])
        else expect(argv.at(-1)).toContain(`-WorkingDirectory '${folder.replace(/'/g, "''")}' `)
      }

      for (const repo of one.repos) {
        expect(await go()).toContain(`Claude does not trust ${repo} yet`)
        await opensAt(repo)
        // Claude names no added folder: the task root, not the repo named before.
        options.isTrusted = false
        expect(await go()).toContain(`Claude does not trust ${one.root} yet`)
        await opensAt(one.root)
        options.isTrusted = true
        expect(await go()).toContain(`Claude does not trust ${repo} yet`)
        options.untrustedRepos.shift()
      }
      expect(sends).toEqual([])
      // All trusted: it runs, and nothing named before is kept.
      expect(await go()).toContain(way === 'start' ? 'Started dispatch-CA-graphmail' : 'Delivered to dispatch-CA-graphmail')
      await opensAt(one.root)
    })
  }
}

// The pane's drawing asks nothing about the system or the terminal: the same on both.
for (const [system, root, env] of [
  ['Windows', 'C:\\Mgr', { WT_SESSION: 'x' }],
  ['macOS', '/Users/me/Mgr', { TERM_PROGRAM: 'Apple_Terminal' }],
] as [string, string, Record<string, string>][]) {
  test(`${system}: no seams in the pane: the strip and an open card's panels are grounds, the tab icons as drawn, one empty row after the open card`, async ($, on) => {
    const sep = root.startsWith('/') ? '/' : '\\'
    const home = root.startsWith('/') ? '/Users/me' : 'C:\\Home'
    const files: Files = new Map([
      [[home, '.claude', 'dispatch.json'].join(sep), JSON.stringify({ folder: root })],
      [[root, 'tasks.md'].join(sep), TASKS],
      [[root, 'tasks', 'IUW-2011-secrets', 'progress.md'].join(sep), PROGRESS],
    ])
    sessionEngine(on, root, files, { env })
    await $.session.start({ cwd: root, surface: 'terminal', isInteractive: true })
    await settled()
    const closed = await $.ui.mount(PANE)
    await closed.press({ key: 'task-IUW-2011-secrets' })
    await settled()
    await closed.unmount()
    const pane = await $.ui.mount(PANE)
    const ground = faintOf(edgeColourOf('IUW-2011-secrets'))
    for (const key of ['task-panel-IUW-2011-secrets', 'progress-panel-IUW-2011-secrets']) {
      const panel = await pane.find({ type: 'Box', key })
      const inner = panel?.children as { type?: string; props?: Record<string, unknown> }[]
      expect(inner.length).toBe(1)
      expect([panel?.props.width, inner[0]?.type, inner[0]?.props?.backgroundColor, inner[0]?.props?.paddingX, inner[0]?.props?.paddingY]).toEqual([49, 'Box', ground, 2, 1])
    }
    expect((await pane.findAll({ type: 'Box', key: 'open-gap-IUW-2011-secrets' })).map(one => one.text)).toEqual([' '])
    const texts = await pane.findAll({ type: 'Text' })
    const strip = texts.filter(one => /^ {9,}$/.test(one.text ?? '') && one.props.backgroundColor !== undefined && one.props.color === undefined)
    // No coloured strip under the counters (0.1.26).
    expect(strip.filter(one => (one.text ?? '').length >= 16)).toEqual([])
    // The manager's icon, run by run, as its own drawing gives it.
    type Part = { props?: Record<string, unknown>; children?: unknown[] }
    const parts = (await figurePartsOf(pane, 'manager')) as (Part | string)[]
    const runs = parts.flatMap(one => (typeof one === 'string' ? [] : [[one.children?.[0], one.props?.color, one.props?.backgroundColor, one.props?.inverse]]))
    expect(runs).toEqual(pixelLinesOf(MANAGER_ICON).flat().map(run => [run.text, run.colour, run.background, run.isInverse]))
    expect(texts.some(one => one.text?.includes('\u2588') === true)).toBe(false)
    // The main keys: each a block that is wholly the key (one Text, its ground on every cell), one empty row under the strip.
    const blocks = await Promise.all(['new-task', 'restore'].map(async id => (await pane.find({ type: 'Button', key: id }))?.children as { type?: string; props?: Record<string, unknown>; children?: unknown[] }[]))
    expect(blocks.map(inner => inner.map(one => [one.type, one.children?.[0], one.props?.backgroundColor, one.props?.color, one.props?.weight]))).toEqual([
      [['Text', ' + NEW TASK ', '#4ec98a', '#1b1f27', 'bold']],
      [['Text', ' ≡ RESTORE  ', '#7aa2f7', '#1b1f27', 'bold']],
    ])
    expect((await pane.find({ type: 'Box', key: 'work-keys' }))?.props.marginTop).toBe(1)
    expect(texts.some(one => /[│╭╰].*(NEW TASK|RESTORE)|(NEW TASK|RESTORE).*│/.test(one.text ?? ''))).toBe(false)
    await pane.unmount()
  })
}

test('✓ says why git commit failed, never an empty reason: Claude Code refusing the process, or git failing (its stderr lines), in the toast, the prompt line and the open card (red)', async ($, on) => {
  const files = briefFiles()
  const toasts: string[] = []
  const fills: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const state: Parameters<typeof planGit>[1] = { head: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555', branch: 'main', ahead: 0, changes: ['README.md'], pushed: false }
  const calls: { argv: string[]; stdin?: string; cwd?: string }[] = []
  planGit(on, state, calls)
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''

    return { result: { answers: { [question]: 'Commit' } } } as never
  })
  const planPath = 'C:\\Mgr\\tasks\\hand-off-repos\\commit-plan.json'
  const plan = { repo: 'C:\\Users\\me\\claude-code-hand-off', branch: 'main', head: state.head, files: ['README.md'], hashes: pinsOf(['README.md']), message: 'Readme', author: { name: 'newlife70723', email: 'newlife70723@users.noreply.github.com' } }
  const press = async (answer: CommitAnswer): Promise<void> => {
    state.commitAnswer = answer
    files.set(planPath, JSON.stringify(plan))
    const pane = await $.ui.mount(PANE)
    const before = toasts.length
    await pane.press({ key: 'commit-hand-off-repos' })
    for (let turn = 0; turn < 400 && toasts.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // Claude Code refuses the git process (it throws): its own reason, not "git commit failed: ".
  const refusal = 'a Claude Code settings file is not for plugins outside policy to write; read settings with $.settings.read'
  await press({ refused: `stdintest: $.process.run: ${refusal}` })
  // (The test engine reports a hook that throws with its own words, so only the shape is checked here; gitFailureOf below passes the reason on as given.)
  expect(toasts.at(-1)).toMatch(/^hand-off-repos: not committed: git commit was not run: Claude Code refused it: \S.+$/)
  expect(fills.at(-1)).toMatch(/^\[hand-off-repos\] not committed: git commit was not run: Claude Code refused it: \S.+ \(by ✓\)$/)
  // The open card says it too, in red, while the ✗ shows.
  await $.command.run({ command: 'dispatch', args: 'show hand-off-repos', ...RUN })
  await settled()
  const pane = await $.ui.mount(PANE)
  const texts = (await pane.findAll({ type: 'Text' })) as { text?: string; props?: { color?: string } }[]
  const red = texts.find(one => (one.text ?? '').includes('Claude Code refused it'))
  expect(red?.props?.color).toBe(RED)
  await pane.unmount()

  // git fails: its first stderr line in the toast, its lines in the prompt.
  await press({ code: 128, err: 'error: gpg failed to sign the data\nfatal: failed to write commit object\n' })
  expect(toasts.at(-1)).toBe('hand-off-repos: not committed: git commit failed (exit 128): error: gpg failed to sign the data')
  expect(fills.at(-1)).toBe('[hand-off-repos] not committed: git commit failed (exit 128): error: gpg failed to sign the data (by ✓)\nerror: gpg failed to sign the data\nfatal: failed to write commit object')

  // git fails and says nothing: still a reason.
  await press({ code: 1 })
  expect(toasts.at(-1)).toBe('hand-off-repos: not committed: git commit failed (exit 1): no output from git')
  expect(toasts.every(one => !/failed: ?$/.test(one))).toBe(true)

  // The plan still waits, so the person can press again once the cause is fixed.
  expect(JSON.parse(files.get(planPath) ?? '{}')).not.toHaveProperty('done')
  // Pure: every kind of failure has a reason.
  expect(gitFailureOf('git push', { code: 1, out: 'To origin\n ! [rejected]\n', err: '' }).line).toBe('git push failed (exit 1): To origin')
  expect(gitFailureOf('git commit', { refused: `$.process.run: ${refusal}` }).line).toBe(`git commit was not run: Claude Code refused it: $.process.run: ${refusal}`)
})

test('✓ checks the plan\'s message before the checks: one naming a Claude Code settings file stops at once, with the line (the path not repeated); nothing run, nothing asked; the executor rules warn of it', async ($, on) => {
  const files = briefFiles()
  files.set('C:\\Mgr\\tasks\\hand-off-repos\\brief.md', '# hand-off-repos\n\n- Repo / worktree: C:\\Users\\me\\claude-code-hand-off (the hand-off mod)\n- Branch: main\n- Checks: npm test (timeout 600)\n')
  const toasts: string[] = []
  const asked: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const state: Parameters<typeof planGit>[1] = { head: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555', branch: 'main', ahead: 0, changes: ['README.md'], pushed: false }
  const calls: { argv: string[]; stdin?: string; cwd?: string }[] = []
  planGit(on, state, calls)
  on('prompt.fill', () => ({ isFilled: true }))
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: 'Not now' } } } as never
  })
  const planPath = 'C:\\Mgr\\tasks\\hand-off-repos\\commit-plan.json'
  const planOf = (message: string) => JSON.stringify({ repo: 'C:\\Users\\me\\claude-code-hand-off', branch: 'main', head: state.head, files: ['README.md'], hashes: pinsOf(['README.md']), message, author: { name: 'newlife70723', email: 'newlife70723@users.noreply.github.com' } })
  const press = async (): Promise<void> => {
    const pane = await $.ui.mount(PANE)
    const before = toasts.length + asked.length
    await pane.press({ key: 'commit-hand-off-repos' })
    for (let turn = 0; turn < 400 && toasts.length + asked.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  for (const path of ['.claude\\settings.local.json', '.claude/settings.json', 'E:\\wt\\x\\.Claude\\Settings.local.json']) {
    calls.length = 0
    files.set(planPath, planOf(`Presets\n\nThe preset written into the task folder's\n${path} never landed.\n\nCo-Authored-By: Claude`))
    await press()
    expect(toasts.at(-1)).toBe('hand-off-repos: not committed: line 4 of the message names a Claude Code settings file (a settings file in a .claude folder); Claude Code refuses a plugin\'s git commit whose message holds such a path. Ask the executor to reword it (say "the settings file" in words, no path).')
    // No check ran, git was only read (no add, no commit), nothing asked.
    expect(calls.filter(one => one.argv[0] !== 'git')).toEqual([])
    expect(calls.some(one => ['add', 'commit'].includes(one.argv.filter((part, at, all) => part !== '-c' && all[at - 1] !== '-c')[1] ?? ''))).toBe(false)
    expect(asked).toEqual([])
  }

  // The same said in words passes on to the checks and the question.
  files.set(planPath, planOf("Presets\n\nThe preset written into the task folder's Claude Code settings file (in .claude) never landed; settings.local.json alone is fine."))
  await press()
  expect(asked).toHaveLength(1)
  expect(calls.some(one => one.argv[0] !== 'git')).toBe(true)

  // Pure: the author too; the executor's rules say not to write such a path.
  const read = readCommitPlan(planOf('ok'))
  const plan = read !== undefined && 'plan' in read ? read.plan : undefined
  expect(plan === undefined ? 'no plan' : engineRefusalOf(plan)).toBeUndefined()
  expect(plan === undefined ? 'no plan' : engineRefusalOf({ ...plan, author: { name: 'x', email: 'a@b/.claude/settings.json' } })).toContain('the author names a Claude Code settings file')
  expect(executorPrompt('C:\\Mgr')).toContain('Never write the path of a Claude Code settings file (a settings file in a .claude folder) in the message')
  expect(executorPrompt('C:\\Mgr')).toContain('"head": "<full HEAD sha>" (null in a repo with no commit yet)')
})

test('a first commit: a plan whose head is null commits in a repo with no commit yet; refused where the repo has one, and a sha plan where it has none', async ($, on) => {
  const files = briefFiles()
  const toasts: string[] = []
  const asked: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const state: Parameters<typeof planGit>[1] = { head: '', branch: 'main', ahead: 0, changes: ['README.md', 'src/main.ts'], pushed: false, unborn: true }
  const calls: { argv: string[]; stdin?: string; cwd?: string }[] = []
  planGit(on, state, calls)
  on('prompt.fill', () => ({ isFilled: true }))
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: 'Commit' } } } as never
  })
  const planPath = 'C:\\Mgr\\tasks\\hand-off-repos\\commit-plan.json'
  const planOf = (head: string | null) => JSON.stringify({ repo: 'C:\\Users\\me\\claude-code-hand-off', branch: 'main', head, files: ['README.md', 'src/main.ts'], hashes: pinsOf(['README.md', 'src/main.ts']), message: 'First commit', author: { name: 'newlife70723', email: 'newlife70723@users.noreply.github.com' } })
  const press = async (): Promise<void> => {
    // The board read again (the plan file and git), as a new look does.
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const before = toasts.length
    await pane.press({ key: 'commit-hand-off-repos' })
    for (let turn = 0; turn < 400 && toasts.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // A sha plan in a repo with no commit: refused, saying so.
  files.set(planPath, planOf('aaaa1111bbbb2222cccc3333dddd4444eeee5555'))
  await press()
  expect(toasts.at(-1)).toBe('hand-off-repos: not committed: the repo moved since the plan (plan main at aaaa1111, repo main at no commit yet). Ask the executor for a new plan.')

  // head null in a repo with no commit: asked, then committed (no ls-tree of a HEAD that is not there).
  files.set(planPath, planOf(null))
  await press()
  expect(asked).toHaveLength(1)
  expect(toasts.at(-1)).toBe('hand-off-repos: committed c0ffee1')
  expect(calls.some(one => one.argv[1] === 'ls-tree')).toBe(false)
  expect(calls.find(one => one.argv.includes('commit'))?.argv.slice(-6)).toEqual(['--only', '-F', '-', '--', 'README.md', 'src/main.ts'])
  expect(JSON.parse(files.get(planPath) ?? '{}')).toMatchObject({ done: 'c0ffee1234567890c0ffee1234567890c0ffee12', plan: { head: null } })

  // head null where the repo now has a commit: refused.
  state.changes = ['README.md', 'src/main.ts']
  files.set(planPath, planOf(null))
  await press()
  expect(toasts.at(-1)).toBe('hand-off-repos: not committed: the repo moved since the plan (plan main at no commit yet, repo main at c0ffee12). Ask the executor for a new plan.')
  expect(asked).toHaveLength(1)
})

test('the "command not found" guess (pure): only exit 9009 (cmd) or exit 127 with the shell\'s own line; never words in the output', () => {
  const run = (code: number | undefined, err: string, out = ''): CheckRun => ({ repo: 'C:\\r', check: { command: 'npm test', timeoutS: 300 }, code, out, err, seconds: 1 })
  expect(isNotFound(run(127, 'sh: npm: command not found'))).toBe(true)
  expect(isNotFound(run(127, 'sh: 1: npm: not found'))).toBe(true)
  expect(isNotFound(run(127, '/bin/sh: line 1: npx: command not found'))).toBe(true)
  expect(isNotFound(run(127, 'zsh: command not found: npm'))).toBe(true)
  expect(isNotFound(run(9009, "'npm' n'est pas reconnu en tant que commande interne"))).toBe(true)
  // Words anywhere else: no.
  expect(isNotFound(run(1, 'sh: npm: command not found'))).toBe(false)
  expect(isNotFound(run(1, '', '(pass) checks inside ✓: … a command not found …'))).toBe(false)
  expect(isNotFound(run(1, 'error: module not found'))).toBe(false)
  expect(isNotFound(run(127, 'error: file not found'))).toBe(false)
  expect(isNotFound(run(127, '', 'sh: npm: command not found'))).toBe(false)
  expect(isNotFound(run(undefined, 'sh: npm: command not found'))).toBe(false)
})

test('worktrees (pure): a plan may name a folder under a brief repo\'s .claude/worktrees (Windows or Mac paths, case and slashes ignored), never the folder itself or one elsewhere; "into" names a branch', () => {
  const repos = ['C:\\Users\\me\\claude-code-hand-off', '/Users/me/claude-code-dispatch']
  expect(worktreeBaseOf('c:/users/ME/claude-code-hand-off/.claude/worktrees/wt1', repos)).toBe('C:\\Users\\me\\claude-code-hand-off')
  expect(worktreeBaseOf('/Users/me/claude-code-dispatch/.claude/worktrees/mods-0118/', repos)).toBe('/Users/me/claude-code-dispatch')
  expect(worktreeBaseOf('/Users/me/claude-code-dispatch/.claude/worktrees', repos)).toBeUndefined()
  expect(worktreeBaseOf('/Users/me/claude-code-dispatch/wt1', repos)).toBeUndefined()
  expect(worktreeBaseOf('/Users/me/other/.claude/worktrees/wt1', repos)).toBeUndefined()
  expect(readPushPlan(JSON.stringify({ repo: '/r/.claude/worktrees/a', branch: 'a', into: 'main' }))).toEqual({ plan: { repo: '/r/.claude/worktrees/a', branch: 'a', remote: 'origin', into: 'main' }, notes: [] })
  expect(readPushPlan(JSON.stringify({ repo: '/r', branch: 'a', into: '+main' }))).toEqual({ problems: ['"into" is not a branch name (the remote\'s branch a worktree\'s HEAD goes to, e.g. "main")'] })
  // The plans written before keep working: no "into", nothing new in the plan.
  expect(readPushPlan(JSON.stringify({ repo: '/r', branch: 'main', remote: 'origin' }))).toEqual({ plan: { repo: '/r', branch: 'main', remote: 'origin' }, notes: [] })
  // The executor rules say how to write both plans from a worktree.
  expect(executorPrompt('C:\\Mgr')).toContain('"repo": "<the worktree, full path>", "branch": "<its branch>", "remote": "origin", "into": "main"')
  expect(executorPrompt('C:\\Mgr')).toContain('Working in your own git worktree of a brief\'s repo')
})

test('worktrees: ✓ commits in the executor\'s worktree with the brief\'s checks run there; ↑ pushes its HEAD into origin main (never forced) and fast-forwards a clean main checkout; a dirty main checkout, a foreign worktree, a moved origin/main and a refused push are each said, nothing overwritten', async ($, on) => {
  const base = 'C:\\Users\\me\\claude-code-hand-off'
  const wt = `${base}\\.claude\\worktrees\\wt1`
  const alien = `${base}\\.claude\\worktrees\\alien`
  const files = briefFiles()
  files.set('C:\\Mgr\\tasks\\hand-off-repos\\brief.md', `# hand-off-repos\n\n- Repo / worktree: ${base} (the hand-off mod)\n- Branch: main\n- Checks: npm test\n`)
  const toasts: string[] = []
  const fills: string[] = []
  const asked: string[] = []
  engine(on, files, 'C:\\Mgr', [], new Map(), [], toasts)
  const start = 'a0'.repeat(20)
  const world: WorktreeWorld = {
    folders: {
      [base]: { head: start, branch: 'main', changes: [], common: 'C:/Users/me/claude-code-hand-off/.git' },
      [wt]: { head: start, branch: 'worktree-wt1', changes: ['hooks/a.tsx'], common: 'c:/users/me/claude-code-hand-off/.git' },
      [alien]: { head: start, branch: 'x', changes: ['hooks/a.tsx'], common: 'C:/Users/me/other/.git' },
      [`${wt}\\hooks`]: { head: start, branch: 'worktree-wt1', changes: [], common: 'C:/Users/me/claude-code-hand-off/.git', top: wt },
    },
    known: start,
    remote: start,
  }
  const calls: { argv: string[]; cwd?: string; stdin?: string }[] = []
  worktreeGit(on, world, calls)
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: question.startsWith('Commit') ? 'Commit' : 'Push' } } } as never
  })
  const press = async (key: string): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const before = toasts.length
    await pane.press({ key: `${key}-hand-off-repos` })
    for (let turn = 0; turn < 400 && toasts.length === before; turn++) await Promise.resolve()
    await settled()
    await pane.unmount()
  }
  const commitPath = 'C:\\Mgr\\tasks\\hand-off-repos\\commit-plan.json'
  const pushPath = 'C:\\Mgr\\tasks\\hand-off-repos\\push-plan.json'
  const commitPlan = (repo: string, branch: string) => JSON.stringify({ repo, branch, head: start, files: ['hooks/a.tsx'], hashes: pinsOf(['hooks/a.tsx']), message: 'Work in a worktree', author: { name: 'newlife70723', email: 'newlife70723@users.noreply.github.com' } })
  const ran = (word: string) => calls.filter(one => one.argv[0] === 'git' && one.argv.slice(1).filter((arg, at, all) => arg !== '-c' && all[at - 1] !== '-c')[0] === word)
  // The open card's text: its "worktree" row shows where a waiting plan is (the path may be shortened to fit).
  const cardText = async (): Promise<string> => {
    await $.command.run({ command: 'dispatch', args: 'show hand-off-repos', ...RUN })
    await settled()
    const pane = await $.ui.mount(PANE)
    const text = ((await pane.findAll({ type: 'Text' })) as { text?: string }[]).map(one => one.text ?? '').join('\n')
    await pane.unmount()
    expect(text).toContain('worktree')

    return text
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // A worktree of another repo, and a folder that is no worktree of the brief's repo: refused, nothing asked or run.
  files.set(commitPath, commitPlan(alien, 'x'))
  await press('commit')
  expect(toasts.at(-1)).toBe(`hand-off-repos: not committed: ${alien} is a worktree of another repo (its git store C:/Users/me/other/.git, not C:/Users/me/claude-code-hand-off/.git): refused`)
  files.set(commitPath, commitPlan(`${wt}\\hooks`, 'worktree-wt1'))
  await press('commit')
  expect(toasts.at(-1)).toBe(`hand-off-repos: not committed: ${wt}\\hooks is not a worktree's top folder (that is C:/Users/me/claude-code-hand-off/.claude/worktrees/wt1)`)
  files.set(commitPath, commitPlan('E:\\elsewhere\\wt1', 'x'))
  await press('commit')
  expect(toasts.at(-1)).toBe(`hand-off-repos: not committed: the plan names E:\\elsewhere\\wt1, which is not on the brief's Repo line (${base}), nor a worktree under one of its repos' .claude/worktrees folder`)
  expect(asked).toEqual([])
  expect(ran('commit')).toEqual([])

  // The executor's worktree: the card shows it; the brief's checks run in the worktree; the question names it; the commit is made there.
  files.set(commitPath, commitPlan(wt, 'worktree-wt1'))
  expect(await cardText()).toContain('worktree-wt1')
  await press('commit')
  expect(calls.filter(one => one.argv[0] !== 'git').map(one => `${one.cwd} ${one.argv.at(-1)}`)).toEqual([`${wt} npm test`])
  expect(asked.at(-1)).toContain(`Commit in the worktree ${wt} (branch worktree-wt1) of ${base}?`)
  expect(ran('commit').map(one => one.cwd)).toEqual([wt])
  expect(toasts.at(-1)).toBe('hand-off-repos: committed c0ffee1')
  const made = world.folders[wt]?.head as string

  // ↑ into main: shown with the worktree, its branch and where it goes; pushed as its sha into main; the clean main checkout fast-forwarded.
  files.set(pushPath, JSON.stringify({ repo: wt, branch: 'worktree-wt1', remote: 'origin', into: 'main' }))
  expect(await cardText()).toContain('worktree-wt1 → origin main')
  world.folders[base]!.dirty = ['README.md']
  await press('push')
  expect(asked.at(-1)).toContain(`Push the worktree ${wt} (branch worktree-wt1) of ${base} into origin main?`)
  expect(asked.at(-1)).toContain(`Into: origin main (the worktree's HEAD ${made.slice(0, 7)}, on top of origin/main; never forced)`)
  expect(ran('push').map(one => [one.cwd, ...one.argv.slice(2)].join(' '))).toEqual([`${wt} origin ${made}:refs/heads/main`])
  // The main checkout has uncommitted changes: pushed, then left as it is and said; no merge run.
  expect(ran('merge')).toEqual([])
  expect(world.remote).toBe(made)
  expect(world.folders[base]?.head).toBe(start)
  expect(toasts.at(-1)).toBe(`hand-off-repos: pushed ${made.slice(0, 7)} of the worktree ${wt} (branch worktree-wt1) to origin main; the main checkout ${base} has uncommitted changes: left as it is (nothing overwritten); once they are committed or put aside, fast-forward it yourself (git merge --ff-only ${made.slice(0, 7)})`)
  expect(fills.at(-1)).toContain(`[hand-off-repos] pushed ${made.slice(0, 7)} of the worktree ${wt}`)

  // A second round on a clean main checkout: fast-forwarded to the pushed commit.
  world.folders[base]!.dirty = []
  world.folders[base]!.head = made
  world.folders[wt]!.changes = ['hooks/a.tsx']
  files.set(commitPath, JSON.stringify({ ...JSON.parse(commitPlan(wt, 'worktree-wt1')), head: made }))
  world.folders[wt]!.base = made
  await press('commit')
  const second = world.folders[wt]?.head as string
  expect(second).not.toBe(made)
  files.set(pushPath, JSON.stringify({ repo: wt, branch: 'worktree-wt1', remote: 'origin', into: 'main' }))
  await press('push')
  expect(ran('merge').map(one => [one.cwd, ...one.argv.slice(1)].join(' '))).toEqual([`${base} merge --ff-only ${second}`])
  expect(world.folders[base]?.head).toBe(second)
  expect(toasts.at(-1)).toBe(`hand-off-repos: pushed ${second.slice(0, 7)} of the worktree ${wt} (branch worktree-wt1) to origin main; the main checkout ${base} fast-forwarded to ${second.slice(0, 7)}`)

  // origin/main moved past the worktree's base (known here): refused before the question, with the way out; nothing pushed.
  world.folders[wt]!.head = 'b1'.repeat(20)
  world.folders[wt]!.base = second
  world.known = 'd2'.repeat(20)
  world.remote = world.known
  const pushesBefore = ran('push').length
  const askedBefore = asked.length
  files.set(pushPath, JSON.stringify({ repo: wt, branch: 'worktree-wt1', remote: 'origin', into: 'main' }))
  await press('push')
  expect(toasts.at(-1)).toBe(`hand-off-repos: not pushed: origin/main (d2d2d2d) moved past this worktree's base: rebase the worktree onto origin/main first, then ask the executor for new plans`)
  expect(asked.length).toBe(askedBefore)
  expect(ran('push').length).toBe(pushesBefore)

  // origin/main moved on the remote only (not fetched): git refuses the non-fast-forward; said with the way out; no merge, never forced.
  world.known = second
  world.remote = 'e3'.repeat(20)
  const mergesBefore = ran('merge').length
  await press('push')
  expect(toasts.at(-1)).toBe(`hand-off-repos: not pushed: git push failed (exit 1): ! [rejected]        b1b1b1b -> main (fetch first). origin/main moved: rebase the worktree onto it first, then ask the executor for new plans`)
  expect(ran('merge').length).toBe(mergesBefore)
  expect(calls.some(one => one.argv.some(arg => arg.startsWith('--force') || arg === '-f' || arg.startsWith('+')))).toBe(false)

  // The main checkout on another branch: pushed, the checkout left as it is and said; no merge.
  world.remote = second
  world.folders[base]!.branch = 'feature'
  await press('push')
  expect(toasts.at(-1)).toBe(`hand-off-repos: pushed b1b1b1b of the worktree ${wt} (branch worktree-wt1) to origin main; the main checkout ${base} is on feature, not main: left as it is`)
  expect(ran('merge').length).toBe(mergesBefore)
  world.folders[base]!.branch = 'main'

  // "into" from the main checkout itself: refused (that is a plain branch push).
  files.set(pushPath, JSON.stringify({ repo: base, branch: 'main', remote: 'origin', into: 'main' }))
  await press('push')
  expect(toasts.at(-1)).toBe(`hand-off-repos: not pushed: "into" is for a worktree's plan (under .claude/worktrees of a brief's repo); ${base} is the repo itself: push its branch without "into"`)
})

// The shell's tests: modules and their switches, tabs and icons (the Jira tab with them), and what each module declares: tools, rules, state and settings (shared parts in helpers.ts).

import { expect } from 'claude-code/testing'
import { allModules, cardKeysOf, cardTabsOf, contractClashesOf, unclashedModules, drawModule, moduleSessionOf, moduleSessionReport, moduleSessionsOf, moduleSettingOf, moduleStatesOf } from '../hooks/shell/registry'
import { MODULE_HOOKS } from '../hooks/shell/contract'
import { jiraState } from '../hooks/modules/jira'
import type { ModuleContract } from '../hooks/shell/registry'
import { SHELL_STORE_KEYS, shell } from '../hooks/shell/state'
import { moduleErrorLineOf } from '../hooks/shell/pane'
import { here } from '../hooks/core/constants'
import { pixelLinesOf } from '../hooks/core/draw'
import { MANAGER_ICON } from '../hooks/manager/view'
import { JIRA_ICON } from '../hooks/modules/jira'
import { SECRETARY_ICON, SECRETARY_OUTLINE } from '../hooks/modules/secretary'
import { secretaryHere } from '../hooks/modules/secretary/logic'
import { configOf } from '../hooks/core/config'
import { test, RUN, PANE, viewTo, engine, settled, shapeOf, handoffFiles, sessionEngine, sessionFiles } from './helpers'
import { allFigureKeysOf, figureKeysOf, figurePagesOf, figurePartsOf, figuresOf, pressFigure, pressFigureOn, showFigure } from './helpers'

test('state and settings per module (B2): the shell and the Secretary keep their own state, not in the Manager\'s here; every store key the mod reads or writes is declared once (a manifest\'s state, or the shell\'s); dispatch.json "settings" per module, read with type-checked defaults and kept when the mod writes the file', async ($, on) => {
  // Not in here: the shell's tab and switches, the Secretary's request and last try.
  for (const name of ['tab', 'isTabRead', 'moduleSettings', 'secretaryRequest', 'secretaryTriedAt']) expect(name in here).toBe(false)
  expect(Object.keys(shell).sort()).toEqual(['isTabRead', 'moduleErrors', 'settings', 'switches', 'tab'])
  expect(Object.keys(secretaryHere).sort()).toEqual(['request', 'triedAt'])

  // The store keys: declared once each.
  const declared = [...SHELL_STORE_KEYS, ...allModules().flatMap(one => one.state ?? [])]
  expect(new Set(declared).size).toBe(declared.length)
  expect(allModules().find(one => one.id === 'manager')?.state).toContain('model')

  // A session that starts, chooses a tab, changes the model and the mode, and looks again: every key it touched is declared.
  const touched = new Set<string>()
  class Watched extends Map<string, unknown> {
    override get(key: string): unknown {
      touched.add(key)

      return super.get(key)
    }
    override set(key: string, value: unknown): this {
      touched.add(key)

      return super.set(key, value)
    }
  }
  const files = handoffFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { jira: true }, settings: { Secretary: { trashRoot: 'E:\\_trash', keepDays: 'ten' }, jira: 'not an object' } }))
  const store = new Watched()
  engine(on, files, 'C:\\Mgr', [], store)
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('state.set', () => ({ value: { isSet: true as const, version: 1 } }))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'tab jira', ...RUN })
  await $.command.run({ command: 'dispatch', args: 'model sonnet', ...RUN })
  await $.command.run({ command: 'dispatch', args: 'executors subagent', ...RUN })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(touched.size).toBeGreaterThan(3)
  expect([...touched].filter(key => !declared.includes(key))).toEqual([])
  for (const key of ['pane-tab', 'model', 'executor-mode']) expect(touched.has(key)).toBe(true)
  expect(store.get('pane-tab')).toBe('jira')

  // The settings: per module (ids in lower case); an entry that is not an object is left out.
  const read = configOf(files.get('C:\\Home\\.claude\\dispatch.json') ?? '')
  expect(read.settings).toEqual({ secretary: { trashRoot: 'E:\\_trash', keepDays: 'ten' } })
  expect(read.modules).toEqual({ jira: true })
  // Read through the manifest's defaults: its own value where of the default's type, else the default; a key not declared: undefined.
  const withSettings: ModuleContract[] = [{ id: 'secretary', icon: 'S', label: 'Secretary', title: 'secretary', order: 1, isDefaultOn: true, settings: { trashRoot: 'E:\\_trash\\secretary', keepDays: 30, kinds: ['jira'] } }]
  expect(moduleSettingOf('secretary', 'trashRoot', withSettings, read.settings)).toBe('E:\\_trash')
  expect(moduleSettingOf('secretary', 'keepDays', withSettings, read.settings)).toBe(30)
  expect(moduleSettingOf('secretary', 'kinds', withSettings, read.settings)).toEqual(['jira'])
  expect(moduleSettingOf('secretary', 'other', withSettings, read.settings)).toBeUndefined()
  expect(moduleSettingOf('jira', 'anything', withSettings, read.settings)).toBeUndefined()

  // The mod writes the file (setup): "settings" and "modules" are kept as they were.
  await $.command.run({ command: 'dispatch', args: 'setup C:\\Mgr', ...RUN })
  const written = JSON.parse(files.get('C:\\Home\\.claude\\dispatch.json') ?? '{}') as Record<string, unknown>
  expect(written.settings).toEqual({ secretary: { trashRoot: 'E:\\_trash', keepDays: 'ten' } })
  expect(written.modules).toEqual({ jira: true })
  expect(moduleSettingOf('secretary', 'keepDays', withSettings, configOf(JSON.stringify({ settings: { secretary: { keepDays: 7 } } })).settings)).toBe(7)
})

test('modules: one manifest shape for every tab (order, default, requires, features); the settings switch any module on or off, the Manager too; a module whose requirement is off is off with a reason', async ($, on) => {
  // The shipped modules, in tab order: the Manager, the Secretary and FILES on by default, Jira off; the Secretary needs the Manager; a Jira feature needs it too.
  const shipped = allModules().map(one => ({ id: one.id, order: one.order, isDefaultOn: one.isDefaultOn, requires: one.requires ?? [] }))
  expect(shipped).toEqual([
    { id: 'manager', order: 0, isDefaultOn: true, requires: [] },
    { id: 'secretary', order: 1, isDefaultOn: true, requires: ['manager'] },
    { id: 'jira', order: 2, isDefaultOn: false, requires: [] },
    { id: 'filedrop', order: 3, isDefaultOn: true, requires: ['manager'] },
    { id: 'schedule', order: 4, isDefaultOn: true, requires: ['manager'] },
    { id: 'handoff', order: 5, isDefaultOn: true, requires: ['manager'] },
    { id: 'linkedin', order: 6, isDefaultOn: true, requires: ['manager'] },
  ])
  // Hand-off has no tab of its own: its key and tab are on the Manager's cards.
  expect(allModules().filter(one => one.hasTab === false).map(one => one.id)).toEqual(['handoff'])
  expect(allModules().find(one => one.id === 'jira')?.features?.map(one => [one.id, one.requires])).toEqual([['tickets', []], ['task-from-ticket', ['manager']]])
  // The switch: defaults; a module named takes the setting; the Manager off blocks the Secretary, with why.
  const ids = (settings: Record<string, boolean>) => moduleStatesOf(settings).on.map(one => one.id)
  expect(ids({})).toEqual(['manager', 'secretary', 'filedrop', 'schedule', 'handoff', 'linkedin'])
  expect(ids({ jira: true })).toEqual(['manager', 'secretary', 'jira', 'filedrop', 'schedule', 'handoff', 'linkedin'])
  expect(ids({ secretary: false })).toEqual(['manager', 'filedrop', 'schedule', 'handoff', 'linkedin'])
  expect(ids({ handoff: false })).toEqual(['manager', 'secretary', 'filedrop', 'schedule', 'linkedin'])
  expect(ids({ linkedin: false })).toEqual(['manager', 'secretary', 'filedrop', 'schedule', 'handoff'])
  expect(ids({ filedrop: false })).toEqual(['manager', 'secretary', 'schedule', 'handoff', 'linkedin'])
  expect(ids({ manager: false, jira: true })).toEqual(['jira'])
  expect(moduleStatesOf({ manager: false, jira: true }).blocked.map(one => one.reason)).toEqual(['Secretary needs Manager, which is off', 'Files needs Manager, which is off', 'Schedule needs Manager, which is off', 'Hand-off needs Manager, which is off', 'LinkedIn needs Manager, which is off'])
  // Switched off by the settings: not blocked, nothing to say.
  expect(moduleStatesOf({ secretary: false }).blocked).toEqual([])

  // The pane with the Secretary off: no secretary tab, the Manager's view as before.
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { secretary: false } }))
  sessionEngine(on, 'C:\\Mgr', files, { store: new Map() })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const keysOf = async (): Promise<string[]> => {
    const pane = await $.ui.mount(PANE)
    const keys = [...(await pane.findAll({ type: 'Button' })).map(one => one.key ?? ''), ...(await figuresOf(pane)).map(one => `tab-${one.id}`)]
    await pane.unmount()

    return keys
  }
  const textsOf = async (): Promise<string[]> => {
    const pane = await $.ui.mount(PANE)
    const texts = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
    await pane.unmount()

    return texts
  }
  let keys = await keysOf()
  expect(keys.filter(key => key.startsWith('tab-'))).toEqual(['tab-manager', 'tab-filedrop', 'tab-settings'])
  expect(keys).toContain('new-task')

  // The Manager off, Jira on: only the jira tab; no Manager part (no FOLDER, NEW TASK, RESTORE, cards, notes); the Secretary blocked, said in one line where its tab would be.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { manager: false, jira: true } }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  keys = await keysOf()
  expect(keys.filter(key => key.startsWith('tab-'))).toEqual(['tab-jira'])
  for (const key of ['new-task', 'restore', 'notes-toggle', 'folder-manager-edit', 'name-CA-graphmail', 'task-CA-graphmail']) expect(keys).not.toContain(key)
  let texts = await textsOf()
  expect(texts).not.toContain(' FOLDER ')
  expect(texts.some(text => text.startsWith('── jira'))).toBe(true)
  expect(texts).toContain('◌ Secretary needs Manager, which is off')
  // The session's rules: no Manager rules (tasks.md, executors, ✉, commit and push), only the lines of the modules on.
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('The Manager is off')
  expect(rules).toContain("The DISPATCH pane's jira tab shows")
  for (const part of ['tasks.md', 'start_executor', 'report held', 'Commit, push']) expect(rules).not.toContain(part)

  // Nothing on: one panel says how to turn a module on (and why the Secretary would be off).
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { manager: false } }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  keys = await keysOf()
  expect(keys.filter(key => key.startsWith('tab-'))).toEqual([])
  texts = await textsOf()
  expect(texts).toContain('No module is on.')
  expect(texts).toContain('◌ Secretary needs Manager, which is off')

  // Back to the defaults: the Manager's rules again, its tab first.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  // Four figures (0.1.38): three on the first page, the gear on the second.
  expect(await allFigureKeysOf($)).toEqual(['tab-manager', 'tab-secretary', 'tab-filedrop', 'tab-settings'])
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('# Dispatch: this session is the manager')
  // A setting written by the mod (the task root) keeps the modules the person set.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { jira: true } }))
  await $.command.run({ command: 'dispatch', args: 'taskroot E:\\tasks', ...RUN })
  await settled()
  expect(JSON.parse(files.get('C:\\Home\\.claude\\dispatch.json') ?? '{}').modules).toEqual({ jira: true })
})

test('tools per module: each module declares its tools in its manifest; only the modules on register theirs (in tab order); a module switched off later keeps its tools until a restart, and their calls are refused', async ($, on) => {
  // The manifests: the Manager's four, the Secretary's two, FILES' send_file, Hand-off's snapshot_task, Jira none.
  const namesOf = (id: string): string[] => (allModules().find(one => one.id === id)?.tools ?? []).map(one => one.name)
  expect(namesOf('manager')).toEqual(['start_executor', 'send_executor', 'stop_executor', 'open_trust_window'])
  expect(namesOf('handoff')).toEqual(['snapshot_task'])
  expect(namesOf('secretary')).toEqual(['request_secretary', 'propose_capability'])
  expect(namesOf('jira')).toEqual([])
  expect(namesOf('filedrop')).toEqual(['send_file'])

  // The Secretary off at start: only the Manager's tools are registered.
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { secretary: false } }))
  const { tools } = sessionEngine(on, 'C:\\Mgr', files, { store: new Map() })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  expect(tools).toEqual(['start_executor', 'send_executor', 'stop_executor', 'open_trust_window', 'send_file', 'snapshot_task'])
  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, ...input } as never)).result ?? '')
  // A call of an off module's tool (registered before it was switched off: the engine cannot unregister) is refused in one line.
  expect(await call('request_secretary', { task: 'CA-graphmail', ref: '#5', what: 'x', commands: ['ls'], capability: 'jira-read' })).toBe('request_secretary: the Secretary module is off.')
  expect(await call('propose_capability', { name: 'x', rules: ['Bash(ls:*)'] })).toBe('propose_capability: the Secretary module is off.')
  expect(files.has('C:\\Mgr\\secretary\\requests.jsonl')).toBe(false)
  // A tool no module declares.
  expect(await call('no_such_tool', {})).toBe('No dispatch tool no_such_tool.')

  // The Manager off too (Jira on), switched at /dispatch: its tools stay registered until a restart, their calls refused.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { manager: false, jira: true } }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(await call('stop_executor', { task: 'CA-graphmail' })).toBe('stop_executor: the Manager module is off.')
  expect(await call('start_executor', { task: 'CA-graphmail', message: '[#5] go' })).toBe('start_executor: the Manager module is off.')
})

test('tools per module: with the Manager off at start (Jira on), no tool is registered', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { manager: false, jira: true } }))
  const { tools } = sessionEngine(on, 'C:\\Mgr', files, { store: new Map() })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  expect(tools).toEqual([])
})

test('rules per module: the Secretary carries its own section of the session rules (where it always stood, after Commit, push); off, the rules do not mention it; subagent mode has none', async ($, on) => {
  const files = sessionFiles()
  sessionEngine(on, 'C:\\Mgr', files, { store: new Map() })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const rules = (): string => files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  const headings = (): string[] => rules().split('\n').filter(line => line.startsWith('## '))
  // On (the default): its section, in its old place after "Commit, push"; Hand-off's "## Hand off" after it (the modules' sections in their order), then "A message for a task".
  const at = headings().indexOf('## The secretary')
  expect(at).toBeGreaterThan(0)
  expect(headings().slice(at - 1, at + 4)).toEqual(['## Commit, push', '## The secretary', '## Hand off', '## Snapshot, restore', '## A message for a task'])
  expect(rules()).toContain('mcp__dispatch__request_secretary with the task')
  expect(rules()).toContain('mcp__dispatch__propose_capability')
  // The section comes from the Secretary's own manifest, not the Manager's text.
  expect(allModules().find(one => one.id === 'secretary')?.ruleSections?.('C:\\Mgr', 'session')[0]).toBe('## The secretary')
  expect(allModules().find(one => one.id === 'manager')?.ruleSections).toBeUndefined()

  // Off in the settings: the Manager's rules no longer mention it.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { secretary: false } }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(headings()).not.toContain('## The secretary')
  expect(rules()).not.toContain('request_secretary')
  expect(rules()).not.toContain('propose_capability')
  expect(headings()).toContain('## Commit, push')

  // On again, in subagent mode: no secretary section (as before: it is for sessions only).
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(headings()).toContain('## The secretary')
  await $.command.run({ command: 'dispatch', args: 'executors subagent', ...RUN })
  await settled()
  expect(headings()).not.toContain('## The secretary')
  // Hand-off's snapshot and restore are for sessions too; its "## Hand off" stays (subagents hand off as well).
  expect(headings()).not.toContain('## Snapshot, restore')
  expect(headings()).toContain('## Hand off')
})

test('tabs: an icon per module at the top, 10 pixels high in half blocks, no name under it (the rule names the chosen tab), nothing drawn outside the shape (a person with a tie for manager, a blue tile with empty chevrons for jira, a woman with a scarf for secretary; no frame) the chosen one bright, the rest dimmed, kept in the store; jira shows tickets.json one row each, cut by cells, or how it gets filled, or why it cannot be read; /dispatch tab', async ($, on) => {
  const files = sessionFiles()
  // Jira is off by default: switched on in the settings, as in the person's own.
  // FILES off here: the Manager, the Secretary and Jira on the row's first page (0.1.38: three at a time), the gear on the second.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { jira: true, filedrop: false } }))
  const store = new Map<string, unknown>()
  sessionEngine(on, 'C:\\Mgr', files, { store })
  const ticketsPath = 'C:\\Mgr\\modules\\jira\\tickets.json'
  const texts = async (): Promise<string[]> => {
    const pane = await $.ui.mount(PANE)
    const found = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
    await pane.unmount()

    return found
  }
  const press = async (key: string): Promise<void> => {
    const pane = await $.ui.mount(PANE)
    if (key.startsWith('tab-')) await pressFigure(pane, key.slice(4))
    else await pane.press({ key })
    await settled()
    await pane.unmount()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // The tab row first: per module an icon of 8 cells × 4 rows (no frame) with its English label under it, in tab order, each one key; the manager's bright, the others dimmed.
  const iconOf = async (id: string): Promise<{ rows: string[]; lit: string[]; off: string[]; marks: string[]; texts: number }> => {
    const pane = await $.ui.mount(PANE)
    // The figure (0.1.26: in the figure row's Client): per row its padding, a run per cells of one colour, a newline between rows; no label.
    type Part = { props?: Record<string, unknown>; children?: unknown[] }
    const parts = (await figurePartsOf(pane, id)) as (Part | string)[]
    await pane.unmount()
    expect(parts.length).toBeGreaterThan(0)
    const rows = ['']
    const [lit, off, marks] = [new Set<string>(), new Set<string>(), new Set<string>()]
    for (const one of parts) {
      if (one === '\n') rows.push('')
      else if (typeof one === 'string') rows[rows.length - 1] += one
      else {
        const dot = shapeOf(String(one.children?.[0] ?? ''), one.props)
        // A cell of one colour has it as its ground, with no glyph.
        const isFull = dot.includes('\u2588')
        const colour = String((isFull ? one.props?.backgroundColor : one.props?.color) ?? '')
        expect(String(one.children?.[0] ?? '')).not.toContain('\u2588')
        rows[rows.length - 1] += dot
        if (colour !== '') (colour === '#3b4050' ? off : lit).add(colour)
        // A cell in two colours (a half block's background).
        if (!isFull && typeof one.props?.backgroundColor === 'string') marks.add(`${colour} on ${one.props.backgroundColor}`)
      }
    }
    // No word among the parts: every Text is a run of the picture (or the badge).
    const texts = parts.filter(one => typeof one !== 'string' && /[A-Za-z]/.test(String(one.children?.[0] ?? ''))).length

    return { rows, lit: [...lit], off: [...off], marks: [...marks], texts }
  }
  let manager = await iconOf('manager')
  let jira = await iconOf('jira')
  const secretary = await iconOf('secretary')
  // Each icon: 10 pixels high in half blocks, 5 rows (the row the label had); nothing drawn outside the shape (no grey).
  expect(manager.rows.map(row => row.trimEnd())).toEqual(['   ▄████▄', '   ▄▄██▄▄', ' ▄▄▄▄▄▄▄▄▄▄', '████████████', '████▄██▄████'])
  expect(jira.rows.map(row => row.trimEnd())).toEqual([' ▄▄▄▄▄▄', '█▄▄▄▄▄ █', '██▄▄ █▄█', '█▄ █▄███', ' ▀▀▀▀▀▀'])
  expect(secretary.rows.map(row => row.trimEnd())).toEqual(['  ▄███▄', '  ▄▄█▄▄', '  ▀███▀', ' ▄▄▄█▄▄▄', '███▄█▄███'])
  // Each column as wide as the tab's name would be (12, 8, 9): the secretary the same margin left and right on every row.
  for (const row of secretary.rows) expect(row.length - row.trimEnd().length).toBe(row.length - row.trimStart().length)
  for (const one of [manager, jira, secretary]) expect(one.off).toEqual([])
  // Cells of two colours: the manager's face under the hair, the eyes, shirt and tie under the face, the tie's wider end beside the suit.
  expect(manager.marks.sort()).toEqual(['#4a2f20 on #f3d3a6', '#5b7fd0 on #e0af4f', '#e0af4f on #f3d3a6', '#f3d3a6 on #8a6238', '#f4f6fb on #f3d3a6'])
  // Jira, one pixel row lower now (an empty row above it): its mark under its lit edge in one cell, dimmed here.
  expect(jira.marks).toEqual(['#26498f on #5a6f98'])
  expect([manager, jira, secretary].map(one => one.rows.map(row => row.length))).toEqual([[12, 12, 12, 12, 12], [8, 8, 8, 8, 8], [9, 9, 9, 9, 9]])
  expect([manager.texts, jira.texts, secretary.texts]).toEqual([0, 0, 0])
  // Tab order: Manager, Secretary, Jira, spread between the arrows; four figures (0.1.38): the gear on the row's second page.
  {
    const pane = await $.ui.mount(PANE)
    const figures = (await figuresOf(pane)).filter(one => one.id !== '‹' && one.id !== '›')
    await pane.unmount()
    expect(figures.map(one => one.id)).toEqual(['manager', 'secretary', 'jira'])
    // Spread evenly between the arrows (0.1.39): gaps of at least 3, within a cell of each other.
    const gaps = figures.slice(1).map((one, at) => one.from - (figures[at]?.to ?? 0))
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(3)
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1)
    expect(await figurePagesOf($)).toEqual([['tab-manager', 'tab-secretary', 'tab-jira'], ['tab-settings']])
  }
  // The chosen tab: its shape in its own colour, its label bold; the others' shapes dimmed, not bold.
  // Eyes, suit, hair, the amber tie, face and shirt.
  expect([...manager.lit].sort()).toEqual(['#4a2f20', '#5b7fd0', '#8a6238', '#e0af4f', '#f3d3a6', '#f4f6fb'])
  expect(jira.lit).toHaveLength(2)
  expect(jira.lit).not.toContain('#2f6fe4')
  let shown = await texts()
  expect(await $.ui.mount(PANE).then(async one => { const frames = await one.findAll({ type: 'Box', key: 'tab-box-manager' }); await one.unmount(); return frames })).toEqual([])
  // The Manager's view under the rule (FOLDER is in SETTINGS since 0.1.22; the counters are here).
  expect(shown.findIndex(one => one === 'need you')).toBeGreaterThan(-1)
  expect(shown).not.toContain(' FOLDER ')
  expect(shown.findIndex(one => one.startsWith('── manager ─'))).toBeLessThan(shown.findIndex(one => one === 'need you'))
  expect(shown).not.toContain('Secretary')
  expect(shown.some(one => one.startsWith('── manager ─'))).toBe(true)
  expect(shown).toContain('need you')

  // 🎫: the jira view replaces everything under the tab row; no file yet, the line says how it gets filled.
  await press('tab-jira')
  expect(store.get('pane-tab')).toBe('jira')
  // Now jira's icon is bright (its blue), the manager's dimmed.
  manager = await iconOf('manager')
  jira = await iconOf('jira')
  expect([...jira.lit].sort()).toEqual(['#2f6fe4', '#8fb4f5'])
  expect(manager.lit).not.toContain('#5b7fd0')
  shown = await texts()
  expect(shown).toContain('── jira '.padEnd(49, '─'))
  expect(shown).toContain('No tickets yet.')
  expect(shown.some(one => one.includes(`writes ${ticketsPath}`))).toBe(true)
  expect(shown).not.toContain('need you')
  expect(shown).not.toContain(' FOLDER ')

  // The file written: a head line, one row per ticket (a CJK summary cut by cells to the pane); a ticket missing a key part left out.
  files.set(ticketsPath, JSON.stringify({ at: '2026-12-09T10:00:00Z', query: 'assignee = currentUser()', tickets: [
    { key: 'IUW-2011', summary: '把 key 從 repo 拿掉，改成執行時讀取，三層都要確認過再上線', status: 'In Progress', url: 'https://x/IUW-2011' },
    { key: 'IUW-2008', summary: 'Graph mail', status: 'To Do' },
    { key: 'IUW-1', status: 'Done' },
  ] }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  shown = await texts()
  expect(shown.some(one => one.startsWith('assignee = currentUser() · updated 2026-12-09 10'))).toBe(true)
  expect(shown).toContain('IUW-2011 ')
  expect(shown).toContain('To Do · Graph mail')
  const cjk = shown.find(one => one.startsWith('In Progress · 把 key')) ?? ''
  expect(cjk.endsWith('…')).toBe(true)
  expect(shown.some(one => one.startsWith('IUW-1 '))).toBe(false)

  // A broken file: said in one line, the tab row still there.
  files.set(ticketsPath, '{ "tickets": [')
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  shown = await texts()
  expect(shown.some(one => one.startsWith(`${ticketsPath} could not be read: not valid JSON`))).toBe(true)
  expect(shown.some(one => one.startsWith('── jira'))).toBe(true)

  // /dispatch tab: back to the manager; an unknown tab says which there are and shows the manager.
  const said = ((await $.command.run({ command: 'dispatch', args: 'tab nope', ...RUN })) as { text?: string }).text ?? ''
  expect(said).toBe('No tab "nope"; the tabs are manager, secretary, jira. Showing manager.')
  expect(store.get('pane-tab')).toBe('manager')
  expect(((await $.command.run({ command: 'dispatch', args: 'tab JIRA', ...RUN })) as { text?: string }).text).toBe('Tab: jira')
  await press('tab-manager')
  shown = await texts()
  expect(shown).toContain('need you')

  // The manager's rules say how to fill the jira tab, and never with a token.
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain(`The DISPATCH pane's jira tab shows ${ticketsPath}`)
  expect(rules).toContain('Never put a token or password in it.')
})

test('card extension points (B3): a module declares the keys it adds to a card row (order, slot cells, how it looks while the card is locked) and the tabs it adds to the open card; the Manager declares its own ✉, the Hand-off module » and HAND-OFF; keys and tabs come in order, only from the modules on', async () => {
  // The Manager declares ✉; Hand-off declares » (after ✉) and the HAND-OFF tab.
  const manager = allModules().find(one => one.id === 'manager')
  expect(manager?.cardKeys?.map(one => [one.id, one.order, one.whenLocked])).toEqual([['mail', 10, 'live']])
  expect(manager?.cardTabs).toBeUndefined()
  const handoff = allModules().find(one => one.id === 'handoff')
  expect(handoff?.cardKeys?.map(one => [one.id, one.order, one.whenLocked])).toEqual([['handoff', 20, 'live']])
  expect(handoff?.cardTabs?.map(one => [one.id, one.title])).toEqual([['handoff', 'HAND-OFF']])
  expect(handoff?.cardTabs?.[0]?.name('IUW-2012')).toBe('Show the hand-off settings of IUW-2012')
  expect(cardKeysOf(allModules()).map(each => `${each.module}.${each.key.id}`)).toEqual(['manager.mail', 'handoff.handoff'])

  // Keys from several modules: one row, smallest order first, each with its module; a module not given (off) adds none.
  const base = { icon: 'x', label: 'X', title: 'x', isDefaultOn: true }
  const one: ModuleContract = { ...base, id: 'one', order: 0, cardKeys: [{ id: 'b', order: 30, cells: () => 3, whenLocked: 'blank' }, { id: 'a', order: 10, cells: () => 2, whenLocked: 'live' }] }
  const two: ModuleContract = { ...base, id: 'two', order: 1, cardKeys: [{ id: 'c', order: 20, cells: () => 4, whenLocked: 'live' }], cardTabs: [{ id: 'late', title: 'LATE', order: 20, name: id => id, isShown: () => true }, { id: 'early', title: 'EARLY', order: 5, name: id => id, isShown: card => !card.isLocked }] }
  expect(cardKeysOf([one, two]).map(each => `${each.module}.${each.key.id}`)).toEqual(['one.a', 'two.c', 'one.b'])
  expect(cardKeysOf([one]).map(each => each.key.id)).toEqual(['a', 'b'])
  expect(cardKeysOf([two, one]).reduce((sum, each) => sum + each.key.cells(), 0)).toBe(9)
  // Tabs: in order, only where shown on that card.
  expect(cardTabsOf({ id: 't', isLocked: false }, [one, two]).map(each => each.tab.title)).toEqual(['EARLY', 'LATE'])
  expect(cardTabsOf({ id: 't', isLocked: true }, [one, two]).map(each => each.tab.title)).toEqual(['LATE'])
  expect(cardTabsOf({ id: 't', isLocked: false }, [one])).toEqual([])
})

test('an icon has no seams: every pixel in its colour, a full cell a ground with no glyph, no █, and ▀ only where no pixel is above it', () => {
  for (const icon of [MANAGER_ICON, JIRA_ICON, SECRETARY_ICON, { rows: ['ab', 'ba', 'a.', '.b', 'aa', 'ab'], palette: { a: '#111111', b: '#222222' } }]) {
    pixelLinesOf(icon).forEach((runs, line) => {
      const cells = runs.flatMap(run => [...run.text].map(text => ({ ...run, text })))
      const [upper, lower] = [icon.rows[line * 2] ?? '', icon.rows[line * 2 + 1] ?? '']
      expect(cells.length).toBe(upper.length)
      const colours: Record<string, string | undefined> = icon.palette
      cells.forEach((cell, x) => {
        const pixels = [colours[upper[x] ?? ''], colours[lower[x] ?? '']]
        // What the cell shows, upper and lower half: its ground where the glyph is not; an inverse glyph is the terminal's own ground on the colour.
        const ink = cell.isInverse === true ? undefined : cell.colour
        const ground = cell.isInverse === true ? cell.colour : cell.background
        const shown = cell.text === ' ' ? [ground, ground] : cell.text === '\u2584' ? [ground, ink] : cell.text === '\u2580' ? [ink, ground] : ['?', '?']
        expect(shown).toEqual(pixels)
        if (cell.text === '\u2580') expect([cell.background, colours[icon.rows[line * 2 - 1]?.[x] ?? '']]).toEqual([undefined, undefined])
      })
    })
  }
})

test('the manager and the secretary are a pair: one height and one face, the manager with a tie, the two told apart by shape alone; the tabs keep their size; the snake runs round the secretary', () => {
  const [manager, secretary] = [MANAGER_ICON.rows, SECRETARY_ICON.rows]
  // The widths the tabs had (12 and 9 cells), 5 rows: the label's row went to the picture.
  expect([manager.length, secretary.length]).toEqual([10, 10])
  expect([...new Set(manager.map(row => row.length)), ...new Set(secretary.map(row => row.length))]).toEqual([12, 9])
  // Every pixel has a colour or is none; both stand even, left and right alike.
  for (const icon of [MANAGER_ICON, SECRETARY_ICON]) {
    for (const row of icon.rows) {
      expect([...row].every(pixel => pixel === '.' || icon.palette[pixel] !== undefined)).toBe(true)
      expect([...row].reverse().join('')).toBe(row)
    }
  }
  expect([MANAGER_ICON.palette.s, MANAGER_ICON.palette.e]).toEqual([SECRETARY_ICON.palette.s, SECRETARY_ICON.palette.e])
  // The tie: in the middle from the collar to the bottom, wider before its end, the white shirt beside its top; the secretary has none.
  expect(manager.slice(5).map(row => row.slice(4, 8))).toEqual(['wttw', 'wttw', 'wttw', 'tttt', 'atta'])
  expect(secretary.join('')).not.toContain('t')
  // In one colour: the manager broad, with wide shoulders right under the face; the secretary slim, with a longer neck.
  const widthsOf = (rows: string[]): number[] => rows.map(row => [...row].filter(pixel => pixel !== '.').length)
  expect(widthsOf(manager)).toEqual([4, 6, 6, 6, 4, 10, 12, 12, 12, 12])
  expect(widthsOf(secretary)).toEqual([3, 5, 5, 5, 5, 3, 3, 7, 9, 9])
  // The snake's path: 30 pixels (a lap in 7.5 s), each on the shape and at its edge, each next to the one before, closed, none twice.
  expect([SECRETARY_OUTLINE.length, new Set(SECRETARY_OUTLINE.map(String)).size]).toEqual([30, 30])
  const at = (x: number, y: number): string => secretary[y]?.[x] ?? '.'
  SECRETARY_OUTLINE.forEach(([x, y], step) => {
    expect(at(x, y)).not.toBe('.')
    expect([at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)]).toContain('.')
    const [nextX, nextY] = SECRETARY_OUTLINE[(step + 1) % SECRETARY_OUTLINE.length] ?? [99, 99]
    expect(Math.max(Math.abs(nextX - x), Math.abs(nextY - y))).toBe(1)
  })
})

test('module contract: each module lists only hooks of the contract; a hook that throws is cut off (its part left out, the error kept) and the pane and the other modules go on; a /dispatch word of a module that is off says so; a word no module declares is left to the Manager', async ($, on) => {
  // The hooks each module lists are the contract's; Jira's are refresh and draw.
  for (const one of allModules()) for (const hook of one.hooks ?? []) expect(MODULE_HOOKS as readonly string[]).toContain(hook)
  expect(allModules().find(one => one.id === 'jira')?.hooks).toEqual(['refresh', 'draw'])
  // The words after /dispatch are declared by their module, each once.
  const words = allModules().flatMap(one => (one.commands ?? []).map(command => command.word))
  expect(new Set(words).size).toBe(words.length)

  const files = handoffFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { jira: true } }))
  engine(on, files, 'C:\\Mgr', [], new Map())
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('state.set', () => ({ value: { isSet: true as const, version: 1 } }))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'tab jira', ...RUN })
  await settled()
  // The pane is drawn with Jira's tab chosen.
  let pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Text', text: /No tickets yet/ })).toHaveLength(1)
  await pane.unmount()
  // A hook that throws (Jira's draw with a ticket that has no key), asked through the registry: its part is cut off and the error kept.
  shell.switches = { jira: true }
  shell.moduleErrors.length = 0
  jiraState.data = { tickets: [{ key: null as unknown as string, summary: 's', status: 'open' }] }
  expect(() => drawModule($ as never, {} as never, 'jira', 40)).not.toThrow()
  expect(shell.moduleErrors.map(one => `${one.module}:${one.hook}`)).toEqual(['jira:draw'])
  // The other modules are asked as before.
  expect(drawModule($ as never, {} as never, 'manager', 40)).toBeUndefined()
  expect(shell.moduleErrors).toHaveLength(1)
  delete jiraState.data
  shell.switches = {}
  // The Manager's tab in the pane is drawn as before.
  await $.command.run({ command: 'dispatch', args: 'tab manager', ...RUN })
  await settled()
  pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Button', key: 'new-task' })).toHaveLength(1)
  await pane.unmount()

  // A module's word while it is off: the shell says so, in the module's name.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { jira: true, handoff: false } }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const said = String((await $.command.run({ command: 'dispatch', args: 'snapshot CA-graphmail', ...RUN })).text ?? '')
  expect(said).toBe('The Hand-off module is off (dispatch.json "modules": { "handoff": false }). Turn it on there, then /dispatch.')
  // No hook has thrown in the pane: no error line over the tab.
  pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Text', text: /module error/ })).toHaveLength(0)
  await pane.unmount()
  // The line, from the errors kept (here the test's own: Jira's draw above).
  expect(moduleErrorLineOf([])).toBeUndefined()
  expect(moduleErrorLineOf(shell.moduleErrors)).toMatch(/^⚠ 1 module error; newest: jira draw: /)
  expect(moduleErrorLineOf([{ module: 'a', hook: 'refresh', error: 'x' }, { module: 'b', hook: 'tool', error: 'y' }])).toBe('⚠ 2 module errors; newest: b tool: y')
})

test('module contract: a module\'s own session is known by its declared id and folder, owned by the module that declares it (on or off); its report goes to its owner, and an owner off or with no report hook lets the report through whole', async $ => {
  shell.switches = {}
  const session = moduleSessionOf('C:\\Mgr', 'SECRETARY')
  expect(session?.id).toBe('secretary')
  expect(session?.folder).toBe('C:\\Mgr\\secretary')
  expect(session?.owner.id).toBe('secretary')
  expect(moduleSessionOf(undefined, 'secretary')).toBeUndefined()
  expect(moduleSessionOf('C:\\Mgr', 'CA-graphmail')).toBeUndefined()
  // Only one module declares a session: no other is asked about it.
  expect(moduleSessionsOf('C:\\Mgr').map(one => `${one.owner.id}:${one.id}`)).toEqual(['secretary:secretary'])
  // The owner's hook gives the text.
  expect(await moduleSessionReport($ as never, session as never, 'STATUS: DONE request r1\nok')).toBe('[dispatch] Report from secretary (its executor session):\n\nSTATUS: DONE request r1\nok')
  // Off: still its (the folder stays its), but not asked: the plain report.
  shell.switches = { secretary: false }
  expect(moduleSessionsOf('C:\\Mgr')).toEqual([])
  expect(moduleSessionOf('C:\\Mgr', 'secretary')?.owner.id).toBe('secretary')
  expect(await moduleSessionReport($ as never, session as never, 'STATUS: DONE request r1\nok')).toBe('[dispatch] Report from secretary:\n\nSTATUS: DONE request r1\nok')
  shell.switches = {}
  // An owner with no report hook: the plain report too.
  const bare = { id: 'x', folder: 'C:\\Mgr\\x', afterTrust: '', owner: { id: 'manager', icon: 'M', label: 'Manager', title: 'manager', order: 0, isDefaultOn: true } }
  expect(await moduleSessionReport($ as never, bare as never, '')).toBe('[dispatch] Report from x:\n\n(an empty final message)')
})

test('module contract: two modules that claim the same thing (own session or its folder, tool, /dispatch word, module id) are both off, the tab strip naming both; never "the first one wins"; the modules shipped claim nothing twice', () => {
  expect(contractClashesOf(allModules())).toEqual([])
  const secretary = allModules().find(one => one.id === 'secretary')
  if (secretary === undefined) throw new Error('no secretary module')
  const base = { icon: 'X', label: 'Copy', title: 'copy', order: 5, isDefaultOn: true }
  // The same session (id and folder).
  const copy: ModuleContract = { ...base, id: 'copy', sessions: secretary.sessions }
  expect(contractClashesOf([secretary, copy]).map(one => `${one.ids.join('+')}: ${one.what}`)).toEqual(['secretary+copy: the same own session secretary', 'secretary+copy: the same own session folder <manager folder>\\secretary'])
  // Neither owns the session.
  expect(unclashedModules([secretary, copy])).toEqual([])
  expect(unclashedModules([secretary]).map(one => one.id)).toEqual(['secretary'])
  const states = moduleStatesOf({}, [...allModules().filter(one => one.id !== 'secretary'), secretary, copy])
  expect(states.on.map(one => one.id)).toEqual(['manager', 'filedrop', 'schedule', 'handoff', 'linkedin'])
  expect(states.blocked.map(one => one.reason)).toEqual(['secretary and copy declare the same own session secretary', 'secretary and copy declare the same own session secretary'])
  // The same tool, the same /dispatch word, the same id.
  const tool: ModuleContract = { ...base, id: 'tool', tools: [{ name: 'request_secretary', description: 'x', inputSchema: { type: 'object' } }] }
  expect(contractClashesOf([secretary, tool]).map(one => one.what)).toEqual(['the same tool request_secretary'])
  const word: ModuleContract = { ...base, id: 'word', commands: [{ word: 'handoff', usage: 'x' }] }
  expect(contractClashesOf([...allModules(), word]).map(one => `${one.ids.join('+')}: ${one.what}`)).toEqual(['handoff+word: the same /dispatch word handoff'])
  expect(contractClashesOf([copy, { ...base, id: 'copy' }]).map(one => one.what)).toEqual(['the same module id copy'])
})

test('0.1.22: SETTINGS has the executors\' model (as /dispatch model) and each module on or off (as dispatch.json "modules", which a press writes, keeping the rest); the Manager is not among the switches; a module that needs one that is off says so', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\manager-task' }))
  const store = new Map<string, unknown>()
  const toasts: string[] = []
  sessionEngine(on, 'C:\\Mgr', files, { store, toasts })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const look = async (): Promise<string[]> => {
    const pane = await $.ui.mount(PANE)
    const found = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
    await pane.unmount()

    return found
  }
  const press = async (key: string): Promise<void> => {
    const pane = await $.ui.mount(PANE)
    await pane.press({ key })
    for (let turn = 0; turn < 20; turn++) await settled()
    await pane.unmount()
  }
  // Not on DISPATCH.
  expect(await look()).not.toContain(' EXECUTORS ')
  await viewTo($, 's')
  let shown = await look()
  for (const words of [' EXECUTORS ', ' MODULES ', ' ● opus ', ' ○ sonnet ']) expect(shown).toContain(words)
  expect(shown.filter(one => /^Manager/.test(one))).toEqual([])
  // The model: as /dispatch model sonnet.
  await press('setting-model-sonnet')
  expect(store.get('model')).toBe('sonnet')
  expect(toasts.at(-1)).toContain('Executors run on sonnet from now on')
  expect(await look()).toContain(' ● sonnet ')
  expect((await $.command.run({ command: 'dispatch', args: 'model', ...RUN }))?.text).toContain('Executors run on sonnet')
  // Jira (off by default): on, written to dispatch.json with the rest kept; its tab shows.
  await press('setting-module-jira-on')
  const kept = JSON.parse(files.get('C:\\Home\\.claude\\dispatch.json') ?? '{}') as { folder?: string; taskRoot?: string; modules?: Record<string, boolean> }
  expect([kept.folder, kept.taskRoot, kept.modules?.jira]).toEqual(['C:\\Mgr', 'E:\\manager-task', true])
  expect(toasts.at(-1)).toBe('Jira is on (kept in dispatch.json).')
  await viewTo($, 'd')
  let pane = await $.ui.mount(PANE)
  expect(await figureKeysOf(pane)).toContain('tab-jira')
  await pane.unmount()
  // Off again.
  await viewTo($, 's')
  await press('setting-module-jira-off')
  expect((JSON.parse(files.get('C:\\Home\\.claude\\dispatch.json') ?? '{}') as { modules?: Record<string, boolean> }).modules?.jira).toBe(false)
  await viewTo($, 'd')
  pane = await $.ui.mount(PANE)
  expect(await figureKeysOf(pane)).not.toContain('tab-jira')
  await pane.unmount()
  // No switch for the Manager.
  await viewTo($, 's')
  pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Button', key: 'setting-module-manager-off' })).toHaveLength(0)
  await pane.unmount()
  shown = await look()
  expect(shown.some(one => /[\u3000-\u9fff\uff00-\uffef]/.test(one))).toBe(false)
})

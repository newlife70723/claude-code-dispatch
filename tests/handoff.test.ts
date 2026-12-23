// The Hand-off module's tests: », the HAND-OFF tab, the one-time question, the places entries, auto hand-off, snapshot and restore, and the module switched off (shared parts in helpers.ts).

import { expect } from 'claude-code/testing'
import type { Files, Repo } from './helpers'
import { figureKeysOf } from './helpers'
import { test, AGENT_DEFAULTS, RUN, PANE, viewTo, TASKS, PROGRESS, edgeColourOf, engine, settled, handoffFiles, CA_SESSION, sessionEngine, sessionFiles, rowTextOf, mergedTextsOf } from './helpers'
import { allModules } from '../hooks/shell/registry'
import { here } from '../hooks/core/constants'
import { handoffState } from '../hooks/modules/handoff/logic'
import { shell } from '../hooks/shell/state'
import { executorPrompt } from '../hooks/core/rules'
import { taskClaudeMdOf } from '../hooks/core/sessions'

test('hand-off module: no tab of its own; its state is its own, not in the Manager\'s here; switched off in the settings, nothing of it is left (no », no HAND-OFF tab, no question, no "## Hand off" in the rules, /dispatch handoff says it is off); on again, all of it is back', async ($, on) => {
  // The manifest: on by default, needs the Manager, no tab, keeps the person's answer as its own store key.
  const module = allModules().find(one => one.id === 'handoff')
  expect([module?.isDefaultOn, module?.requires, module?.hasTab, module?.state]).toEqual([true, ['manager'], false, ['handoff']])
  for (const name of ['hasHandoff', 'handoffChoice', 'setupWatch', 'places', 'autoSaid', 'selfAutoSaid']) expect(name in here).toBe(false)
  expect(Object.keys(handoffState).sort()).toEqual(['autoSaid', 'choice', 'hasHandoff', 'isChoiceRead', 'isRestoreOpen', 'places', 'restoreList', 'selfAutoSaid', 'setupWatch'])

  // Off, with the hand-off mod there, the person's answer "on" kept and an executor on CA-graphmail.
  const files = handoffFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { handoff: false } }))
  const store = new Map<string, unknown>([['handoff', 'on']])
  engine(on, files, 'C:\\Mgr', [], store)
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' as const }] }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  await settled()
  const look = async () => {
    const pane = await $.ui.mount(PANE)
    const keys = [...(await pane.findAll({ type: 'Button' })).map(one => one.key ?? ''), ...(await figureKeysOf(pane))]
    const texts = (await pane.findAll({ type: 'Text' })).map(one => one.text ?? '')
    const row = await rowTextOf(pane, 'CA-graphmail')
    await pane.unmount()

    return { keys, texts, row }
  }
  let seen = await look()
  expect(seen.keys.filter(key => /handoff/.test(key))).toEqual([])
  expect(seen.keys.filter(key => key.startsWith('tab-'))).toEqual(['tab-manager', 'tab-secretary', 'tab-filedrop', 'tab-settings'])
  expect(seen.texts.filter(text => text === ' » ')).toEqual([])
  expect(seen.row).toMatch(/ ✓ +↑ +▴ $/)
  expect(seen.row).not.toContain('»')
  const rules = (): string => files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules()).not.toContain('## Hand off')
  expect(rules()).not.toContain('The person sends "Hand off <id>"')
  expect(JSON.stringify(await $.command.run({ command: 'dispatch', args: 'handoff on', ...RUN }))).toContain('The Hand-off module is off')
  // Not asked either, with no answer kept.
  store.delete('handoff')
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect((await look()).texts).not.toContain(' Hand-off found ')

  // On again (the default): the question (no answer kept), then » and the HAND-OFF tab once answered, and the rules section after Commit, push.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect((await look()).texts).toContain(' Hand-off found ')
  expect(JSON.stringify(await $.command.run({ command: 'dispatch', args: 'handoff on', ...RUN }))).toContain('Hand-off in DISPATCH is on')
  expect(store.get('handoff')).toBe('on')
  seen = await look()
  expect(seen.keys).toContain('handoff-CA-graphmail')
  expect(seen.keys).toContain('panel-tab-handoff-CA-graphmail')
  expect(seen.texts).not.toContain(' Hand-off found ')
  expect(seen.row).toMatch(/ » +✓ +↑ +▴ $/)
  expect(seen.keys.filter(key => key.startsWith('tab-'))).toEqual(['tab-manager', 'tab-secretary', 'tab-filedrop', 'tab-settings'])
  const headings = rules().split('\n').filter(line => line.startsWith('## '))
  expect(headings.indexOf('## Commit, push')).toBeGreaterThan(0)
  expect(headings.indexOf('## Hand off')).toBeGreaterThan(headings.indexOf('## Commit, push'))
  expect(rules()).toContain('The person sends "Hand off <id>" (the » key')
})

test('hand-off module off: an executor started in a task folder gets no places entry', async ($, on) => {
  const files = sessionFiles()
  files.delete('C:\\Mgr\\tasks\\CA-graphmail\\brief.md')
  files.delete('C:\\Mgr\\tasks\\CA-graphmail\\progress.md')
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\Tasks' }))
  files.set('E:\\Tasks\\CA-graphmail\\brief.md', '# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n- Branch: main\n')
  files.set('E:\\Tasks\\CA-graphmail\\progress.md', PROGRESS)
  const placesPath = 'C:\\Home\\.claude\\hand-off-places.json'
  const places = JSON.stringify({ 'e:\\wt\\ca-be': { folder: 'E:\\wt\\CA-be\\hand-off', exchanges: 20, commits: 3, auto: 60 } })
  files.set(placesPath, places)
  const { runs } = sessionEngine(on, 'C:\\Mgr', files)
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'hand off' }] as never }))
  // On at start (the hand-off mod found), then switched off while Claude runs.
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\Tasks', modules: { handoff: false } }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const started = String((await $.tool.call({ tool: 'mcp__dispatch__start_executor', task: 'CA-graphmail', message: '[#5] go' } as never)).result ?? '')
  expect(started).toContain('in E:\\Tasks\\CA-graphmail')
  expect(runs.some(run => run.argv.includes('--bg'))).toBe(true)
  // The places file as it was: no entry for the task folder.
  expect(files.get(placesPath)).toBe(places)
})

test('hand-off module off: an executor session over its task\'s auto fill reads no note', async ($, on) => {
  const NEW = 'abcdef01-0000-0000-0000-000000000000'
  const files = sessionFiles(`# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n- Branch: main\n- Session: ${NEW}; conversations: ${NEW}\n`)
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { handoff: false } }))
  files.set('C:\\Home\\.claude\\hand-off-places.json', JSON.stringify({ 'e:\\wt\\ca-be': { folder: 'E:\\wt\\CA-be\\hand-off', exchanges: 10, commits: 5, auto: 50 } }))
  const listed = [{ id: '1a2b3c4d', name: 'dispatch-CA-graphmail', sessionId: NEW, pid: 9, status: 'busy' }]
  sessionEngine(on, 'E:\\wt\\CA-be', files, { sessionId: NEW, listed, fill: () => 90 })
  on('tool.call', () => ({ result: {} }))
  await $.session.start({ cwd: 'E:\\wt\\CA-be', surface: 'terminal', isInteractive: true })
  await settled()
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' } as never)).context ?? []).toEqual([])
  // On (the default): the same fill gives the note.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(((await $.tool.call({ tool: 'Bash', command: 'ls' } as never)).context ?? []).join('\n')).toContain('Your context is 90% full, and this task has auto hand-off at 50%.')
})

test('hand-off module switched off while Claude runs: the question asked so far goes, and a subagent executor over its auto fill is no longer told to hand off', async ($, on) => {
  const files = handoffFiles()
  files.set('C:\\Home\\.claude\\hand-off-places.json', JSON.stringify({ 'e:\\wt\\ca-be': { folder: 'E:\\wt\\CA-be\\hand-off', exchanges: 10, commits: 5, auto: 50 } }))
  const store = new Map<string, unknown>()
  let tokens = 110_000
  engine(on, files, 'C:\\Mgr', [], store)
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' as const }] }))
  on('agent.list', () => ({ value: [{ id: 'a1', name: 'CA-graphmail', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'running' as const, description: 'CA' }] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000 }, rateLimits: [] } }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use' as const, usage: { input_tokens: tokens, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 10, model: e.model } }
  })
  on('tool.call', () => ({ result: {} }))
  const step = async (): Promise<void> => {
    for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1, agentId: 'a1' })) {
      // no chunks
    }
  }
  const notes = async (): Promise<readonly string[]> => (await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })).context ?? []
  const texts = async (): Promise<string[]> => {
    const pane = await $.ui.mount(PANE)
    const all = (await pane.findAll({ type: 'Text' })).map(one => one.text ?? '')
    await pane.unmount()

    return all
  }

  // On, not answered yet: the question shows.
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(await texts()).toContain(' Hand-off found ')
  // Off at the next /dispatch: no question, though nothing was answered.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { handoff: false } }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(await texts()).not.toContain(' Hand-off found ')

  // On and answered YES: the executor over its fill reads the note.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' }))
  await $.command.run({ command: 'dispatch', args: 'handoff on', ...RUN })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  await step()
  expect((await notes()).join('\n')).toContain('Your context is 55% full, and this task has auto hand-off at 50%.')
  // Off: under the fill and over it again, no note.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { handoff: false } }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  tokens = 60_000
  await step()
  await notes()
  tokens = 110_000
  await step()
  expect(await notes()).toEqual([])
})

test('hand-off found: the pane asks once; YES puts 🤝 before ✓ and ↑, pressable where the task has an executor (done tasks too), and it fills "Hand off <id>"', async ($, on) => {
  const fills: string[] = []
  const store = new Map<string, unknown>()
  const files = handoffFiles()
  engine(on, files, 'C:\\Mgr', [], store)
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' as const }] }))
  const agents = [{ id: 'b1', name: 'IUW-2011-secrets', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'pending' as const, description: 'IUW' }]
  on('agent.list', () => ({ value: agents }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const asking = await $.ui.mount(PANE)
  expect(await asking.find({ type: 'Text', text: ' Hand-off found ' })).toBeDefined()
  // Not chosen yet: no 🤝 on any card.
  expect(await asking.find({ type: 'Text', text: /^ » $/ })).toBeUndefined()
  await asking.press({ key: 'handoff-yes' })
  await settled()
  await asking.unmount()
  expect(store.get('handoff')).toBe('on')

  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ type: 'Text', text: ' Hand-off found ' })).toBeUndefined()
  // The order at the end of CA-graphmail's row: 🤝, ✓, ↑, then the chevron at the far right.
  expect(await rowTextOf(pane, 'CA-graphmail')).toMatch(/ » +✓ +↑ +▾ $/)
  // Pressable on every task with an executor: CA-graphmail (recorded in its brief), IUW-2011-secrets (a live one), hand-off-repos (done, recorded).
  const keys = [...(await pane.findAll({ type: 'Button' })).map(one => one.key ?? ''), ...(await figureKeysOf(pane))].filter(key => key.startsWith('handoff-'))
  expect(keys).toEqual(['handoff-CA-graphmail', 'handoff-IUW-2011-secrets', 'handoff-hand-off-repos'])
  // No empty key slot; four cells with a ground are a part of a tab's icon.
  expect((await pane.findAll({ type: 'Text' })).filter(one => one.text === '    ' && one.props.backgroundColor === undefined)).toHaveLength(0)
  // Every card's chip is one width (the longest name, 12 cells at most, and a cell each side), its ground the task's colour; no square.
  const names = (await pane.findAll({ type: 'Text' })).filter(one => one.props.backgroundColor !== undefined && /^ (CA-graphmail|IUW-2011-|hand-off-)/.test(one.text ?? ''))
  expect(names.map(one => (one.text ?? '').length)).toEqual([14, 14, 14])
  expect(names.map(one => one.props.backgroundColor).slice(0, 2)).toEqual([edgeColourOf('CA-graphmail'), edgeColourOf('IUW-2011-secrets')])
  expect((await pane.findAll({ type: 'Text' })).filter(one => one.text === '■ ')).toEqual([])
  await pane.press({ key: 'handoff-CA-graphmail' })
  await pane.press({ key: 'handoff-hand-off-repos' })
  await settled()
  expect(fills).toEqual(['Hand off CA-graphmail', 'Hand off hand-off-repos'])
  await pane.unmount()

  // IUW-2011-secrets' executor is gone and its brief records none: its slot is blank, four cells, so the cards line up.
  agents.length = 0
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const noExecutor = await $.ui.mount(PANE)
  const left = (await noExecutor.findAll({ type: 'Button' })).map(one => one.key ?? '').filter(key => key.startsWith('handoff-'))
  expect(left).toEqual(['handoff-CA-graphmail', 'handoff-hand-off-repos'])
  // No executor: » stays in its cell, dim, no press (a plain glyph can be drawn dim, as the emoji could not).
  expect((await noExecutor.findAll({ type: 'Text' })).filter(one => one.text === ' » ' && one.props.color === '#4a5060')).toHaveLength(1)
  await noExecutor.unmount()

  // /dispatch handoff off: the key is gone, and the pane does not ask again.
  await $.command.run({ command: 'dispatch', args: 'handoff off', ...RUN })
  expect(store.get('handoff')).toBe('off')
  const off = await $.ui.mount(PANE)
  expect(await off.find({ type: 'Text', text: /^ » $/ })).toBeUndefined()
  expect(await off.find({ type: 'Text', text: ' Hand-off found ' })).toBeUndefined()
  await off.unmount()
})

test('NOT NOW keeps hand-off off until /dispatch handoff on; without the hand-off mod nothing is asked or shown', async ($, on) => {
  const store = new Map<string, unknown>()
  const commands: { name: string; description: string; source: 'plugin' }[] = [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' }]
  engine(on, handoffFiles(), 'C:\\Mgr', [], store)
  on('command.list', () => ({ value: commands }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const asking = await $.ui.mount(PANE)
  expect(await asking.find({ type: 'Text', text: ' Hand-off found ' })).toBeDefined()
  await asking.press({ key: 'handoff-no' })
  await settled()
  await asking.unmount()
  expect(store.get('handoff')).toBe('off')
  const after = await $.ui.mount(PANE)
  expect(await after.find({ type: 'Text', text: ' Hand-off found ' })).toBeUndefined()
  expect(await after.find({ type: 'Text', text: /^ » $/ })).toBeUndefined()
  await after.unmount()
  await $.command.run({ command: 'dispatch', args: 'handoff on', ...RUN })
  const turnedOn = await $.ui.mount(PANE)
  expect(await turnedOn.find({ type: 'Text', text: /^ » $/ })).toBeDefined()
  await turnedOn.unmount()
  // The hand-off mod is removed: no key, no question, even with the answer on.
  commands.length = 0
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const gone = await $.ui.mount(PANE)
  expect(await gone.find({ type: 'Text', text: /^ » $/ })).toBeUndefined()
  expect(await gone.find({ type: 'Text', text: ' Hand-off found ' })).toBeUndefined()
  await gone.unmount()
})

test('the manager relays "Hand off <id>" and starts the next executor from the note', async ($, on) => {
  const files: Files = new Map([['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })]])
  engine(on, files, 'C:\\Mgr')

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('The person sends "Hand off <id>" (the » key')
  expect(rules).toContain('C:\\Mgr\\tasks\\<id>\\hand-off')
  expect(rules).toContain('STATUS: HANDED_OFF')
  expect(rules).toContain('continue from the hand-off note <that path>')
  expect(rules).toContain("as the hand-off mod would for the task's repo")
})

test("🤝 on a task whose repo has no hand-off settings opens hand-off's setup for that repo; once set up, it fills \"Hand off <id>\"", async ($, on) => {
  const files = handoffFiles()
  files.delete('C:\\Home\\.claude\\hand-off-places.json')
  const store = new Map<string, unknown>([['handoff', 'on']])
  const fills: string[] = []
  const runs: string[] = []
  engine(on, files, 'C:\\Mgr', [], store)
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' as const }] }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('command.run', { command: 'handoff' }, (_, e) => {
    runs.push(e.args)

    return { text: 'open' }
  })
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const pane = await $.ui.mount(PANE)
  // No settings file at all: the setup opens for the task's repo, nothing is filled.
  await pane.press({ key: 'handoff-CA-graphmail' })
  await settled()
  expect(runs).toEqual(['setup E:\\wt\\CA-be'])
  expect(fills).toEqual([])
  // Settings for another folder only: still the setup.
  files.set('C:\\Home\\.claude\\hand-off-places.json', JSON.stringify({ 'c:\\other': 'C:\\other\\hand-off' }))
  await pane.press({ key: 'handoff-CA-graphmail' })
  await settled()
  expect(runs.length).toBe(2)
  // Saved for the repo (the hand-off mod's key: lower case): "Hand off <id>".
  files.set('C:\\Home\\.claude\\hand-off-places.json', JSON.stringify({ 'e:\\wt\\ca-be': { folder: 'E:\\wt\\CA-be\\hand-off', exchanges: 10, commits: 5 } }))
  await pane.press({ key: 'handoff-CA-graphmail' })
  await settled()
  expect(fills).toEqual(['Hand off CA-graphmail'])
  // A task with no repo: the note goes to its task folder; nothing to set up.
  await pane.press({ key: 'handoff-hand-off-repos' })
  await settled()
  expect(fills).toEqual(['Hand off CA-graphmail', 'Hand off hand-off-repos'])
  expect(runs.length).toBe(2)
  await pane.unmount()
})

test('a repo finds its hand-off entry ignoring case, slash direction and a trailing slash; the executor rule says the same', async ($, on) => {
  const files = handoffFiles()
  const store = new Map<string, unknown>([['handoff', 'on']])
  const fills: string[] = []
  const runs: string[] = []
  const prompts: string[] = []
  engine(on, files, 'C:\\Mgr', [], store, [], [], [], prompts)
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' as const }] }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('command.run', { command: 'handoff' }, (_, e) => {
    runs.push(e.args)

    return { text: 'open' }
  })
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  // The executor's hand-off step names the loose match (the real key is kept with backslashes).
  expect(prompts.at(-1)).toContain(
    'the entry whose key is that path, matched ignoring case, slash direction (\\ or /) and a trailing slash (keys are usually kept in lower case with backslashes).',
  )
  expect(prompts.at(-1)).not.toContain('in lower case, without a trailing slash.')

  // The brief says E:\wt\CA-be; each spelling of the key below is the same folder.
  const pane = await $.ui.mount(PANE)
  const spellings = ['e:\\wt\\ca-be', 'E:/WT/CA-be', 'e:/wt/ca-be/', 'E:\\Wt\\CA-BE\\', 'e:\\\\wt//ca-be']
  for (const key of spellings) {
    files.set('C:\\Home\\.claude\\hand-off-places.json', JSON.stringify({ [key]: { folder: 'E:\\wt\\CA-be\\hand-off' } }))
    await pane.press({ key: 'handoff-CA-graphmail' })
    await settled()
  }
  expect(fills).toEqual(spellings.map(() => 'Hand off CA-graphmail'))
  expect(runs).toEqual([])
  // A different folder that only starts the same is not a match.
  files.set('C:\\Home\\.claude\\hand-off-places.json', JSON.stringify({ 'e:\\wt\\ca-be-old': { folder: 'E:\\wt\\x' } }))
  await pane.press({ key: 'handoff-CA-graphmail' })
  await settled()
  expect(runs).toEqual(['setup E:\\wt\\CA-be'])
  await pane.unmount()
})

test("auto hand-off: an executor whose context reaches its repo's auto fill reads a note after its next tool result, once per crossing; no other agent ever does", async ($, on) => {
  const files = handoffFiles()
  const places = 'C:\\Home\\.claude\\hand-off-places.json'
  files.set(places, JSON.stringify({ 'e:\\wt\\ca-be': { folder: 'E:\\wt\\CA-be\\hand-off', exchanges: 10, commits: 5, auto: 50 } }))
  const store = new Map<string, unknown>([['handoff', 'on']])
  let tokens = 90_000
  engine(on, files, 'C:\\Mgr', [], store)
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' as const }] }))
  on('agent.list', () => ({
    value: [
      { id: 'a1', name: 'CA-graphmail', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'running' as const, description: 'CA' },
      // An executor of a task with no repo, and an agent of another kind named as the task: neither is ever told.
      { id: 'a2', name: 'hand-off-repos', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'running' as const, description: 'no repo' },
      { id: 'a3', name: 'CA-graphmail', type: 'general-purpose', ...AGENT_DEFAULTS, status: 'running' as const, description: 'other' },
    ],
  }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000 }, rateLimits: [] } }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use' as const, usage: { input_tokens: tokens, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 10, model: e.model } }
  })
  on('tool.call', () => ({ result: {} }))
  const step = async (agentId: string): Promise<void> => {
    for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1, agentId })) {
      // no chunks
    }
  }
  /** The notes a tool call of that agent (or of the main loop) carries back. */
  const notesOf = async (agentId?: string): Promise<readonly string[]> => {
    const done = await $.tool.call({ tool: 'Bash', command: 'ls', ...(agentId === undefined ? {} : { agentId }) })

    return done.context ?? []
  }
  const NOTE = "[dispatch] Your context is 55% full, and this task has auto hand-off at 50%. Hand off now, as your rules say: write the hand-off note the usual way and return STATUS: HANDED_OFF."

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  // 45%: under the fill, nothing.
  for (const id of ['a1', 'a2', 'a3']) await step(id)
  expect(await notesOf('a1')).toEqual([])
  // 55%: the executor reads the note once; its next tool calls carry none.
  tokens = 110_000
  for (const id of ['a1', 'a2', 'a3']) await step(id)
  expect(await notesOf('a1')).toEqual([NOTE])
  expect(await notesOf('a1')).toEqual([])
  expect(await notesOf('a1')).toEqual([])
  // Never: a task with no repo, an agent that is not a dispatch executor, the main loop.
  expect(await notesOf('a2')).toEqual([])
  expect(await notesOf('a3')).toEqual([])
  expect(await notesOf()).toEqual([])
  // Under the fill again (a compaction), then over it: a new crossing, the note once more.
  tokens = 60_000
  await step('a1')
  expect(await notesOf('a1')).toEqual([])
  tokens = 110_000
  await step('a1')
  expect(await notesOf('a1')).toEqual([NOTE])
  expect(await notesOf('a1')).toEqual([])
  // Auto off in the repo's settings: nothing, even over the old fill.
  files.set(places, JSON.stringify({ 'e:\\wt\\ca-be': { folder: 'E:\\wt\\CA-be\\hand-off', auto: 0 } }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  tokens = 60_000
  await step('a1')
  tokens = 180_000
  await step('a1')
  expect(await notesOf('a1')).toEqual([])
  // No settings at all: nothing.
  files.set(places, '{}')
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  expect(await notesOf('a1')).toEqual([])
  // The rules: the executor follows the note; the manager goes on from an unasked HANDED_OFF.
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('An executor may also return HANDED_OFF unasked')
})

test("task root: 🤝 follows the task folder's own hand-off settings; the entry the mod made at the start is not the person's, so the setup opens for the task folder, never for the repo", async ($, on) => {
  const files = sessionFiles()
  files.delete('C:\\Mgr\\tasks\\CA-graphmail\\brief.md')
  files.delete('C:\\Mgr\\tasks\\CA-graphmail\\progress.md')
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\Tasks' }))
  files.set('E:\\Tasks\\CA-graphmail\\brief.md', `# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n- Branch: main\n- Session: ${CA_SESSION}; conversations: ${CA_SESSION}\n`)
  files.set('E:\\Tasks\\CA-graphmail\\progress.md', PROGRESS)
  // The repo has settings; the task folder only the entry the mod made at the executor's start.
  const places = {
    'e:\\wt\\ca-be': { folder: 'E:\\wt\\CA-be\\hand-off', exchanges: 20, commits: 3 },
    'e:\\tasks\\ca-graphmail': { folder: 'E:\\Tasks\\CA-graphmail\\hand-off', exchanges: 20, commits: 3, madeBy: 'dispatch' },
  }
  files.set('C:\\Home\\.claude\\hand-off-places.json', JSON.stringify(places))
  const handoffRuns: string[] = []
  const fills: string[] = []
  sessionEngine(on, 'C:\\Mgr', files, { store: new Map<string, unknown>([['handoff', 'on']]) })
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'hand off' }] as never }))
  on('command.run', { command: 'handoff' }, (_, e) => {
    handoffRuns.push(e.args)

    return { text: 'open' }
  })
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  let pane = await $.ui.mount(PANE)

  // Not set by the person: the card's HAND-OFF row, opened, says so, and 🤝 opens the setup for the task folder.
  await pane.press({ key: 'panel-tab-handoff-CA-graphmail' })
  await settled()
  await pane.unmount()
  pane = await $.ui.mount(PANE)
  expect((await pane.findAll({ type: 'Text', text: 'settings not set up yet' })).length).toBeGreaterThan(0)
  await pane.press({ key: 'handoff-CA-graphmail' })
  await settled()
  expect(handoffRuns).toEqual(['setup E:\\Tasks\\CA-graphmail'])
  expect(fills).toEqual([])
  // An older entry with the folder alone is not the person's either.
  files.set('C:\\Home\\.claude\\hand-off-places.json', JSON.stringify({ ...places, 'e:\\tasks\\ca-graphmail': { folder: 'E:\\Tasks\\CA-graphmail\\hand-off' } }))
  await pane.press({ key: 'handoff-CA-graphmail' })
  await settled()
  expect(handoffRuns).toEqual(['setup E:\\Tasks\\CA-graphmail', 'setup E:\\Tasks\\CA-graphmail'])
  // Saved in hand-off's setup (all its keys, no mark): "Hand off <id>".
  files.set('C:\\Home\\.claude\\hand-off-places.json', JSON.stringify({ ...places, 'e:\\tasks\\ca-graphmail': { folder: 'E:\\Tasks\\CA-graphmail\\hand-off', exchanges: 5, commits: 0, pending: true, files: true, sdd: false, sddFolder: 'docs/sdd', auto: 0 } }))
  await pane.press({ key: 'handoff-CA-graphmail' })
  await settled()
  expect(fills).toEqual(['Hand off CA-graphmail'])
  expect(handoffRuns.length).toBe(2)
  await pane.unmount()
})

test('an executor session tells itself to hand off: its own fill over its task\'s auto fill, once per crossing, after a tool result', async ($, on) => {
  const NEW = 'abcdef01-0000-0000-0000-000000000000'
  const files = sessionFiles(`# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n- Branch: main\n- Session: ${NEW}; conversations: ${NEW}\n`)
  const places = 'C:\\Home\\.claude\\hand-off-places.json'
  files.set(places, JSON.stringify({ 'e:\\wt\\ca-be': { folder: 'E:\\wt\\CA-be\\hand-off', exchanges: 10, commits: 5, auto: 50 } }))
  const listed = [{ id: '1a2b3c4d', name: 'dispatch-CA-graphmail', sessionId: NEW, pid: 9, status: 'busy' }]
  let fill = 30
  sessionEngine(on, 'E:\\wt\\CA-be', files, { sessionId: NEW, listed, fill: () => fill })
  on('tool.call', () => ({ result: {} }))
  await $.session.start({ cwd: 'E:\\wt\\CA-be', surface: 'terminal', isInteractive: true })
  await settled()
  const noteAfter = async (): Promise<string> => ((await $.tool.call({ tool: 'Bash', command: 'ls' } as never)).context ?? []).join('\n')
  const NOTE = "[dispatch] Your context is 55% full, and this task has auto hand-off at 50%. Hand off now, as your rules say: write the hand-off note the usual way and return STATUS: HANDED_OFF."

  // Under the fill: nothing.
  expect(await noteAfter()).toBe('')
  // Over it: the note once, not again while it stays over.
  fill = 55
  expect(await noteAfter()).toBe(NOTE)
  fill = 60
  expect(await noteAfter()).toBe('')
  // Under it again (the hand-off cleared the conversation), then over: once more.
  fill = 10
  expect(await noteAfter()).toBe('')
  fill = 52
  expect(await noteAfter()).toContain('[dispatch] Your context is 52% full, and this task has auto hand-off at 50%.')
  // Auto off in the settings: never.
  fill = 10
  await noteAfter()
  files.set(places, JSON.stringify({ 'e:\\wt\\ca-be': { folder: 'E:\\wt\\CA-be\\hand-off', exchanges: 10, commits: 5 } }))
  fill = 90
  expect(await noteAfter()).toBe('')
  // No settings for the task's place: never.
  files.set(places, JSON.stringify({ 'e:\\elsewhere': { folder: 'E:\\elsewhere\\hand-off', auto: 20 } }))
  expect(await noteAfter()).toBe('')
})

test('a session that is no executor gets no auto hand-off note', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\hand-off-places.json', JSON.stringify({ 'e:\\elsewhere': { folder: 'E:\\elsewhere\\hand-off', auto: 20 } }))
  const listed = [{ id: '99999999', name: 'my own work', sessionId: 'f0000000-0000-0000-0000-000000000000', pid: 3, status: 'busy' }]
  sessionEngine(on, 'E:\\elsewhere', files, { listed, fill: () => 90 })
  on('tool.call', () => ({ result: {} }))
  await $.session.start({ cwd: 'E:\\elsewhere', surface: 'terminal', isInteractive: true })
  await settled()
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' } as never)).context ?? []).toEqual([])
})

test('hand-off module (snapshot, restore, the executor\'s rules): on, SNAPSHOT, ≡ RESTORE, /dispatch snapshot|restore, snapshot_task and the hand-off rules of manager and executor are there; off, none of them (the commands and the tool say so); on again, all back', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\Tasks' }))
  sessionEngine(on, 'C:\\Mgr', files, { store: new Map() })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const executorRules = (): string => files.get('C:\\Mgr\\.dispatch\\executor.md') ?? ''
  const managerRules = (): string => files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, ...input } as never)).result ?? '')
  const say = async (args: string): Promise<string> => String((await $.command.run({ command: 'dispatch', args, ...RUN })).text ?? '')
  /** The pane with CA-graphmail's card open: its SNAPSHOT row, ≡ RESTORE beside NEW TASK. */
  const keys = async (): Promise<{ snapshot: number; restore: number }> => {
    let pane = await $.ui.mount(PANE)
    // The card opened once (it stays open while the pane runs).
    if ((await pane.findAll({ type: 'Button', key: 'delete-CA-graphmail' })).length === 0) {
      await pane.press({ key: 'task-CA-graphmail' })
      await settled()
      await pane.unmount()
      pane = await $.ui.mount(PANE)
    }
    const found = { snapshot: (await pane.findAll({ type: 'Button', key: 'snapshot-CA-graphmail' })).length, restore: (await pane.findAll({ type: 'Button', key: 'restore' })).length }
    await pane.unmount()

    return found
  }
  const isOn = async (): Promise<void> => {
    expect(await keys()).toEqual({ snapshot: 1, restore: 1 })
    expect(executorRules()).toContain('STATUS: DONE | NEEDS_INPUT | BLOCKED (or HANDED_OFF, after a hand-off)')
    expect(executorRules()).toContain("2. Read the references the brief names, and the hand-off note the manager names (else the newest note in the task's hand-off folder, if there is one).")
    expect(executorRules()).toContain('Details: <the full path of that file> (a HANDED_OFF report names its note instead, and needs no Details line).')
    expect(executorRules()).toContain('## When the manager asks you to hand off')
    expect(executorRules()).toContain('Auto hand-off: a note after a tool result')
    expect(executorRules()).toContain('- A hand-off ("Hand off <id>", or your context reaching the auto fill)')
    expect(managerRules()).toContain('## Snapshot, restore')
    expect(await say('snapshot')).toBe('Usage: /dispatch snapshot <task id | task folder> [hand-off note] [--repo <full path> | --no-repo]')
  }

  // On (the default).
  await isOn()
  // Off at the next /dispatch: no SNAPSHOT row, no ≡ RESTORE, no hand-off in the executor's rules (and its session lines), no snapshot section for the manager.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\Tasks', modules: { handoff: false } }))
  await say('')
  await settled()
  expect(await keys()).toEqual({ snapshot: 0, restore: 0 })
  expect(executorRules()).not.toContain('## When the manager asks you to hand off')
  expect(executorRules()).not.toContain('Auto hand-off')
  expect(executorRules()).not.toContain('hand-off-places.json (dispatch makes it')
  expect(executorRules()).toContain('## Your report (your final message)')
  expect(managerRules()).not.toContain('## Snapshot, restore')
  expect(managerRules()).not.toContain('snapshot_task')
  // Nothing of it is left in the rules: none of its words in the manager's or the executor's.
  const WORDS = ['hand-off', 'hand off', 'handed_off', 'snapshot', '≡ restore']
  for (const text of [managerRules(), executorRules()]) expect(WORDS.filter(word => text.toLowerCase().includes(word))).toEqual([])
  expect(executorRules()).toContain('2. Read the references the brief names.')
  expect(executorRules()).toContain('STATUS: DONE | NEEDS_INPUT | BLOCKED\n')
  expect(executorRules()).toContain('Details: <the full path of that file>.')
  expect(managerRules()).toContain('- Commit and push are always the executor\'s (see below).')
  expect(managerRules()).toContain('Every report of the secretary comes to you whole at once.')
  // The same in the core's texts asked here: a task folder's CLAUDE.md, the executor's prompt.
  shell.switches = { handoff: false }
  const claudeMd = taskClaudeMdOf('CA-graphmail', [], true)
  expect(claudeMd).toContain('This folder is its task folder: brief.md, progress.md and reports.')
  expect(claudeMd).toContain('read brief.md and progress.md in this folder.')
  for (const text of [claudeMd, executorPrompt('C:\\Mgr')]) expect(WORDS.filter(word => text.toLowerCase().includes(word))).toEqual([])
  shell.switches = {}
  expect(taskClaudeMdOf('CA-graphmail', [], true)).toContain('This folder is its task folder: brief.md, progress.md, hand-off notes and reports.')
  expect(taskClaudeMdOf('CA-graphmail', [], true)).toContain('read brief.md and progress.md in this folder, and the newest note in hand-off\\ if there is one.')
  // The commands and the tool (registered before it went off: the engine cannot unregister) say the module is off.
  expect(await say('snapshot CA-graphmail')).toContain('The Hand-off module is off')
  expect(await say('restore')).toContain('The Hand-off module is off')
  expect(await call('snapshot_task', { task: 'CA-graphmail' })).toBe('snapshot_task: the Hand-off module is off.')
  // On again: all of it back.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\Tasks' }))
  await say('')
  await settled()
  await isOn()
})

test('hand-off module off: DELETE still clears the hand-off entry the mod made for the task folder (a module clears what it made, on or off)', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { handoff: false } }))
  const places = { 'c:\\mgr\\tasks\\ca-graphmail': { folder: 'C:\\Mgr\\tasks\\CA-graphmail\\hand-off', madeBy: 'dispatch' }, 'e:\\wt\\ca-be': 'E:\\wt\\CA-be\\hand-off' }
  files.set('C:\\Home\\.claude\\hand-off-places.json', JSON.stringify(places))
  sessionEngine(on, 'C:\\Mgr', files, { store: new Map() })
  const asked: string[] = []
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: 'Delete' } } } as never
  })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  await settled()
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'delete-CA-graphmail' })
  await settled()
  await pane.unmount()
  expect(files.has('C:\\Mgr\\tasks\\CA-graphmail\\brief.md')).toBe(false)
  expect(JSON.parse(files.get('C:\\Home\\.claude\\hand-off-places.json') ?? '{}')).toEqual({ 'e:\\wt\\ca-be': 'E:\\wt\\CA-be\\hand-off' })
  // The question says so (a module clears what it made, on or off); the snapshots, its own, are not named while it is off.
  expect(asked[0]).toContain('- Its row leaves tasks.md; its counts and the hand-off entry the mod made for its folder are cleared.')
  expect(asked[0]).toContain('- Never touched: the repo, worktree and branches, refs.md.')
})

test("the open card: its panel first, with TASK and HAND-OFF tabs in its title (the chosen one filled; HAND-OFF: ▶ HAND-OFF, what 🤝 does, then settings rows with ✎ that open the setup; kept per card), then SNAPSHOT ARCHIVE DELETE on one row, one width, no fill", async ($, on) => {
  const files = handoffFiles()
  const store = new Map<string, unknown>([['handoff', 'on']])
  const runs: string[] = []
  const fills: string[] = []
  engine(on, files, 'C:\\Mgr', [], store)
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' as const }] }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('command.run', { command: 'handoff' }, (_, e) => {
    runs.push(e.args)

    return { text: 'open' }
  })
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  const opened = async (id: string) => {
    await $.command.run({ command: 'dispatch', args: `show ${id}`, ...RUN })
    await settled()

    return $.ui.mount(PANE)
  }

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  // Closed cards: no key.
  const closed = await $.ui.mount(PANE)
  expect(await closed.find({ type: 'Button', key: 'handoff-setup-CA-graphmail' })).toBeUndefined()
  await closed.unmount()
  // Open, with a repo set up: the keys first, then the folder; every key one width; the panel closed: no rows, no ✎, no old box, gear or ≡ CHANGE.
  let ca = await opened('CA-graphmail')
  let texts = mergedTextsOf(await ca.findAll({ type: 'Text' }))
  // No ▾ / ▴ in the card's keys (the row's chevron is the only one), and no hand-off key among them: ▶ HAND-OFF lives in the panel's HAND-OFF tab.
  expect(texts.filter(text => /HAND-OFF\s*[▾▴]|[▾▴]\s*HAND-OFF/.test(text))).toEqual([])
  expect(texts.filter(text => text === ' ▴ ')).toHaveLength(1)
  expect(texts).not.toContain(' ≡ HAND-OFF ')
  expect(texts).not.toContain(' ▸ HAND-OFF ')
  expect(await ca.find({ type: 'Button', key: 'handoff-key-CA-graphmail' })).toBeUndefined()
  // The TASK panel comes first, above its action rows (README, Design: action rows).
  const keysAt = texts.findIndex(one => /^ (SNAPSHOT|ARCHIVE|DELETE) *$/.test(one))
  expect(texts.indexOf('where    E:\\wt\\CA-be')).toBeGreaterThan(-1)
  expect(texts.indexOf('where    E:\\wt\\CA-be')).toBeLessThan(keysAt)
  expect(texts.indexOf('updated  2026-12-04')).toBeLessThan(keysAt)
  // Each action a row of its own, as a card row: the name as a chip in its tint, the folder the task goes to on a strip, its glyph at the right end; no frame.
  const actionRows = async (pane: typeof ca) => {
    const all = await pane.findAll({ type: 'Text' })
    return all.flatMap((one, at) => (/^ (SNAPSHOT|ARCHIVE|DELETE) *$/.test(one.text ?? '') ? [[one, all[at + 1], all[at + 2]] as const] : []))
  }
  const rowsNow = await actionRows(ca)
  expect(rowsNow.map(([name]) => (name.text ?? '').trim())).toEqual(['ARCHIVE', 'DELETE'])
  const [archiveRow, deleteRow] = rowsNow
  expect([deleteRow?.[0].text, deleteRow?.[0].props.backgroundColor, deleteRow?.[1]?.text?.trim(), deleteRow?.[2]?.text, deleteRow?.[2]?.props.color]).toEqual([' DELETE   ', '#e5534b', 'C:\\Mgr\\tasks\\_trash', ' \u2715 ', '#e5534b'])
  // Each row as wide as the panel's inside: the chip 10, the strip, the glyph 3.
  for (const row of rowsNow) expect(row.map(one => (one?.text ?? '').length).reduce((sum, n) => sum + n, 0)).toBe(53 - 4 - 4)
  // ARCHIVE on a task not done: the whole row dim (grey chip, grey glyph), and no key.
  expect([archiveRow?.[0].props.backgroundColor, archiveRow?.[2]?.text, archiveRow?.[2]?.props.color]).toEqual(['#4a5060', ' \u25a4 ', '#4a5060'])
  expect(await ca.find({ type: 'Button', key: 'archive-CA-graphmail' })).toBeUndefined()
  // DELETE: one key for the whole row (chip, strip and glyph inside it).
  const deleteKey = await ca.find({ type: 'Button', key: 'delete-CA-graphmail' })
  expect(deleteKey?.props.label).toBe('Delete CA-graphmail')
  // No framed key left in the TASK tab.
  expect(texts.some(one => /^[ \u2502]+(SNAPSHOT|ARCHIVE|DELETE) *\u2502?$/.test(one) && one.includes('\u2502'))).toBe(false)
  // The panel shows TASK: TASK filled, HAND-OFF plain and pressable; no settings rows, no ✎, no old box, gear or ≡ CHANGE.
  // The title's tabs: the first two such texts (the HAND-OFF action row's chip comes later, under the settings).
  const tabsNow = async () => (await ca.findAll({ type: 'Text', text: /^ (TASK|HAND-OFF) $/ })).slice(0, 2).map(one => `${one.text ?? ''}${one.props?.backgroundColor === undefined ? '' : 'filled'}`)
  expect(await tabsNow()).toEqual([' TASK filled', ' HAND-OFF '])
  expect(await ca.find({ type: 'Button', key: 'panel-tab-handoff-CA-graphmail' })).toBeDefined()
  expect(await ca.find({ type: 'Button', key: 'panel-tab-task-CA-graphmail' })).toBeUndefined()
  for (const hidden of ['set up', 'settings not set up yet', ' ⚙ ', ' ≡ CHANGE ']) expect(texts).not.toContain(hidden)
  expect(texts.some(one => one.startsWith('notes'))).toBe(false)
  expect(await ca.find({ type: 'Button', key: 'handoff-setup-CA-graphmail' })).toBeUndefined()
  expect((await ca.findAll({ type: 'Box' })).some(one => one.key === 'handoff-panel-CA-graphmail' || one.key === 'handoff-box-CA-graphmail')).toBe(false)
  // The HAND-OFF tab: it is filled, TASK plain; a row each with ✎, then its key ▶ HAND-OFF at the bottom-right corner; the TASK rows gone.
  await ca.press({ key: 'panel-tab-handoff-CA-graphmail' })
  await settled()
  await ca.unmount()
  ca = await $.ui.mount(PANE)
  texts = mergedTextsOf(await ca.findAll({ type: 'Text' }))
  expect(await tabsNow()).toEqual([' TASK ', ' HAND-OFF filled'])
  // Its action is an action row after the settings: HAND-OFF as a chip, the notes folder the note is written to, » at the right end (as on the card row); the whole row one key.
  const playAt = texts.lastIndexOf(' HAND-OFF ')
  expect(playAt).toBeGreaterThan(texts.indexOf('auto     off'))
  expect(texts.indexOf('auto     off')).toBeGreaterThan(-1)
  expect([texts[playAt + 1]?.trim(), texts[playAt + 2]]).toEqual(['E:\\wt\\CA-be\\hand-off', ' » '])
  expect(texts).not.toContain(' ▸ HAND-OFF ')
  expect((await ca.find({ type: 'Button', key: 'handoff-key-CA-graphmail' }))?.props.label).toBe('Hand off CA-graphmail')
  for (const row of ['notes    E:\\wt\\CA-be\\hand-off', 'steps    last 10 steps', 'commits  5 commits', 'auto     off']) expect(texts).toContain(row)
  expect(texts).not.toContain('where    E:\\wt\\CA-be')
  // The TASK tab's actions are not on the HAND-OFF tab.
  expect(texts.some(one => /^ (SNAPSHOT|ARCHIVE|DELETE) *$/.test(one))).toBe(false)
  expect(texts.filter(one => one === ' ✎ ').length).toBe(4) // the hand-off rows alone: the FOLDER panel's ✎ is in SETTINGS since 0.1.22
  expect(texts).not.toContain(' ⚙ ')
  // ▶ HAND-OFF does what 🤝 does: "Hand off <id>" in the prompt.
  await ca.press({ key: 'handoff-key-CA-graphmail' })
  await settled()
  expect(fills).toEqual(['Hand off CA-graphmail'])
  // Kept for the card while the pane runs: another look still shows HAND-OFF.
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  await ca.unmount()
  ca = await $.ui.mount(PANE)
  expect(await tabsNow()).toEqual([' TASK ', ' HAND-OFF filled'])
  // Each ✎: hand-off's setup for that repo.
  await ca.press({ key: 'handoff-setup-CA-graphmail' })
  await settled()
  await ca.press({ key: 'handoff-setup-CA-graphmail-auto' })
  await settled()
  expect(runs).toEqual(['setup E:\\wt\\CA-be', 'setup E:\\wt\\CA-be'])
  // TASK again: its rows back, the settings gone.
  await ca.press({ key: 'panel-tab-task-CA-graphmail' })
  await settled()
  await ca.unmount()
  ca = await $.ui.mount(PANE)
  texts = mergedTextsOf(await ca.findAll({ type: 'Text' }))
  expect(texts).not.toContain('notes    E:\\wt\\CA-be\\hand-off')
  expect(texts).toContain('where    E:\\wt\\CA-be')
  await ca.unmount()
  // Not set up: the panel, opened, says so in one row, and its ✎ opens the same setup.
  files.set('C:\\Home\\.claude\\hand-off-places.json', '{}')
  let notYet = await opened('CA-graphmail')
  expect(await notYet.find({ type: 'Text', text: 'settings not set up yet' })).toBeUndefined()
  await notYet.press({ key: 'panel-tab-handoff-CA-graphmail' })
  await settled()
  await notYet.unmount()
  notYet = await $.ui.mount(PANE)
  expect(await notYet.find({ type: 'Text', text: 'settings not set up yet' })).toBeDefined()
  expect(await notYet.find({ type: 'Text', text: ' ≡ SET UP ' })).toBeUndefined()
  await notYet.press({ key: 'handoff-setup-CA-graphmail' })
  await settled()
  expect(runs).toEqual(['setup E:\\wt\\CA-be', 'setup E:\\wt\\CA-be', 'setup E:\\wt\\CA-be'])
  await notYet.unmount()
  // Open, no repo on the brief: no key.
  const noRepo = await opened('hand-off-repos')
  expect(await noRepo.find({ type: 'Button', key: 'handoff-setup-hand-off-repos' })).toBeUndefined()
  expect(await noRepo.find({ type: 'Button', key: 'handoff-key-hand-off-repos' })).toBeUndefined()
  await noRepo.unmount()
  // Hand-off off: no key.
  await $.command.run({ command: 'dispatch', args: 'handoff off', ...RUN })
  const off = await opened('CA-graphmail')
  expect(await off.find({ type: 'Button', key: 'handoff-setup-CA-graphmail' })).toBeUndefined()
  expect(await off.find({ type: 'Button', key: 'handoff-key-CA-graphmail' })).toBeUndefined()
  await off.unmount()
})

test('after the setup key, a change to the repo\'s hand-off settings puts "[<id>] hand-off settings changed: …" in the prompt; no change, nothing', async ($, on) => {
  const files = handoffFiles()
  const store = new Map<string, unknown>([['handoff', 'on']])
  const fills: string[] = []
  engine(on, files, 'C:\\Mgr', [], store)
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' as const }] }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('command.run', { command: 'handoff' }, () => ({ text: 'open' }))
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  const places = 'C:\\Home\\.claude\\hand-off-places.json'

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  await settled()
  let pane = await $.ui.mount(PANE)
  // The gear shows once the HAND-OFF row is opened.
  await pane.press({ key: 'panel-tab-handoff-CA-graphmail' })
  await settled()
  await pane.unmount()
  pane = await $.ui.mount(PANE)
  await pane.press({ key: 'handoff-setup-CA-graphmail' })
  await settled()
  await pane.unmount()
  // Not saved yet: the next look says nothing.
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  expect(fills).toEqual([])
  // Saved with other values (the hand-off mod writes its file): the next look fills the prompt, once.
  files.set(places, JSON.stringify({ 'e:\\wt\\ca-be': { folder: 'E:\\wt\\CA-be\\hand-off', exchanges: 20, commits: 3, auto: 70 } }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  expect(fills).toEqual(['[CA-graphmail] hand-off settings changed: notes E:\\wt\\CA-be\\hand-off · last 20 steps · 3 commits · auto at 70%'])
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  expect(fills.length).toBe(1)
  // Without a press of the setup key, a change is not reported (hand-off's own ≡, another project).
  files.set(places, JSON.stringify({ 'e:\\wt\\ca-be': 'E:\\wt\\CA-be\\notes' }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  expect(fills.length).toBe(1)
})

test('snapshot: an old task folder is packed with an exact repo line, its note, branch, HEAD, row and questions; secrets are refused unshown; restore stops on a taken id or a moved repo, else writes the task back from ≡ RESTORE', async ($, on) => {
  const HEAD = 'f9f70a94c0ffee00112233445566778899aabbcc'
  const repo = { branch: 'IUW-2008-Badge-Type-Colours-Settings-Key-CA', head: HEAD }
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\Tasks' }))
  const row = '| IUW-2008 | blocked | E:\\wt\\IUW-2008 | Pat: push? | 2026-12-08 |'
  files.set('C:\\Mgr\\tasks.md', `${TASKS}\n${row}\n`)
  const old = 'C:\\Mgr\\tasks\\IUW-2008'
  const brief = [
    '# IUW-2008: Badge type colours (CA)',
    '',
    '- Jira: https://example.test/IUW-2008',
    '- Repo / worktree: repo ES.NextJS.MemberSite; not known where (E:\\wt\\IUW-2011-CA-fe belongs to IUW-2011: do not work in it).',
    '- Branch: IUW-2008-Badge-Type-Colours-Settings-Key-CA (commit f9f70a94)',
    '- Executor: adecacedfa80e841a',
    `- Session: ${CA_SESSION}; conversations: ${CA_SESSION}`,
    '- Allowed: commit locally: only when the person asks',
    '',
    '## Goal',
    'Bring the ticket to its end. The key is shared by a Vaultwarden link; password: <in Vaultwarden>.',
    '',
  ].join('\n')
  const progress = '# Progress: IUW-2008\n\n## Now\nBlocked.\n\n## Questions for the person\n- Push the branch now?\n'
  const note = 'TASK: IUW-2008\n# Hand-off: badge colours\n\n~~~~\na fenced bit with ~~~~~ inside\n~~~~\n'
  files.set(`${old}\\brief.md`, brief)
  files.set(`${old}\\progress.md`, progress)
  files.set(`${old}\\hand-off\\2026-12-08-1140-iuw-2008.md`, note)
  files.set('E:\\wt\\IUW-2008\\.git', 'gitdir: E:/repo/.git/worktrees/IUW-2008')
  // The given-report count of the old side: no bookmark goes along, and restore clears it in the store.
  files.set(`${old}\\reports-given.json`, '{"count":3}')
  const store = new Map<string, unknown>([['delivered-reports', { 'iuw-2008': 3, 'ca-graphmail': 1 }]])
  const fills: string[] = []
  sessionEngine(on, 'C:\\Mgr', files, { git: repo, store })
  on('prompt.fill', (_, e) => {
    fills.push(e.text)

    return { isFilled: true }
  })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const run = async (args: string): Promise<string> => {
    const ran = (await $.command.run({ command: 'dispatch', args, ...RUN })) as { text?: string }

    return ran.text ?? ''
  }
  const snapshots = (): string[] => [...files.keys()].filter(path => path.startsWith('E:\\Tasks\\_snapshots\\'))

  // Packed from the old folder, the note named within it, the repo named.
  const said = await run(`snapshot ${old} hand-off\\2026-12-08-1140-iuw-2008.md --repo E:\\wt\\IUW-2008`)
  expect(said).toContain('Snapshot of IUW-2008 written: E:\\Tasks\\_snapshots\\IUW-2008-')
  expect(snapshots()).toHaveLength(1)
  const path = snapshots()[0] ?? ''
  expect(path).toMatch(/\\IUW-2008-\d{4}-\d{2}-\d{2}-\d{4}\.md$/)
  const packed = files.get(path) ?? ''
  expect(packed).toContain('- Repo / worktree: E:\\wt\\IUW-2008\n- Branch: IUW-2008-Badge-Type-Colours-Settings-Key-CA\n')
  expect(packed).toContain(`- HEAD: ${HEAD}`)
  expect(packed).not.toContain('"count":3')
  expect(packed).toContain(`## tasks.md row\n\n${row}`)
  expect(packed).toContain('- Push the branch now?')
  // The brief inside: the exact lines first, what they said before kept after them.
  expect(packed).toContain('- Repo / worktree: E:\\wt\\IUW-2008\n- Repo notes (before the snapshot): repo ES.NextJS.MemberSite; not known where')
  expect(packed).toContain('- Branch: IUW-2008-Badge-Type-Colours-Settings-Key-CA\n- Branch notes (before the snapshot): IUW-2008-Badge-Type-Colours-Settings-Key-CA (commit f9f70a94)')

  // A task folder of another manager folder: its row comes from that folder's tasks.md.
  files.set('C:\\Old\\tasks.md', `${TASKS}\n| IUW-2009 | needs you | E:\\wt\\IUW-2008 | Pat | 2026-12-07 |\n`)
  files.set('C:\\Old\\tasks\\IUW-2009\\brief.md', '# IUW-2009\n\n- Repo / worktree: E:\\wt\\IUW-2008\n- Branch: x\n')
  files.set('C:\\Old\\tasks\\IUW-2009\\hand-off\\note.md', 'TASK: IUW-2009\n')
  expect(await run('snapshot C:\\Old\\tasks\\IUW-2009')).toContain('Snapshot of IUW-2009 written')
  expect(files.get(snapshots().find(one => one.includes('IUW-2009')) ?? '')).toContain('| IUW-2009 | needs you | E:\\wt\\IUW-2008 | Pat | 2026-12-07 |')
  for (const one of snapshots().filter(one => one.includes('IUW-2009'))) files.delete(one)

  // Anything secret-like: nothing written, the file and line said, the value never.
  files.set(`${old}\\progress.md`, `${progress}\nClientSecret = "Abc123def456ghi789"\n`)
  const refused = await run(`snapshot ${old} --repo E:\\wt\\IUW-2008`)
  expect(refused).toContain('No snapshot written')
  expect(refused).toContain('progress.md, line 9: value of ClientSecret')
  expect(refused).not.toContain('Abc123def456ghi789')
  expect(snapshots()).toHaveLength(1)
  files.set(`${old}\\progress.md`, progress)
  // No repo path in the brief and none named: refused, saying how to name it.
  expect(await run(`snapshot ${old}`)).toContain('--repo <full path>')

  // Restore: the id is still in tasks.md, so it stops.
  expect(await run(`restore ${path}`)).toContain('the task IUW-2008 is there already')
  files.set('C:\\Mgr\\tasks.md', `${TASKS}\n`)
  // The repo moved: it stops, says what, and how to go on all the same.
  repo.head = '0123456789abcdef0123456789abcdef01234567'
  const moved = await run(`restore "${path}"`)
  expect(moved).toContain('HEAD: the snapshot has f9f70a94, the repo is at 01234567')
  expect(moved).toContain(`/dispatch restore "${path}" anyway`)
  expect(files.has('E:\\Tasks\\IUW-2008\\brief.md')).toBe(false)
  repo.head = HEAD

  // ≡ RESTORE lists the snapshot; pressed, the task comes back under the root.
  const closed = await $.ui.mount(PANE)
  await closed.press({ key: 'restore' })
  await settled()
  await closed.unmount()
  let pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Text', text: 'RESTORE A SNAPSHOT' })).toHaveLength(1)
  await pane.press({ key: `restore-${path.split('\\').pop() ?? ''}` })
  await settled()
  const restored = files.get('E:\\Tasks\\IUW-2008\\brief.md') ?? ''
  expect(restored).toContain('- Repo / worktree: E:\\wt\\IUW-2008\n')
  expect(restored).toContain(`- Branch: IUW-2008-Badge-Type-Colours-Settings-Key-CA\n- Restored from: ${path}\n`)
  expect(restored).not.toContain('- Session:')
  expect(restored).not.toContain('- Executor:')
  expect(files.get('E:\\Tasks\\IUW-2008\\progress.md')).toBe(progress)
  expect(files.get('E:\\Tasks\\IUW-2008\\hand-off\\2026-12-08-1140-iuw-2008.md')).toBe(note)
  expect(files.has('E:\\Tasks\\IUW-2008\\reports-given.json')).toBe(false)
  expect(store.get('delivered-reports')).toEqual({ 'ca-graphmail': 1 })
  expect(files.get('C:\\Mgr\\tasks.md')).toMatch(/\| IUW-2008 \| running \| E:\\wt\\IUW-2008 \| Pat: push\? \| \d{4}-\d{2}-\d{2} \|\n/)
  expect(fills.at(-1)).toBe(`[IUW-2008] Restored from the snapshot ${path}: start its executor and continue from the hand-off note E:\\Tasks\\IUW-2008\\hand-off\\2026-12-08-1140-iuw-2008.md`)
  // Once more: the folder is there now.
  expect(await run(`restore ${path}`)).toContain('is there already')

  // 📸 on an open card puts "Snapshot <id>" in the prompt; the manager's tool packs a task (here: no note yet).
  await run('show CA-graphmail')
  await pane.unmount()
  pane = await $.ui.mount(PANE)
  await pane.press({ key: 'snapshot-CA-graphmail' })
  await settled()
  expect(fills.at(-1)).toBe('Snapshot CA-graphmail')
  const tool = String((await $.tool.call({ tool: 'mcp__dispatch__snapshot_task', task: 'CA-graphmail' } as never)).result ?? '')
  expect(tool).toContain('no hand-off note in C:\\Mgr\\tasks\\CA-graphmail\\hand-off')
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('## Snapshot, restore')
  await pane.unmount()
})

test('snapshot of a task with no repo: "none" recorded, the old Repo line kept as notes, the folder\'s other text files carried exactly (runtime, other notes, big and binary files left out and said), secrets in them refused; restore skips the repo checks and the executor starts in the task folder alone', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\Tasks' }))
  // The old manager's task folder (another manager folder, as on the move).
  const old = 'C:\\Old\\tasks\\jira-tidy'
  files.set(`${old}\\brief.md`, '# jira-tidy: tidy the tickets\n\n- Repo / worktree: none of its own; reads (only) E:\\wt\\IUW-2008 and C:\\Users\\me\\shop.NextJS\n- Branch: none\n- Allowed: no commits\n')
  files.set(`${old}\\progress.md`, '# Progress: jira-tidy\n\n## Now\nDrafts written.\n')
  files.set(`${old}\\ctx.json`, '{"ctx":40}')
  files.set(`${old}\\hand-off\\2026-12-08-1209-jira-tidy.md`, 'TASK: jira-tidy\n')
  files.set(`${old}\\hand-off\\2026-12-07-0900-older.md`, 'TASK: older\n')
  const json = '{"type":"doc","content":[]}'
  files.set(`${old}\\drafts\\adf\\IUW-2004.json`, json)
  files.set(`${old}\\drafts\\md\\IUW-2004.md`, '# IUW-2004\n\n~~~~~~\ncode\n~~~~~~\n')
  files.set(`${old}\\drafts\\conv.py`, 'import json\nprint("hi")\n')
  files.set(`${old}\\drafts\\big.txt`, 'x'.repeat(300 * 1024))
  files.set(`${old}\\drafts\\pic.png`, 'PNG')
  const { runs } = sessionEngine(on, 'C:\\Mgr', files)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const run = async (args: string): Promise<string> => ((await $.command.run({ command: 'dispatch', args, ...RUN })) as { text?: string }).text ?? ''
  const snapshots = (): string[] => [...files.keys()].filter(path => path.startsWith('E:\\Tasks\\_snapshots\\'))

  // A secret in a draft: refused, the draft and line named.
  files.set(`${old}\\drafts\\conv.py`, 'import json\nAPI_KEY = "a1b2c3d4e5f6g7h8"\n')
  const refused = await run(`snapshot ${old} hand-off\\2026-12-08-1209-jira-tidy.md`)
  expect(refused).toContain('drafts/conv.py, line 2: value of API_KEY')
  expect(refused).not.toContain('a1b2c3d4e5f6g7h8')
  expect(snapshots()).toHaveLength(0)
  files.set(`${old}\\drafts\\conv.py`, 'import json\nprint("hi")\n')

  // The brief says none: no repo needed, git never asked.
  const said = await run(`snapshot ${old} hand-off\\2026-12-08-1209-jira-tidy.md`)
  expect(said).toContain('Snapshot of jira-tidy written')
  expect(said).toContain('no repo of its own')
  expect(said).toContain('Also carried (3): drafts/adf/IUW-2004.json, drafts/conv.py, drafts/md/IUW-2004.md')
  expect(said).toContain('ctx.json (runtime)')
  expect(said).toContain('hand-off/ (only the chosen note)')
  expect(said).toContain('drafts/big.txt (300 KB, too big)')
  expect(said).toContain('drafts/pic.png (binary)')
  // The snapshot never asks git; the only git is the pane's own status read of CA-graphmail's repo (it needs you, so its keys may light).
  expect(runs.filter(one => one.argv[0] === 'git').every(one => one.argv[1] === 'status' && one.cwd === 'E:\\wt\\CA-be')).toBe(true)
  const packed = files.get(snapshots()[0] ?? '') ?? ''
  expect(packed).toContain('- Repo / worktree: none\n- Branch: none\n- HEAD: none\n')
  expect(packed).toContain('- Repo / worktree: none\n- Repo notes (before the snapshot): none of its own; reads (only) E:\\wt\\IUW-2008 and C:\\Users\\me\\shop.NextJS\n')
  expect(packed).not.toContain('older.md')

  // Restore: no repo checks; every file back exactly, the JSON without a newline it never had.
  const path = snapshots()[0] ?? ''
  expect(await run(`restore ${path}`)).toContain('Restored jira-tidy to E:\\Tasks\\jira-tidy')
  expect(files.get('E:\\Tasks\\jira-tidy\\drafts\\adf\\IUW-2004.json')).toBe(json)
  expect(files.get('E:\\Tasks\\jira-tidy\\drafts\\md\\IUW-2004.md')).toBe('# IUW-2004\n\n~~~~~~\ncode\n~~~~~~\n')
  expect(files.get('E:\\Tasks\\jira-tidy\\drafts\\conv.py')).toBe('import json\nprint("hi")\n')
  expect(files.get('E:\\Tasks\\jira-tidy\\hand-off\\2026-12-08-1209-jira-tidy.md')).toBe('TASK: jira-tidy\n')
  expect(files.has('E:\\Tasks\\jira-tidy\\ctx.json')).toBe(false)
  expect(files.has('E:\\Tasks\\jira-tidy\\drafts\\big.txt')).toBe(false)
  // The snapshot never asks git; the only git is the pane's own status read of CA-graphmail's repo (it needs you, so its keys may light).
  expect(runs.filter(one => one.argv[0] === 'git').every(one => one.argv[1] === 'status' && one.cwd === 'E:\\wt\\CA-be')).toBe(true)
  // Its executor: in the task folder, no --add-dir.
  await $.tool.call({ tool: 'mcp__dispatch__start_executor', task: 'jira-tidy', message: '[#5] go' } as never)
  const bg = runs.find(one => one.argv.includes('--bg'))
  expect(bg?.cwd).toBe('E:\\Tasks\\jira-tidy')
  expect(bg?.argv).not.toContain('--add-dir')

  // --no-repo names it so for a brief whose line has a path.
  files.set(`${old}\\brief.md`, '# jira-tidy\n\n- Repo / worktree: E:\\wt\\IUW-2008\n- Branch: x\n')
  expect(await run(`snapshot ${old} --no-repo`)).toContain('no repo of its own')
})

test('the shell draws every part of the Manager\'s view: with the hand-off question showing, DISPATCH has the MAP block, the notice, NOTES and the cards, in that order; SETTINGS (0.1.22) the gear, the manager row, its PROXY panel and FOLDER', async ($, on) => {
  const files = handoffFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' }))
  engine(on, files, 'C:\\Mgr', [], new Map<string, unknown>())
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' as const }] }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const tall = { ...PANE, viewport: { columns: 160, rows: 200 }, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 200 } } }
  const orderIn = async (keys: string[]): Promise<{ order: number[]; texts: string[] }> => {
    const pane = await $.ui.mount(tall)
    const texts = (await pane.findAll({ type: 'Text' })).map(one => one.text ?? '')
    const boxes = (await pane.findAll({ type: 'Box' })).map(one => one.key ?? '')
    await pane.unmount()

    return { order: keys.map(key => boxes.indexOf(key)), texts }
  }
  // SETTINGS, the PROXY panel open: the gear, manager row, PROXY panel, gap, FOLDER.
  await viewTo($, 's', tall)
  let pane = await $.ui.mount(tall)
  await pane.press({ key: 'proxy' })
  await settled()
  await pane.unmount()
  const settings = await orderIn(['settings-heading', 'manager-row', 'proxy-panel', 'folder-box'])
  expect(settings.order.every(one => one >= 0)).toBe(true)
  expect([...settings.order].sort((a, b) => a - b)).toEqual(settings.order)
  expect((await orderIn(['work', 'notes', 'map-block-box'])).order).toEqual([-1, -1, -1])
  // DISPATCH: the MAP block, the notice, NOTES, the work.
  await viewTo($, 'd', tall)
  const work = await orderIn(['map-block-box', 'handoff-notice', 'notes', 'work', 'work-keys'])
  expect(work.texts).toContain(' Hand-off found ')
  expect(work.order.every(one => one >= 0)).toBe(true)
  expect([...work.order].sort((a, b) => a - b)).toEqual(work.order)
  expect((await orderIn(['manager-row', 'folder-box'])).order).toEqual([-1, -1])
  pane = await $.ui.mount(tall)
  expect(await rowTextOf(pane, 'CA-graphmail')).toContain('CA-graphmail')
  await pane.unmount()
})

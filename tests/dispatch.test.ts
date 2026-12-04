import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const RUN = { origin: { kind: 'composer' as const }, presentation: { isFullscreen: true, columns: 160 } }
const PANE = {
  plugin: 'dispatch',
  surface: 'terminal' as const,
  component: 'Pane',
  requestId: 'dispatch',
  viewport: { columns: 160, rows: 40 },
  props: { title: 'DISPATCH', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

const TASKS = [
  '# Tasks',
  '',
  '| Id | Status | Where | Waiting on | Updated |',
  '|---|---|---|---|---|',
  '| IUW-2011-secrets | running | E:\\wt\\IUW-2011-secrets | - | 2026-12-04 |',
  '| CA-graphmail | needs you | E:\\wt\\CA-be | Eric | 2026-12-04 |',
  '| hand-off-repos | done | C:\\Users\\Eric\\claude-code-hand-off | - | 2026-12-03 |',
].join('\n')

const PROGRESS = ['# Progress: CA-graphmail', '', '## Now', 'Waiting for the time to rotate.', '', '## Next', '- Rotate the ClientSecret', '', '## Questions', '- Rotate now or on Friday?'].join('\n')

type Files = Map<string, string>

const COMPOSE = { model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['terminal' as const], tools: [], outputStyle: null, traits: [] }

/** The engine beneath the mod: a file system in memory, a home folder, a session root. */
function engine(on: Parameters<TestBody>[1], files: Files, root: string, agents: string[] = []): void {
  on('command.register', () => ({ value: { command: 'dispatch' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: root }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\Home' : undefined }))
  on('fs.read', (_, e) => (files.has(e.path) ? { value: files.get(e.path) ?? '' } : { deny: 'no such file' }))
  on('fs.exists', (_, e) => ({ value: files.has(e.path) }))
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)

    return { value: undefined }
  })
  on('agent.register', (_, e) => {
    agents.push(e.name)

    return { value: { agent: `dispatch:${e.name}` } }
  })
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'You are Claude.', scope: 'shared' as const }] }))
}

test('setup keeps the folder, lays out the task files, and keeps a file already there', async ($, on) => {
  const files: Files = new Map([['C:\\Mgr\\tasks.md', 'mine']])
  const agents: string[] = []
  engine(on, files, 'C:\\Mgr', agents)

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const ran = await $.command.run({ command: 'dispatch', args: 'setup', ...RUN })

  expect(JSON.parse(files.get('C:\\Home\\.claude\\dispatch.json') ?? '{}')).toEqual({ folder: 'C:\\Mgr' })
  expect(files.get('C:\\Mgr\\tasks.md')).toBe('mine')
  expect(files.get('C:\\Mgr\\tasks\\_template\\brief.md')).toContain('## Done when')
  expect(files.get('C:\\Mgr\\tasks\\_template\\progress.md')).toContain('## Questions')
  expect(JSON.stringify(ran)).toContain('This session is the manager.')
  expect(agents).toEqual(['executor'])
})

test('a session started in the manager folder gets the rules and the executor; another gets neither', async ($, on) => {
  const files: Files = new Map([['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:/Mgr/' })]])
  const agents: string[] = []
  engine(on, files, 'c:\\mgr', agents)

  await $.session.start({ cwd: 'c:\\mgr', surface: 'terminal', isInteractive: true })
  const composed = await $.prompt.compose(COMPOSE)
  const rules = composed.sections.find(one => one.id === 'dispatch:manager')
  expect(rules?.scope).toBe('session')
  expect(rules?.text).toContain('dispatch:executor')
  expect(agents).toEqual(['executor'])
})

test('outside the manager folder nothing is added', async ($, on) => {
  const files: Files = new Map([['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })]])
  const agents: string[] = []
  engine(on, files, 'C:\\Work', agents)

  await $.session.start({ cwd: 'C:\\Work', surface: 'terminal', isInteractive: true })
  const composed = await $.prompt.compose(COMPOSE)
  expect(composed.sections.map(one => one.id)).toEqual(['intro'])
  expect(agents).toEqual([])
  const ran = await $.command.run({ command: 'dispatch', args: '', ...RUN })
  expect(JSON.stringify(ran)).toContain('Start Claude there')
})

test('the pane lists the tasks and details the one that needs the person', async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\CA-graphmail\\progress.md', PROGRESS],
  ])
  engine(on, files, 'C:\\Mgr')

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const pane = await $.ui.mount(PANE)

  expect((await pane.find({ type: 'Text', text: /IUW-2011-secrets/ }))?.text).toContain('● IUW-2011-secrets')
  expect((await pane.find({ type: 'Text', text: /^! CA-graphmail/ }))?.text).toContain('needs you')
  expect((await pane.find({ type: 'Text', text: /hand-off-repos/ }))?.text).toContain('✓')
  expect((await pane.find({ type: 'Text', text: /^Now/ }))?.text).toBe('Now : Waiting for the time to rotate.')
  expect((await pane.find({ type: 'Text', text: /^Next/ }))?.text).toBe('Next: Rotate the ClientSecret')
  expect((await pane.find({ type: 'Text', text: /^Q1/ }))?.text).toBe('Q1  : Rotate now or on Friday?')
  await pane.unmount()
})

test('/dispatch show picks the task the pane details', async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\IUW-2011-secrets\\progress.md', '## Now\nWriting the pull script\n## Questions\n- (none)'],
  ])
  engine(on, files, 'C:\\Mgr')

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: 'show iuw-2011-secrets', ...RUN })
  const pane = await $.ui.mount(PANE)

  expect((await pane.find({ type: 'Text', text: /^Now/ }))?.text).toBe('Now : Writing the pull script')
  expect(await pane.find({ type: 'Text', text: /^Q1/ })).toBeUndefined()
  await pane.unmount()
})

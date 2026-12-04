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


/** The engine beneath the mod: a file system in memory, a home folder, a session root. */
function engine(on: Parameters<TestBody>[1], files: Files, root: string, agents: string[] = [], store = new Map<string, unknown>(), opened: string[] = []): void {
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
  on('ui.open', (_, e) => {
    opened.push(e.id)

    return { value: { isPlaced: true as const } }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)

    return { value: undefined }
  })
}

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

test('outside the manager folder no executor is defined', async ($, on) => {
  const files: Files = new Map([['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })]])
  const agents: string[] = []
  engine(on, files, 'C:\\Work', agents)

  await $.session.start({ cwd: 'C:\\Work', surface: 'terminal', isInteractive: true })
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

  // Each task is a row to click: what needs the person first, what is done last.
  const rows = await pane.findAll({ type: 'Button' })
  expect(rows.map(row => row.key).filter(key => key?.startsWith('task-'))).toEqual(['task-CA-graphmail', 'task-IUW-2011-secrets', 'task-hand-off-repos'])
  expect(await pane.find({ type: 'Text', text: /needs you/ })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /✓ done/ })).toBeDefined()
  // The counts above the list.
  expect(await pane.find({ type: 'Text', text: 'need you' })).toBeDefined()
  // The detail of the task that needs the person.
  expect(await pane.find({ type: 'Text', text: /^ NOW $/ })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'Waiting for the time to rotate.' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'Rotate the ClientSecret' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /^ ASK $/ })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: '1. Rotate now or on Friday?' })).toBeDefined()
  await pane.unmount()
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
  expect(await pane.find({ type: 'Text', text: '1. Rotate now or on Friday?' })).toBeDefined()
  await pane.unmount()
})

test('a click on a task shows it in the detail', async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\CA-graphmail\\progress.md', PROGRESS],
    ['C:\\Mgr\\tasks\\IUW-2011-secrets\\progress.md', '## Now\nWriting the pull script'],
  ])
  engine(on, files, 'C:\\Mgr')

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'task-IUW-2011-secrets' })
  for (let turn = 0; turn < 50; turn++) await Promise.resolve()
  await pane.unmount()
  const again = await $.ui.mount(PANE)
  expect(await again.find({ type: 'Text', text: 'Writing the pull script' })).toBeDefined()
  expect(await again.find({ type: 'Text', text: /^ ASK $/ })).toBeUndefined()
  await again.unmount()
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

  expect(await pane.find({ type: 'Text', text: 'Writing the pull script' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /^ ASK $/ })).toBeUndefined()
  await pane.unmount()
})

const CONFIG = 'C:\\Home\\.claude\\dispatch.json'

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

test('in the manager, NEW TASK starts the request in the prompt, and FOLDER shows the choice', async ($, on) => {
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
  await pane.press({ key: 'setup' })
  await pane.unmount()
  const again = await $.ui.mount(PANE)
  expect(await again.find({ type: 'Text', text: /Move the manager/ })).toBeDefined()
  await again.unmount()
})

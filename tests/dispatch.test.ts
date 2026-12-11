import { expect, test as engineTest } from 'claude-code/testing'
import type { TestBody, TestOptions, TestRest } from 'claude-code/testing'
import type { TaskMarks } from '../types'
import { allModules, moduleSettingOf, moduleStatesOf } from '../hooks/shell/registry'
import type { ModuleManifest } from '../hooks/shell/registry'
import { SHELL_STORE_KEYS, shell } from '../hooks/shell/state'
import { here } from '../hooks/core/constants'
import { secretaryHere } from '../hooks/core/secretary'
import { configOf } from '../hooks/core/config'

/**
 * Each test's time limit. The default 5 s was passed once (#880) by a test
 * that takes about 0.6 s, while the machine was busy and the file loaded
 * cold; the whole file takes about 30 s, so 20 s still catches a hang.
 */
const TIME_LIMIT_MS = 20_000

/** test, with TIME_LIMIT_MS unless the test gives its own. */
function test(name: string, ...rest: TestRest): void {
  const [options, body]: [TestOptions, TestBody] = rest.length === 1 ? [{}, rest[0]] : [rest[0], rest[1]]
  engineTest(name, { timeoutMs: TIME_LIMIT_MS, ...options }, body)
}

const RUN = { origin: { kind: 'composer' as const }, presentation: { isFullscreen: true, columns: 160 } }
const PANE = {
  plugin: 'dispatch',
  surface: 'terminal' as const,
  component: 'Pane',
  requestId: 'dispatch',
  viewport: { columns: 160, rows: 40 },
  props: { title: 'DISPATCH', isFocused: false, bodyColumns: 53, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

const TASKS = [
  '# Tasks',
  '',
  '| Id | Status | Where | Waiting on | Updated |',
  '|---|---|---|---|---|',
  '| IUW-2011-secrets | running | E:\\wt\\IUW-2011-secrets | - | 2026-12-04 |',
  '| CA-graphmail | needs you | E:\\wt\\CA-be | Pat | 2026-12-04 |',
  '| hand-off-repos | done | C:\\Users\\me\\claude-code-hand-off | - | 2026-12-03 |',
].join('\n')

const PROGRESS = ['# Progress: CA-graphmail', '', '## Now', 'Waiting for the time to rotate.', '', '## Next', '- Rotate the ClientSecret', '', '## Questions', '- Rotate now or on Friday?'].join('\n')

type Files = Map<string, string>

/** What the mod last asked $.ui.open for (the pane's size and background). */
let lastOpen: Record<string, unknown> | undefined

/** A task's edge colour as the mod works it out (from the id alone). */
function edgeColourOf(id: string): string {
  const colours = ['#7aa2f7', '#bb9af7', '#2ac3de', '#f7768e', '#73daca', '#e6a0c4']
  let hash = 2166136261
  for (const char of id.toLowerCase()) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0

  return colours[hash % colours.length] ?? ''
}


/** The engine beneath the mod: a file system in memory, a home folder, a session root. */
function engine(
  on: Parameters<TestBody>[1],
  files: Files,
  root: string,
  agents: string[] = [],
  store = new Map<string, unknown>(),
  opened: string[] = [],
  toasts: string[] = [],
  models: (string | undefined)[] = [],
  prompts: string[] = [],
  env: Record<string, string> = {},
): void {
  // The tests before session mode run their executors as subagents; the session tests choose 'session'.
  if (!store.has('executor-mode')) store.set('executor-mode', 'subagent')
  on('command.register', () => ({ value: { command: 'dispatch' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: root }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\Home' : env[e.name] }))
  on('fs.read', (_, e) => (files.has(e.path) ? { value: files.get(e.path) ?? '' } : { deny: 'no such file' }))
  // A folder exists where a file lies in it.
  on('fs.exists', (_, e) => ({ value: files.has(e.path) || [...files.keys()].some(path => path.toLowerCase().startsWith(`${e.path.toLowerCase().replace(/\\+$/, '')}\\`)) }))
  on('fs.stat', (_, e) => {
    if (files.has(e.path)) return { value: { kind: 'file' as const, size: (files.get(e.path) ?? '').length, mtimeMs: 0, isLink: false } }
    const isDir = [...files.keys()].some(path => path.toLowerCase().startsWith(`${e.path.toLowerCase().replace(/\\+$/, '')}\\`))

    return isDir ? { value: { kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false } } : { deny: 'no such file' }
  })
  on('fs.list', (_, e) => {
    const dir = `${e.path.replace(/\\+$/, '')}\\`
    const inside = [...files.keys()].filter(path => path.startsWith(dir)).map(path => path.slice(dir.length))
    const names = inside.filter(rest => !rest.includes('\\'))
    // A folder in it: the first part of a deeper path.
    const dirs = [...new Set(inside.filter(rest => rest.includes('\\')).map(rest => rest.split('\\')[0] ?? ''))]

    return {
      value: [
        ...names.map(name => ({ name, kind: 'file' as const, size: (files.get(dir + name) ?? '').length, mtimeMs: 0, isLink: false })),
        ...dirs.map(name => ({ name, kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false })),
      ],
    }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)

    return { value: undefined }
  })
  on('agent.register', (_, e) => {
    agents.push(e.name)
    models.push(e.model)
    prompts.push(e.prompt)

    return { value: { agent: `dispatch:${e.name}` } }
  })
  on('ui.open', (_, e) => {
    opened.push(e.id)
    lastOpen = { ...e }

    return { value: { isPlaced: true as const } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.invalidate', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.after', () => ({ value: undefined }))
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
  // The status is a light in front of the name, in its color; no status word on the card.
  const lights = await pane.findAll({ type: 'Text', text: /^● $/ })
  expect(lights.map(light => light.props.color)).toEqual(['#e0af4f', '#4ec98a', '#8b93a5'])
  expect(await pane.find({ type: 'Text', text: /needs you/ })).toBeUndefined()
  // The counts above the list.
  expect(await pane.find({ type: 'Text', text: 'need you' })).toBeDefined()
  // Every card has a frame of its own, in its status color.
  const cards = (await pane.findAll({ type: 'Box' })).filter(box => box.key?.startsWith('card-'))
  expect(cards.map(card => [card.key, card.props.borderStyle, card.props.borderColor])).toEqual([
    ['card-CA-graphmail', 'round', '#e0af4f'],
    ['card-IUW-2011-secrets', 'round', '#4ec98a'],
    ['card-hand-off-repos', 'round', '#8b93a5'],
  ])
  // Every card starts closed: its label, its status and a chevron, nothing more.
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
  expect(await open.find({ type: 'Text', text: 'where    E:\\wt\\CA-be' })).toBeDefined()
  expect(await open.find({ type: 'Text', text: 'updated  2026-12-04' })).toBeDefined()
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
    const texts = (await pane.findAll({ type: 'Text', text: /^(updated|agent) / })).map(one => one.text)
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
  // The FOLDER panel is always shown (no ≡ FOLDER key); its manager ✎ shows the choice.
  expect(await pane.find({ type: 'Button', key: 'setup' })).toBeUndefined()
  await pane.press({ key: 'folder-manager-edit' })
  await pane.unmount()
  const again = await $.ui.mount(PANE)
  expect(await again.find({ type: 'Text', text: /Move the manager/ })).toBeDefined()
  await again.unmount()
})

/** The manager folder with briefs: a done task and a running one name a repo; CA-graphmail has no brief. */
function briefFiles(): Files {
  return new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\hand-off-repos\\brief.md', '# hand-off-repos\n\n- Repo / worktree: C:\\Users\\me\\claude-code-hand-off (the hand-off mod)\n- Branch: main\n'],
    ['C:\\Mgr\\tasks\\IUW-2011-secrets\\brief.md', '- Repo / worktree: `E:\\wt\\IUW-2011-secrets`\n'],
  ])
}

/** A repo as git status sees it: files not committed, and commits ahead of the upstream (none: no upstream). */
type Repo = { changes: string[]; ahead: number | 'no upstream'; onOrigin?: number }

/** git as the pane asks it (`status --porcelain=v2 --branch`), answering from `repo` as it is at the call; every call is kept. `onOrigin`: origin has the branch, this many commits behind HEAD (no upstream set). */
function git(on: Parameters<TestBody>[1], repo: Repo, calls: string[][] = []): void {
  on('process.run', (_, e) => {
    calls.push([...e.argv, e.init?.cwd ?? ''])
    if (e.argv[1] === 'rev-list') {
      return repo.onOrigin === undefined
        ? { value: { exitCode: 128, stdout: '', stderr: 'fatal: bad revision', isStdoutTruncated: false, isStderrTruncated: false } }
        : { value: { exitCode: 0, stdout: `${repo.onOrigin}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    const branch = ['# branch.oid abc123', '# branch.head main']
    if (repo.ahead !== 'no upstream') branch.push('# branch.upstream origin/main', `# branch.ab +${repo.ahead} -0`)
    const out = [...branch, ...repo.changes.map(path => `1 .M N... 100644 100644 100644 abc abc ${path}`)].join('\n')

    return { value: { exitCode: 0, stdout: `${out}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
}

const settled = async (): Promise<void> => {
  for (let turn = 0; turn < 200; turn++) await Promise.resolve()
}

/** Which of the keys found are git keys (those a person can press). */
const gitKeys = (buttons: readonly { key?: string | null }[]): string[] =>
  buttons.map(one => one.key ?? '').filter(key => /^(commit|push)-/.test(key))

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

/** git in a repo as the commit and push by plan ask it: each call kept (argv, cwd, stdin). */
/** The blob sha the test git gives a file on disk: its path's char codes as 40 hex digits (case ignored, as on Windows). */
const blobOf = (path: string): string => [...path.toLowerCase()].map(char => char.charCodeAt(0).toString(16)).join('').padEnd(40, '0').slice(0, 40)

/** A plan's "hashes": each path on disk as the test git hashes it, each deleted one null. */
const pinsOf = (paths: string[], deleted: string[] = []): Record<string, string | null> => Object.fromEntries([...paths.map(path => [path, blobOf(path)] as const), ...deleted.map(path => [path, null] as const)])

function planGit(on: Parameters<TestBody>[1], state: { head: string; branch: string; ahead: number; changes: string[]; pushed: boolean; staged?: string[]; removed?: string[]; blobs?: Record<string, string>; upstream?: string | null; failPush?: boolean }, calls: { argv: string[]; stdin?: string; cwd?: string }[], clean?: string): void {
  on('process.run', (_, e) => {
    calls.push({ argv: [...e.argv], ...(e.init?.stdin === undefined ? {} : { stdin: e.init.stdin }), ...(e.init?.cwd === undefined ? {} : { cwd: e.init.cwd }) })
    // A repo with nothing to commit or push (the first of a brief's line, in the second-repo test).
    if (clean !== undefined && e.init?.cwd === clean) return { value: { exitCode: 0, stdout: '# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +0 -0\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const args = e.argv.slice(1).filter((one, at, all) => one !== '-c' && all[at - 1] !== '-c')
    const line = args.join(' ')
    if (line === 'status --porcelain=v2 --branch') return ok([`# branch.oid ${state.head}`, `# branch.head ${state.branch}`, '# branch.upstream origin/main', `# branch.ab +${state.ahead} -0`, ...state.changes.map(path => `1 .M N... 100644 100644 100644 abc abc ${path}`), ''].join('\n'))
    if (line === 'rev-parse --abbrev-ref HEAD') return ok(`${state.branch}\n`)
    if (line === 'rev-parse HEAD') return ok(`${state.head}\n`)
    // Changed files are in the index and on disk; `staged` were removed by git rm (in HEAD only), `removed` were deleted on disk (still in the index).
    const [staged, removed] = [state.staged ?? [], state.removed ?? []]
    const asked = args.slice(args.indexOf('--') + 1)
    if (line.startsWith('status --porcelain=v1')) return ok([...state.changes.map(path => ` M ${path}`), ...staged.map(path => `D  ${path}`), ...removed.map(path => ` D ${path}`)].join('\n'))
    if (args[0] === 'ls-files') return ok([...state.changes, ...removed].filter(path => asked.includes(path)).map(path => `${path}\0`).join(''))
    if (args[0] === 'ls-tree') return ok([...state.changes, ...staged, ...removed].filter(path => asked.includes(path)).map(path => `${path}\0`).join(''))
    // A file deleted (git rm or on disk) cannot be hashed; one on disk hashes to blobOf(path) unless `blobs` says otherwise.
    if (args[0] === 'hash-object') {
      const path = asked[0] ?? ''
      if ([...staged, ...removed].includes(path)) return { value: { exitCode: 128, stdout: '', stderr: `fatal: could not open '${path}' for reading: No such file or directory`, isStdoutTruncated: false, isStderrTruncated: false } }

      return ok(`${state.blobs?.[path] ?? blobOf(path)}\n`)
    }
    if (args[0] === 'add') {
      const missing = asked.find(path => ![...state.changes, ...removed].includes(path))
      if (missing !== undefined) return { value: { exitCode: 128, stdout: '', stderr: `fatal: pathspec '${missing}' did not match any files`, isStdoutTruncated: false, isStderrTruncated: false } }

      return ok('')
    }
    if (args[0] === 'commit') {
      state.head = 'c0ffee1234567890c0ffee1234567890c0ffee12'
      state.changes = []
      state.staged = []
      state.removed = []
      state.ahead += 1

      return ok('')
    }
    if (line === 'remote get-url origin') return ok('https://github.com/newlife70723/claude-code-hand-off.git\n')
    if (line.startsWith('rev-parse --verify --quiet')) return ok('abc\n')
    if (args[0] === 'log') return ok(`${state.head.slice(0, 7)} Reports-given count\n`)
    if (args[0] === 'config') return ok('newlife70723\n')
    if (args[0] === 'push') {
      if (state.failPush === true) return { value: { exitCode: 1, stdout: '', stderr: '! [rejected] (fetch first)', isStdoutTruncated: false, isStderrTruncated: false } }
      state.pushed = true
      state.ahead = 0

      return ok('')
    }
    // The branch's upstream: origin/main unless the test sets another (null: none).
    if (line.startsWith('rev-parse --abbrev-ref --symbolic-full-name ')) {
      if (state.upstream === null) return { value: { exitCode: 128, stdout: '', stderr: `fatal: no upstream configured for branch '${state.branch}'`, isStdoutTruncated: false, isStderrTruncated: false } }

      return ok(`${state.upstream ?? 'origin/main'}\n`)
    }
    if (args[0] === 'branch' && args[1]?.startsWith('--set-upstream-to=')) {
      state.upstream = args[1].slice('--set-upstream-to='.length)

      return ok('')
    }

    return { value: { exitCode: 1, stdout: '', stderr: `unexpected git ${line}`, isStdoutTruncated: false, isStderrTruncated: false } }
  })
}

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
    expect((await shown.findAll({ type: 'Text', text: /✗ commit$/ })).length).toBe(1)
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
    expect((await shown.findAll({ type: 'Text', text: /✓ commit$/ })).length).toBe(1)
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
    expect((await shown.findAll({ type: 'Text', text: /✓ pushed$/ })).length).toBe(1)
    await shown.unmount()
  }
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
  expect(toasts.at(-1)).toBe('hand-off-repos: not committed: the plan names E:\\other\\repo, which is not on the brief\'s Repo line (C:\\Users\\me\\claude-code-hand-off, E:\\claude-tools\\claude-code-app-look)')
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
  expect(said).toContain('"head" is not a commit sha (7 to 40 hex digits): "HEAD"')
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
    { id: 'a1', name: 'CA-graphmail', type: 'dispatch:executor', status: 'running' as const, description: 'CA-graphmail' },
    { id: 'a2', name: 'IUW-2011-secrets', type: 'dispatch:executor', status: 'completed' as const, description: 'IUW' },
    { id: 'a3', name: 'hand-off-repos', type: 'dispatch:executor', status: 'running' as const, description: 'hand-off' },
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
  const shown = await pane.findAll({ type: 'Text', text: /ctx \d+%/ })
  expect(shown.map(one => one.text)).toEqual(['  ctx 45%'])
  await pane.unmount()
})

test('an executor that reports keeps its last fill in ctx.json; the card shows it dim, then live again when it answers, and after a restart', async ($, on) => {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
  ])
  const agents = [{ id: 'a1', name: 'CA-graphmail', type: 'dispatch:executor', status: 'running' as 'running' | 'idle' | 'completed', description: 'CA-graphmail' }]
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
    const shown = (await pane.findAll({ type: 'Text', text: /ctx \d+%/ })).map(one => ({ text: one.text, color: one.props.color }))
    await pane.unmount()

    return shown
  }

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await step()
  // Live: grey.
  expect(await ctxShown()).toEqual([{ text: '  ctx 45%', color: '#8b93a5' }])
  // It reports (NEEDS_INPUT) and waits: the fill is kept beside its progress.md, and shown dim.
  await $.turn.complete({ answer: 'STATUS: NEEDS_INPUT', durationMs: 1, isAborted: false, turnId: 't', agentId: 'a1', reason: 'answer' })
  agents[0]!.status = 'idle'
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\ctx.json') ?? '{}').ctx).toBe(45)
  expect(await ctxShown()).toEqual([{ text: '  ctx 45%', color: '#4a5060' }])
  // Resumed, it answers again: live once more.
  tokens = 120_000
  agents[0]!.status = 'running'
  await step()
  expect(await ctxShown()).toEqual([{ text: '  ctx 60%', color: '#8b93a5' }])
  // Its run ends: the new number is kept, the executor is done.
  await $.turn.complete({ answer: 'STATUS: DONE', durationMs: 1, isAborted: false, turnId: 't', agentId: 'a1', reason: 'answer' })
  agents[0]!.status = 'completed'
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\ctx.json') ?? '{}').ctx).toBe(60)
  expect(await ctxShown()).toEqual([{ text: '  ctx 60%', color: '#4a5060' }])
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
  const shown = await pane.findAll({ type: 'Text', text: /ctx \d+%/ })
  expect(shown.map(one => [one.text, one.props.color])).toEqual([['  ctx 37%', '#4a5060']])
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
    { id: 'a1', name: 'CA-graphmail', type: 'dispatch:executor', status: 'running' as const, description: 'CA-graphmail' },
    { id: 'a2', name: 'IUW-2011-secrets', type: 'dispatch:executor', status: 'running' as const, description: 'IUW' },
    { id: 'a3', name: 'hand-off-repos', type: 'dispatch:executor', status: 'running' as const, description: 'hand-off' },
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
  const shown = (await pane.findAll({ type: 'Text', text: /ctx \d+%/ })).map(one => one.text)
  // Sorted as the pane sorts (needs you, running, done): a1 on opus 5.5 has a million (9%); a2 shares the session's model (45%); a3's model is unknown: the session's (45%).
  expect(shown).toEqual(['   ctx 9%', '  ctx 45%', '  ctx 45%'])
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

/** The manager folder for the hand-off key: CA-graphmail names a repo and records its executor; the others have no executor. */
function handoffFiles(): Files {
  return new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\CA-graphmail\\brief.md', '# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n- Branch: main\n- Executor: adba238dda4236fd6\n'],
    ['C:\\Mgr\\tasks\\hand-off-repos\\brief.md', '# hand-off-repos\n\n- Branch: main\n- Executor: a999\n'],
    // CA-graphmail's repo is set up for hand-off (the hand-off mod's own file and key).
    ['C:\\Home\\.claude\\hand-off-places.json', JSON.stringify({ 'e:\\wt\\ca-be': 'E:\\wt\\CA-be\\hand-off' })],
  ])
}

test('hand-off found: the pane asks once; YES puts 🤝 before ✓ and ↑, pressable where the task has an executor (done tasks too), and it fills "Hand off <id>"', async ($, on) => {
  const fills: string[] = []
  const store = new Map<string, unknown>()
  const files = handoffFiles()
  engine(on, files, 'C:\\Mgr', [], store)
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' as const }] }))
  const agents = [{ id: 'b1', name: 'IUW-2011-secrets', type: 'dispatch:executor', status: 'pending' as const, description: 'IUW' }]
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
  expect(await asking.find({ type: 'Text', text: /^ 🤝 $/ })).toBeUndefined()
  await asking.press({ key: 'handoff-yes' })
  await settled()
  await asking.unmount()
  expect(store.get('handoff')).toBe('on')

  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ type: 'Text', text: ' Hand-off found ' })).toBeUndefined()
  // The order on CA-graphmail's line: 🤝, ✓, ↑, right after the chevron.
  const texts = (await pane.findAll({ type: 'Text' })).map(one => one.text ?? '')
  const from = texts.findIndex(text => text.startsWith('CA-graphmail'))
  const line = texts.slice(from, from + 8)
  expect(line.indexOf(' 🤝 ')).toBe(line.indexOf(' ▾ ') + 1)
  expect(line.indexOf(' ✓ ')).toBe(line.indexOf(' 🤝 ') + 1)
  expect(line.indexOf(' ↑ ')).toBe(line.indexOf(' ✓ ') + 1)
  // Pressable on every task with an executor: CA-graphmail (recorded in its brief), IUW-2011-secrets (a live one), hand-off-repos (done, recorded).
  const keys = (await pane.findAll({ type: 'Button' })).map(one => one.key ?? '').filter(key => key.startsWith('handoff-'))
  expect(keys).toEqual(['handoff-CA-graphmail', 'handoff-IUW-2011-secrets', 'handoff-hand-off-repos'])
  expect(texts.filter(text => text === '    ').length).toBe(0)
  // Every card's name column is the same width, the 🤝 slot taken off it (the row keeps only 🤝, ✓ and ↑: 📸 and its cell went to the open card, 5 cells back to the name).
  const names = (await pane.findAll({ type: 'Text' })).filter(one => one.props.weight === 'bold' && /^(CA-graphmail|IUW-2011-secr|hand-off-repo)/.test(one.text ?? ''))
  expect(names.map(one => (one.text ?? '').length)).toEqual([19, 19, 19])
  // In front of each name, a square in the task's edge colour (the colour its parts get in the conversation).
  const squares = (await pane.findAll({ type: 'Text' })).filter(one => one.text === '■ ').map(one => String(one.props.color))
  expect(squares).toEqual([edgeColourOf('CA-graphmail'), edgeColourOf('IUW-2011-secrets'), edgeColourOf('hand-off-repos')])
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
  expect((await noExecutor.findAll({ type: 'Text' })).filter(one => one.text === '    ').length).toBe(1)
  await noExecutor.unmount()

  // /dispatch handoff off: the key is gone, and the pane does not ask again.
  await $.command.run({ command: 'dispatch', args: 'handoff off', ...RUN })
  expect(store.get('handoff')).toBe('off')
  const off = await $.ui.mount(PANE)
  expect(await off.find({ type: 'Text', text: /^ 🤝 $/ })).toBeUndefined()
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
  expect(await after.find({ type: 'Text', text: /^ 🤝 $/ })).toBeUndefined()
  await after.unmount()
  await $.command.run({ command: 'dispatch', args: 'handoff on', ...RUN })
  const turnedOn = await $.ui.mount(PANE)
  expect(await turnedOn.find({ type: 'Text', text: /^ 🤝 $/ })).toBeDefined()
  await turnedOn.unmount()
  // The hand-off mod is removed: no key, no question, even with the answer on.
  commands.length = 0
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const gone = await $.ui.mount(PANE)
  expect(await gone.find({ type: 'Text', text: /^ 🤝 $/ })).toBeUndefined()
  expect(await gone.find({ type: 'Text', text: ' Hand-off found ' })).toBeUndefined()
  await gone.unmount()
})

test('the manager relays "Hand off <id>" and starts the next executor from the note', async ($, on) => {
  const files: Files = new Map([['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })]])
  engine(on, files, 'C:\\Mgr')

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('The person sends "Hand off <id>" (the 🤝 key')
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
  let texts = (await ca.findAll({ type: 'Text' })).map(one => one.text ?? '')
  // No ▾ / ▴ in the card's keys, and no hand-off key among them: ▶ HAND-OFF lives in the panel's HAND-OFF tab.
  expect(texts).not.toContain('▾ ')
  expect(texts).not.toContain('▴ ')
  expect(texts).not.toContain(' ≡ HAND-OFF ')
  expect(texts).not.toContain(' ▶ HAND-OFF ')
  expect(await ca.find({ type: 'Button', key: 'handoff-key-CA-graphmail' })).toBeUndefined()
  // The TASK panel comes first, above the keys.
  const keysAt = texts.findIndex(one => /^[ │]+(ARCHIVE|DELETE) *│?$/.test(one))
  expect(texts.indexOf('where    E:\\wt\\CA-be')).toBeGreaterThan(-1)
  expect(texts.indexOf('where    E:\\wt\\CA-be')).toBeLessThan(keysAt)
  // One row: ARCHIVE and DELETE (and SNAPSHOT where shown), one width.
  const topsOf = (pattern: RegExp) => texts.filter((one, at) => /^╭─+╮$/.test(one) && (pattern.test(texts[at + 1] ?? '') || pattern.test(texts[at + 2] ?? '')))
  const familyTops = topsOf(/^[ │]+(SNAPSHOT|ARCHIVE|DELETE) *│?$/)
  expect(familyTops.length).toBeGreaterThanOrEqual(2)
  expect(new Set(familyTops).size).toBe(1)
  const rowBoxes = (await ca.findAll({ type: 'Box' })).filter(one => typeof one.key === 'string' && /^card-keys-CA-graphmail-\d+$/.test(one.key))
  expect(rowBoxes.map(one => one.key)).toEqual(['card-keys-CA-graphmail-0'])
  // A tab's actions sit at its bottom-right: the keys are the TASK tab's last row, right-aligned, after its facts.
  expect(rowBoxes[0]?.props?.justifyContent).toBe('flex-end')
  expect(texts.indexOf('updated  2026-12-04')).toBeLessThan(keysAt)
  // The panel shows TASK: TASK filled, HAND-OFF plain and pressable; no settings rows, no ✎, no old box, gear or ≡ CHANGE.
  const tabsNow = async () => (await ca.findAll({ type: 'Text', text: /^ (TASK|HAND-OFF) $/ })).map(one => `${one.text ?? ''}${one.props?.backgroundColor === undefined ? '' : 'filled'}`)
  expect(await tabsNow()).toEqual([' TASK filled', ' HAND-OFF '])
  expect(await ca.find({ type: 'Button', key: 'panel-tab-handoff-CA-graphmail' })).toBeDefined()
  expect(await ca.find({ type: 'Button', key: 'panel-tab-task-CA-graphmail' })).toBeUndefined()
  for (const hidden of ['set up', 'settings not set up yet', ' ⚙ ', ' ≡ CHANGE ']) expect(texts).not.toContain(hidden)
  expect(texts.some(one => one.startsWith('notes'))).toBe(false)
  expect(await ca.find({ type: 'Button', key: 'handoff-setup-CA-graphmail' })).toBeUndefined()
  expect((await ca.findAll({ type: 'Box' })).some(one => one.key === 'handoff-panel-CA-graphmail' || one.key === 'handoff-box-CA-graphmail')).toBe(false)
  // One system: no fill, labels left-aligned one cell in.
  const keyLabels = (await ca.findAll({ type: 'Text', text: /^ *(SNAPSHOT|ARCHIVE|DELETE) *$/ })).map(one => ({ text: one.text ?? '', backgroundColor: one.props?.backgroundColor as string | undefined }))
  expect(keyLabels.length).toBeGreaterThanOrEqual(1)
  expect(keyLabels.map(one => one.backgroundColor)).toEqual(keyLabels.map(() => undefined))
  // A direct action has a plain label, no ≡ in front, centred in its key (README, Design): its margins differ by one cell at most.
  for (const label of keyLabels) {
    expect(label.text).toMatch(/^ +(SNAPSHOT|ARCHIVE|DELETE) +$/)
    const left = label.text.length - label.text.trimStart().length
    const right = label.text.length - label.text.trimEnd().length
    expect(Math.abs(left - right)).toBeLessThanOrEqual(1)
  }
  // The HAND-OFF tab: it is filled, TASK plain; a row each with ✎, then its key ▶ HAND-OFF at the bottom-right corner; the TASK rows gone.
  await ca.press({ key: 'panel-tab-handoff-CA-graphmail' })
  await settled()
  await ca.unmount()
  ca = await $.ui.mount(PANE)
  texts = (await ca.findAll({ type: 'Text' })).map(one => one.text ?? '')
  expect(await tabsNow()).toEqual([' TASK ', ' HAND-OFF filled'])
  const playAt = texts.indexOf(' ▶ HAND-OFF ')
  expect(playAt).toBeGreaterThan(-1)
  expect(playAt).toBeGreaterThan(texts.indexOf('auto     off'))
  expect(texts.indexOf('auto     off')).toBeGreaterThan(-1)
  const playRow = (await ca.findAll({ type: 'Box' })).find(one => one.key === 'handoff-play-CA-graphmail-0')
  expect(playRow?.props?.justifyContent).toBe('flex-end')
  const play = await ca.find({ type: 'Text', text: ' ▶ HAND-OFF ' })
  expect(play?.props?.backgroundColor).toBeUndefined()
  expect(play?.props?.color).toBe((await ca.find({ type: 'Text', text: ' HAND-OFF ' }))?.props?.backgroundColor)
  for (const row of ['notes    E:\\wt\\CA-be\\hand-off', 'steps    last 10 steps', 'commits  5 commits', 'auto     off']) expect(texts).toContain(row)
  expect(texts).not.toContain('where    E:\\wt\\CA-be')
  // The TASK tab's actions are not on the HAND-OFF tab.
  expect(texts.some(one => /^[ │]+(SNAPSHOT|ARCHIVE|DELETE) *│?$/.test(one))).toBe(false)
  expect(texts.filter(one => one === ' ✎ ').length).toBe(4 + 1)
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
  texts = (await ca.findAll({ type: 'Text' })).map(one => one.text ?? '')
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
      { id: 'a1', name: 'CA-graphmail', type: 'dispatch:executor', status: 'running' as const, description: 'CA' },
      // An executor of a task with no repo, and an agent of another kind named as the task: neither is ever told.
      { id: 'a2', name: 'hand-off-repos', type: 'dispatch:executor', status: 'running' as const, description: 'no repo' },
      { id: 'a3', name: 'CA-graphmail', type: 'general-purpose', status: 'running' as const, description: 'other' },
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
    { id: 'u1', type: 'dispatch:executor', status: 'running' as 'running' | 'idle', description: 'IUW' },
    { id: 'adba238dda4236fd6', type: 'dispatch:executor', status: 'running' as 'running' | 'idle', description: 'CA' },
    { id: 'u9', type: 'dispatch:executor', status: 'running' as 'running' | 'idle', description: 'unknown' },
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
    const shown = (await pane.findAll({ type: 'Text', text: /ctx \d+%/ })).map(one => one.text)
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
  expect(await ctxShown()).toEqual(['  ctx 45%', '  ctx 45%'])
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
  on('agent.list', () => ({ value: [{ id: 'b1', name: 'IUW-2011-secrets', type: 'dispatch:executor', status: 'running' as const, description: 'IUW' }] }))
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
  expect(after?.light).toBe('#e5534b')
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

/** A session that submits prompts and runs tools: what reached the bottom of each, kept. */
function refEngine(on: Parameters<TestBody>[1], root: string, store: Map<string, unknown>, files: Files) {
  const prompts: { text: string; context: readonly string[] }[] = []
  const calls: Record<string, unknown>[] = []
  engine(on, files, root, [], store)
  on('agent.list', () => ({ value: [{ id: 'b1', name: 'IUW-2011-secrets', type: 'dispatch:executor', status: 'running' as const, description: 'IUW' }] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('state.set', () => ({ value: { isSet: true as const, version: 1 } }))
  on('prompt.submit', (_, e) => {
    prompts.push({ text: e.text, context: e.context ?? [] })

    return { text: e.text, context: e.context ?? [] }
  })
  on('tool.call', (_, e) => {
    calls.push(e as unknown as Record<string, unknown>)

    // An Agent call answers with the new agent's id, as the Agent tool does.
    return { result: e.tool === 'Agent' ? { status: 'async_launched', agentId: 'c7new' } : {} }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))

  return { prompts, calls }
}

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

const CA_SESSION = '1a2b3c4d-1111-2222-3333-444455556666'

/**
 * The engine for session mode: `claude` on the host stands in by a list of
 * sessions (`claude agents --json`), `--bg` starting or waking one, `stop`
 * ending one; sends, prompts, registered tools and commands are kept.
 */
function sessionEngine(on: Parameters<TestBody>[1], root: string, files: Files, options: { store?: Map<string, unknown>; isTrusted?: boolean; sessionId?: string; listed?: Record<string, unknown>[]; picked?: string; env?: Record<string, string>; git?: { branch: string; head: string }; drops?: string[]; toasts?: string[]; fill?: () => number; lostStarts?: () => boolean } = {}) {
  const store = options.store ?? new Map<string, unknown>()
  if (!store.has('executor-mode')) store.set('executor-mode', 'session')
  engine(on, files, root, [], store, [], options.toasts ?? [], [], [], options.env)
  const listed: Record<string, unknown>[] = options.listed ?? []
  const runs: { argv: readonly string[]; cwd?: string }[] = []
  const sends: { to: string; text: string }[] = []
  const prompts: { text: string; context: readonly string[] }[] = []
  const tools: string[] = []
  const commands: string[] = []
  const answer = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => {
    runs.push({ argv: e.argv, cwd: e.init?.cwd })
    const [command, ...args] = e.argv
    // git, where the test gives a repo state: the branch and HEAD it is on.
    if (command === 'git' && options.git !== undefined && args[0] === 'rev-parse') return answer(`${args.includes('--abbrev-ref') ? options.git.branch : options.git.head}\n`)
    // A task folder moved to the trash (🗑): its files move to the new path.
    const script = e.argv.join(' ')
    const move = /Move-Item -LiteralPath '([^']+)' -Destination '([^']+)'/.exec(script)
    if (command === 'powershell.exe' && move !== null) {
      const [from, to] = [move[1] ?? '', move[2] ?? '']
      for (const [path, text] of [...files.entries()]) {
        if (!path.toLowerCase().startsWith(`${from.toLowerCase()}\\`)) continue
        files.delete(path)
        files.set(`${to}${path.slice(from.length)}`, text)
      }

      return answer('')
    }
    // The folder window answers the folder picked; any other PowerShell (the trust window) just runs.
    if (command !== 'claude') return command === 'powershell.exe' ? answer(e.argv.join(' ').includes('FolderBrowserDialog') ? `${options.picked ?? ''}\r\n` : '') : answer('', 1)
    if (args[0] === 'agents') return answer(JSON.stringify(listed))
    if (args[0] === 'stop') {
      for (const one of listed) if (one.id === args[1]) delete one.pid

      return answer(`stopped ${args[1] ?? ''}`)
    }
    // A start claude answers but whose session never shows up in the list.
    if (args.includes('--bg') && options.lostStarts?.() === true) return answer('backgrounded · 99990000 (idle — send a prompt to start)')
    if (args.includes('--bg') && options.isTrusted === false) return answer('Workspace not trusted. Run `claude` in E:\\wt\\CA-be once and accept the trust prompt, then retry.')
    if (args.includes('--resume')) {
      const one = listed.find(each => each.sessionId === args[args.indexOf('--resume') + 1] || each.resume === args[args.indexOf('--resume') + 1])
      if (one !== undefined) one.pid = 7

      return answer(`note: woke session ${String(one?.id ?? '')} with its saved options.\nbackgrounded · ${String(one?.id ?? '')} · ${String(one?.name ?? '')} (idle — send a prompt to start)`)
    }
    if (args.includes('--bg')) {
      const name = args[args.indexOf('--name') + 1] ?? ''
      listed.push({ id: '1a2b3c4d', name, sessionId: CA_SESSION, pid: 9, status: 'idle', state: 'blocked', cwd: e.init?.cwd })

      return answer(`backgrounded · 1a2b3c4d · ${name} (idle — send a prompt to start)`)
    }

    return answer('', 1)
  })
  on('session.send', (_, e) => {
    sends.push({ to: e.to, text: e.text })

    return { isDelivered: true as const }
  })
  on('tool.register', (_, e) => {
    tools.push(e.name)

    return { value: { tool: `mcp__dispatch__${e.name}` } }
  })
  on('prompt.submit', (_, e) => {
    // A hook beneath that drops the next reports (the hand-off setup holding the keys), one per entry.
    const drop = e.text.startsWith('[dispatch] Report from') || e.text.endsWith('— report held (✉)') ? options.drops?.shift() : undefined
    if (drop !== undefined) return { drop }
    prompts.push({ text: e.text, context: e.context ?? [] })

    return { text: e.text, context: e.context ?? [] }
  })
  on('command.run', { command: 'clear' }, () => {
    commands.push('clear')

    return { text: '' }
  })
  on('session.id', () => ({ value: options.sessionId ?? 'f0000000-0000-0000-0000-000000000000' }))
  on('session.usage', () => {
    const percent = options.fill?.() ?? 30

    return { value: { startedAt: 0, context: { window: 1_000_000, tokens: percent * 10_000, percent }, rateLimits: [] } }
  })
  on('state.set', () => ({ value: { isSet: true as const, version: 1 } }))
  on('turn.complete', (_, e) => ({ text: e.answer }))

  return { store, listed, runs, sends, prompts, tools, commands }
}

/** The manager folder for session mode: CA-graphmail's brief names its repo. */
function sessionFiles(brief = '# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n- Branch: main\n- Allowed: no\n'): Files {
  return new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\CA-graphmail\\brief.md', brief],
    ['C:\\Mgr\\tasks\\CA-graphmail\\progress.md', PROGRESS],
  ])
}

test('session mode (the default): the manager starts and messages executors through the dispatch tools; their rules and permissions are written for them', async ($, on) => {
  const files = sessionFiles()
  const { tools } = sessionEngine(on, 'C:\\Mgr', files, { store: new Map() })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  expect(tools).toEqual(['start_executor', 'send_executor', 'stop_executor', 'open_trust_window', 'snapshot_task', 'request_secretary', 'propose_capability'])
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
  // In a repo the preset is written only where git ignores the file (here git answers nothing: not written).
  expect(started).toContain('Started dispatch-CA-graphmail (session 1a2b3c4d-1111-2222-3333-444455556666, in E:\\wt\\CA-be; permissions: code not written (E:\\wt\\CA-be\\.claude\\settings.local.json is not ignored by git in that repo))')
  expect(started).toContain('"[#6] "')
  const bg = runs.find(run => run.argv.includes('--bg'))
  expect(bg?.cwd).toBe('E:\\wt\\CA-be')
  expect(bg?.argv).toEqual([
    'claude',
    '--bg',
    '--name',
    'dispatch-CA-graphmail',
    '--permission-mode',
    'auto',
    '--settings',
    'C:\\Mgr\\.dispatch\\executor-settings.json',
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
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\.dispatch-start.json') ?? '{}')).toMatchObject({ mode: 'auto', model: 'opus', pluginDir: '' })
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
  expect((await pane.findAll({ type: 'Text', text: /^session / })).map(one => one.text)).toEqual(['session  1a2b3c4d · waiting in its session'])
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
  // The mod's own folder, wherever this copy is (the worktree or the installed copy), written the Windows way.
  expect(bg[at + 1]).toMatch(/^[A-Za-z]:\\./)
  expect(bg[at + 1]).not.toContain('/')
  expect(files.get('C:\\Home\\.claude\\dispatch.json')).toBe(dispatchJson)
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

test('the panel top to bottom: the FOLDER panel (always shown, no ≡ FOLDER key), the counters, the status strip, then + NEW TASK and ≡ RESTORE, then the cards; one key width, labels left-aligned one cell in, no fill; no ≡ TASKS; whole keys wrap when narrower', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\manager-task' }))
  sessionEngine(on, 'C:\\Mgr', files)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const look = async (columns: number): Promise<{ rows: number; labels: { text: string; backgroundColor?: string }[]; order: string[] }> => {
    const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columns } })
    for (const key of ['new-task', 'restore']) expect((await pane.findAll({ type: 'Button', key })).length).toBe(1)
    expect(await pane.findAll({ type: 'Button', key: 'setup' })).toHaveLength(0)
    expect(await pane.findAll({ type: 'Button', key: 'tasks-root' })).toHaveLength(0)
    let rows = 0
    while ((await pane.findAll({ type: 'Box', key: `top-keys-${rows}` })).length > 0) rows++
    const labels = (await pane.findAll({ type: 'Text', text: /^ *(\+ NEW TASK|≡ RESTORE) *$/ })).map(one => ({ text: one.text ?? '', backgroundColor: one.props?.backgroundColor as string | undefined }))
    // The texts in the order drawn, each named by what it is.
    const kinds: [RegExp, string][] = [[/^ FOLDER $/, 'folder'], [/^tasks {4}E:\\manager-task$/, 'root'], [/^need you$/, 'counters'], [/^▀{9,}$/, 'strip'], [/\+ NEW TASK/, 'new'], [/≡ RESTORE/, 'restore'], [/^CA-gra/, 'card']]
    const order = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).flatMap(one => kinds.filter(([pattern]) => pattern.test(one.text ?? '')).map(([, kind]) => kind))
    await pane.unmount()

    return { rows, labels, order: order.filter((kind, at) => order.indexOf(kind) === at) }
  }
  // The pane asks for 53 dock columns and a transparent background, so the dock under its frame shows the terminal's.
  expect([lastOpen?.columns, lastOpen?.backgroundColor]).toEqual([53, 'transparent'])
  const narrow = await look(44)
  expect(narrow.order).toEqual(['folder', 'root', 'counters', 'strip', 'new', 'restore', 'card'])
  // NEW TASK and RESTORE, 12 cells each (the longer label, a cell each side) and their frames, with the gap: one row at 44.
  expect(narrow.rows).toBe(1)
  expect(narrow.labels.map(one => one.text)).toEqual([' + NEW TASK ', ' ≡ RESTORE  '])
  expect(narrow.labels.map(one => one.backgroundColor)).toEqual([undefined, undefined])
  // Narrower, whole keys go to the next row: inside the pane's gap (4 cells) both fit 33 columns (14 + 1 + 14 = 29), one a row at 32.
  expect((await look(33)).rows).toBe(1)
  expect((await look(32)).rows).toBe(2)
})

test('the FOLDER panel is always shown: the manager folder and the task root, each with ✎ (tasks ✎ chooses the root); SNAPSHOT sits in the open card', async ($, on) => {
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

test('permission presets: code (default) lets the executor edit its repos, read-only only its task folder; the NEVER list is denied in both; the person\'s own rules and keys in settings.local.json are kept; written again on a wake', async ($, on) => {
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', taskRoot: 'E:\\Tasks' }))
  files.delete('C:\\Mgr\\tasks\\CA-graphmail\\brief.md')
  files.set('E:\\Tasks\\CA-graphmail\\brief.md', '# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n- Branch: main\n')
  files.set('E:\\Tasks\\CA-graphmail\\progress.md', PROGRESS)
  const localPath = 'E:\\Tasks\\CA-graphmail\\.claude\\settings.local.json'
  files.set(localPath, JSON.stringify({ model: 'opus', permissions: { allow: ['Bash(my-tool:*)'], deny: ['Bash(shutdown:*)'] } }))
  const listed: Record<string, unknown>[] = []
  sessionEngine(on, 'C:\\Mgr', files, { listed })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: `mcp__dispatch__${tool}`, ...input } as never)).result ?? '')
  const local = (): { model?: string; permissions: { allow: string[]; deny: string[] } } => JSON.parse(files.get(localPath) ?? '{}')

  // code (no Permissions line): edits in the task folder and the repo, tests and builds; the NEVER list denied.
  expect(await call('start_executor', { task: 'CA-graphmail', message: '[#5] go' })).toContain('permissions: code')
  let settings = local()
  expect(settings.model).toBe('opus')
  expect(settings.permissions.allow).toEqual(expect.arrayContaining(['Bash(my-tool:*)', 'Edit(//e/Tasks/CA-graphmail/**)', 'Edit(//e/wt/CA-be/**)', 'Write(//e/wt/CA-be/**)', 'Bash(npm test:*)', 'Bash(git -C * log:*)']))
  expect(settings.permissions.deny).toEqual(expect.arrayContaining(['Bash(shutdown:*)', 'Bash(git push:*)', 'Bash(git commit:*)', 'Bash(rm:*)', 'Bash(az:*)', 'Bash(curl:*)', 'Bash(npm install:*)', 'mcp__claude_ai_Atlassian_Rovo__editJiraIssue', 'mcp__claude_ai_Gmail__send_message']))
  expect(settings.permissions.allow).not.toContain('Bash(npm install:*)')
  expect(JSON.parse(files.get('E:\\Tasks\\CA-graphmail\\.dispatch-permissions.json') ?? '{}').preset).toBe('code')

  // read-only, on a wake: the repo's edits leave allow and are denied; the person's rules stay, nothing doubled.
  files.set('E:\\Tasks\\CA-graphmail\\brief.md', `${files.get('E:\\Tasks\\CA-graphmail\\brief.md') ?? ''}- Permissions: read-only\n`)
  for (const one of listed) delete one.pid
  listed.length = 0
  await call('send_executor', { task: 'CA-graphmail', message: '[#6] look only' })
  settings = local()
  expect(settings.permissions.allow).not.toContain('Edit(//e/wt/CA-be/**)')
  expect(settings.permissions.allow).not.toContain('Bash(npm test:*)')
  expect(settings.permissions.deny).toEqual(expect.arrayContaining(['Edit(//e/wt/CA-be/**)', 'Write(//e/wt/CA-be/**)', 'Bash(git push:*)']))
  expect(settings.permissions.allow).toEqual(expect.arrayContaining(['Bash(my-tool:*)', 'Edit(//e/Tasks/CA-graphmail/**)']))
  expect(settings.permissions.deny.filter(rule => rule === 'Bash(git push:*)')).toHaveLength(1)
  expect(settings.permissions.deny).toContain('Bash(shutdown:*)')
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
  let pane = await $.ui.mount(PANE)
  expect((await pane.find({ type: 'Text', text: 'tasks    not chosen yet' }))?.props?.color).toBe('#e0af4f')
  await pane.press({ key: 'new-task' })
  await settled()
  expect(JSON.parse(files.get('C:\\Home\\.claude\\dispatch.json') ?? '{}').taskRoot).toBe('E:\\manager-task')
  expect(fills).toEqual(['New task: '])
  await pane.unmount()
  pane = await $.ui.mount(PANE)
  expect(await pane.find({ type: 'Text', text: 'tasks    E:\\manager-task' })).toBeDefined()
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
  const { prompts } = sessionEngine(on, 'C:\\Mgr', files, { store, listed: [{ id: '1a2b3c4d', name: 'dispatch-CA-graphmail', sessionId: CA_SESSION, pid: 9, status: 'busy' }] })
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\ctx.json', '{"ctx":41}')
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  const reports = () => prompts.filter(one => one.text.startsWith('[dispatch] Report from'))
  const notices = () => prompts.filter(one => one.text.endsWith('— report held (✉)')).map(one => one.text)
  // Held: one line, not the report.
  expect(notices()).toEqual(['[dispatch] CA-graphmail #5 NEEDS_INPUT — report held (✉)'])
  expect(reports()).toEqual([])
  // Read again: nothing new, nothing given twice.
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  expect(notices()).toHaveLength(1)
  // The next report, and a restart: only the new one.
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl', `${files.get('C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl') ?? ''}${row('STATUS: DONE #7\nSummary: done.')}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  expect(noticesOf(prompts)).toEqual(['STATUS: NEEDS_INPUT #5', 'STATUS: DONE #7'])
  expect(reports()).toEqual([])
  expect(store.get('delivered-reports')).toEqual({ 'ca-graphmail': 2 })
  expect(store.get('held-reports')).toEqual({ 'ca-graphmail': [0, 1] })
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\reports-given.json') ?? '{}')).toEqual({ count: 2, held: [0, 1] })
  const refs = (files.get('C:\\Mgr\\refs.md') ?? '').split('\n').filter(line => line.includes('from CA-graphmail'))
  expect(refs.map(line => line.replace(/ · \d{4}-\d\d-\d\d \d\d:\d\d · /, ' · '))).toEqual(['- #5 · from CA-graphmail · report NEEDS_INPUT', '- #7 · from CA-graphmail · report DONE'])
  // The card: the session works, so its fill shows live.
  await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
  const pane = await $.ui.mount(PANE)
  expect((await pane.findAll({ type: 'Text', text: /ctx 41%/ })).length).toBeGreaterThan(0)
  expect((await pane.findAll({ type: 'Text', text: /^session / })).map(one => one.text)).toEqual([])
  // ✉ 2 in amber on the row; pressed, the two reports whole, oldest first, and nothing held any more.
  expect((await pane.findAll({ type: 'Text', text: ' ✉ 2 ' })).map(one => one.props.color)).toEqual(['#e0af4f'])
  await pane.press({ key: 'mail-CA-graphmail' })
  await settled()
  expect(reports().map(one => one.text)).toEqual([
    '[dispatch] Report from CA-graphmail (its executor session):\n\nSTATUS: NEEDS_INPUT #5\nQuestions: 1. Friday?',
    '[dispatch] Report from CA-graphmail (its executor session):\n\nSTATUS: DONE #7\nSummary: done.',
  ])
  await pane.unmount()
  const after = await $.ui.mount(PANE)
  expect(await after.findAll({ type: 'Text', text: / ✉ / })).toEqual([])
  await after.unmount()
  // The count is kept beside reports.jsonl too; nothing held.
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\reports-given.json') ?? '{}')).toEqual({ count: 2 })
  expect(store.get('held-reports')).toEqual({})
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
  const row = (n: number): string => JSON.stringify({ at: '2026-12-08T06:57:30Z', session: CA_SESSION, answer: `STATUS: NEEDS_INPUT #${n}\nSummary: ${n}.` })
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

    // #481 is written while a hook drops prompts: not given, not counted.
    files.set(reportsPath, `${row(480)}\n${row(481)}\n`)
    await look()
    expect(given()).toEqual([])
    expect(drops).toEqual([])
    expect(JSON.parse(files.get(givenPath) ?? '{}')).toEqual({ count: 1 })
    expect(store.get('delivered-reports')).toEqual({ 'ca-graphmail': 1 })
    // The card says it in place of the fill; open, it says why and that it is tried again.
    await $.command.run({ command: 'dispatch', args: 'show CA-graphmail', ...RUN })
    const pane = await $.ui.mount(PANE)
    expect((await pane.findAll({ type: 'Text', text: /1 unsent/ })).length).toBeGreaterThan(0)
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
  const { prompts } = sessionEngine(on, 'C:\\Mgr', files, { store })
  const given = (): string[] => noticesOf(prompts)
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

test('held reports lock the card: only ✉ works (its slot kept blank on every row, so the row never shifts; ✓ ↑ 🤝 and the open card\'s keys dim, send_executor and start_executor refuse); the newest 3 are held; a HANDED_OFF report comes whole while nothing is held, held behind others; the secretary is never held', async ($, on) => {
  const files = sessionFiles()
  const reportsPath = 'C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl'
  const row = (answer: string): string => `${JSON.stringify({ at: '2026-12-11T01:00:00Z', session: CA_SESSION, answer })}\n`
  // A commit plan waits: the ✓ key is live while nothing is held.
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\commit-plan.json', JSON.stringify({ repo: 'E:\\wt\\CA-be', branch: 'main', head: 'abcdef1', files: ['a'], message: 'm', author: 'a <a@b>' }))
  // Hand-off on (its mod is there): 🤝 on the row while unlocked.
  const store = new Map<string, unknown>([['handoff', 'on']])
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Compact by hand-off', source: 'plugin' as const }] }))
  const { prompts, sends } = sessionEngine(on, 'C:\\Mgr', files, { store, listed: [{ id: '1a2b3c4d', name: 'dispatch-CA-graphmail', sessionId: CA_SESSION, pid: 9, status: 'idle' }] })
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
    const name = (await pane.findAll({ type: 'Text' })).map(one => one.text).find(text => /^CA-graphmail *$/.test(text)) ?? ''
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
    const count = (await pane.findAll({ type: 'Text', text: '     ' })).filter(one => one.props.color === '#4a5060').length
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
  expect(noticesOf(prompts)).toEqual(['STATUS: DONE #21', 'STATUS: DONE #22', 'STATUS: DONE #23', 'STATUS: DONE #24', 'STATUS: DONE #25', 'STATUS: HANDED_OFF #26'])
  expect(reports()).toHaveLength(1)
  expect(JSON.parse(files.get('C:\\Mgr\\tasks\\CA-graphmail\\reports-given.json') ?? '{}')).toEqual({ count: 7, held: [4, 5, 6] })

  // Locked: only ✉ (with its count) and the chevron and name; ✓, SNAPSHOT, DELETE, HAND-OFF dim.
  keys = await keysOf()
  expect(keys.filter(key => !/^(name|task|panel-tab|progress-tab|handoff-setup)-/.test(key))).toEqual(['mail-CA-graphmail'])
  // 🤝's slot blank while locked (an emoji cannot be drawn dim), its width kept.
  {
    const pane = await $.ui.mount(PANE)
    expect(await pane.findAll({ type: 'Text', text: ' 🤝 ' })).toEqual([])
    await pane.unmount()
  }
  {
    const pane = await $.ui.mount(PANE)
    expect((await pane.findAll({ type: 'Text', text: ' ✉ 3 ' })).length).toBe(1)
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
  expect(rules).toContain('say at most one line to the person')
  expect(rules).toContain('reports held for <id>: press ✉ first')
})

test('state and settings per module (B2): the shell and the Secretary keep their own state, not in the Manager\'s here; every store key the mod reads or writes is declared once (a manifest\'s state, or the shell\'s); dispatch.json "settings" per module, read with type-checked defaults and kept when the mod writes the file', async ($, on) => {
  // Not in here: the shell's tab and switches, the Secretary's request and last try.
  for (const name of ['tab', 'isTabRead', 'moduleSettings', 'secretaryRequest', 'secretaryTriedAt']) expect(name in here).toBe(false)
  expect(Object.keys(shell).sort()).toEqual(['isTabRead', 'settings', 'switches', 'tab'])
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
  const withSettings: ModuleManifest[] = [{ id: 'secretary', icon: 'S', label: 'Secretary', title: 'secretary', order: 1, isDefaultOn: true, settings: { trashRoot: 'E:\\_trash\\secretary', keepDays: 30, kinds: ['jira'] } }]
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
  // The shipped modules, in tab order: the Manager and the Secretary on by default, Jira off; the Secretary needs the Manager; a Jira feature needs it too.
  const shipped = allModules().map(one => ({ id: one.id, order: one.order, isDefaultOn: one.isDefaultOn, requires: one.requires ?? [] }))
  expect(shipped).toEqual([
    { id: 'manager', order: 0, isDefaultOn: true, requires: [] },
    { id: 'secretary', order: 1, isDefaultOn: true, requires: ['manager'] },
    { id: 'jira', order: 2, isDefaultOn: false, requires: [] },
  ])
  expect(allModules().find(one => one.id === 'jira')?.features?.map(one => [one.id, one.requires])).toEqual([['tickets', []], ['task-from-ticket', ['manager']]])
  // The switch: defaults; a module named takes the setting; the Manager off blocks the Secretary, with why.
  const ids = (settings: Record<string, boolean>) => moduleStatesOf(settings).on.map(one => one.id)
  expect(ids({})).toEqual(['manager', 'secretary'])
  expect(ids({ jira: true })).toEqual(['manager', 'secretary', 'jira'])
  expect(ids({ secretary: false })).toEqual(['manager'])
  expect(ids({ manager: false, jira: true })).toEqual(['jira'])
  expect(moduleStatesOf({ manager: false, jira: true }).blocked.map(one => one.reason)).toEqual(['Secretary needs Manager, which is off'])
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
    const keys = (await pane.findAll({ type: 'Button' })).map(one => one.key ?? '')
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
  expect(keys.filter(key => key.startsWith('tab-'))).toEqual(['tab-manager'])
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
  expect((await keysOf()).filter(key => key.startsWith('tab-'))).toEqual(['tab-manager', 'tab-secretary'])
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('# Dispatch: this session is the manager')
  // A setting written by the mod (the task root) keeps the modules the person set.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { jira: true } }))
  await $.command.run({ command: 'dispatch', args: 'taskroot E:\\tasks', ...RUN })
  await settled()
  expect(JSON.parse(files.get('C:\\Home\\.claude\\dispatch.json') ?? '{}').modules).toEqual({ jira: true })
})

test('tools per module: each module declares its tools in its manifest; only the modules on register theirs (in tab order); a module switched off later keeps its tools until a restart, and their calls are refused', async ($, on) => {
  // The manifests: the Manager's five, the Secretary's two, Jira none.
  const namesOf = (id: string): string[] => (allModules().find(one => one.id === id)?.tools ?? []).map(one => one.name)
  expect(namesOf('manager')).toEqual(['start_executor', 'send_executor', 'stop_executor', 'open_trust_window', 'snapshot_task'])
  expect(namesOf('secretary')).toEqual(['request_secretary', 'propose_capability'])
  expect(namesOf('jira')).toEqual([])

  // The Secretary off at start: only the Manager's tools are registered.
  const files = sessionFiles()
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { secretary: false } }))
  const { tools } = sessionEngine(on, 'C:\\Mgr', files, { store: new Map() })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  expect(tools).toEqual(['start_executor', 'send_executor', 'stop_executor', 'open_trust_window', 'snapshot_task'])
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
  // On (the default): its section, in its old place, between "Commit, push" and "A message for a task".
  const at = headings().indexOf('## The secretary')
  expect(at).toBeGreaterThan(0)
  expect(headings().slice(at - 1, at + 2)).toEqual(['## Commit, push', '## The secretary', '## A message for a task'])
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
})

/** The manager's one-line notices for held reports, each as "STATUS: <STATUS> #<n>", in order. */
function noticesOf(prompts: { text: string }[]): string[] {
  return prompts.flatMap(one => {
    const notice = /^\[dispatch\] \S+ #(\d+) (\w+) — report held \(✉\)$/.exec(one.text)

    return notice === null ? [] : [`STATUS: ${notice[2] ?? ''} #${notice[1] ?? ''}`]
  })
}

/**
 * The marks dispatch writes to $.state, in order; this stands in for the
 * engine's state store, and `held.value` is what a read of it gives (the last
 * write; set it undefined to empty the store, as a /clear's new session does).
 */
function stateWrites(on: Parameters<TestBody>[1], held: { value?: TaskMarks } = {}): TaskMarks[] {
  const writes: TaskMarks[] = []
  on('state.set', (_, e) => {
    if (e.plugin === 'dispatch' && e.key === 'marks') {
      writes.push(e.value as TaskMarks)
      held.value = e.value as TaskMarks
    }

    return { value: { isSet: true as const, version: writes.length } }
  })
  on('state.get', (_, e) => {
    const isMarks = (e as { plugin?: string; key?: string }).plugin === 'dispatch' && (e as { key?: string }).key === 'marks'

    return { value: { value: isMarks ? held.value : undefined, version: isMarks && held.value !== undefined ? writes.length : 0 } } as never
  })

  return writes
}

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
  const taskShown = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
  for (const part of [' TASK ', ' HAND-OFF ', 'session  caef30cc · stopped', ' NOW ', ' NEXT ']) expect(taskShown).toContain(part)
  await pane.press({ key: 'panel-tab-handoff-test-dispatch' })
  await settled()
  await pane.unmount()
  pane = await $.ui.mount(PANE)
  const shown = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
  for (const part of [' ▶ HAND-OFF ', ' HAND-OFF ', 'notes    …\\test-dispatch\\hand-off', 'steps    last 10 steps', 'commits  5 commits', 'auto     off', ' NOW ', ' NEXT ']) expect(shown).toContain(part)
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
  expect(await pane.findAll({ type: 'Text', text: '│  DELETE  │' })).toHaveLength(1)
  await pane.unmount()
  await $.command.run({ command: 'dispatch', args: 'show hand-off-repos', ...RUN })
  await settled()
  pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Button', key: 'delete-hand-off-repos' })).toHaveLength(1)
  // A live DELETE: its label red (a destructive action), left-aligned one cell in.
  const deleteLabel = await pane.find({ type: 'Text', text: '  DELETE  ' })
  expect(deleteLabel?.props?.color).toBe('#e5534b')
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
  expect(await pane.findAll({ type: 'Text', text: '│ ARCHIVE  │' })).toHaveLength(1)
  expect(await pane.findAll({ type: 'Button', key: 'snapshot-CA-graphmail' })).toHaveLength(1)
  expect(await pane.findAll({ type: 'Button', key: 'delete-CA-graphmail' })).toHaveLength(1)
  // The keys sit right under the card's header: before its folder line and the rest.
  const order = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
  expect(order.indexOf(' SNAPSHOT ')).toBeGreaterThan(-1)
  expect(order.indexOf('where    E:\\wt\\CA-be')).toBeGreaterThan(-1)
  expect(order.indexOf('where    E:\\wt\\CA-be')).toBeLessThan(order.indexOf(' SNAPSHOT '))
  // SNAPSHOT, ARCHIVE and DELETE share one row at the pane's default width (3 × 14 + 2 gaps = 44 of the card's 45): one row box, its three keys in order.
  const keyRows = (await pane.findAll({ type: 'Box' })).filter(one => typeof one.key === 'string' && /^card-keys-CA-graphmail-\d+$/.test(one.key))
  expect(keyRows.map(one => one.key)).toEqual(['card-keys-CA-graphmail-0'])
  expect([' SNAPSHOT ', '│ ARCHIVE  │', '  DELETE  '].map(text => order.indexOf(text))).toEqual([...[' SNAPSHOT ', '│ ARCHIVE  │', '  DELETE  '].map(text => order.indexOf(text))].sort((a, b) => a - b))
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
  expect(archive).toContain('| Id | Closed | Jira | Branch | Outcome | Folder |')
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
  expect(shown).toContain('📝 NOTES (2) ▼')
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
  expect(shown.some(one => /^CA-gra.*📝$/.test(one))).toBe(true)
  expect(shown.some(one => /^hand-off.*📝$/.test(one))).toBe(false)
  // The notes sit right under the FOLDER panel, above the task part (counters, strip, NEW TASK and RESTORE, cards), in a dim rounded box of their own.
  const notesAt = shown.findIndex(one => one.startsWith('📝 NOTES'))
  expect(notesAt).toBeGreaterThan(shown.indexOf(' FOLDER '))
  expect(notesAt).toBeLessThan(shown.indexOf('need you'))
  expect(notesAt).toBeLessThan(shown.findIndex(one => one.includes('NEW TASK')))
  const box = await $.ui.mount(PANE)
  expect((await box.find({ type: 'Box', key: 'notes' }))?.props).toMatchObject({ borderStyle: 'round', borderColor: '#4a5060' })
  // ＋ on the header puts "/dispatch note " in the prompt for the person to finish.
  await box.press({ key: 'notes-add' })
  await settled()
  await box.unmount()
  expect(fills.at(-1)).toBe('/dispatch note ')

  // ▼: the unpinned note too, cut to one row; pressed, whole.
  await press('notes-toggle')
  const pane = await $.ui.mount(PANE)
  expect((await pane.find({ type: 'Text', text: '📝 NOTES (2) ▲' }))).toBeDefined()
  expect(await pane.find({ type: 'Text', text: `12-08 · ${long}` })).toBeUndefined()
  expect((await pane.find({ type: 'Text', text: /^12-08 · the rotation runbook.*…$/ }))).toBeDefined()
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
  expect(shown).toContain('📝 NOTES (1) ▲')
  expect(shown.some(one => /^CA-gra.*📝$/.test(one))).toBe(false)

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
  expect(shown).toContain('📝 NOTES (3) ▼')
  expect(shown.some(one => /^hand-off.*📝$/.test(one))).toBe(true)

  // The manager's rules say where notes are and what 記一下 means.
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('C:\\Mgr\\notes.md')
  expect(rules).toContain('記一下')
  expect(rules).toContain('C:\\Mgr\\notes-deleted.md')
})

test('tabs: an icon per module at the top, 8 × 8 pixels in half blocks, one colour each, nothing drawn outside the shape (a compass for manager, a blue tile with empty chevrons for jira, a clipboard for secretary; no frame) with its English label under it, the chosen one bright, the rest dimmed, kept in the store; jira shows tickets.json one row each, cut by cells, or how it gets filled, or why it cannot be read; /dispatch tab', async ($, on) => {
  const files = sessionFiles()
  // Jira is off by default: switched on in the settings, as in the person's own.
  files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { jira: true } }))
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
    await pane.press({ key })
    await settled()
    await pane.unmount()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // The tab row first: per module an icon of 8 cells × 4 rows (no frame) with its English label under it, in tab order, each one key; the manager's bright, the others dimmed.
  const iconOf = async (id: string): Promise<{ rows: string[]; lit: string[]; off: string[]; marks: string[]; label: string; isBold: boolean }> => {
    const pane = await $.ui.mount(PANE)
    const key = (await pane.findAll({ type: 'Button', key: `tab-${id}` })) as unknown as { children: unknown[] }[]
    await pane.unmount()
    expect(key).toHaveLength(1)
    // The key holds one Text: per row its padding, a Text per run of cells of one colour, a newline; then the label's Text.
    type Part = { props?: Record<string, unknown>; children?: unknown[] }
    const parts = ((key[0]?.children[0] as Part | undefined)?.children ?? []) as (Part | string)[]
    const label = parts.at(-1) as Part
    const rows = ['']
    const [lit, off, marks] = [new Set<string>(), new Set<string>(), new Set<string>()]
    for (const one of parts.slice(0, -1)) {
      if (one === '\n') rows.push('')
      else if (typeof one === 'string') rows[rows.length - 1] += one
      else {
        const dot = String(one.children?.[0] ?? '')
        const colour = String(one.props?.color ?? '')
        rows[rows.length - 1] += dot
        if (colour !== '') (colour === '#3b4050' ? off : lit).add(colour)
        // A cell in two colours (a half block's background).
        if (typeof one.props?.backgroundColor === 'string') marks.add(`${colour} on ${one.props.backgroundColor}`)
      }
    }
    rows.pop()

    return { rows, lit: [...lit], off: [...off], marks: [...marks], label: String(label.children?.[0] ?? ''), isBold: label.props?.weight === 'bold' }
  }
  let manager = await iconOf('manager')
  let jira = await iconOf('jira')
  const secretary = await iconOf('secretary')
  // Each icon: 8 × 8 pixels in half blocks, 8 cells × 4 rows, drawn by hand in one colour; nothing drawn outside the shape (no grey).
  expect(manager.rows.map(row => row.trimEnd())).toEqual([' \u2584\u2580\u2580\u2580\u2580\u2584', '\u2588 \u2584\u2588\u2588\u2584 \u2588', '\u2588  \u2588\u2588  \u2588', ' \u2580\u2584\u2584\u2584\u2584\u2580'])
  expect(jira.rows.map(row => row.trimEnd())).toEqual(['\u2584\u2588\u2588\u2588\u2580\u2580\u2580\u2584', '\u2588\u2588\u2580\u2580\u2580\u2588 \u2588', '\u2588\u2580\u2580\u2588 \u2588\u2588\u2588', '\u2580\u2588\u2584\u2588\u2588\u2588\u2588\u2580'])
  expect(secretary.rows.map(row => row.trimEnd())).toEqual([' \u2584\u2584\u2588\u2588\u2588\u2584\u2584', ' \u2588 \u2584\u2584\u2584 \u2588', ' \u2588 \u2584\u2584\u2584 \u2588', ' \u2588\u2584\u2584\u2584\u2584\u2584\u2588'])
  // The clipboard is as wide as its label (9): the same margin left and right on every row (it sat one cell left before).
  for (const row of secretary.rows) expect(row.length - row.trimEnd().length).toBe(row.length - row.trimStart().length)
  for (const one of [manager, jira, secretary]) {
    expect(one.off).toEqual([])
    expect(one.marks).toEqual([])
  }
  expect(secretary.rows.map(row => row.length)).toEqual([9, 9, 9, 9])
  expect([manager.label, jira.label, secretary.label]).toEqual(['Manager ', '  Jira  ', 'Secretary'])
  // Tab order: Manager, Secretary, Jira, three cells apart.
  {
    const pane = await $.ui.mount(PANE)
    const keys = ((await pane.findAll({ type: 'Button' })) as unknown as { key?: string }[]).map(one => String(one.key ?? '')).filter(key => key.startsWith('tab-'))
    const row = (await pane.findAll({ type: 'Box', key: 'tab-row' })) as unknown as { children: { props?: Record<string, unknown> }[] }[]
    await pane.unmount()
    expect(keys).toEqual(['tab-manager', 'tab-secretary', 'tab-jira'])
    expect(row[0]?.children[0]?.props?.columnGap).toBe(3)
  }
  // The chosen tab: its shape in its own colour, its label bold; the others' shapes dimmed, not bold.
  expect(manager.lit).toEqual(['#e0af68'])
  expect(manager.isBold).toBe(true)
  expect(manager.marks).toEqual([])
  expect(jira.lit).toHaveLength(1)
  expect(jira.lit).not.toContain('#2f6fe4')
  expect(jira.isBold).toBe(false)
  let shown = await texts()
  expect(await $.ui.mount(PANE).then(async one => { const frames = await one.findAll({ type: 'Box', key: 'tab-box-manager' }); await one.unmount(); return frames })).toEqual([])
  expect(shown.findIndex(one => one === ' FOLDER ')).toBeGreaterThan(-1)
  expect(shown.findIndex(one => one === 'Secretary')).toBeLessThan(shown.findIndex(one => one === ' FOLDER '))
  expect(shown.some(one => one.startsWith('── manager ─'))).toBe(true)
  expect(shown).toContain('need you')

  // 🎫: the jira view replaces everything under the tab row; no file yet, the line says how it gets filled.
  await press('tab-jira')
  expect(store.get('pane-tab')).toBe('jira')
  // Now jira's icon is bright (its blue), the manager's dimmed.
  manager = await iconOf('manager')
  jira = await iconOf('jira')
  expect(jira.lit).toEqual(['#2f6fe4'])
  expect(jira.isBold).toBe(true)
  expect(manager.lit).not.toContain('#e0af68')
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
  expect(shown).toContain('Secretary')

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

test('secretary: request_secretary checks the capability and the commands; off, it waits for the tab; on, the mod asks the person with the exact commands, and on Approve starts the secretary in dontAsk with the capability allowed and sends the request; its report ends the request', async ($, on) => {
  const files = sessionFiles()
  const listed: Record<string, unknown>[] = []
  const { runs, sends, prompts } = sessionEngine(on, 'C:\\Mgr', files, { listed })
  const asked: string[] = []
  let answer = 'Approve'
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: answer } } } as never
  })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const call = async (input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: 'mcp__dispatch__request_secretary', ...input } as never)).result ?? '')
  const dir = 'C:\\Mgr\\secretary'
  const requests = (): { id: string; status: string; how?: string }[] => (files.get(`${dir}\\requests.jsonl`) ?? '').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))

  // An unknown capability, or a command that does not fit it: refused before anything is asked.
  expect(await call({ task: 'CA-graphmail', ref: '#5', what: 'x', commands: ['az storage blob upload -f a'], capability: 'nope' })).toContain('No capability "nope"')
  expect(await call({ task: 'CA-graphmail', ref: '#5', what: 'x', commands: ['az group delete -n x'], capability: 'az-upload' })).toContain('do not fit Azure upload')
  expect(asked).toEqual([])

  // A tool command fits by its full name (either connector) or its short name, alone or with JSON arguments; another tool does not.
  const edit = (command: string): Promise<string> => call({ task: 'T', ref: '#1', what: 'Edit the issue', commands: [command], capability: 'jira-edit' })
  expect(await edit('mcp__claude_ai_Atlassian_Rovo__editJiraIssue {"issueIdOrKey":"ABC-1","fields":{"description":"file:C:\\\\tmp\\\\body.json"}}')).toContain('Waiting for the person')
  expect(await edit('mcp__claude_ai_Atlassian_Rovo_2__transitionJiraIssue({"issueIdOrKey":"ABC-1"})')).toContain('Waiting for the person')
  expect(await edit('mcp__claude_ai_Atlassian_Rovo__editJiraIssue')).toContain('Waiting for the person')
  expect(await edit('editJiraIssue {"issueIdOrKey":"ABC-1"}')).toContain('Waiting for the person')
  expect(await edit('mcp__claude_ai_Atlassian_Rovo__getJiraIssue {"issueIdOrKey":"ABC-1"}')).toContain('do not fit Jira edit')
  expect(await edit('mcp__claude_ai_Atlassian_Rovo__editJiraIssueAndMore {}')).toContain('do not fit Jira edit')
  expect(await edit('mcp__other__editJiraIssue {}')).toContain('do not fit Jira edit')
  expect(asked).toEqual([])

  // Off: it waits for the person in the secretary tab.
  const waiting = await call({ task: 'CA-graphmail', ref: '#5', what: 'Upload the build', commands: ['az storage blob upload -f dist\\app.zip -c builds'], capability: 'az-upload' })
  expect(waiting).toContain('Waiting for the person in the secretary tab: Needs: Azure upload')
  expect(requests().at(-1)?.status).toBe('waiting')
  expect(asked).toEqual([])

  // On (switched on in toggles.json): the mod's question names the exact commands; Approve starts the secretary and sends the request.
  files.set(`${dir}\\toggles.json`, JSON.stringify({ on: { 'az-upload': new Date().toISOString() }, once: [] }))
  const sent = await call({ task: 'CA-graphmail', ref: '#6', what: 'Upload the build', commands: ['az storage blob upload -f dist\\app.zip -c builds'], capability: 'az-upload' })
  expect(asked[0]).toContain('Secretary request from CA-graphmail #6 (Azure upload):')
  expect(asked[0]).toContain('  az storage blob upload -f dist\\app.zip -c builds')
  expect(sent).toContain('Sent to the secretary')
  const bg = runs.find(run => run.argv.includes('--bg'))
  expect(bg?.cwd).toBe(dir)
  expect(bg?.argv).toEqual(expect.arrayContaining(['--name', 'dispatch-secretary', '--permission-mode', 'dontAsk', '--append-system-prompt-file', `${dir}\\rules.md`]))
  const settings = JSON.parse(files.get(`${dir}\\.claude\\settings.local.json`) ?? '{}') as { permissions: { allow: string[]; deny: string[] } }
  expect(settings.permissions.allow).toEqual(expect.arrayContaining(['Bash(az storage blob upload:*)', 'Write(//c/Mgr/secretary/**)']))
  expect(settings.permissions.deny).toEqual(expect.arrayContaining(['Bash(git push:*)', 'mcp__claude_ai_Gmail__send_message', 'Write(//c/Mgr/secretary/toggles.json)']))
  // "az:*" (off) is not denied, as it would block the upload; in dontAsk mode it is refused anyway.
  expect(settings.permissions.deny).not.toContain('Bash(az:*)')
  // Sent to the session by its id (session.json), not by a name it may no longer carry.
  expect(sends.at(-1)?.to).toBe(CA_SESSION)
  const id = requests().at(-1)?.id ?? ''
  expect(sends.at(-1)?.text).toContain(`[secretary] request ${id} (from CA-graphmail #6, capability az-upload`)
  expect(requests().at(-1)).toMatchObject({ status: 'approved', how: 'question' })

  // Not now: refused, nothing sent.
  answer = 'Not now'
  const before = sends.length
  expect(await call({ task: 'CA-graphmail', ref: '#7', what: 'Again', commands: ['az storage blob upload -f b'], capability: 'az-upload' })).toContain('refused by the person')
  expect(sends.length).toBe(before)

  // The secretary's report reaches the manager and closes its request.
  files.set(`${dir}\\reports.jsonl`, `${JSON.stringify({ at: 'x', session: 's', answer: `STATUS: DONE request ${id}\nUploaded.` })}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  expect(prompts.some(one => one.text.startsWith('[dispatch] Report from secretary'))).toBe(true)
  expect(requests().filter(one => one.id === id).at(-1)?.status).toBe('done')
  const log = files.get(`${dir}\\log.jsonl`) ?? ''
  for (const event of ['"approved"', '"sent"', '"refused"', '"reported"']) expect(log).toContain(event)
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('## The secretary')
})

test('secretary tab: a waiting request shows Allow once / Keep on / Refuse (high: no Keep on); toggles switch low and mid capabilities (high has none), a mid one is off after 2 h; proposals Approve / Refuse; trash batches listed', async ($, on) => {
  const files = sessionFiles()
  const dir = 'C:\\Mgr\\secretary'
  const listed: Record<string, unknown>[] = []
  const { sends } = sessionEngine(on, 'C:\\Mgr', files, { listed })
  const ago = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString()
  const upload = { id: 'rup1', at: ago(0), task: 'CA-graphmail', ref: '#8', what: 'Upload the build', commands: ['az storage blob upload -f a.zip -c builds'], capability: 'az-upload', status: 'waiting' }
  const mail = { id: 'rmail1', at: ago(0), task: 'IUW-2011', ref: '#9', what: 'Mail the release note', commands: ['send to team'], capability: 'mail-send', status: 'waiting' }
  files.set(`${dir}\\requests.jsonl`, `${JSON.stringify(upload)}\n${JSON.stringify(mail)}\n`)
  // jira-comment (mid) was switched on 3 h ago: past 2 h, it is off; az-read (low) stays on.
  files.set(`${dir}\\toggles.json`, JSON.stringify({ on: { 'jira-comment': ago(3), 'az-read': ago(30) }, once: [] }))
  const proposal = { id: 'p1', at: ago(0), by: 'manager', name: 'Jenkins read', rules: ['Bash(jenkins-cli get-job:*)'], risk: 'low', why: 'read job state', status: 'waiting' }
  files.set(`${dir}\\proposals.jsonl`, `${JSON.stringify(proposal)}\n`)
  files.set('E:\\_trash\\secretary\\2026-12-09\\rdel1 #12\\manifest.json', JSON.stringify({ items: [{ path: 'a' }, { path: 'b' }] }))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  expect(((await $.command.run({ command: 'dispatch', args: 'tab secretary', ...RUN })) as { text?: string }).text).toBe('Tab: secretary')
  await settled()
  const view = async (): Promise<{ texts: string[]; keys: string[] }> => {
    const pane = await $.ui.mount(PANE)
    const texts = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
    const keys = ((await pane.findAll({ type: 'Button' })) as unknown as { key?: string; props?: { key?: string } }[]).map(one => String(one.key ?? one.props?.key ?? ''))
    await pane.unmount()

    return { texts, keys }
  }
  const press = async (key: string): Promise<void> => {
    const pane = await $.ui.mount(PANE)
    await pane.press({ key })
    await pane.unmount()
    await settled()
  }
  const toggles = (): { on: Record<string, string>; once: { capability: string }[] } => JSON.parse(files.get(`${dir}\\toggles.json`) ?? '{}')
  const lastOf = (id: string): Record<string, unknown> | undefined =>
    (files.get(`${dir}\\requests.jsonl`) ?? '').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>).filter(one => one.id === id).at(-1)

  let { texts, keys } = await view()
  // The needs blocks: the mid request has all three keys, the high one no Keep on.
  expect(texts.some(one => one.startsWith('Needs: Azure upload  ← CA-graphmail #8'))).toBe(true)
  expect(texts.some(one => one.startsWith('Needs: Mail send  ← IUW-2011 #9'))).toBe(true)
  expect(keys).toEqual(expect.arrayContaining(['once-rup1', 'on-rup1', 'refuse-rup1', 'once-rmail1', 'refuse-rmail1']))
  expect(keys).not.toContain('on-rmail1')
  // Toggles: low and mid ones have a key, high ones none; the mid one past 2 h is off, the low one on.
  expect(keys).toEqual(expect.arrayContaining(['toggle-jira-read', 'toggle-jira-comment', 'toggle-az-read', 'toggle-az-upload']))
  expect(keys.filter(key => ['toggle-mail-send', 'toggle-az-any', 'toggle-delete-e'].includes(key))).toEqual([])
  expect(keys).toEqual(expect.arrayContaining(['approve-p1', 'deny-p1']))
  expect(texts.some(one => one.startsWith('Proposal: Jenkins read (low, by manager)'))).toBe(true)
  expect(texts).toContain('2026-12-09 rdel1 #12 · 2 items')
  // Never started: the tab says when it starts.
  expect(texts).toContain('Secretary: not started yet; it starts with the first request you approve.')

  // A low capability switched on at once (no secretary running: applies when it starts).
  await press('toggle-jira-read')
  expect(Object.keys(toggles().on)).toContain('jira-read')
  // Keep on, on the mid request: on, with its time left shown; the request approved and sent to a started secretary.
  await press('on-rup1')
  expect(Object.keys(toggles().on)).toContain('az-upload')
  expect(lastOf('rup1')).toMatchObject({ status: 'approved', how: 'on' })
  // Sent to the session by its id (session.json), not by a name it may no longer carry.
  expect(sends.at(-1)?.to).toBe(CA_SESSION)
  expect(sends.at(-1)?.text).toContain('[secretary] request rup1 (from CA-graphmail #8, capability az-upload')
  ;({ texts, keys } = await view())
  expect(texts.some(one => /^Azure upload \((119|120) min left\)/.test(one))).toBe(true)
  // Started by that request: idle; at work: working; its session gone: stopped, woken by the next request.
  expect(texts).toContain('Secretary: idle, waiting for a request.')
  const secretarySession = listed.find(one => one.name === 'dispatch-secretary') ?? {}
  secretarySession.status = 'busy'
  // A look (/dispatch: the tick's refresh, awaited) reads the session again.
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect((await view()).texts).toContain('Secretary: working on a request.')
  // Its session id under its state, as the cards show theirs.
  expect((await view()).texts).toContain('session 1a2b3c4d · claude attach 1a2b3c4d')
  delete secretarySession.pid
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect((await view()).texts).toContain('Secretary: stopped; the next request you approve wakes it.')
  secretarySession.pid = 9
  secretarySession.status = 'idle'
  // Refuse on the high request: refused, nothing sent, nothing switched on.
  const sent = sends.length
  await press('refuse-rmail1')
  expect(lastOf('rmail1')).toMatchObject({ status: 'refused' })
  expect(sends.length).toBe(sent)
  expect(Object.keys(toggles().on)).not.toContain('mail-send')
  // Approve on the proposal: it joins the catalog (off), with a key of its own.
  await press('approve-p1')
  expect(JSON.parse(files.get(`${dir}\\capabilities.json`) ?? '{}').added).toEqual([expect.objectContaining({ id: 'x-p1', name: 'Jenkins read', risk: 'low' })])
  ;({ texts, keys } = await view())
  expect(keys).toContain('toggle-x-p1')
  expect(keys).not.toContain('approve-p1')
  expect(keys.filter(key => key.endsWith('rup1') || key.endsWith('rmail1'))).toEqual([])
  const log = files.get(`${dir}\\log.jsonl`) ?? ''
  for (const event of ['"switched on"', '"approved"', '"refused"', '"proposal approved"']) expect(log).toContain(event)
})

test('the secretary icon: a badge with the count of what waits for the person (requests and capability proposals) on its top-right corner (9+ past nine); while it works, a lit snake on its outline, bright even when the tab is not chosen; idle, none', async ($, on) => {
  const files = sessionFiles()
  const dir = 'C:\\Mgr\\secretary'
  const listed: Record<string, unknown>[] = []
  sessionEngine(on, 'C:\\Mgr', files, { listed })
  const waiting = (n: number): string => Array.from({ length: n }, (_, at) => JSON.stringify({ id: `rw${at}`, at: new Date().toISOString(), task: 'T', ref: `#${at}`, what: 'x', commands: ['az storage blob upload -f a'], capability: 'az-upload', status: 'waiting' })).join('\n')
  type Part = { props?: Record<string, unknown>; children?: unknown[] }
  const iconParts = async (): Promise<{ rows: string[]; badge: Part[]; colours: string[]; label: string }> => {
    const pane = await $.ui.mount(PANE)
    const key = (await pane.findAll({ type: 'Button', key: 'tab-secretary' })) as unknown as { children: unknown[]; props?: Record<string, unknown> }[]
    await pane.unmount()
    const parts = ((key[0]?.children[0] as Part | undefined)?.children ?? []) as (Part | string)[]
    const rows = ['']
    const colours = new Set<string>()
    const badge: Part[] = []
    for (const one of parts.slice(0, -1)) {
      if (one === '\n') rows.push('')
      else if (typeof one === 'string') rows[rows.length - 1] += one
      else {
        rows[rows.length - 1] += String(one.children?.[0] ?? '')
        for (const colour of [one.props?.color, one.props?.backgroundColor]) if (typeof colour === 'string') colours.add(colour)
        if (one.props?.weight === 'bold') badge.push(one)
      }
    }
    rows.pop()

    return { rows, badge, colours: [...colours], label: String(key[0]?.props?.label ?? '') }
  }
  const look = async (): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // None waiting: no badge; the icon's top row as drawn.
  let icon = await iconParts()
  expect(icon.badge).toEqual([])
  expect(icon.rows[0]).toBe(' \u2584\u2584\u2588\u2588\u2588\u2584\u2584 ')
  const idleRows = icon.rows
  // One waiting: "1" in amber, bold, in the top-right cell (the icon keeps its width); the key's label says it.
  files.set(`${dir}\\requests.jsonl`, `${waiting(1)}\n`)
  await look()
  icon = await iconParts()
  expect(icon.rows[0]).toBe(' \u2584\u2584\u2588\u2588\u2588\u2584\u2584' + '1')
  expect(icon.rows.map(row => row.length)).toEqual([9, 9, 9, 9])
  expect(icon.badge.map(one => [one.children?.[0], one.props?.color])).toEqual([['1', '#e0af4f']])
  expect(icon.label).toBe('Show the secretary tab (1 waiting)')
  // Twelve: "9+", taking the icon's last cell too.
  files.set(`${dir}\\requests.jsonl`, `${waiting(12)}\n`)
  await look()
  icon = await iconParts()
  expect(icon.rows[0]).toBe(' \u2584\u2584\u2588\u2588\u2588\u2584' + '9+')
  // Not shown in the snake's colour while it is not working.
  expect(icon.colours).not.toContain('#c8f7dc')
  // A capability proposal waiting for Approve / Refuse counts too: alone "1", with a request "2"; a decided one does not.
  const proposal = (status: string): string => JSON.stringify({ id: 'p1', at: new Date().toISOString(), by: 'manager', name: 'Jenkins read', rules: ['Bash(jenkins-cli get-job:*)'], risk: 'low', why: 'read job state', status })
  files.set(`${dir}\\requests.jsonl`, '')
  files.set(`${dir}\\proposals.jsonl`, `${proposal('waiting')}\n`)
  await look()
  icon = await iconParts()
  expect(icon.badge.map(one => [one.children?.[0], one.props?.color])).toEqual([['1', '#e0af4f']])
  expect(icon.label).toBe('Show the secretary tab (1 waiting)')
  files.set(`${dir}\\requests.jsonl`, `${waiting(1)}\n`)
  await look()
  expect((await iconParts()).badge.map(one => one.children?.[0])).toEqual(['2'])
  files.set(`${dir}\\requests.jsonl`, '')
  files.set(`${dir}\\proposals.jsonl`, `${proposal('approved')}\n`)
  await look()
  expect((await iconParts()).badge).toEqual([])

  // At work (its listing busy): the snake's pale mint shows on the dimmed clipboard (the manager tab is chosen).
  files.set(`${dir}\\requests.jsonl`, '')
  files.set(`${dir}\\session.json`, JSON.stringify({ sessionId: 's1' }))
  listed.push({ id: 'sec1', name: 'dispatch-secretary', sessionId: 's1', pid: 5, status: 'busy', state: 'working', cwd: dir })
  await look()
  icon = await iconParts()
  expect(icon.colours).toContain('#c8f7dc')
  // Its shape stays the clipboard's: the lit pixels are outline pixels.
  const cellsOf = (rows: string[]): string[] => rows.map(row => row.replace(/[^ ]/g, '#'))
  expect(cellsOf(icon.rows)).toEqual(cellsOf(idleRows))
  // Idle again: no snake.
  ;(listed[0] as Record<string, unknown>).status = 'idle'
  await look()
  expect((await iconParts()).colours).not.toContain('#c8f7dc')
})

test('secretary requests are never lost or sent twice: two allowed 2 s apart before it ever ran are both sent, one at a time; one allowed in the tab while its question is open is not approved or sent again; one approved while it will not start (not trusted) is kept and sent once it runs', async ($, on) => {
  const files = sessionFiles()
  const dir = 'C:\\Mgr\\secretary'
  const toasts: string[] = []
  const options = { listed: [] as Record<string, unknown>[], isTrusted: true, toasts }
  const { sends, runs, listed } = sessionEngine(on, 'C:\\Mgr', files, options)
  let answer = 'Approve'
  // Set by a step: what the tab does while the question is open (the person pressed Allow once there first).
  let whileAsked: (() => void) | undefined
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    whileAsked?.()

    return { result: { answers: { [question]: answer } } } as never
  })
  const requestsPath = `${dir}\\requests.jsonl`
  const lines = (): Record<string, unknown>[] => (files.get(requestsPath) ?? '').trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>)
  const lastOf = (id: string): Record<string, unknown> | undefined => lines().filter(one => one.id === id).at(-1)
  const ago = (seconds: number): string => new Date(Date.now() - seconds * 1000).toISOString()
  const report = async (id: string): Promise<void> => {
    files.set(`${dir}\\reports.jsonl`, `${files.get(`${dir}\\reports.jsonl`) ?? ''}${JSON.stringify({ at: new Date().toISOString(), session: 's', answer: `STATUS: DONE request ${id}\nDone.` })}\n`)
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }
  const call = async (input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: 'mcp__dispatch__request_secretary', ...input } as never)).result ?? '')
  const edit = { id: 'redit1', at: ago(60), task: 'IUW-2011', ref: '#963', what: 'Edit the description', commands: ['mcp__claude_ai_Atlassian_Rovo__editJiraIssue {"issueIdOrKey":"IUW-2011"}'], capability: 'jira-edit', status: 'waiting' }
  const comment = { id: 'rcomment1', at: ago(58), task: 'IUW-2011', ref: '#963', what: 'Add the release comment', commands: ['mcp__claude_ai_Atlassian_Rovo__addCommentToJiraIssue {"issueIdOrKey":"IUW-2011"}'], capability: 'jira-comment', status: 'waiting' }
  files.set(requestsPath, `${JSON.stringify(edit)}\n${JSON.stringify(comment)}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'tab secretary', ...RUN })
  await settled()

  // As rmxfv479e and rmxfv498h: Allow once on both, the second pressed before the first is through, the secretary never started.
  const pane = await $.ui.mount(PANE)
  await Promise.all([pane.press({ key: 'once-redit1' }), pane.press({ key: 'once-rcomment1' })])
  await pane.unmount()
  for (let turn = 0; turn < 40 && sends.length === 0; turn++) await settled()
  await settled()
  // One start, nothing stopped, and the first one sent; the second waits for its report.
  const starts = (): number => runs.filter(run => run.argv.includes('--bg') && !run.argv.includes('--resume')).length
  expect(starts()).toBe(1)
  expect(runs.filter(run => run.argv[1] === 'stop')).toHaveLength(0)
  expect(sends).toHaveLength(1)
  expect(sends[0]?.text).toContain('[secretary] request redit1 ')
  expect(lastOf('redit1')).toMatchObject({ status: 'approved', how: 'once', sentAt: expect.any(String) })
  expect(lastOf('rcomment1')).toMatchObject({ status: 'approved', how: 'once' })
  expect(lastOf('rcomment1')?.sentAt).toBeUndefined()
  expect(toasts).toContain('Approved; it is sent to the secretary after request redit1, which it works on now (one at a time).')
  // Its report: the second goes now, with the comment grant in the settings.
  await report('redit1')
  expect(lastOf('redit1')?.status).toBe('done')
  expect(sends).toHaveLength(2)
  expect(sends[1]?.text).toContain('[secretary] request rcomment1 ')
  expect(lastOf('rcomment1')?.sentAt).toEqual(expect.any(String))
  const settings = JSON.parse(files.get(`${dir}\\.claude\\settings.local.json`) ?? '{}') as { permissions: { allow: string[] } }
  expect(settings.permissions.allow).toContain('mcp__claude_ai_Atlassian_Rovo__addCommentToJiraIssue')
  await report('rcomment1')
  expect(sends).toHaveLength(2)

  // As rmxfvm2pk: jira-edit on, so the mod asks; while the question is open the person allows it in the tab (sent there).
  files.set(`${dir}\\toggles.json`, JSON.stringify({ on: { 'jira-edit': new Date().toISOString() }, once: [] }))
  whileAsked = () => {
    const asked = lines().at(-1) ?? {}
    files.set(requestsPath, `${files.get(requestsPath) ?? ''}${JSON.stringify({ ...asked, status: 'approved', approvedAt: new Date().toISOString(), how: 'once', sentAt: new Date().toISOString() })}\n`)
  }
  const again = await call({ task: 'IUW-2011', ref: '#975', what: 'Re-send the edit', commands: edit.commands, capability: 'jira-edit' })
  const id = String(lines().at(-1)?.id ?? '')
  expect(again).toMatch(new RegExp(`^Request ${id} is approved already \\(approved at .+, by Allow once\\); nothing done again\\.$`))
  expect(lines().filter(one => one.id === id && one.status === 'approved')).toHaveLength(1)
  expect(sends).toHaveLength(2)
  // "Not now" in a question the tab answered first refuses nothing either.
  answer = 'Not now'
  expect(await call({ task: 'IUW-2011', ref: '#976', what: 'Once more', commands: edit.commands, capability: 'jira-edit' })).toContain('is approved already')
  const onceMore = String(lines().at(-1)?.id ?? '')
  expect(lines().some(one => one.status === 'refused')).toBe(false)
  await report(id)
  await report(onceMore)
  whileAsked = undefined
  answer = 'Approve'

  // Not trusted: the secretary stopped and will not start; the approved request is kept, the answer says how to trust it.
  for (const one of listed) delete one.pid
  options.isTrusted = false
  // A new look reads the session list again (it is shared for up to 2 s).
  await $.command.run({ command: 'dispatch', args: 'tab secretary', ...RUN })
  await settled()
  const sentBefore = sends.length
  const kept = await call({ task: 'IUW-2011', ref: '#977', what: 'Edit after trust', commands: edit.commands, capability: 'jira-edit' })
  const keptId = String(lines().at(-1)?.id ?? '')
  expect(kept).toContain('Approved, but the secretary is not started: Claude does not trust C:\\Mgr\\secretary yet')
  expect(kept).toContain('call mcp__dispatch__open_trust_window with task "secretary"')
  expect(kept).toContain('The request is kept and sent once the secretary runs')
  expect(lastOf(keptId)).toMatchObject({ status: 'approved' })
  expect(lastOf(keptId)?.sentAt).toBeUndefined()
  expect(sends.length).toBe(sentBefore)
  expect(files.get(`${dir}\\log.jsonl`) ?? '').toContain('"not sent"')
  // Choosing the tab never starts or sends (it stays quick), the kept request waiting or not.
  const startsBefore = runs.filter(run => run.argv.includes('--bg')).length
  await $.command.run({ command: 'dispatch', args: 'tab secretary', ...RUN })
  await settled()
  expect(runs.filter(run => run.argv.includes('--bg')).length).toBe(startsBefore)
  // The trust window asked for: the next tick tries again (still not trusted: it does not start) and keeps it.
  expect(String((await $.tool.call({ tool: 'mcp__dispatch__open_trust_window', task: 'secretary' } as never)).result ?? '')).toContain('A window opened in C:\\Mgr\\secretary')
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(sends.length).toBe(sentBefore)
  expect(lastOf(keptId)?.sentAt).toBeUndefined()
  expect(lastOf(keptId)?.status).toBe('approved')
  // Trusted now (the person accepted in that window): the next tick starts the secretary and sends the kept request (the tick tries every 2 minutes).
  options.isTrusted = true
  await $.tool.call({ tool: 'mcp__dispatch__open_trust_window', task: 'secretary' } as never)
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  for (let turn = 0; turn < 40 && sends.length === sentBefore; turn++) await settled()
  expect(sends.length).toBe(sentBefore + 1)
  expect(sends.at(-1)?.text).toContain(`[secretary] request ${keptId} `)
  expect(lastOf(keptId)?.sentAt).toEqual(expect.any(String))
  // open_trust_window for the secretary opens its own folder.
  const opened = String((await $.tool.call({ tool: 'mcp__dispatch__open_trust_window', task: 'secretary' } as never)).result ?? '')
  expect(opened).toContain('A window opened in C:\\Mgr\\secretary running Claude')
  expect(opened).toContain('the mod starts the secretary and sends the waiting request by itself')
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

test('a renamed secretary (as on 2026-12-10, listed as "secretary-jira-comment-approval") is still found, by its session id and folder; never --resume: stopped and started fresh for new settings, session.json keeps only an id with a conversation file (not e3177ebe); a failed start is one try and names the reason Claude gives', async ($, on) => {
  const files = sessionFiles()
  const dir = 'C:\\Mgr\\secretary'
  const session = 'abcd0000-0000-0000-0000-000000000001'
  const listed: Record<string, unknown>[] = [{ id: 'abcd0000', name: 'secretary-jira-comment-approval', sessionId: session, pid: 3, status: 'idle', cwd: dir }]
  files.set(`${dir}\\session.json`, JSON.stringify({ sessionId: session }))
  files.set(`${dir}\\toggles.json`, JSON.stringify({ on: { 'jira-read': new Date().toISOString() }, once: [] }))
  // Set by a step: a start claude answers but whose session never shows up in the list.
  let isLost = false
  const { runs, sends } = sessionEngine(on, 'C:\\Mgr', files, { listed, lostStarts: () => isLost })
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''

    return { result: { answers: { [question]: 'Approve' } } } as never
  })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const call = async (ref: string): Promise<string> => String((await $.tool.call({ tool: 'mcp__dispatch__request_secretary', task: 'T', ref, what: 'Read the issue', commands: ['mcp__claude_ai_Atlassian_Rovo__getJiraIssue {"issueIdOrKey":"IUW-2011"}'], capability: 'jira-read' } as never)).result ?? '')
  const starts = (): string[][] => runs.filter(run => run.argv.includes('--bg')).map(run => [...run.argv])
  const lastOf = (id: string): Record<string, unknown> | undefined => (files.get(`${dir}\\requests.jsonl`) ?? '').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>).filter(one => one.id === id).at(-1)

  // Found by session.json's id though renamed: stopped for the new settings (never a second one), a fresh one started with its full options (never --resume), and the request goes to that one by its id.
  const said = await call('#1')
  expect(said).toContain('Sent to the secretary (started fresh with the permissions now in force)')
  expect(starts()).toEqual([['claude', '--bg', '--name', 'dispatch-secretary', '--permission-mode', 'dontAsk', '--append-system-prompt-file', `${dir}\\rules.md`]])
  expect(runs.filter(run => run.argv[1] === 'stop').map(run => run.argv[2])).toEqual(['abcd0000'])
  expect(sends).toHaveLength(1)
  expect(sends[0]?.to).toBe(CA_SESSION)
  // The fresh one has no conversation file yet: session.json keeps no id for it (as e3177ebe should not have been kept).
  expect(JSON.parse(files.get(`${dir}\\session.json`) ?? '{}').sessionId).toBeUndefined()
  for (const each of listed) delete each.pid

  // session.json names a session that is gone, and the one running in the folder is another copy: that one is used (and kept in session.json), none started.
  const one = String(JSON.parse(files.get(`${dir}\\requests.jsonl`)?.trim().split('\n').at(-1) ?? '{}').id ?? '')
  files.set(`${dir}\\reports.jsonl`, `${JSON.stringify({ at: 'x', session: 's', answer: `STATUS: DONE request ${one}\nRead.` })}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  listed.push({ id: 'c0bb0000', name: 'secretary-jira-comment-approval', sessionId: 'c0bb0000-0000-0000-0000-000000000002', pid: 4, status: 'idle', cwd: dir })
  // It has a conversation file (it ran a request): session.json may keep it.
  files.set('C:\\Home\\.claude\\projects\\C--Mgr-secretary\\c0bb0000-0000-0000-0000-000000000002.jsonl', '{}\n')
  const settingsNow = files.get(`${dir}\\.claude\\settings.local.json`) ?? ''
  files.set(`${dir}\\session.json`, JSON.stringify({ sessionId: session, settings: settingsNow }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const startsBefore = starts().length
  expect(await call('#2')).toContain('Sent to the secretary (running)')
  expect(starts().length).toBe(startsBefore)
  expect(sends.at(-1)?.to).toBe('c0bb0000-0000-0000-0000-000000000002')
  expect(JSON.parse(files.get(`${dir}\\session.json`) ?? '{}').sessionId).toBe('c0bb0000-0000-0000-0000-000000000002')
  const two = String(JSON.parse(files.get(`${dir}\\requests.jsonl`)?.trim().split('\n').at(-1) ?? '{}').id ?? '')
  files.set(`${dir}\\reports.jsonl`, `${files.get(`${dir}\\reports.jsonl`) ?? ''}${JSON.stringify({ at: 'y', session: 's', answer: `STATUS: DONE request ${two}\nRead.` })}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // As on 2026-12-10: session.json names e3177ebe, an idle copy that never got a prompt (no conversation file), not running. Nothing resumes it: a fresh start.
  for (const each of listed) delete each.pid
  const e3177ebe = 'e3177ebe-1ca6-4e92-b399-50f06737424f'
  files.set(`${dir}\\session.json`, JSON.stringify({ sessionId: e3177ebe }))
  const startsAt = starts().length
  expect(await call('#e3')).toContain('Sent to the secretary (started')
  expect(starts().slice(startsAt).map(argv => argv.includes('--resume'))).toEqual([false])
  expect(JSON.parse(files.get(`${dir}\\session.json`) ?? '{}').sessionId).toBeUndefined()
  const e3 = String(JSON.parse(files.get(`${dir}\\requests.jsonl`)?.trim().split('\n').at(-1) ?? '{}').id ?? '')
  files.set(`${dir}\\reports.jsonl`, `${files.get(`${dir}\\reports.jsonl`) ?? ''}${JSON.stringify({ at: 'z', session: 's', answer: `STATUS: DONE request ${e3}\nRead.` })}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // None running, and the one started fails (its job says why, as 244a5128's did): one try, the request failed with Claude's reason, and the tick does not start again.
  for (const each of listed) delete each.pid
  files.set(`${dir}\\session.json`, JSON.stringify({}))
  files.set('C:\\Home\\.claude\\jobs\\99990000\\state.json', JSON.stringify({ state: 'failed', detail: `source session ${e3177ebe} not found` }))
  isLost = true
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const before = starts().length
  const failed = await call('#3')
  const three = String(JSON.parse(files.get(`${dir}\\requests.jsonl`)?.trim().split('\n').at(-1) ?? '{}').id ?? '')
  expect(failed).toContain('Approved, but the secretary did not come up')
  expect(failed).toContain('the request is not tried again')
  expect(failed).toContain(`not started: claude's job 99990000 failed: source session ${e3177ebe} not found`)
  expect(starts().length).toBe(before + 1)
  expect(lastOf(three)?.status).toBe('failed')
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(starts().length).toBe(before + 1)
})

test('the secretary session knows itself by its folder when renamed: its own tools are registered', async ($, on) => {
  const files = sessionFiles()
  const session = 'abcd0000-0000-0000-0000-000000000001'
  const listed: Record<string, unknown>[] = [{ id: 'abcd0000', name: 'secretary-jira-comment-approval', sessionId: session, pid: 3, status: 'busy', cwd: 'C:\\Mgr\\secretary' }]
  const { tools } = sessionEngine(on, 'C:\\Mgr\\secretary', files, { listed, sessionId: session })
  await $.session.start({ cwd: 'C:\\Mgr\\secretary', surface: 'terminal', isInteractive: true })
  await settled()
  expect(tools).toContain('secretary_delete')
})

test('secretary session: secretary_delete moves only paths under E:\\ listed in an approved delete request to E:\\_trash\\secretary\\<date>\\<request>, keeping the path, with a manifest; every tool call goes into its log', async ($, on) => {
  const files = sessionFiles()
  const session = 'abcd0000-0000-0000-0000-000000000001'
  const listed: Record<string, unknown>[] = [{ id: '5ec00001', name: 'dispatch-secretary', sessionId: session, pid: 3, status: 'busy' }]
  files.set('E:\\wt\\old-test\\a.txt', 'aaa')
  files.set('E:\\wt\\old-test\\sub\\b.txt', 'bb')
  files.set('E:\\keep\\c.txt', 'c')
  const request = { id: 'rdel1', at: 'x', task: 'IUW-2011', ref: '#12', what: 'Remove the old test folder', commands: ['E:\\wt\\old-test'], capability: 'delete-e', status: 'approved', approvedAt: '2026-12-09T10:00:00.000Z', how: 'question' }
  files.set('C:\\Mgr\\secretary\\requests.jsonl', `${JSON.stringify(request)}\n`)
  sessionEngine(on, 'C:\\Mgr\\secretary', files, { listed, sessionId: session })
  await $.session.start({ cwd: 'C:\\Mgr\\secretary', surface: 'terminal', isInteractive: true })
  await settled()
  await $.prompt.submit({ text: '[secretary] request rdel1 (from IUW-2011 #12): remove', origin: { kind: 'composer' }, wait: false } as never)
  const del = async (input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: 'mcp__dispatch__secretary_delete', ...input } as never)).result ?? '')

  // Not listed in the request, or not approved: refused, nothing moved.
  expect(await del({ request: 'rdel1', paths: ['E:\\keep\\c.txt'] })).toContain('not listed in the request: E:\\keep\\c.txt')
  expect(await del({ request: 'nope', paths: ['E:\\wt\\old-test'] })).toContain('is not approved')
  expect(files.has('E:\\keep\\c.txt')).toBe(true)

  // Listed: moved with its path kept, a manifest beside it.
  const done = await del({ request: 'rdel1', paths: ['E:\\wt\\old-test'] })
  expect(done).toMatch(/^Moved 1 item\(s\) to E:\\_trash\\secretary\\\d{4}-\d\d-\d\d\\rdel1 #12/)
  expect(files.has('E:\\wt\\old-test\\a.txt')).toBe(false)
  const moved = [...files.keys()].filter(path => /^E:\\_trash\\secretary\\\d{4}-\d\d-\d\d\\rdel1 #12\\E\\wt\\old-test\\/.test(path)).map(path => path.replace(/^.*old-test\\/, '')).sort()
  expect(moved).toEqual(['a.txt', 'sub\\b.txt'])
  const manifestPath = [...files.keys()].find(path => path.endsWith('rdel1 #12\\manifest.json')) ?? ''
  const manifest = JSON.parse(files.get(manifestPath) ?? '{}') as { request: string; ref: string; approvedAt: string; items: { path: string; kind: string }[] }
  expect(manifest).toMatchObject({ request: 'rdel1', ref: '#12', approvedAt: '2026-12-09T10:00:00.000Z' })
  expect(manifest.items).toEqual([expect.objectContaining({ path: 'E:\\wt\\old-test', kind: 'dir' })])
  // Each call logged by the mod, with the request it was for.
  const log = (files.get('C:\\Mgr\\secretary\\log.jsonl') ?? '').trim().split('\n').map(line => JSON.parse(line) as { event: string; request?: string; tool?: string })
  expect(log.filter(one => one.event === 'tool').map(one => [one.request, one.tool])).toEqual([
    ['rdel1', 'mcp__dispatch__secretary_delete'],
    ['rdel1', 'mcp__dispatch__secretary_delete'],
    ['rdel1', 'mcp__dispatch__secretary_delete'],
  ])
  expect(log.some(one => one.event === 'moved to trash')).toBe(true)
})

/** Two repos for the multi-repo tests: each its own HEAD, changes and commits ahead; `fail` makes one git step fail in one repo. */
type TwoRepo = { head: string; branch: string; changes: string[]; ahead: number; upstream?: string | null }
function twoRepoGit(
  on: Parameters<TestBody>[1],
  repos: Record<string, TwoRepo>,
  calls: { argv: string[]; cwd?: string }[],
  fail: { step?: 'commit' | 'push' | 'dry-run'; repo?: string; moveHeadOf?: string } = {},
): void {
  let made = 0
  on('process.run', (_, e) => {
    const cwd = e.init?.cwd ?? ''
    calls.push({ argv: [...e.argv], cwd })
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const no = (stderr: string) => ({ value: { exitCode: 1, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false } })
    const repo = repos[cwd]
    if (repo === undefined) return no('not a repo')
    const args = e.argv.slice(1).filter((one, at, all) => one !== '-c' && all[at - 1] !== '-c')
    const line = args.join(' ')
    const asked = args.slice(args.indexOf('--') + 1)
    if (line === 'status --porcelain=v2 --branch') return ok([`# branch.oid ${repo.head}`, `# branch.head ${repo.branch}`, '# branch.upstream origin/main', `# branch.ab +${repo.ahead} -0`, ...repo.changes.map(path => `1 .M N... 100644 100644 100644 abc abc ${path}`), ''].join('\n'))
    if (line === 'rev-parse --abbrev-ref HEAD') return ok(`${repo.branch}\n`)
    if (line === 'rev-parse HEAD') return ok(`${repo.head}\n`)
    if (line.startsWith('status --porcelain=v1')) return ok(repo.changes.map(path => ` M ${path}`).join('\n'))
    if (args[0] === 'ls-files' || args[0] === 'ls-tree') return ok(repo.changes.filter(path => asked.includes(path)).map(path => `${path}\0`).join(''))
    if (args[0] === 'hash-object') return ok(`${blobOf(asked[0] ?? '')}\n`)
    if (args[0] === 'add') return ok('')
    if (args[0] === 'commit') {
      if (fail.step === 'commit' && fail.repo === cwd) {
        // Another commit lands in a repo meanwhile: its HEAD is no longer this press's.
        const moved = fail.moveHeadOf === undefined ? undefined : repos[fail.moveHeadOf]
        if (moved !== undefined) moved.head = 'beef000000000000000000000000000000000000'

        return no('error: hook declined the commit')
      }
      made += 1
      repo.head = `c0ffee${made}`.padEnd(40, '0')
      repo.changes = []
      repo.ahead += 1

      return ok('')
    }
    if (args[0] === 'reset') {
      repo.head = args[2] ?? repo.head

      return ok('')
    }
    if (line === 'remote get-url origin') return ok(`https://github.com/newlife70723/${cwd.split('\\').pop() ?? ''}.git\n`)
    if (line.startsWith('rev-parse --verify --quiet')) return ok('abc\n')
    if (args[0] === 'log') return ok(repo.ahead > 0 ? `${repo.head.slice(0, 7)} A commit\n` : '')
    if (args[0] === 'config') return ok('newlife70723\n')
    if (args[0] === 'push' && args[1] === '--dry-run') return fail.step === 'dry-run' && fail.repo === cwd ? no('! [rejected] main -> main (fetch first)') : ok('')
    if (args[0] === 'push') {
      if (fail.step === 'push' && fail.repo === cwd) return no('! [rejected] main -> main (fetch first)')
      repo.ahead = 0

      return ok('')
    }
    if (line.startsWith('rev-parse --abbrev-ref --symbolic-full-name ')) return repo.upstream === null ? { value: { exitCode: 128, stdout: '', stderr: 'fatal: no upstream configured', isStdoutTruncated: false, isStderrTruncated: false } } : ok(`${repo.upstream ?? 'origin/main'}\n`)
    if (args[0] === 'branch' && args[1]?.startsWith('--set-upstream-to=')) {
      repo.upstream = args[1].slice('--set-upstream-to='.length)

      return ok('')
    }

    return no(`unexpected: git ${line}`)
  })
}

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
  expect(toasts.at(-1)).toBe(`hand-off-repos: not committed: git commit failed: error: hook declined the commit in ${back}; ${front}: commit c0ffee1 undone (reset --soft to aaaaaaa; its files stay changed, staged)`)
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
  expect(toasts.at(-1)).toBe(`hand-off-repos: not pushed (in no repo): git push --dry-run failed in ${back}: ! [rejected] main -> main (fetch first)`)

  // The dry runs pass but the backend's push fails: the frontend's push stays, the toast says which is which; no --force anywhere.
  calls.length = 0
  failure.step = 'push'
  await press()
  expect(pushes()).toEqual([`${front} --dry-run origin refs/heads/main:refs/heads/main`, `${back} --dry-run origin refs/heads/main:refs/heads/main`, `${front} origin refs/heads/main:refs/heads/main`, `${back} origin refs/heads/main:refs/heads/main`])
  expect(toasts.at(-1)).toBe(`hand-off-repos: push stopped at ${back}: git push failed: ! [rejected] main -> main (fetch first). Pushed (stays; a push is not taken back without forcing): ${front}. Not pushed: ${back}`)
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
  expect(toasts.at(-1)).toBe('hand-off-repos: not pushed: git push failed: ! [rejected] (fetch first)')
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

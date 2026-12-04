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
function engine(on: Parameters<TestBody>[1], files: Files, root: string, agents: string[] = [], store = new Map<string, unknown>(), opened: string[] = [], toasts: string[] = []): void {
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
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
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
  // The chevron opens the card: where, updated, Now, Next and the questions.
  await pane.press({ key: 'task-CA-graphmail' })
  for (let turn = 0; turn < 50; turn++) await Promise.resolve()
  await pane.unmount()
  const open = await $.ui.mount(PANE)
  expect(await open.find({ type: 'Text', text: /^ ▴ $/ })).toBeDefined()
  expect((await open.findAll({ type: 'Text', text: /^ ▾ $/ })).length).toBe(2)
  expect(await open.find({ type: 'Text', text: 'E:\\wt\\CA-be' })).toBeDefined()
  expect(await open.find({ type: 'Text', text: 'updated 2026-12-04' })).toBeDefined()
  expect(await open.find({ type: 'Text', text: /^ NOW $/ })).toBeDefined()
  expect(await open.find({ type: 'Text', text: 'Waiting for the time to rotate.' })).toBeDefined()
  expect(await open.find({ type: 'Text', text: 'Rotate the ClientSecret' })).toBeDefined()
  expect(await open.find({ type: 'Text', text: /^ ASK $/ })).toBeDefined()
  expect(await open.find({ type: 'Text', text: '1. Rotate now or on Friday?' })).toBeDefined()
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
  expect(await opened('CA-graphmail')).toEqual(['updated 2026-12-04', 'agent adba238dda4236fd6'])
  // A placeholder, or no brief at all: no agent line.
  expect(await opened('IUW-2011-secrets')).toEqual(['updated 2026-12-04'])
  expect(await opened('hand-off-repos')).toEqual(['updated 2026-12-03'])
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
  expect(await first.find({ type: 'Text', text: /^ ASK $/ })).toBeDefined()
  await first.press({ key: 'task-IUW-2011-secrets' })
  for (let turn = 0; turn < 50; turn++) await Promise.resolve()
  await first.unmount()
  const again = await $.ui.mount(PANE)
  expect(await again.find({ type: 'Text', text: 'Writing the pull script' })).toBeDefined()
  expect(await again.find({ type: 'Text', text: /^ ASK $/ })).toBeUndefined()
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

/** The manager folder with briefs: a done task and a running one name a repo; CA-graphmail has no brief. */
function briefFiles(): Files {
  return new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\hand-off-repos\\brief.md', '# hand-off-repos\n\n- Repo / worktree: C:\\Users\\Eric\\claude-code-hand-off (the hand-off mod)\n- Branch: main\n'],
    ['C:\\Mgr\\tasks\\IUW-2011-secrets\\brief.md', '- Repo / worktree: `E:\\wt\\IUW-2011-secrets`\n'],
  ])
}

/** A repo as git status sees it: files not committed, and commits ahead of the upstream (none: no upstream). */
type Repo = { changes: string[]; ahead: number | 'no upstream' }

/** git as the pane asks it (`status --porcelain=v2 --branch`), answering from `repo` as it is at the call; every call is kept. */
function git(on: Parameters<TestBody>[1], repo: Repo, calls: string[][] = []): void {
  on('process.run', (_, e) => {
    calls.push([...e.argv, e.init?.cwd ?? ''])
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
  expect(calls).toEqual([['git', 'status', '--porcelain=v2', '--branch', 'C:\\Users\\Eric\\claude-code-hand-off']])
  await pane.unmount()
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
  expect(toasts).toEqual(['hand-off-repos: nothing to push'])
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

test('the manager is told to relay Commit and Push to the executor and wait for the yes', async ($, on) => {
  const files: Files = new Map([['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })]])
  engine(on, files, 'C:\\Mgr')

  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const rules = files.get('C:\\Mgr\\.dispatch\\manager.md') ?? ''
  expect(rules).toContain('"Commit <id>" or "Push <id>"')
  expect(rules).toContain('Never let a commit or a push happen without that yes.')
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

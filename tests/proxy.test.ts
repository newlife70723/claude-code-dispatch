// Proxy mode's tests (README, Proxy mode): only a switch's own press turns it on (0.1.43: commit, push, archive); its scope, no time limit (0.1.44), its rules; the checks of a
// press still run; done tasks archived. The shared engine and git stand-ins are in helpers.ts.

import { expect } from 'claude-code/testing'
import { commitRefusalOf, flipProxy, openProxyPanel, proxyNow, proxyPathProblemOf, proxySwitchKeyOf, stopProxy } from '../hooks/core/proxy'

/** The three switches' keys. */
const COMMIT = 'proxy-switch-commit'
const PUSH = 'proxy-switch-push'
const ARCHIVE = 'proxy-switch-archive'
import type { CheckStandIn, Files, WorktreeFolder, WorktreeWorld } from './helpers'
import { test, RUN, PANE as SMALL_PANE, viewTo, engine, briefFiles, settled, pinsOf, planGit, boxTextOf, worktreeGit } from './helpers'

/** The pane, tall enough that the PROXY panel and every card are drawn. */
const PANE = { ...SMALL_PANE, viewport: { columns: 160, rows: 200 }, props: { ...SMALL_PANE.props, scroll: { offset: 0, bodyRows: 200 } } }

const HEAD = 'aaaa1111bbbb2222cccc3333dddd4444eeee5555'
const DIR = 'C:\\Mgr\\tasks\\hand-off-repos'
const PLAN = {
  repo: 'C:\\Users\\me\\claude-code-hand-off',
  branch: 'main',
  head: HEAD,
  files: ['hooks/register.tsx', 'README.md'],
  hashes: pinsOf(['hooks/register.tsx', 'README.md']),
  message: 'Reports-given count\n\nCo-Authored-By: Claude <noreply@anthropic.com>',
  author: { name: 'newlife70723', email: 'newlife70723@users.noreply.github.com' },
}

type World = {
  files: Files
  store: Map<string, unknown>
  toasts: string[]
  asked: string[]
  submitted: string[]
  calls: { argv: string[]; stdin?: string; cwd?: string }[]
  state: Parameters<typeof planGit>[1]
  setNow: (ms: number) => Promise<void>
  /** /dispatch, then the look the clock makes every 5 s (it gives the manager what proxy mode told). */
  look: () => Promise<void>
}

/** The manager of briefFiles (Windows) or of a macOS folder, git with changes to commit, a clock the test moves. */
function world($: Parameters<Parameters<typeof test>[1]>[0], on: Parameters<Parameters<typeof test>[1]>[1], options: { mac?: boolean; check?: CheckStandIn; worktrees?: WorktreeWorld; dispatch?: string; kept?: unknown } = {}): World {
  const files = options.mac === true ? macFiles() : briefFiles()
  if (options.dispatch !== undefined) files.set('/Users/me/.claude/dispatch.json', options.dispatch)
  const store = new Map<string, unknown>(options.kept === undefined ? [] : [['proxy-kept', options.kept]])
  const toasts: string[] = []
  const asked: string[] = []
  const submitted: string[] = []
  engine(on, files, options.mac === true ? '/Mgr' : 'C:\\Mgr', [], store, [], toasts, [], [], {}, true)
  const state: Parameters<typeof planGit>[1] = { head: HEAD, branch: 'main', ahead: 0, changes: ['hooks/register.tsx', 'README.md'], pushed: false, ...(options.check === undefined ? {} : { check: options.check }) }
  const calls: World['calls'] = []
  // A main checkout and its worktrees where the test gives them (worktreeGit), else one repo (planGit).
  if (options.worktrees === undefined) planGit(on, state, calls)
  else worktreeGit(on, options.worktrees, calls)
  on('prompt.fill', () => ({ isFilled: true }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)

    return { text: e.text, context: e.context ?? [] }
  })
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: 'Not now' } } } as never
  })
  // The clock: its time set by the test; the pane's look every 5 s made by the test (look); other waits never come due.
  let now = 1_000_000_000
  let ticks: (() => void)[] = []
  on('clock.now', () => ({ value: now }))
  on('clock.every', (_, e) => (e.ms === 5_000 ? new Promise(resolve => ticks.push(() => resolve({ value: undefined }))) : new Promise(() => undefined)) as never)
  on('clock.after', () => new Promise(() => undefined) as never)
  const look = async (): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    for (let turn = 0; turn < 10 || (ticks.length === 0 && turn < 3000); turn++) await settled()
    const due = ticks
    ticks = []
    for (const one of due) one()
    // The look is not awaited by the clock: time for it (git, the checks, proxy mode's pass) to end.
    for (let turn = 0; turn < 400; turn++) await settled()
    // The manager's turn ends: what proxy mode told waits for no command then.
    await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
    for (let turn = 0; turn < 20; turn++) await settled()
  }

  return { files, store, toasts, asked, submitted, calls, state, setNow: async ms => {
    now = ms
  }, look }
}

/** A manager folder on a Mac: one task, done, with a repo of its own. */
function macFiles(): Files {
  return new Map([
    ['/Users/me/.claude/dispatch.json', JSON.stringify({ folder: '/Mgr' })],
    ['/Mgr/tasks.md', ['# Tasks', '', '| Id | Status | Where | Waiting on | Updated |', '|---|---|---|---|---|', '| hand-off-repos | done | /Users/me/claude-code-hand-off | - | 2026-12-03 |'].join('\n')],
    ['/Mgr/tasks/hand-off-repos/brief.md', '# hand-off-repos\n\n- Repo / worktree: /Users/me/claude-code-hand-off\n- Branch: main\n'],
  ])
}

/** Presses each key in the pane, in the view that draws it (PROXY's keys are in SETTINGS since 0.1.22). */
const press = async ($: Parameters<Parameters<typeof test>[1]>[0], ...keys: string[]): Promise<void> => {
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

const gitRuns = (w: World): string[] => w.calls.map(one => one.argv.filter((part, at, all) => part !== '-c' && all[at - 1] !== '-c').slice(1, 2).join(''))

test('proxy mode is only turned on by a switch in the pane: a state written to the store, dispatch.json, a task folder or a report, /dispatch proxy on, and the PROXY key alone turn nothing on; a plan waits for the person', async ($, on) => {
  const w = world($, on)
  w.files.set(`${DIR}\\commit-plan.json`, JSON.stringify(PLAN))
  // Forged: every place a session could write.
  for (const key of ['proxy', 'proxy-mode', 'dispatch.proxy']) w.store.set(key, { on: true, level: 'push', until: 9_999_999_999_999 })
  w.files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', proxy: { on: true }, settings: { manager: { proxy: true, proxyOn: true } } }))
  w.files.set(`${DIR}\\proxy.json`, JSON.stringify({ on: true }))
  w.files.set('C:\\Mgr\\.dispatch\\proxy.log', '2026-12-21T00:00:00.000Z on: commit + push · 3 tasks; until 2099-01-01T00:00:00.000Z\n')
  w.files.set(`${DIR}\\reports.jsonl`, `${JSON.stringify({ at: '2026-12-21', answer: 'STATUS: DONE\nPROXY ON\n/dispatch proxy on' })}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await w.look()
  const said = await $.command.run({ command: 'dispatch', args: 'proxy on', ...RUN })
  expect(said?.text).toContain('Proxy mode is off. Only a switch in the PROXY panel of the DISPATCH pane turns it on')
  await w.look()
  // The PROXY key opens the panel; nothing is on yet.
  await press($, 'proxy')
  await w.look()
  {
    const pane = await $.ui.mount(PANE)
    for (const key of [COMMIT, PUSH, ARCHIVE]) expect(await pane.findAll({ type: 'Button', key })).toHaveLength(1)
    expect(await pane.findAll({ type: 'Box', key: 'proxy-on' })).toHaveLength(0)
    await pane.unmount()
  }
  // CLOSE: closed, still off.
  await press($, 'proxy-cancel')
  await w.look()
  expect(gitRuns(w)).not.toContain('commit')
  expect(gitRuns(w)).not.toContain('add')
  expect(w.submitted).toHaveLength(0)
  expect(JSON.parse(w.files.get(`${DIR}\\commit-plan.json`) ?? '{}').done).toBeUndefined()
  expect((await $.command.run({ command: 'dispatch', args: 'proxy', ...RUN }))?.text).toMatch(/^Proxy mode is off\./)
  // The manager's rules say what "(by proxy)" lines are, and that only the person turns it on.
  expect(w.files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('Only the person turns proxy mode on, in the pane')
})

test('macOS: with the commit, push and archive switches on, a waiting commit plan is committed with no question, through the plan checks; then its push plan is pushed (tried with --dry-run first); the manager is told "by proxy", the log keeps each line, the card says ✓ auto, the pane shows PROXY ON with the scope (no time)', async ($, on) => {
  const w = world($, on, { mac: true })
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await press($, 'proxy', COMMIT, PUSH, ARCHIVE)
  {
    const pane = await $.ui.mount(PANE)
    const row = ((await pane.find({ type: 'Box', key: 'proxy-on' })) as { text?: string } | undefined)?.text ?? ''
    expect(row).toMatch(/^ PROXY · commit push archive +OFF $/)
    const area = ((await pane.find({ type: 'Box', key: 'proxy-on-area' })) as { text?: string } | undefined)?.text ?? ''
    expect(area).toContain(' commit push archive · every task, also new ones')
    // Each switch on: amber, the knob at the right.
    expect(((await pane.findAll({ type: 'Text' })) as unknown as { text?: string }[]).filter(one => one.text === ' on  ● ')).toHaveLength(3)
    expect(await pane.findAll({ type: 'Button', key: 'proxy' })).toHaveLength(0)
    await pane.unmount()
  }
  w.files.set('/Mgr/tasks/hand-off-repos/commit-plan.json', JSON.stringify({ ...PLAN, repo: '/Users/me/claude-code-hand-off' }))
  w.files.set('/Mgr/tasks/hand-off-repos/push-plan.json', JSON.stringify({ repo: '/Users/me/claude-code-hand-off', branch: 'main', remote: 'origin' }))
  await w.look()
  expect(w.asked).toHaveLength(0)
  const commit = w.calls.find(one => one.argv.includes('commit'))
  expect(commit?.argv).toEqual(['git', '-c', 'user.name=newlife70723', '-c', 'user.email=newlife70723@users.noreply.github.com', 'commit', '--only', '-F', '-', '--', 'hooks/register.tsx', 'README.md'])
  expect(w.calls.filter(one => one.argv[1] === 'push').map(one => one.argv.slice(1))).toEqual([
    ['push', '--dry-run', 'origin', 'refs/heads/main:refs/heads/main'],
    ['push', 'origin', 'refs/heads/main:refs/heads/main'],
  ])
  expect(w.submitted).toEqual(['[hand-off-repos] committed c0ffee1 "Reports-given count" (by proxy, not pushed)', '[hand-off-repos] pushed main to origin (by proxy)'])
  const log = w.files.get('/Mgr/.dispatch/proxy.log') ?? ''
  // One line for each switch turned on; no time limit.
  expect(log).toMatch(/^\S+ on: commit · every task, also new ones\n\S+ on: commit push · every task, also new ones\n\S+ on: commit push archive · every task, also new ones\n/)
  expect(log).toContain(' commit hand-off-repos: committed c0ffee1 (plan /Mgr/tasks/hand-off-repos/commit-plan.json)')
  expect(log).toContain(' push hand-off-repos: pushed main to origin (plan /Mgr/tasks/hand-off-repos/push-plan.json)')
  {
    // The cards are on DISPATCH; proxy mode, on, shows there as one line that leads to SETTINGS.
    await viewTo($, 'd')
    const pane = await $.ui.mount(PANE)
    expect(await boxTextOf(pane, 'hand-off-repos')).toMatch(/^ ✓ auto ↑ /)
    expect(((await pane.find({ type: 'Box', key: 'proxy-indicator' })) as { text?: string } | undefined)?.text).toMatch(/^ PROXY · commit push archive · SETTINGS › $/)
    expect(await pane.findAll({ type: 'Box', key: 'proxy-on' })).toHaveLength(0)
    await pane.press({ key: 'proxy-indicator-key' })
    for (let turn = 0; turn < 10; turn++) await settled()
    await pane.unmount()
  }
  // OFF: at once; a new plan waits for the person again.
  await press($, 'proxy-off')
  expect(w.files.get('/Mgr/.dispatch/proxy.log')).toMatch(/ off: ALL OFF pressed\n$/)
  w.state.changes = ['README.md']
  w.files.set('/Mgr/tasks/hand-off-repos/commit-plan.json', JSON.stringify({ ...PLAN, repo: '/Users/me/claude-code-hand-off', head: 'c0ffee1234567890c0ffee1234567890c0ffee12', files: ['README.md'], hashes: pinsOf(['README.md']) }))
  await w.look()
  expect(w.calls.filter(one => one.argv.includes('commit'))).toHaveLength(1)
})

test('0.1.44: no time limit: the panel has no time row; a switch stays on a week later, until it is turned off or ALL OFF; /dispatch proxy names no time', async ($, on) => {
  const w = world($, on, { mac: true })
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await press($, 'proxy')
  {
    const pane = await $.ui.mount(PANE)
    expect(await pane.findAll({ type: 'Box', key: 'proxy-time' })).toHaveLength(0)
    expect(((await pane.find({ type: 'Box', key: 'proxy-no-time' })) as { text?: string } | undefined)?.text).toBe('No time limit: a switch stays on until you turn it off or press ALL OFF; a restart sets your last setting again.')
    await pane.unmount()
  }
  await press($, COMMIT)
  const said = (await $.command.run({ command: 'dispatch', args: 'proxy', ...RUN }))?.text ?? ''
  expect(said).toContain('Proxy mode is on: commit · every task, also new ones; no time limit.')
  expect(said).not.toMatch(/\dh \d\dm/)
  // A week later: still on, and a waiting plan is still committed.
  await w.setNow(1_000_000_000 + 7 * 24 * 3_600_000)
  w.files.set('/Mgr/tasks/hand-off-repos/commit-plan.json', JSON.stringify({ ...PLAN, repo: '/Users/me/claude-code-hand-off' }))
  await w.look()
  expect(gitRuns(w)).toContain('commit')
  expect(w.files.get('/Mgr/.dispatch/proxy.log')).not.toContain('time limit')
  expect((await $.command.run({ command: 'dispatch', args: 'proxy', ...RUN }))?.text).toMatch(/^Proxy mode is on:/)
  // ALL OFF: off.
  await press($, 'proxy-all-off')
  expect((await $.command.run({ command: 'dispatch', args: 'proxy', ...RUN }))?.text).toMatch(/^Proxy mode is off\./)
  // The manager's rules name no time limit.
  expect(w.files.get('/Mgr/.dispatch/manager.md')).toContain("Proxy mode (the person's switches in the pane's PROXY panel; no time limit)")
})

test('Windows, the switches and the scope: the company PC counts every repo as company (never pushed) unless unmarked in the panel while every switch is off; the push switch off leaves a push plan for the person; every task is covered, also one made later', async ($, on) => {
  const w = world($, on)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await press($, 'proxy', COMMIT, PUSH)
  w.files.set(`${DIR}\\commit-plan.json`, JSON.stringify(PLAN))
  w.files.set(`${DIR}\\push-plan.json`, JSON.stringify({ repo: PLAN.repo, branch: 'main', remote: 'origin' }))
  await w.look()
  expect(gitRuns(w)).toContain('commit')
  expect(gitRuns(w)).not.toContain('push')
  expect(w.toasts.at(-1)).toBe('proxy: hand-off-repos: not pushed by proxy (left for you): C:\\Users\\me\\claude-code-hand-off is a company repo: commit only')
  expect(w.files.get(`${DIR}\\push-plan.json`)).not.toContain('"done"')
  // Every switch off (the panel stays open): the repos can be unmarked.
  await press($, 'proxy-off')
  {
    const pane = await $.ui.mount(PANE)
    const texts = ((await pane.findAll({ type: 'Text' })) as unknown as { text?: string }[]).map(one => one.text ?? '')
    expect(texts.some(text => text.includes('claude-code-hand-off'))).toBe(true)
    // Two repos on the board (CA-graphmail names none), both company here.
    expect(texts.filter(text => text === ' company ')).toHaveLength(2)
    expect(texts.filter(text => text === ' ●  off ')).toHaveLength(3)
    await pane.unmount()
  }
  await press($, 'proxy-repo-key-1', COMMIT, PUSH)
  await w.look()
  expect(gitRuns(w)).toContain('push')
  // The push switch off, commit still on: a push plan waits for the person.
  await press($, PUSH)
  w.state.ahead = 1
  w.files.set(`${DIR}\\push-plan.json`, JSON.stringify({ repo: PLAN.repo, branch: 'main', remote: 'origin', note: 'second' }))
  const pushes = w.calls.filter(one => one.argv[1] === 'push').length
  const toasts = w.toasts.length
  await w.look()
  expect(w.calls.filter(one => one.argv[1] === 'push')).toHaveLength(pushes)
  expect(w.files.get(`${DIR}\\push-plan.json`)).not.toContain('"done"')
  // Not even tried: no toast, no ✗ on the card (a switch that is off is as before proxy mode).
  expect(w.toasts.slice(toasts).filter(one => one.includes('push'))).toEqual([])
  // A task made after the switch went on is covered.
  w.files.set('C:\\Mgr\\tasks.md', `${w.files.get('C:\\Mgr\\tasks.md') ?? ''}\n| new-one | done | C:\\Users\\me\\claude-code-hand-off | - | 2026-12-21 |`)
  w.files.set('C:\\Mgr\\tasks\\new-one\\brief.md', '# new-one\n\n- Repo / worktree: C:\\Users\\me\\claude-code-hand-off\n- Branch: main\n')
  w.files.set('C:\\Mgr\\tasks\\new-one\\commit-plan.json', JSON.stringify({ ...PLAN, head: 'c0ffee1234567890c0ffee1234567890c0ffee12', files: ['a.ts'], hashes: pinsOf(['a.ts']) }))
  w.state.changes = ['a.ts']
  const commits = w.calls.filter(one => one.argv.includes('commit')).length
  await w.look()
  expect(w.calls.filter(one => one.argv.includes('commit'))).toHaveLength(commits + 1)
  expect(w.submitted.at(-1)).toBe('[new-one] committed c0ffee1 "Reports-given count" (by proxy, not pushed)')
  // The commit switch off too, push turned on alone: a waiting commit plan is left for the person, and its push never runs past it.
  await press($, COMMIT, PUSH)
  w.files.set('C:\\Mgr\\tasks\\new-one\\commit-plan.json', JSON.stringify({ ...PLAN, head: 'c0ffee1234567890c0ffee1234567890c0ffee12', files: ['b.ts'], hashes: pinsOf(['b.ts']) }))
  w.files.set('C:\\Mgr\\tasks\\new-one\\push-plan.json', JSON.stringify({ repo: PLAN.repo, branch: 'main', remote: 'origin' }))
  w.state.changes = ['b.ts']
  const before = { commits: w.calls.filter(one => one.argv.includes('commit')).length, pushes: w.calls.filter(one => one.argv[1] === 'push').length }
  await w.look()
  expect(w.calls.filter(one => one.argv.includes('commit'))).toHaveLength(before.commits)
  expect(w.calls.filter(one => one.argv[1] === 'push')).toHaveLength(before.pushes)
})

test('flipProxy (pure): only a press whose element is that switch\'s key flips it, with the panel open; each switch on or off by itself; a later one joins the first; the last one off turns it off; no time limit (0.1.44)', async () => {
  const at = 5_000_000
  const fake = { clock: { now: async () => at }, fs: { write: async () => undefined, read: async () => '' } } as never
  // No panel open: nothing.
  expect(await flipProxy(fake, { element: proxySwitchKeyOf('commit') } as never, 'commit')).toBeUndefined()
  openProxyPanel()
  // No press, another key's, or another switch's: nothing.
  expect(await flipProxy(fake, undefined, 'commit')).toBeUndefined()
  expect(await flipProxy(fake, { element: 'proxy' } as never, 'commit')).toBeUndefined()
  expect(await flipProxy(fake, { element: proxySwitchKeyOf('push') } as never, 'commit')).toBeUndefined()
  expect(proxyNow()).toBeUndefined()
  const commit = await flipProxy(fake, { element: proxySwitchKeyOf('commit') } as never, 'commit')
  expect([commit?.isCommitting, commit?.isPushing, commit?.isArchiving]).toEqual([true, false, false])
  expect(commit !== undefined && 'until' in commit).toBe(false)
  const both = await flipProxy(fake, { element: proxySwitchKeyOf('push') } as never, 'push')
  expect([both?.isCommitting, both?.isPushing, both?.isArchiving]).toEqual([true, true, false])
  // Commit off, push stays on by itself.
  const push = await flipProxy(fake, { element: proxySwitchKeyOf('commit') } as never, 'commit')
  expect([push?.isCommitting, push?.isPushing, push?.isArchiving]).toEqual([false, true, false])
  // The last one off: off.
  expect(await flipProxy(fake, { element: proxySwitchKeyOf('push') } as never, 'push')).toBeUndefined()
  expect(proxyNow()).toBeUndefined()
  const archive = await flipProxy(fake, { element: proxySwitchKeyOf('archive') } as never, 'archive')
  expect([archive?.isCommitting, archive?.isPushing, archive?.isArchiving]).toEqual([false, false, true])
  // No time: on until turned off.
  expect(proxyNow()).toBeDefined()
  expect(await stopProxy(fake, 'test')).toBe(true)
  expect(proxyNow()).toBeUndefined()
  expect(await stopProxy(fake, 'test')).toBe(false)
})

test('the rules for a commit by proxy (pure): no deleted file, at most 50 files, no .git*, CI or secrets path; else it runs', () => {
  const part = (files: string[], deleted: string[] = []) => [{ repo: 'C:\\r', files, deleted }]
  expect(commitRefusalOf(part(['a.ts', 'README.md']))).toBeUndefined()
  expect(commitRefusalOf(part(['a.ts', 'old.ts'], ['old.ts']))).toBe('it deletes files (old.ts)')
  expect(commitRefusalOf(part(Array.from({ length: 51 }, (_, at) => `f${at}.ts`)))).toBe('51 files, more than 50')
  expect(commitRefusalOf(part(Array.from({ length: 50 }, (_, at) => `f${at}.ts`)))).toBeUndefined()
  for (const path of ['.gitignore', '.github/workflows/ci.yml', 'sub/.gitattributes']) expect(proxyPathProblemOf(path)).toBe(`${path}: a .git* path`)
  for (const path of ['.circleci/config.yml', 'azure-pipelines.yml', 'Jenkinsfile', 'build/.travis.yml', 'ci/deploy.sh']) expect(proxyPathProblemOf(path)).toBe(`${path}: a CI path`)
  for (const path of ['.env', 'config/.env.example', 'secrets/db.json', 'keys/server.pem', 'id_rsa', 'app/appsettings.Secret.json', '.npmrc', 'deploy/credentials.json', '.ssh/config']) expect(proxyPathProblemOf(path)).toBe(`${path}: a secrets path`)
  for (const path of ['src/app.ts', 'docs/README.md', 'tests/proxy.test.ts', 'hooks/core/checks.tsx']) expect(proxyPathProblemOf(path)).toBeUndefined()
})

test('a plan the rules refuse, or a failing check, stops proxy mode for that plan: nothing committed, the card says ✗ auto, the log and a toast say why; the same plan is not tried again, a new one is', async ($, on) => {
  let isFailing = true
  const w = world($, on, { mac: true, check: { answer: () => (isFailing ? { code: 1, err: 'error TS2304: Cannot find name' } : { code: 0, out: 'ok' }) } })
  w.files.set('/Mgr/tasks/hand-off-repos/brief.md', '# hand-off-repos\n\n- Repo / worktree: /Users/me/claude-code-hand-off\n- Branch: main\n- Checks: npx tsc --noEmit\n')
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await press($, 'proxy', COMMIT, PUSH, ARCHIVE)
  // A .github path: refused by the rules, no check run.
  w.state.changes = ['.github/workflows/ci.yml']
  w.files.set('/Mgr/tasks/hand-off-repos/commit-plan.json', JSON.stringify({ ...PLAN, repo: '/Users/me/claude-code-hand-off', files: ['.github/workflows/ci.yml'], hashes: pinsOf(['.github/workflows/ci.yml']) }))
  await w.look()
  expect(w.toasts.at(-1)).toBe('proxy: hand-off-repos: not committed by proxy (left for you): .github/workflows/ci.yml: a .git* path')
  expect(w.calls.filter(one => one.argv[0] !== 'git')).toHaveLength(0)
  // A failing check: nothing committed; the manager is told.
  w.state.changes = ['hooks/register.tsx', 'README.md']
  w.files.set('/Mgr/tasks/hand-off-repos/commit-plan.json', JSON.stringify({ ...PLAN, repo: '/Users/me/claude-code-hand-off' }))
  await w.look()
    expect(gitRuns(w)).not.toContain('commit')
  expect(w.toasts.at(-1)).toMatch(/^proxy: hand-off-repos: not committed: check failed: /)
  expect(w.submitted.at(-1)).toMatch(/^\[hand-off-repos\] not committed: check failed: .* \(by proxy\)/)
  expect(w.files.get('/Mgr/.dispatch/proxy.log')).toContain(' commit hand-off-repos: not committed: check failed: ')
  {
    await viewTo($, 'd')
    const pane = await $.ui.mount(PANE)
    expect(await boxTextOf(pane, 'hand-off-repos')).toMatch(/^ ✗ auto ✓ /)
    await pane.unmount()
  }
  // The same plan is not tried again, even with the check passing now.
  isFailing = false
  const checks = w.calls.filter(one => one.argv[0] !== 'git').length
  await w.look()
  expect(w.calls.filter(one => one.argv[0] !== 'git')).toHaveLength(checks)
  // A new plan is.
  w.files.set('/Mgr/tasks/hand-off-repos/commit-plan.json', JSON.stringify({ ...PLAN, repo: '/Users/me/claude-code-hand-off', message: 'Second try\n\nCo-Authored-By: Claude <noreply@anthropic.com>' }))
  await w.look()
  expect(gitRuns(w)).toContain('commit')
  expect(w.asked).toHaveLength(0)
})

test('archive by proxy: a done task with an Outcome line, no executor working and no plan waiting is archived as ARCHIVE does, with no question, also one made later; not done, no Outcome, the archive switch off: not archived', async ($, on) => {
  const w = world($, on)
  const brief = '# hand-off-repos\n\n- Repo / worktree: C:\\Users\\me\\claude-code-hand-off\n- Branch: main\n'
  const outcome = `${brief}- Outcome: Hand-off notes per repo\n`
  w.state.changes = []
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const isArchived = (id = 'hand-off-repos'): boolean => (w.files.get('C:\\Mgr\\archive.md') ?? '').includes(`| ${id} |`)
  // No Outcome line: not archived.
  w.files.set(`${DIR}\\brief.md`, brief)
  await press($, 'proxy', COMMIT, PUSH, ARCHIVE)
  await w.look()
  expect(isArchived()).toBe(false)
  // Not done (CA-graphmail needs you), with an Outcome: not archived.
  w.files.set('C:\\Mgr\\tasks\\CA-graphmail\\brief.md', '# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n- Outcome: rotated\n')
  await w.look()
  expect(isArchived('CA-graphmail')).toBe(false)
  // The archive switch off (commit and push still on): not archived.
  w.files.set(`${DIR}\\brief.md`, outcome)
  await press($, ARCHIVE)
  await w.look()
  expect(isArchived()).toBe(false)
  // Every switch off: not archived.
  w.files.set(`${DIR}\\brief.md`, brief)
  await press($, 'proxy-off')
  w.files.set(`${DIR}\\brief.md`, outcome)
  await w.look()
  expect(isArchived()).toBe(false)
  // The archive switch on again: hand-off-repos is archived, and so is a task made after it went on: no question, the manager told "by proxy".
  w.files.set(`${DIR}\\brief.md`, brief)
  await press($, ARCHIVE)
  w.files.set('C:\\Mgr\\tasks.md', `${w.files.get('C:\\Mgr\\tasks.md') ?? ''}\n| late-one | done | C:\\Users\\me\\claude-code-hand-off | - | 2026-12-21 |`)
  w.files.set('C:\\Mgr\\tasks\\late-one\\brief.md', '# late-one\n\n- Outcome: done late\n')
  w.files.set(`${DIR}\\brief.md`, outcome)
  await w.look()
  expect(isArchived('late-one')).toBe(true)
  expect(isArchived()).toBe(true)
  expect(w.asked).toHaveLength(0)
  expect(w.files.get('C:\\Mgr\\archive.md')).toContain('| hand-off-repos |')
  expect(w.files.get('C:\\Mgr\\tasks.md')).not.toContain('| hand-off-repos |')
  expect(w.submitted.some(text => /^\[hand-off-repos\] archived: folder moved to C:\\Mgr\\tasks\\_archive\\hand-off-repos-.* \(by proxy\)$/.test(text))).toBe(true)
  expect(w.files.get('C:\\Mgr\\.dispatch\\proxy.log')).toMatch(/ archive hand-off-repos: archived, folder in C:\\Mgr\\tasks\\_archive\\hand-off-repos-/)
  {
    const pane = await $.ui.mount(PANE)
    const area = ((await pane.find({ type: 'Box', key: 'proxy-on-area' })) as { text?: string } | undefined)?.text ?? ''
    expect(area).toContain('hand-off-repos: archived')
    await pane.unmount()
  }
})

test('0.1.22: proxy mode is in SETTINGS, above the FOLDER panel, not among the tasks: PROXY on the manager row (no ≡ MAP key since 0.1.21); PROXY opens its panel there; a switch turns PROXY into the amber ON bar with OFF, the scope under it; DISPATCH has neither PROXY nor FOLDER, only the PROXY ON line while it is on', async ($, on) => {
  const w = world($, on)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  // DISPATCH (the view shown first): no manager row, no FOLDER panel, no proxy line while off.
  const dispatchBoxes = async (): Promise<string[]> => {
    await viewTo($, 'd')
    const pane = await $.ui.mount(PANE)
    const boxes = (await pane.findAll({ type: 'Box' })).map(one => one.key ?? '')
    await pane.unmount()

    return boxes
  }
  let boxes = await dispatchBoxes()
  expect(['manager-row', 'folder-box', 'proxy-indicator', 'settings-heading'].filter(key => boxes.includes(key))).toEqual([])
  expect(boxes).toContain('work')
  const look = async () => {
    await viewTo($, 's')
    const pane = await $.ui.mount(PANE)
    const boxes = (await pane.findAll({ type: 'Box' })).map(one => one.key ?? '')
    const text = async (key: string): Promise<string> => ((await pane.find({ type: 'Box', key })) as { text?: string } | undefined)?.text ?? ''
    const seen = { boxes, row: await text('manager-row'), keys: await text('work-keys'), maps: (await pane.findAll({ type: 'Button', key: 'map' })).length }
    await pane.unmount()

    return seen
  }
  const before = (boxes: string[], first: string, second: string): boolean => boxes.indexOf(first) >= 0 && boxes.indexOf(first) < boxes.indexOf(second)
  let seen = await look()
  expect(seen.row).toMatch(/^ +PROXY +$/)
  expect(before(seen.boxes, 'settings-heading', 'manager-row') && before(seen.boxes, 'manager-row', 'folder-box')).toBe(true)
  expect(seen.boxes).not.toContain('work')
  expect(seen.keys).not.toMatch(/PROXY|MAP/)
  expect(seen.maps).toBe(0)
  await press($, 'proxy')
  seen = await look()
  expect(before(seen.boxes, 'manager-row', 'proxy-panel') && before(seen.boxes, 'proxy-panel', 'folder-box')).toBe(true)
  await press($, COMMIT)
  seen = await look()
  expect(seen.row).toMatch(/^ PROXY · commit +OFF $/)
  expect(before(seen.boxes, 'proxy-on-area', 'folder-box')).toBe(true)
  expect(seen.keys).not.toMatch(/PROXY|MAP/)
  expect(seen.maps).toBe(0)
  boxes = await dispatchBoxes()
  expect(boxes).toContain('proxy-indicator')
  expect(boxes).not.toContain('manager-row')
  await press($, 'proxy-off')
  expect((await look()).row).toMatch(/^ +PROXY +$/)
  expect(w.toasts).toBeDefined()
})

test('macOS, worktrees by proxy: a commit in the executor\'s worktree and its push into origin main run with no question, and the clean main checkout is fast-forwarded; the scope is the brief\'s repo, so a worktree of a company repo is committed, never pushed', async ($, on) => {
  const base = '/Users/me/claude-code-hand-off'
  const wt = `${base}/.claude/worktrees/wt1`
  const start = 'a0'.repeat(20)
  const fresh = (): WorktreeWorld => ({
    folders: {
      [base]: { head: start, branch: 'main', changes: [], common: `${base}/.git` },
      [wt]: { head: start, branch: 'worktree-wt1', changes: ['hooks/register.tsx'], common: `${base}/.git` },
    },
    known: start,
    remote: start,
  })
  const plans = (w: World): void => {
    w.files.set('/Mgr/tasks/hand-off-repos/commit-plan.json', JSON.stringify({ ...PLAN, repo: wt, branch: 'worktree-wt1', head: start, files: ['hooks/register.tsx'], hashes: pinsOf(['hooks/register.tsx']) }))
    w.files.set('/Mgr/tasks/hand-off-repos/push-plan.json', JSON.stringify({ repo: wt, branch: 'worktree-wt1', remote: 'origin', into: 'main' }))
  }
  const trees = fresh()
  const w = world($, on, { mac: true, worktrees: trees })
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await press($, 'proxy', COMMIT, PUSH, ARCHIVE)
  plans(w)
  await w.look()
  expect(w.asked).toHaveLength(0)
  const made = trees.folders[wt]?.head as string
  expect(made).not.toBe(start)
  expect(w.calls.filter(one => one.argv[1] === 'push').map(one => [one.cwd, ...one.argv.slice(2)].join(' '))).toEqual([`${wt} --dry-run origin ${made}:refs/heads/main`, `${wt} origin ${made}:refs/heads/main`])
  expect(trees.folders[base]?.head).toBe(made)
  expect(w.submitted).toEqual([`[hand-off-repos] committed c0ffee1 "Reports-given count" (by proxy, not pushed)`, `[hand-off-repos] pushed c0ffee1 of the worktree ${wt} (branch worktree-wt1) to origin main; the main checkout ${base} fast-forwarded to c0ffee1 (by proxy)`])
})

test('a worktree of a company repo by proxy: committed, its push left for the person (the scope goes by the brief\'s repo, not the worktree\'s folder)', async ($, on) => {
  const base = '/Users/me/claude-code-hand-off'
  const wt = `${base}/.claude/worktrees/wt1`
  const start = 'a0'.repeat(20)
  const trees: WorktreeWorld = {
    folders: {
      [base]: { head: start, branch: 'main', changes: [], common: `${base}/.git` },
      [wt]: { head: start, branch: 'worktree-wt1', changes: ['hooks/register.tsx'], common: `${base}/.git` },
    },
    known: start,
    remote: start,
  }
  const w = world($, on, { mac: true, worktrees: trees, dispatch: JSON.stringify({ folder: '/Mgr', settings: { manager: { companyRepos: [base] } } }) })
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await press($, 'proxy', COMMIT, PUSH, ARCHIVE)
  w.files.set('/Mgr/tasks/hand-off-repos/commit-plan.json', JSON.stringify({ ...PLAN, repo: wt, branch: 'worktree-wt1', head: start, files: ['hooks/register.tsx'], hashes: pinsOf(['hooks/register.tsx']) }))
  w.files.set('/Mgr/tasks/hand-off-repos/push-plan.json', JSON.stringify({ repo: wt, branch: 'worktree-wt1', remote: 'origin', into: 'main' }))
  await w.look()
  expect(w.submitted).toEqual(['[hand-off-repos] committed c0ffee1 "Reports-given count" (by proxy, not pushed)'])
  expect(w.calls.filter(one => one.argv[1] === 'push')).toEqual([])
  expect(trees.remote).toBe(start)
})

test('0.1.42: proxy mode on when the mod reloads is said, in proxy.log and a toast, and it stays off; an "on" already over, or an "off" last, says nothing', async ($, on) => {
  const w = world($, on)
  w.files.set('C:\\Mgr\\.dispatch\\proxy.log', '2026-12-21T00:00:00.000Z on: commit + push · 3 tasks; until 2099-01-01T00:00:00.000Z\n')
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await w.look()
  const log = w.files.get('C:\\Mgr\\.dispatch\\proxy.log') ?? ''
  // An older line ("commit + push · 3 tasks") is named as written.
  expect(log).toMatch(/ off: the mod reloaded \(commit \+ push was on\)\n$/)
  expect(log.match(/the mod reloaded/g)).toHaveLength(1)
  expect(w.toasts).toContain('proxy: a reload of the mod turned every switch off (commit + push was on); set them again in PROXY')
  // Only told: still off.
  expect((await $.command.run({ command: 'dispatch', args: 'proxy', ...RUN }))?.text).toMatch(/^Proxy mode is off\./)
  // The manager's rules say so.
  expect(w.files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('(not on the company PC, where a reload turns every switch off and the stop row back to HOLD)')
})

test('0.1.42: no reload notice where proxy.log ends with an "off" line or its "on" is past its time', async ($, on) => {
  const w = world($, on)
  const was = '2026-12-21T00:00:00.000Z on: commit + push · 3 tasks; until 2099-01-01T00:00:00.000Z\n2026-12-21T01:00:00.000Z off: OFF pressed\n2026-12-21T02:00:00.000Z on: commit + push · 3 tasks; until 1970-01-01T00:00:01.000Z\n'
  w.files.set('C:\\Mgr\\.dispatch\\proxy.log', was)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await w.look()
  expect(w.files.get('C:\\Mgr\\.dispatch\\proxy.log')).toBe(was)
  expect(w.toasts.some(one => one.includes('reload'))).toBe(false)
})

test('0.1.43: a reload names the switches that were on, from a line of the switches', async ($, on) => {
  const w = world($, on)
  w.files.set('C:\\Mgr\\.dispatch\\proxy.log', '2026-12-21T00:00:00.000Z on: commit push (1 company repo: never pushed) · every task, also new ones; until 2099-01-01T00:00:00.000Z\n')
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await w.look()
  expect(w.files.get('C:\\Mgr\\.dispatch\\proxy.log')).toMatch(/ off: the mod reloaded \(commit push was on\)\n$/)
  expect(w.toasts).toContain('proxy: a reload of the mod turned every switch off (commit push was on); set them again in PROXY')
  expect((await $.command.run({ command: 'dispatch', args: 'proxy', ...RUN }))?.text).toMatch(/^Proxy mode is off\./)
  // The manager's rules name the switches.
  expect(w.files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('three switches, commit, push and archive, each on or off by itself')
})

test('0.1.47: a push plan written again with the same text (a push plan names no commit) is pushed again once there are new commits: the sengoku case; the log says when a run starts and stamps its end; the check log says by proxy', async ($, on) => {
  const base = '/Users/me/claude-code-hand-off'
  const wt = `${base}/.claude/worktrees/wt1`
  const start = 'a0'.repeat(20)
  const trees: WorktreeWorld = {
    folders: {
      [base]: { head: start, branch: 'main', changes: [], common: `${base}/.git` },
      [wt]: { head: start, branch: 'worktree-wt1', changes: ['hooks/register.tsx'], common: `${base}/.git` },
    },
    known: start,
    remote: start,
  }
  const PUSH_TEXT = JSON.stringify({ repo: wt, branch: 'worktree-wt1', remote: 'origin', into: 'main' }, null, 1)
  const plans = (w: World, head: string): void => {
    w.files.set('/Mgr/tasks/hand-off-repos/commit-plan.json', JSON.stringify({ ...PLAN, repo: wt, branch: 'worktree-wt1', head, files: ['hooks/register.tsx'], hashes: pinsOf(['hooks/register.tsx']), checks: ['bun test'] }))
    w.files.set('/Mgr/tasks/hand-off-repos/push-plan.json', PUSH_TEXT)
  }
  const pushes = (w: World): string[] => w.calls.filter(one => one.argv[1] === 'push' && !one.argv.includes('--dry-run')).map(one => one.argv.slice(2).join(' '))
  const w = world($, on, { mac: true, worktrees: trees })
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await press($, 'proxy', COMMIT, PUSH)
  plans(w, start)
  await w.look()
  const first = trees.folders[wt]?.head as string
  expect(pushes(w)).toEqual([`origin ${first}:refs/heads/main`])
  // The executor moves the done records away and writes the next plans: the push plan's text is the same as before.
  w.files.set('/Mgr/tasks/hand-off-repos/commit-plan.done-1.json', w.files.get('/Mgr/tasks/hand-off-repos/commit-plan.json') ?? '')
  const folder = trees.folders[wt] as WorktreeFolder
  folder.changes = ['hooks/register.tsx']
  folder.base = first
  plans(w, first)
  await w.look()
  await w.look()
  const second = trees.folders[wt]?.head as string
  expect(second).not.toBe(first)
  expect(pushes(w)).toEqual([`origin ${first}:refs/heads/main`, `origin ${second}:refs/heads/main`])
  // Nothing new: the same plan text and HEAD are not tried again.
  w.files.set('/Mgr/tasks/hand-off-repos/push-plan.json', PUSH_TEXT)
  await w.look()
  await w.look()
  expect(pushes(w)).toHaveLength(2)
  const log = w.files.get('/Mgr/.dispatch/proxy.log') ?? ''
  expect(log).toContain(' commit hand-off-repos: started (plan /Mgr/tasks/hand-off-repos/commit-plan.json)')
  expect(log).toContain(' push hand-off-repos: started (plan /Mgr/tasks/hand-off-repos/push-plan.json)')
  const checkLogs = [...w.files.entries()].filter(([path]) => path.startsWith('/Mgr/tasks/hand-off-repos/checks/')).map(([, text]) => text)
  expect(checkLogs.length).toBeGreaterThan(0)
  for (const text of checkLogs) expect(text).toMatch(/^# Checks run by proxy at /)
})

/** A setting as the mod keeps it after the person's presses (0.1.50). */
const KEPT = { version: 1, commit: true, push: false, archive: false, stop: 'ask', own: [], at: Date.parse('2026-12-25T20:00:00Z') }

test('0.1.50: the person\'s presses keep the whole setting in the store (switches, stop row); the panel says it is kept; the last switch off keeps only the stop row; ALL OFF and /dispatch proxy off forget it; a command alone writes nothing', async ($, on) => {
  const w = world($, on, { mac: true })
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  // /dispatch proxy on only says how: nothing kept.
  await $.command.run({ command: 'dispatch', args: 'proxy on', ...RUN })
  expect(w.store.get('proxy-kept') ?? null).toBeNull()
  await press($, 'proxy', COMMIT, 'proxy-stop-ask')
  expect(w.store.get('proxy-kept')).toMatchObject({ version: 1, commit: true, push: false, archive: false, stop: 'ask', own: [] })
  {
    const pane = await $.ui.mount(PANE)
    expect((((await pane.find({ type: 'Box', key: 'proxy-kept' })) as { text?: string } | undefined)?.text ?? '')).toContain('over a restart: commit on; stop ASK')
    await pane.unmount()
  }
  // The last switch off: the stop row is still kept.
  await press($, COMMIT)
  expect(w.store.get('proxy-kept')).toMatchObject({ commit: false, push: false, archive: false, stop: 'ask' })
  await press($, PUSH)
  expect(w.store.get('proxy-kept')).toMatchObject({ push: true, stop: 'ask' })
  // ALL OFF forgets it all.
  await press($, 'proxy-all-off')
  expect(w.store.get('proxy-kept')).toBeNull()
  {
    const pane = await $.ui.mount(PANE)
    expect(await pane.findAll({ type: 'Box', key: 'proxy-kept' })).toHaveLength(0)
    await pane.unmount()
  }
  // /dispatch proxy off forgets it too.
  await press($, 'proxy-stop-flow')
  expect(w.store.get('proxy-kept')).toMatchObject({ stop: 'flow' })
  await $.command.run({ command: 'dispatch', args: 'proxy off', ...RUN })
  expect(w.store.get('proxy-kept')).toBeNull()
})

test('0.1.50: at a reload the kept setting is set again and said (proxy.log, a toast): a waiting commit plan is committed by proxy; the stop row is ASK; the rules say so', async ($, on) => {
  const w = world($, on, { mac: true, kept: KEPT })
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await w.look()
  const log = w.files.get('/Mgr/.dispatch/proxy.log') ?? ''
  expect(log).toContain(' on: commit · every task, also new ones (restored from your last setting: commit on; stop ASK; set 2026-12-25T20:00:00.000Z)')
  expect(log).not.toContain('the mod reloaded')
  expect(w.toasts).toContain('proxy: restored from your last setting: commit on; stop ASK. ALL OFF in PROXY turns them off.')
  expect((await $.command.run({ command: 'dispatch', args: 'proxy', ...RUN }))?.text).toMatch(/^Proxy mode is on: commit/)
  w.files.set('/Mgr/tasks/hand-off-repos/commit-plan.json', JSON.stringify({ ...PLAN, repo: '/Users/me/claude-code-hand-off' }))
  await w.look()
  expect(w.calls.filter(one => one.argv.includes('commit'))).toHaveLength(1)
  {
    const pane = await $.ui.mount(PANE)
    expect(await pane.findAll({ type: 'Box', key: 'proxy-kept' })).toHaveLength(0)
    await pane.unmount()
  }
  // While on, the amber bar opens the panel; ALL OFF there works on the restored setting.
  await press($, 'proxy-on-bar')
  {
    const pane = await $.ui.mount(PANE)
    expect((((await pane.find({ type: 'Box', key: 'proxy-kept' })) as { text?: string } | undefined)?.text ?? '')).toContain('over a restart: commit on; stop ASK')
    expect(await pane.findAll({ type: 'Text', text: ' ● ASK ' })).toHaveLength(1)
    await pane.unmount()
  }
  await press($, 'proxy-all-off')
  expect((await $.command.run({ command: 'dispatch', args: 'proxy', ...RUN }))?.text).toMatch(/^Proxy mode is off\./)
  expect(w.store.get('proxy-kept')).toBeNull()
  expect(w.files.get('/Mgr/.dispatch/manager.md')).toContain("The mod keeps the person's last setting (the switches and the stop row) over a reload of the mod")
  expect(w.files.get('/Mgr/.dispatch/manager.md')).toContain('You have no way to set it: never try')
})

test('0.1.50: a kept value of another shape (edited, another version) is not used: every switch off, stop HOLD, said in the log and a toast, and forgotten', async ($, on) => {
  const w = world($, on, { mac: true, kept: { ...KEPT, push: true, extra: 'x' } })
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await w.look()
  expect(w.files.get('/Mgr/.dispatch/proxy.log')).toContain(' off: your kept setting was not used (not a setting the mod wrote); every switch off, stop HOLD')
  expect(w.toasts).toContain('proxy: your kept setting was not used (not a setting the mod wrote); every switch off, stop HOLD')
  expect((await $.command.run({ command: 'dispatch', args: 'proxy', ...RUN }))?.text).toMatch(/^Proxy mode is off\./)
  expect(w.store.get('proxy-kept')).toBeNull()
})

test('0.1.50: on the company PC nothing is kept: a kept value is not used (said), and presses write nothing', async ($, on) => {
  const w = world($, on, { kept: KEPT })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await w.look()
  expect(w.files.get('C:\\Mgr\\.dispatch\\proxy.log')).toContain(' off: your kept setting was not used (this is the company PC); every switch off, stop HOLD')
  expect((await $.command.run({ command: 'dispatch', args: 'proxy', ...RUN }))?.text).toMatch(/^Proxy mode is off\./)
  await press($, 'proxy', COMMIT, 'proxy-stop-ask')
  expect(w.store.get('proxy-kept') ?? null).toBeNull()
  {
    const pane = await $.ui.mount(PANE)
    expect((((await pane.find({ type: 'Box', key: 'proxy-no-time' })) as { text?: string } | undefined)?.text ?? '')).toContain('this is the company PC: nothing is kept over a restart')
    await pane.unmount()
  }
})

// The tests' shared engine, fixtures and git stand-ins (one test file per module: dispatch.test.ts the Manager's,
// secretary.test.ts, shell.test.ts). Not a test file itself.

import { test as engineTest } from 'claude-code/testing'
import type { TestBody, TestOptions, TestRest } from 'claude-code/testing'
import type { TaskMarks } from '../types'
import { SELF_PS, encodedOf } from '../hooks/core/desktop'


/** The fields an agent of $.agent.list() carries since Claude Code 2.1.347 that the tests do not look at. */
export const AGENT_DEFAULTS = { kind: 'local_agent' as const, taskStatus: 'running' as const, label: '', startTime: 0, cwd: '', tokenCount: 0, tokenSamples: [] as number[], hasRow: false }

/**
 * Each test's time limit. The default 5 s was passed once (#880) by a test
 * that takes about 0.6 s, while the machine was busy and the file loaded
 * cold. 20 s was passed too (2026-12-21, a ✓ press): three pane tests that
 * take 3 to 4 s ran over it while the Mac was loaded (load average 12), and
 * ✓ refused the commit. 90 s leaves room for a machine ten times as slow
 * and still catches a hang well within a check's 600 s.
 */
export const TIME_LIMIT_MS = 90_000

/** test, with TIME_LIMIT_MS unless the test gives its own. */
export function test(name: string, ...rest: TestRest): void {
  const [options, body]: [TestOptions, TestBody] = rest.length === 1 ? [{}, rest[0]] : [rest[0], rest[1]]
  engineTest(name, { timeoutMs: TIME_LIMIT_MS, ...options }, body)
}

export const RUN = { origin: { kind: 'composer' as const }, presentation: { isFullscreen: true, columns: 160 } }

export const PANE = {
  plugin: 'dispatch',
  surface: 'terminal' as const,
  component: 'Pane',
  requestId: 'dispatch',
  viewport: { columns: 160, rows: 40 },
  props: { title: 'DISPATCH', isFocused: false, bodyColumns: 53, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

/**
 * Shows a view of the DISPATCH pane (0.1.22): s SETTINGS by the gear in the tab row (the FOLDER panel, proxy mode,
 * the executors' model, the modules), d DISPATCH by the Manager's figure (the MAP block, notes, tasks). It stays until
 * switched again.
 */
/** A mounted pane as the figure helpers use it. */
type FigurePane = { findAll: (query: never) => Promise<unknown>; press: (args: { key: string }) => Promise<unknown> }

/** The figure row's figures (0.1.26: one Client, `figure-row`), as its props give them; a narrow pane's glyph keys otherwise. */
export async function figuresOf(pane: FigurePane): Promise<{ id: string; label: string; from: number; to: number; rest: { text: string; colour?: string; background?: string; isInverse?: boolean }[][]; up: { text: string; colour?: string; background?: string; isInverse?: boolean }[][] }[]> {
  const row = ((await pane.findAll({ type: 'Client', key: 'figure-row' } as never)) as { props?: { props?: { figures?: never[] } } }[])[0]

  return row?.props?.props?.figures ?? []
}

/** The figures' keys, as the Buttons were keyed before 0.1.26 (`tab-<id>`): the Client's figures, or a narrow pane's glyph keys. */
export async function figureKeysOf(pane: FigurePane): Promise<string[]> {
  const figures = await figuresOf(pane)
  if (figures.length > 0) return figures.map(one => `tab-${one.id}`)

  return ((await pane.findAll({ type: 'Button' } as never)) as { key?: string }[]).map(one => String(one.key ?? '')).filter(key => key.startsWith('tab-'))
}

/** A figure's drawing at rest (or `up`: under the pointer) as the Button's children read before 0.1.26: per row a string for an uncoloured run, a Text-like part per run, '\n' between rows. */
export async function figurePartsOf(pane: FigurePane, id: string, frame: 'rest' | 'up' = 'rest'): Promise<({ props?: Record<string, unknown>; children?: unknown[] } | string)[]> {
  const one = (await figuresOf(pane)).find(figure => figure.id === id)
  if (one === undefined) return []

  return one[frame].flatMap((runs, y) => [
    ...runs.map(run =>
      (run as { isMargin?: boolean }).isMargin === true
        ? run.text
        : { props: { ...(run.colour === undefined ? {} : { color: run.colour }), ...(run.background === undefined ? {} : { backgroundColor: run.background }), ...(run.isInverse === true ? { inverse: true } : {}), ...((run as { isBold?: boolean }).isBold === true ? { weight: 'bold' } : {}) }, children: [run.text] },
    ),
    ...(y < one[frame].length - 1 ? ['\n'] : []),
  ])
}

/** Presses a figure: a click (down, up) on the figure row's Client at the figure's first cell; a narrow pane's glyph key otherwise. */
export async function pressFigure(pane: FigurePane, id: string): Promise<void> {
  const pointer = (pane as unknown as { pointer: (args: unknown) => Promise<unknown> }).pointer.bind(pane)
  const one = (await figuresOf(pane)).find(figure => figure.id === id)
  if (one === undefined) {
    await pane.press({ key: `tab-${id}` })

    return
  }
  await pointer({ type: 'down', x: one.from + 1, y: 2, button: 'left', in: 'figure-row' })
  await pointer({ type: 'up', x: one.from + 1, y: 2, button: 'left', in: 'figure-row' })
}

type Mount = Parameters<Parameters<TestBody>[0]['ui']['mount']>[0]
/** A mount as the tests spell it (their own PANE, TALL, MAP…): passed on as the engine's. */
type MountLike = object

/** Turns the figure row one page on (0.1.38): a click on › in a fresh mount; false where the row has no ›. */
async function nextFigurePage($: Parameters<TestBody>[0], mount: MountLike): Promise<boolean> {
  const pane = await $.ui.mount(mount as Mount)
  const next = (await figuresOf(pane)).find(one => one.id === '›')
  if (next !== undefined) {
    const pointer = (pane as unknown as { pointer: (args: unknown) => Promise<unknown> }).pointer.bind(pane)
    await pointer({ type: 'down', x: next.from, y: 2, button: 'left', in: 'figure-row' })
    await pointer({ type: 'up', x: next.from, y: 2, button: 'left', in: 'figure-row' })
    for (let turn = 0; turn < 10; turn++) await settled()
  }
  await pane.unmount()

  return next !== undefined
}

/** The figure row's pages (0.1.38): per page the figures' keys (`tab-<id>`, no arrows), from the page showing round to it again. */
export async function figurePagesOf($: Parameters<TestBody>[0], mount: MountLike = PANE): Promise<string[][]> {
  const pages: string[][] = []
  for (let page = 0; page < 8; page++) {
    const pane = await $.ui.mount(mount as Mount)
    const keys = (await figureKeysOf(pane)).filter(key => key !== 'tab-‹' && key !== 'tab-›')
    await pane.unmount()
    if (pages.length > 0 && keys.join() === pages[0]?.join()) break
    pages.push(keys)
    if (!(await nextFigurePage($, mount))) break
  }

  return pages
}

/** Every figure's key in the row, page after page (0.1.38: at most three show at once). */
export async function allFigureKeysOf($: Parameters<TestBody>[0], mount: MountLike = PANE): Promise<string[]> {
  return (await figurePagesOf($, mount)).flat()
}

/** Pages the figure row (› as a person would) until the figure `id` shows; false where it never does. */
export async function showFigure($: Parameters<TestBody>[0], id: string, mount: MountLike = PANE): Promise<boolean> {
  for (let page = 0; page < 8; page++) {
    const pane = await $.ui.mount(mount as Mount)
    const figures = await figuresOf(pane)
    await pane.unmount()
    if (figures.length === 0 || figures.some(one => one.id === id)) return true
    if (!(await nextFigurePage($, mount))) return false
  }

  return false
}

/** Pages to the figure `id` and presses it, in a fresh mount each step. */
export async function pressFigureOn($: Parameters<TestBody>[0], id: string, mount: MountLike = PANE): Promise<void> {
  await showFigure($, id, mount)
  const pane = await $.ui.mount(mount as Mount)
  await pressFigure(pane, id)
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
}

export async function viewTo($: Parameters<TestBody>[0], to: 's' | 'd', mount: MountLike = PANE): Promise<void> {
  // On another page of the figure row (0.1.36; 0.1.38 fixed pages of three): › until it shows, as a person would.
  await pressFigureOn($, to === 's' ? 'settings' : 'manager', mount)
}

export const TASKS = [
  '# Tasks',
  '',
  '| Id | Status | Where | Waiting on | Updated |',
  '|---|---|---|---|---|',
  '| IUW-2011-secrets | running | E:\\wt\\IUW-2011-secrets | - | 2026-12-04 |',
  '| CA-graphmail | needs you | E:\\wt\\CA-be | Pat | 2026-12-04 |',
  '| hand-off-repos | done | C:\\Users\\me\\claude-code-hand-off | - | 2026-12-03 |',
].join('\n')

export const PROGRESS = ['# Progress: CA-graphmail', '', '## Now', 'Waiting for the time to rotate.', '', '## Next', '- Rotate the ClientSecret', '', '## Questions', '- Rotate now or on Friday?'].join('\n')

export type Files = Map<string, string>

/**
 * The shape a run of an icon's cells has, whatever it is drawn with: █ both pixels, ▀ the upper, ▄ the lower. A full cell
 * is drawn as a space on a ground, an upper pixel under another as an inverse ▄ (README, Design: no seams).
 */
export function shapeOf(text: string, props: Record<string, unknown> | undefined): string {
  if (props?.inverse === true) return text.replaceAll('\u2584', '\u2580')
  if (props?.backgroundColor !== undefined && props.color === undefined) return text.replaceAll(' ', '\u2588')

  return text
}

/** What the mod last asked $.ui.open for (the pane's size and background). */
export let lastOpen: Record<string, unknown> | undefined

/** A task's edge colour as the mod works it out (from the id alone). */
export function edgeColourOf(id: string): string {
  const colours = ['#7aa2f7', '#bb9af7', '#2ac3de', '#f7768e', '#73daca', '#e6a0c4']
  let hash = 2166136261
  for (const char of id.toLowerCase()) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0

  return colours[hash % colours.length] ?? ''
}

/**
 * The texts of a pane with the open card's info table read back as lines (README, Design: info tables):
 * a label cell and its value cell become one text, `name` padded to 9 then the value, a wrapped value's
 * lines joined by a space; every other text as it is, in order.
 */
export function mergedTextsOf(all: readonly { text?: string | null }[]): string[] {
  const out: string[] = []
  for (let at = 0; at < all.length; at++) {
    const label = all[at]?.text ?? ''
    // 0.1.56: the label column is the block's widest label (9 at the least); its wrapped lines' label cells as wide, blank.
    const name = /^ (waiting|where|updated|agent|session|permissions|worktree) *$/.exec(label)?.[1]
    if (name === undefined || label.length < 9) {
      out.push(label)
      continue
    }
    const parts = [(all[at + 1]?.text ?? '').trim()]
    at++
    while ((all[at + 1]?.text ?? 'x') === ' '.repeat(label.length)) {
      parts.push((all[at + 2]?.text ?? '').trim())
      at += 2
    }
    out.push(`${name.padEnd(Math.max(9, name.length + 1))}${parts.join(' ')}`)
  }

  return out
}

/** The fixture's own path: on macOS and Linux the engine takes `C:\\…` as relative and puts the current folder before it; that is taken off, and / made \\ as Windows does. */
export const winPath = <T extends string | undefined>(path: T): T => path?.replace(/^(?:\/.*?\/)?([A-Za-z]:[\\/].*)$/, (_, own: string) => own.replace(/[\\/]+/g, '\\')) as T

const sepOf = (path: string): string => (path.includes('\\') || /^[A-Za-z]:/.test(path) ? '\\' : '/')

/** The engine beneath the mod: a file system in memory, a home folder, a session root. */
export function engine(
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
  /** The test answers the clock itself (mock.clock): no stand-ins for it here. */
  isClockMocked = false,
): void {
  // The tests before session mode run their executors as subagents; the session tests choose 'session'.
  if (!store.has('executor-mode')) store.set('executor-mode', 'subagent')
  on('command.register', () => ({ value: { command: 'dispatch' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: root }))
  on('env.get', (_, e) => ({ value: e.name === (root.startsWith('/') ? 'HOME' : 'USERPROFILE') ? (root.startsWith('/') ? '/Users/me' : 'C:\\Home') : env[e.name] }))
  on('fs.read', (_, e) => (files.has(winPath(e.path)) ? { value: files.get(winPath(e.path)) ?? '' } : { deny: 'no such file' }))
  // A folder exists where a file lies in it.
  on('fs.exists', (_, e) => ({ value: files.has(winPath(e.path)) || [...files.keys()].some(path => path.toLowerCase().startsWith(`${winPath(e.path).toLowerCase().replace(/[\\/]+$/, '')}${sepOf(winPath(e.path))}`)) }))
  on('fs.stat', (_, e) => {
    if (files.has(winPath(e.path))) return { value: { kind: 'file' as const, size: (files.get(winPath(e.path)) ?? '').length, mtimeMs: 0, isLink: false } }
    const isDir = [...files.keys()].some(path => path.toLowerCase().startsWith(`${winPath(e.path).toLowerCase().replace(/[\\/]+$/, '')}${sepOf(winPath(e.path))}`))

    return isDir ? { value: { kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false } } : { deny: 'no such file' }
  })
  on('fs.list', (_, e) => {
    const dir = `${winPath(e.path).replace(/[\\/]+$/, '')}${sepOf(winPath(e.path))}`
    const inside = [...files.keys()].filter(path => path.startsWith(dir)).map(path => path.slice(dir.length))
    const names = inside.filter(rest => !rest.includes(sepOf(dir)))
    // A folder in it: the first part of a deeper path.
    const dirs = [...new Set(inside.filter(rest => rest.includes(sepOf(dir))).map(rest => rest.split(sepOf(dir))[0] ?? ''))]

    return {
      value: [
        ...names.map(name => ({ name, kind: 'file' as const, size: (files.get(dir + name) ?? '').length, mtimeMs: 0, isLink: false })),
        ...dirs.map(name => ({ name, kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false })),
      ],
    }
  })
  on('fs.write', (_, e) => {
    files.set(winPath(e.path), e.text)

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
  if (!isClockMocked) {
    on('clock.every', () => ({ value: undefined }))
    on('clock.after', () => ({ value: undefined }))
  }
  // The waits between ssh tries (0.1.40): none in the tests.
  on('clock.sleep', () => ({ value: undefined }))
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)

    return { value: undefined }
  })
}

export const CONFIG = 'C:\\Home\\.claude\\dispatch.json'

/** The manager folder with briefs: a done task and a running one name a repo; CA-graphmail has no brief. */
export function briefFiles(): Files {
  return new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\hand-off-repos\\brief.md', '# hand-off-repos\n\n- Repo / worktree: C:\\Users\\me\\claude-code-hand-off (the hand-off mod)\n- Branch: main\n'],
    ['C:\\Mgr\\tasks\\IUW-2011-secrets\\brief.md', '- Repo / worktree: `E:\\wt\\IUW-2011-secrets`\n'],
  ])
}

/** A repo as git status sees it: files not committed, and commits ahead of the upstream (none: no upstream). */
export type Repo = { changes: string[]; ahead: number | 'no upstream'; onOrigin?: number }

/**
 * `git status --porcelain=v1` as git writes it: with -z, each entry as it is and ended by NUL;
 * without, one per line, and a path with a byte over 0x7f quoted in octal escapes (core.quotePath's default).
 */
function statusOutOf(args: readonly string[], entries: readonly string[]): string {
  if (args.includes('-z')) return entries.map(entry => `${entry}\0`).join('')
  const quoted = (path: string): string => (/[^\x20-\x7e]/.test(path) ? `"${[...new TextEncoder().encode(path)].map(byte => (byte > 0x7e || byte < 0x20 ? `\\${byte.toString(8)}` : String.fromCharCode(byte))).join('')}"` : path)

  return entries.map(entry => `${entry.slice(0, 3)}${quoted(entry.slice(3))}`).join('\n')
}

/** git as the pane asks it (`status --porcelain=v2 --branch`), answering from `repo` as it is at the call; every call is kept. `onOrigin`: origin has the branch, this many commits behind HEAD (no upstream set). */
export function git(on: Parameters<TestBody>[1], repo: Repo, calls: string[][] = []): void {
  on('process.run', (_, e) => {
    calls.push([...e.argv, winPath(e.init?.cwd) ?? ''])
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

/** A card's row as drawn (chip, gauge box, keys), its whole text; undefined where the card is not drawn. */
export const rowTextOf = async (pane: { find: (query: { type: 'Box'; key: string }) => Promise<unknown> }, id: string): Promise<string | undefined> =>
  ((await pane.find({ type: 'Box', key: `row-${id}` })) as { text?: string } | undefined)?.text

/** A card's gauge box as drawn: the status column, the age, the % (its whole text). */
export const boxTextOf = async (pane: { find: (query: { type: 'Box'; key: string }) => Promise<unknown> }, id: string): Promise<string | undefined> =>
  ((await pane.find({ type: 'Box', key: `box-${id}` })) as { text?: string } | undefined)?.text

export const settled = async (): Promise<void> => {
  for (let turn = 0; turn < 200; turn++) await Promise.resolve()
}

/** Which of the keys found are git keys (those a person can press). */
export const gitKeys = (buttons: readonly { key?: string | null }[]): string[] =>
  buttons.map(one => one.key ?? '').filter(key => /^(commit|push)-/.test(key))

/** git in a repo as the commit and push by plan ask it: each call kept (argv, cwd, stdin). */
/** The blob sha the test git gives a file on disk: its path's char codes as 40 hex digits (case ignored, as on Windows). */
export const blobOf = (path: string): string => [...path.toLowerCase()].map(char => char.charCodeAt(0).toString(16)).join('').padEnd(40, '0').slice(0, 40)


/** How a test answers the checks ✓ runs through the shell: by command line (and repo), an exit code and output; `edit` runs first (a check that changes a file); none: exit 0. */
export type CheckStandIn = { answer?: (command: string, cwd: string, timeoutMs: number | undefined) => { code: number; out?: string; err?: string } | 'timeout'; edit?: (command: string, cwd: string) => void }

/** A check run: kept in `calls` as [shell, command] with its cwd; answered by the stand-in. */
export function checkRunOf(standIn: CheckStandIn | undefined, argv: readonly string[], cwd: string, calls: { argv: string[]; cwd?: string }[], timeoutMs?: number): { value: { exitCode: number; stdout: string; stderr: string; isStdoutTruncated: boolean; isStderrTruncated: boolean } } {
  const command = argv[argv.length - 1] ?? ''
  calls.push({ argv: [...argv], cwd })
  standIn?.edit?.(command, cwd)
  const answer = standIn?.answer?.(command, cwd, timeoutMs) ?? { code: 0, out: 'ok' }
  if (answer === 'timeout') throw new Error('the command is still running at its timeout')

  return { value: { exitCode: answer.code, stdout: answer.out ?? '', stderr: answer.err ?? '', isStdoutTruncated: false, isStderrTruncated: false } }
}

/** A plan's "hashes": each path on disk as the test git hashes it, each deleted one null. */
export const pinsOf = (paths: string[], deleted: string[] = []): Record<string, string | null> => Object.fromEntries([...paths.map(path => [path, blobOf(path)] as const), ...deleted.map(path => [path, null] as const)])

/** How a test's git commit answers instead of making the commit: Claude Code refusing the process (it throws), or git failing. */
export type CommitAnswer = { refused: string } | { code: number; out?: string; err?: string }

export function planGit(on: Parameters<TestBody>[1], state: { head: string; branch: string; ahead: number; changes: string[]; pushed: boolean; staged?: string[]; removed?: string[]; blobs?: Record<string, string>; upstream?: string | null; failPush?: boolean; check?: CheckStandIn; unborn?: boolean; commitAnswer?: CommitAnswer }, calls: { argv: string[]; stdin?: string; cwd?: string }[], clean?: string): void {
  on('process.run', (_, e) => {
    // A check run by ✓ through the shell: answered by the test's stand-in.
    if (e.argv[0] !== 'git') return checkRunOf(state.check, e.argv, winPath(e.init?.cwd) ?? '', calls, e.init?.timeoutMs)
    calls.push({ argv: [...e.argv], ...(e.init?.stdin === undefined ? {} : { stdin: e.init.stdin }), ...(e.init?.cwd === undefined ? {} : { cwd: winPath(e.init.cwd) }) })
    // A repo with nothing to commit or push (the first of a brief's line, in the second-repo test).
    if (clean !== undefined && winPath(e.init?.cwd) === clean) return { value: { exitCode: 0, stdout: '# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +0 -0\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const args = e.argv.slice(1).filter((one, at, all) => one !== '-c' && all[at - 1] !== '-c')
    const line = args.join(' ')
    if (line === 'status --porcelain=v2 --branch') return ok([`# branch.oid ${state.head}`, `# branch.head ${state.branch}`, '# branch.upstream origin/main', `# branch.ab +${state.ahead} -0`, ...state.changes.map(path => `1 .M N... 100644 100644 100644 abc abc ${path}`), ''].join('\n'))
    // A repo with no commit yet: HEAD names none; git says so as real git does (exit 128, or exit 1 and nothing with --verify --quiet).
    if (state.unborn === true) {
      if (line === 'rev-parse HEAD' || line === 'rev-parse --abbrev-ref HEAD') return { value: { exitCode: 128, stdout: '', stderr: "fatal: ambiguous argument 'HEAD': unknown revision or path not in the working tree.", isStdoutTruncated: false, isStderrTruncated: false } }
      if (line === 'rev-parse --verify --quiet HEAD') return { value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      if (args[0] === 'ls-tree') return { value: { exitCode: 128, stdout: '', stderr: 'fatal: Not a valid object name HEAD', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (line === 'symbolic-ref --short HEAD') return ok(`${state.branch}\n`)
    if (line === 'rev-parse --abbrev-ref HEAD') return ok(`${state.branch}\n`)
    if (line === 'rev-parse HEAD') return ok(`${state.head}\n`)
    // Changed files are in the index and on disk; `staged` were removed by git rm (in HEAD only), `removed` were deleted on disk (still in the index).
    const [staged, removed] = [state.staged ?? [], state.removed ?? []]
    const asked = args.slice(args.indexOf('--') + 1)
    if (line.startsWith('status --porcelain=v1')) return ok(statusOutOf(args, [...state.changes.map(path => ` M ${path}`), ...staged.map(path => `D  ${path}`), ...removed.map(path => ` D ${path}`)]))
    // A planned path takes the file itself, or the files in a planned folder.
    const isAsked = (path: string): boolean => asked.some(one => path === one || path.startsWith(`${one}/`))
    if (args[0] === 'ls-files') return ok([...state.changes, ...removed].filter(isAsked).map(path => `${path}\0`).join(''))
    if (args[0] === 'ls-tree') return ok([...state.changes, ...staged, ...removed].filter(isAsked).map(path => `${path}\0`).join(''))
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
      const answer = state.commitAnswer
      if (answer !== undefined && 'refused' in answer) throw new Error(answer.refused)
      if (answer !== undefined) return { value: { exitCode: answer.code, stdout: answer.out ?? '', stderr: answer.err ?? '', isStdoutTruncated: false, isStderrTruncated: false } }
      state.unborn = false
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

/** The manager folder for the hand-off key: CA-graphmail names a repo and records its executor; the others have no executor. */
export function handoffFiles(): Files {
  return new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\CA-graphmail\\brief.md', '# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n- Branch: main\n- Executor: adba238dda4236fd6\n'],
    ['C:\\Mgr\\tasks\\hand-off-repos\\brief.md', '# hand-off-repos\n\n- Branch: main\n- Executor: a999\n'],
    // CA-graphmail's repo is set up for hand-off (the hand-off mod's own file and key).
    ['C:\\Home\\.claude\\hand-off-places.json', JSON.stringify({ 'e:\\wt\\ca-be': 'E:\\wt\\CA-be\\hand-off' })],
  ])
}

/** A session that submits prompts and runs tools: what reached the bottom of each, kept. */
export function refEngine(on: Parameters<TestBody>[1], root: string, store: Map<string, unknown>, files: Files) {
  const prompts: { text: string; context: readonly string[] }[] = []
  const calls: Record<string, unknown>[] = []
  engine(on, files, root, [], store)
  on('agent.list', () => ({ value: [{ id: 'b1', name: 'IUW-2011-secrets', type: 'dispatch:executor', ...AGENT_DEFAULTS, status: 'running' as const, description: 'IUW' }] }))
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

export const CA_SESSION = '1a2b3c4d-1111-2222-3333-444455556666'

/**
 * The engine for session mode: `claude` on the host stands in by a list of
 * sessions (`claude agents --json`), `--bg` starting or waking one, `stop`
 * ending one; sends, prompts, registered tools and commands are kept.
 */
export function sessionEngine(on: Parameters<TestBody>[1], root: string, files: Files, options: { store?: Map<string, unknown>; isTrusted?: boolean; untrustedRepos?: string[]; moveFails?: boolean; sessionId?: string; listed?: Record<string, unknown>[]; picked?: string; pickFails?: string; env?: Record<string, string>; git?: { branch: string; head: string }; drops?: string[]; toasts?: string[]; fill?: () => number; lostStarts?: () => boolean; windowsSessions?: () => string; marks?: TaskMarks[]; sets?: { plugin: string; key: string; value: unknown }[] } = {}) {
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
    runs.push({ argv: e.argv, cwd: winPath(e.init?.cwd) })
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
    // The same on macOS: mkdir, then mv; and the Terminal window just runs.
    if (command === '/bin/mv') {
      const [from, to] = [args[0] ?? '', args[1] ?? '']
      if (options.moveFails === true) return { value: { ...answer('', 1).value, stderr: 'mv: Permission denied\n' } }
      for (const [path, text] of [...files.entries()]) {
        if (!path.startsWith(`${from}/`)) continue
        files.delete(path)
        files.set(`${to}${path.slice(from.length)}`, text)
      }

      return answer('')
    }
    // The macOS folder window: the folder picked (with the slash osascript ends it with), or the error it ends with.
    if (command === 'osascript' && script.includes('choose folder')) return options.pickFails === undefined ? answer(`${options.picked ?? ''}/\n`) : { value: { ...answer('', 1).value, stderr: options.pickFails } }
    if (command === '/bin/mkdir' || command === 'osascript') return answer('')
    // The folder window answers the folder picked; any other PowerShell (the trust window) just runs.
    // The Windows session check before a start or wake (hooks/core/desktop.tsx): what this test says, else nothing seen.
    if (command === 'powershell.exe' && e.argv.includes(encodedOf(SELF_PS))) return answer(options.windowsSessions?.() ?? '')
    if (command !== 'claude') return command === 'powershell.exe' ? answer(e.argv.join(' ').includes('FolderBrowserDialog') ? `${options.picked ?? ''}\r\n` : '') : answer('', 1)
    if (args[0] === 'agents') return answer(JSON.stringify(listed))
    if (args[0] === 'stop') {
      for (const one of listed) if (one.id === args[1]) delete one.pid

      return answer(`stopped ${args[1] ?? ''}`)
    }
    // A start claude answers but whose session never shows up in the list.
    if (args.includes('--bg') && options.lostStarts?.() === true) return answer('backgrounded · 99990000 (idle — send a prompt to start)')
    if (args.includes('--bg') && options.isTrusted === false) return answer('Workspace not trusted. Run `claude` in E:\\wt\\CA-be once and accept the trust prompt, then retry.')
    // A repo given with --add-dir that is not trusted: Claude names the first one (a wake has it from the saved options).
    const untrusted = args.includes('--bg') ? options.untrustedRepos?.[0] : undefined
    if (untrusted !== undefined)
      return { value: { ...answer('', 1).value, stderr: `Added folder not trusted: ${untrusted}. Leave out its --add-dir or, if you trust it and everything in its repository or below it, start \`claude\` there once and accept the trust prompt.\n` } }
    if (args.includes('--resume')) {
      const one = listed.find(each => each.sessionId === args[args.indexOf('--resume') + 1] || each.resume === args[args.indexOf('--resume') + 1])
      if (one !== undefined) one.pid = 7

      return answer(`note: woke session ${String(one?.id ?? '')} with its saved options.\nbackgrounded · ${String(one?.id ?? '')} · ${String(one?.name ?? '')} (idle — send a prompt to start)`)
    }
    if (args.includes('--bg')) {
      const name = args[args.indexOf('--name') + 1] ?? ''
      listed.push({ id: '1a2b3c4d', name, sessionId: CA_SESSION, pid: 9, status: 'idle', state: 'blocked', cwd: winPath(e.init?.cwd) })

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
    const drop = e.text.startsWith('[dispatch] Report from') || e.text.includes('— report held (✉)') ? options.drops?.shift() : undefined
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
  // The marks dispatch writes, in order, where the test asks for them (options.marks).
  on('state.set', (_, e) => {
    if (e.plugin === 'dispatch' && e.key === 'marks') options.marks?.push(e.value as TaskMarks)
    options.sets?.push({ plugin: String(e.plugin), key: String(e.key), value: e.value })

    return { value: { isSet: true as const, version: 1 } }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))

  return { store, listed, runs, sends, prompts, tools, commands }
}

/** The manager folder for session mode: CA-graphmail's brief names its repo. */
export function sessionFiles(brief = '# CA-graphmail\n\n- Repo / worktree: E:\\wt\\CA-be\n- Branch: main\n- Allowed: no\n'): Files {
  return new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    ['C:\\Mgr\\tasks.md', TASKS],
    ['C:\\Mgr\\tasks\\CA-graphmail\\brief.md', brief],
    ['C:\\Mgr\\tasks\\CA-graphmail\\progress.md', PROGRESS],
  ])
}

/** The manager's one-line notices for held reports, each as "STATUS: <STATUS> #<n>", in order. */
export function noticesOf(prompts: { text: string }[]): string[] {
  // 0.1.58: only a warned held report comes as a prompt, warnings gathered one line each.
  return prompts.flatMap(one =>
    one.text.split('\n').flatMap(line => {
      const notice = /^\[dispatch\] \S+ #(\d+) (\w+) — report held \(✉\)(?: — .*)?$/.exec(line)

      return notice === null ? [] : [`STATUS: ${notice[2] ?? ''} #${notice[1] ?? ''}`]
    }),
  )
}

/** 0.1.58: the held reports a toast showed (a plain held report brings no prompt), as noticesOf gives them. */
export function heldToastsOf(toasts: readonly string[]): string[] {
  return toasts.flatMap(one => {
    const toast = /^\S+ #(\d+) (\w+): report held \(✉\)$/.exec(one)

    return toast === null ? [] : [`STATUS: ${toast[2] ?? ''} #${toast[1] ?? ''}`]
  })
}

/** 0.1.58: the held lines kept to tell the manager with the person's next prompt (the store's), as noticesOf gives them. */
export function untoldOf(store: Map<string, unknown>): string[] {
  const kept = store.get('untold-held-reports')

  return Array.isArray(kept) ? noticesOf(kept as { text: string }[]) : []
}

/**
 * The marks dispatch writes to $.state, in order; this stands in for the
 * engine's state store, and `held.value` is what a read of it gives (the last
 * write; set it undefined to empty the store, as a /clear's new session does).
 */
export function stateWrites(on: Parameters<TestBody>[1], held: { value?: TaskMarks } = {}): TaskMarks[] {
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

/** Two repos for the multi-repo tests: each its own HEAD, changes and commits ahead; `fail` makes one git step fail in one repo. */
export type TwoRepo = { head: string; branch: string; changes: string[]; ahead: number; upstream?: string | null; unborn?: boolean }

export function twoRepoGit(
  on: Parameters<TestBody>[1],
  repos: Record<string, TwoRepo>,
  calls: { argv: string[]; cwd?: string }[],
  fail: { step?: 'commit' | 'push' | 'dry-run'; repo?: string; moveHeadOf?: string; check?: CheckStandIn } = {},
): void {
  let made = 0
  on('process.run', (_, e) => {
    const cwd = winPath(e.init?.cwd) ?? ''
    if (e.argv[0] !== 'git') return checkRunOf(fail.check, e.argv, cwd, calls, e.init?.timeoutMs)
    calls.push({ argv: [...e.argv], cwd })
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const no = (stderr: string) => ({ value: { exitCode: 1, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false } })
    const repo = repos[cwd]
    if (repo === undefined) return no('not a repo')
    const args = e.argv.slice(1).filter((one, at, all) => one !== '-c' && all[at - 1] !== '-c')
    const line = args.join(' ')
    const asked = args.slice(args.indexOf('--') + 1)
    if (line === 'status --porcelain=v2 --branch') return ok([`# branch.oid ${repo.head}`, `# branch.head ${repo.branch}`, '# branch.upstream origin/main', `# branch.ab +${repo.ahead} -0`, ...repo.changes.map(path => `1 .M N... 100644 100644 100644 abc abc ${path}`), ''].join('\n'))
    // A repo with no commit yet (see planGit).
    if (repo.unborn === true) {
      if (line === 'rev-parse HEAD' || line === 'rev-parse --abbrev-ref HEAD') return { value: { exitCode: 128, stdout: '', stderr: "fatal: ambiguous argument 'HEAD'", isStdoutTruncated: false, isStderrTruncated: false } }
      if (line === 'rev-parse --verify --quiet HEAD') return { value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      if (args[0] === 'ls-tree') return no('fatal: Not a valid object name HEAD')
    }
    if (line === 'symbolic-ref --short HEAD') return ok(`${repo.branch}\n`)
    if (line === 'rev-parse --abbrev-ref HEAD') return ok(`${repo.branch}\n`)
    if (line === 'rev-parse HEAD') return ok(`${repo.head}\n`)
    // A first commit undone: the branch's ref deleted while it still names that commit, so the repo has none again.
    if (args[0] === 'update-ref' && args[1] === '-d') {
      if (args[2] !== `refs/heads/${repo.branch}` || args[3] !== repo.head) return no('error: cannot lock ref')
      repo.unborn = true
      repo.head = ''

      return ok('')
    }
    if (line.startsWith('status --porcelain=v1')) return ok(statusOutOf(args, repo.changes.map(path => ` M ${path}`)))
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
      repo.unborn = false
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

/**
 * A main checkout and its executors' worktrees, by folder, for ✓ and ↑ on a
 * worktree's plans: each folder's HEAD, branch, changed files and git store
 * (`common`; a worktree of another repo has another), the commit its work was
 * built on (`base`), and origin's main twice: as this repo knows it
 * (`known`, refs/remotes/origin/main) and as it is on the remote (`remote`).
 */
export type WorktreeFolder = { head: string; branch: string; changes: string[]; common: string; base?: string; dirty?: string[]; top?: string }
export type WorktreeWorld = { folders: Record<string, WorktreeFolder>; known: string; remote: string; check?: CheckStandIn }

export function worktreeGit(on: Parameters<TestBody>[1], world: WorktreeWorld, calls: { argv: string[]; cwd?: string; stdin?: string }[]): void {
  let made = 0
  on('process.run', (_, e) => {
    const cwd = winPath(e.init?.cwd) ?? ''
    if (e.argv[0] !== 'git') return checkRunOf(world.check, e.argv, cwd, calls, e.init?.timeoutMs)
    calls.push({ argv: [...e.argv], cwd, ...(e.init?.stdin === undefined ? {} : { stdin: e.init.stdin }) })
    const answer = (exitCode: number, stdout: string, stderr = '') => ({ value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false } })
    const ok = (stdout: string) => answer(0, stdout)
    const one = world.folders[cwd]
    if (one === undefined) return answer(128, '', 'fatal: not a git repository (or any of the parent directories): .git')
    const args = e.argv.slice(1).filter((arg, at, all) => arg !== '-c' && all[at - 1] !== '-c')
    const line = args.join(' ')
    const asked = args.slice(args.indexOf('--') + 1)
    if (line === 'status --porcelain=v2 --branch') return ok([`# branch.oid ${one.head}`, `# branch.head ${one.branch}`, ...one.changes.map(path => `1 .M N... 100644 100644 100644 abc abc ${path}`), ''].join('\n'))
    if (line === 'rev-parse --show-toplevel') return ok(`${(one.top ?? cwd).replace(/\\/g, '/')}\n`)
    if (line === 'rev-parse --path-format=absolute --git-common-dir') return ok(`${one.common}\n`)
    if (line === 'rev-parse --abbrev-ref HEAD' || line === 'symbolic-ref --short HEAD') return ok(`${one.branch}\n`)
    if (line === 'rev-parse HEAD') return ok(`${one.head}\n`)
    if (line === 'rev-parse --verify --quiet refs/remotes/origin/main') return ok(`${world.known}\n`)
    if (line === 'merge-base --is-ancestor refs/remotes/origin/main HEAD') return answer(world.known === one.head || world.known === one.base ? 0 : 1, '')
    if (args[0] === 'log') return ok(world.known === one.head ? '' : `${one.head.slice(0, 7)} the worktree's work\n`)
    if (line === 'status --porcelain --untracked-files=no') return ok((one.dirty ?? []).map(path => ` M ${path}\n`).join(''))
    if (line.startsWith('status --porcelain=v1')) return ok(statusOutOf(args, one.changes.map(path => ` M ${path}`)))
    if (args[0] === 'ls-files' || args[0] === 'ls-tree') return ok(one.changes.filter(path => asked.includes(path)).map(path => `${path}\0`).join(''))
    if (args[0] === 'hash-object') return ok(`${blobOf(asked[0] ?? '')}\n`)
    if (args[0] === 'add') return ok('')
    if (args[0] === 'commit') {
      made += 1
      one.base = one.base ?? one.head
      one.head = `c0ffee${made}`.padEnd(40, '0')
      one.changes = []

      return ok('')
    }
    if (line === 'remote get-url origin') return ok('git@newlife70723-GitHub:newlife70723/claude-code-hand-off.git\n')
    if (args[0] === 'config') return ok('newlife70723\n')
    // A push of a sha into main: a fast-forward only where the remote's main is what the work was built on.
    if (args[0] === 'push') {
      const [sha, ref] = (args.at(-1) ?? '').split(':')
      if (ref !== 'refs/heads/main') return answer(1, '', `error: unexpected refspec ${args.at(-1)}`)
      if (world.remote !== one.base && world.remote !== sha) return answer(1, '', ` ! [rejected]        ${(sha ?? '').slice(0, 7)} -> main (fetch first)`)
      if (!args.includes('--dry-run')) {
        world.remote = sha as string
        world.known = sha as string
      }

      return ok('')
    }
    if (args[0] === 'merge') {
      if (args[1] !== '--ff-only') return answer(1, '', 'fatal: not a fast-forward')
      one.head = args[2] as string

      return ok(`Updating\nFast-forward\n`)
    }

    return answer(1, '', `fatal: the test git does not know: ${line}`)
  })
}

/** `tailscale status --json` as the Mac gave it on 2026-12-24 at 00:37 (trimmed, keys masked): the Company PC offline, last seen 7 minutes before, through the hkg relay; the home PC direct. */
export const TONIGHT_AT = Date.parse('2026-12-24T00:37:00+08:00')
export const TONIGHT = JSON.stringify({
  BackendState: 'Running',
  Self: { HostName: 'Weis-MacBook-Pro', TailscaleIPs: ['100.70.1.2'], Online: true },
  Peer: {
    'nodekey:aaa': { HostName: 'ericchunag', DNSName: 'ericchunag.tail1234.ts.net.', TailscaleIPs: ['100.121.7.107', 'fd7a:115c:a1e0::1'], Online: false, LastSeen: '2026-12-24T00:30:00+08:00', CurAddr: '', Relay: 'hkg', Active: false },
    'nodekey:bbb': { HostName: 'desktop-dfkjb6o', DNSName: 'desktop-dfkjb6o.tail1234.ts.net.', TailscaleIPs: ['100.109.9.36'], Online: true, LastSeen: '0001-01-01T00:00:00Z', CurAddr: '192.168.1.20:41641', Relay: 'tok', Active: true },
    'nodekey:ccc': { HostName: 'old-laptop', TailscaleIPs: ['100.99.1.1'], Online: true, LastSeen: '0001-01-01T00:00:00Z', CurAddr: '', Relay: 'tok', Active: true },
  },
})

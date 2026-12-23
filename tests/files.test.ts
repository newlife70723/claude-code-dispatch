// FILES (0.1.36): the drawer figure's tab, send_file, the head's look in the PCs' outboxes, the notice.

import { expect } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { Files } from './helpers'
import { test, RUN, PANE, engine, settled, figureKeysOf, figuresOf, pressFigure, pressFigureOn, viewTo, TONIGHT } from './helpers'
import { FIGURE_ARROW_GAP, spreadOf } from '../hooks/shell/pane'
import { FILES_ICON, FILES_RAISED, filesState, makeDirsArgvOf } from '../hooks/modules/files'
import { finishPushScript, listOutboxScript, noticeOf, preparePushScript, safeNameOf, scpArgvOf, sizeTextOf, stagedOf } from '../hooks/modules/files/logic'
import { scriptArgvsOf } from '../hooks/core/switch'
import { pixelLinesOf } from '../hooks/core/draw'

const NET = {
  machines: [
    { id: 'mac', name: 'MacBook', role: 'head', kind: 'laptop', host: 'Weis-MacBook-Pro', note: 'this machine', links: [] },
    { id: 'home', name: 'Home PC', kind: 'desktop', host: 'desktop-dfkjb6o', note: '', ssh: { address: '100.109.9.36', user: 'wei', key: '~/.ssh/windows-pc', knownHosts: '~/.ssh/known_hosts_windows-pc', os: 'windows' } },
    { id: 'company', name: 'Company PC', kind: 'desktop', host: 'EricChunag', note: '', company: true, manager: 'company-manager', ssh: { address: '100.121.7.107', user: 'Eric', key: '~/.ssh/company-pc', knownHosts: '~/.ssh/known_hosts_company-pc', os: 'windows' } },
  ],
  companyRepos: [],
}
const WAY = NET.machines[2]?.ssh as { address: string; user: string; key: string; knownHosts: string; os: 'windows' }
const HASH = 'a'.repeat(64)

/** The scripts the ssh calls carried (base64 pieces on the command line), each decoded whole, in order. */
function sentScripts(ran: { argv: string[] }[]): string[] {
  const out: string[] = []
  let bytes: number[] = []
  for (const one of ran.filter(call => call.argv[0] === 'ssh')) {
    const command = one.argv.at(-1) ?? ''
    const piece = /FromBase64String\('([A-Za-z0-9+/=]+)'\)/.exec(command)?.[1]
    if (piece === undefined) continue
    if (command.includes("'Create'")) bytes = []
    bytes.push(...[...atob(piece)].map(char => char.charCodeAt(0)))
    if (command.includes(';Invoke-Expression $c')) out.push(new TextDecoder().decode(new Uint8Array(bytes)))
  }

  return out
}

const b64 = (text: string): string => btoa(String.fromCharCode(...new TextEncoder().encode(text)))

type Ran = { argv: string[]; stdin?: string }

/** /dispatch, the drawer figure pressed, FILES drawn once: its text and its keys. */
async function showFiles($: Parameters<TestBody>[0]): Promise<{ text: string; keys: string[] }> {
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  const row = await $.ui.mount(PANE)
  expect(await figureKeysOf(row)).toContain('tab-filedrop')
  await pressFigure(row, 'filedrop')
  for (let turn = 0; turn < 10; turn++) await settled()
  await row.unmount()
  const pane = await $.ui.mount(PANE)
  const text = ((await pane.findAll({ type: 'Text' })) as { text?: string }[]).map(one => one.text ?? '').join('\n')
  const keys = ((await pane.findAll({ type: 'Button' })) as { key?: string }[]).map(one => one.key ?? '')
  await pane.unmount()

  return { text, keys }
}

/** The Mac head (/Mgr), network.json given; ssh answered by `ssh(script)`, scp and shasum by the test. */
function macHead(on: Parameters<TestBody>[1], options: { ssh: (script: string, to: string) => string; hash?: () => string; scp?: (argv: string[]) => number; settings?: Record<string, unknown>; mkdir?: number; open?: number; tailscale?: () => string; flaky?: { left: number } }) {
  const files: Files = new Map([
    ['/Users/me/.claude/dispatch.json', JSON.stringify({ folder: '/Mgr', ...(options.settings === undefined ? {} : { settings: options.settings }) })],
    ['/Mgr/tasks.md', '# Tasks\n\n| Id | Status | Where | Waiting on | Updated |\n|---|---|---|---|---|\n'],
    ['/Mgr/network.json', JSON.stringify(NET)],
    ['/Users/me/report.pdf', 'pdf bytes'],
  ])
  const store = new Map<string, unknown>()
  engine(on, files, '/Mgr', [], store, [], [], [], [], {}, true)
  // The clock: the pane's look every 5 s made by the test (tick); other waits never come due.
  let ticks: (() => void)[] = []
  on('clock.now', () => ({ value: Date.now() }))
  on('clock.every', (_, e) => (e.ms === 5_000 ? new Promise(resolve => ticks.push(() => resolve({ value: undefined }))) : new Promise(() => undefined)) as never)
  on('clock.after', () => new Promise(() => undefined) as never)
  const tick = async (): Promise<void> => {
    for (let turn = 0; turn < 10 || (ticks.length === 0 && turn < 3000); turn++) await settled()
    const due = ticks
    ticks = []
    for (const one of due) one()
    for (let turn = 0; turn < 200; turn++) await settled()
  }
  const ran: Ran[] = []
  const prompts: string[] = []
  let pending: string[] = []
  on('prompt.submit', (_, e) => {
    prompts.push(e.text)

    return { text: e.text, context: [] }
  })
  on('fs.rename', (_, e) => {
    files.set(e.to, files.get(e.from) ?? '')
    files.delete(e.from)

    return { value: undefined }
  })
  on('fs.remove', (_, e) => {
    files.delete(e.path)

    return { value: undefined }
  })
  on('process.run', (_, e) => {
    ran.push({ argv: [...e.argv], ...(e.init?.stdin === undefined ? {} : { stdin: e.init.stdin }) })
    const answer = (code: number, out: string, err = '') => ({ value: { exitCode: code, stdout: out, stderr: err, isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[0] === 'hostname') return answer(0, 'Weis-MacBook-Pro.local\n')
    // Tailscale's status (0.1.40): not installed unless the test gives it.
    if (/tailscale/i.test(e.argv[0] ?? '')) return options.tailscale === undefined ? answer(127, '', 'command not found') : answer(0, options.tailscale())
    // A connection that times out on the way, as many times as the test says.
    if ((e.argv[0] === 'ssh' || e.argv[0] === 'scp') && options.flaky !== undefined && options.flaky.left > 0) {
      options.flaky.left--

      return answer(255, '', 'ssh: connect to host 100.121.7.107 port 22: Operation timed out\r\n')
    }
    if (e.argv[0] === 'ssh') {
      // A script in pieces: answered once its last piece runs.
      const scripts = sentScripts(ran)
      if (scripts.length === pending.length) return answer(0, '')
      pending = scripts

      return answer(0, options.ssh(scripts.at(-1) ?? '', e.argv.find(part => part.includes('@')) ?? ''))
    }
    if (e.argv[0] === 'scp') return answer(options.scp?.([...e.argv]) ?? 0, '', options.scp?.([...e.argv]) ? 'scp: Connection closed' : '')
    if (e.argv[0] === 'mkdir') return answer(options.mkdir ?? 0, '', options.mkdir ? 'mkdir: /Mgr/exchange: Permission denied' : '')
    if (e.argv[0] === 'open') return answer(options.open ?? 0, '', options.open ? 'The file /Mgr/exchange does not exist.' : '')
    if (e.argv[0] === 'shasum') return answer(0, `${options.hash?.() ?? HASH}  ${e.argv.at(-1) ?? ''}\n`)

    return answer(1, '', 'not a repo')
  })

  return { files, store, ran, prompts, tick }
}

test('FILES (pure): scp -O with the map\'s fixed options and BatchMode, only ids on its command line; the check and move on the PC is a script on the command line (in pieces under cmd.exe\'s 8191), never standard input; a name with quotes stays inside its PowerShell string; the outbox listing reads only complete, well-formed entries', () => {
  const scp = scpArgvOf(WAY, '/Users/me/report.pdf', 'Eric@100.121.7.107:dispatch-incoming/fabc123.part')
  expect(scp.slice(0, 2)).toEqual(['scp', '-O'])
  expect(scp).toEqual(expect.arrayContaining(['-i', '~/.ssh/company-pc', 'IdentitiesOnly=yes', 'StrictHostKeyChecking=yes', 'UserKnownHostsFile=~/.ssh/known_hosts_company-pc', 'BatchMode=yes']))
  const finish = finishPushScript('fabc123', "O'Brien report.pdf", HASH, 'mac', 9)
  expect(finish).toContain(`if ($h -ne '${HASH}') { Remove-Item -LiteralPath $p -Force; 'FILE-BAD hash ' + $h; exit }`)
  expect(finish).toContain("Join-Path $d 'O''Brien report.pdf'")
  expect(finish).toContain("Join-Path $x 'mac'")
  expect(finish).toContain('.received.jsonl')
  for (const script of [preparePushScript, finish, listOutboxScript]) {
    const argvs = scriptArgvsOf(WAY, 'files-x', script) ?? []
    expect(argvs.length).toBeGreaterThan(0)
    for (const argv of argvs) expect((argv.at(-1) ?? '').length).toBeLessThan(8191)
  }
  expect(safeNameOf('C:\\Users\\Eric\\a:b?.txt')).toBe('a_b_.txt')
  expect(safeNameOf('/x/../')).toBe('file')
  expect([sizeTextOf(412), sizeTextOf(84 * 1024), sizeTextOf(1.2 * 1024 * 1024), sizeTextOf(230 * 1024 * 1024)]).toEqual(['412 B', '84 KB', '1.2 MB', '230 MB'])
  expect(noticeOf('company-pc', 'build.log', 2700000)).toBe('[dispatch] file from company-pc: build.log (2.6 MB)')
  const meta = b64(JSON.stringify({ name: 'spec 規格.pdf', size: 12, sha256: HASH, from: 'company' }))
  expect(stagedOf(`OUT mac fk1abc ${meta}\r\nOUT mac bad/id ${meta}\r\nOUT mac fk2abc ${b64('{"name":"x"}')}\r\nOUT-END\r\n`)).toEqual([{ id: 'fk1abc', to: 'mac', name: 'spec 規格.pdf', size: 12, sha256: HASH, from: 'company' }])
  // The figure: 8 × 10 pixels (5 rows of half blocks), as wide as the Jira tile; raised under the pointer.
  expect(FILES_ICON.rows).toHaveLength(10)
  expect(FILES_RAISED.rows).toHaveLength(10)
  expect(FILES_ICON.rows.every(row => row.length === 8) && FILES_RAISED.rows.every(row => row.length === 8)).toBe(true)
  expect(pixelLinesOf(FILES_ICON)).toHaveLength(5)
})

test('macOS head: send_file to the Company PC readies its folder, copies with scp -O, and has the PC check the SHA-256 and file it (the result says where); a hash the PC does not match is removed there and said; too large, no such machine or no file: refused before any ssh', async ($, on) => {
  let bad = false
  const w = macHead(on, { ssh: script => (script.includes('FILE-READY') ? 'FILE-READY\r\n' : bad ? `FILE-BAD hash ${'B'.repeat(64)}\r\n` : 'FILE-OK C:\\Users\\Eric\\manager-standalone-executors\\exchange\\mac\\report.pdf\r\n') })
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  for (let turn = 0; turn < 10; turn++) await settled()
  const send = async (input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: 'mcp__dispatch__send_file', ...input } as never)).result ?? '')
  const start = w.ran.length
  const said = await send({ machine: 'company', path: '/Users/me/report.pdf' })
  expect(said).toBe('Company PC: sent report.pdf (9 B), hash checked, C:\\Users\\Eric\\manager-standalone-executors\\exchange\\mac\\report.pdf')
  const scripts = sentScripts(w.ran.slice(start))
  expect(scripts[0]).toBe(preparePushScript)
  expect(scripts[1]).toContain(`if ($h -ne '${HASH}')`)
  expect(scripts[1]).toContain("Join-Path $x 'mac'")
  const scp = w.ran.find(one => one.argv[0] === 'scp')?.argv ?? []
  expect(scp.slice(0, 2)).toEqual(['scp', '-O'])
  expect(scp.at(-2)).toBe('/Users/me/report.pdf')
  expect(scp.at(-1)).toMatch(/^Eric@100\.121\.7\.107:dispatch-incoming\/f[a-z0-9]+\.part$/)
  // Nothing went on standard input.
  expect(w.ran.filter(one => one.stdin !== undefined)).toEqual([])
  // By its name too; a hash the PC does not match: said, not "sent".
  bad = true
  expect(await send({ machine: 'Company PC', path: '/Users/me/report.pdf' })).toBe('Company PC: the hash did not match there: removed (report.pdf)')
  const before = w.ran.length
  expect(await send({ machine: 'office', path: '/Users/me/report.pdf' })).toContain('No machine "office" to send to from here (home, company)')
  expect(await send({ machine: 'home', path: '/Users/me/none.pdf' })).toBe('Not a file: /Users/me/none.pdf')
  expect(await send({ machine: 'home' })).toBe('send_file needs a machine and a path.')
  expect(w.ran.slice(before).filter(one => one.argv[0] === 'ssh' || one.argv[0] === 'scp')).toEqual([])
})

test('macOS head: the size limit is a setting (dispatch.json "settings": { "filedrop": { "maxMB" } }); over it, refused before any ssh', async ($, on) => {
  const w = macHead(on, { ssh: () => 'OUT-END\r\n', settings: { filedrop: { maxMB: 0.000001 } } })
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  for (let turn = 0; turn < 10; turn++) await settled()
  w.ran.length = 0
  const said = String((await $.tool.call({ tool: 'mcp__dispatch__send_file', machine: 'company', path: '/Users/me/report.pdf' } as never)).result ?? '')
  expect(said).toContain('Too large: 9 B, the limit is 1 B')
  expect(w.ran.filter(one => one.argv[0] === 'ssh' || one.argv[0] === 'scp')).toEqual([])
})

test('macOS head: while FILES shows it looks in each PC\'s outbox once a minute (not before: the first idle look is 5 minutes after the start), pulls a staged file with scp -O, checks its SHA-256 here, files it in exchange/<machine>/ (a taken name gets " (2)"), takes it off the PC, and the manager gets one line "[dispatch] file from company-pc: <name> (<size>)" (never from a /dispatch command, which holds the turn)', async ($, on) => {
  const meta = (name: string, sha: string) => b64(JSON.stringify({ name, size: 2700000, sha256: sha, from: 'company' }))
  let listing = `OUT mac fk1abc ${meta('build.log', HASH)}\r\nOUT-END\r\n`
  const w = macHead(on, { ssh: (script, to) => (script.includes("'dispatch-outbox'") && script.includes('OUT-END') ? (to.startsWith('Eric@') ? listing : 'OUT-END\r\n') : script.includes('FILE-CLEARED') ? 'FILE-CLEARED\r\n' : 'OUT-END\r\n') })
  w.files.set('/Mgr/exchange/company/build.log', 'an older one')
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  for (let turn = 0; turn < 20; turn++) await settled()
  // Not looked at before FILES shows (the first idle look is 5 minutes after the start).
  await w.tick()
  expect(w.ran.filter(one => one.argv[0] === 'ssh' || one.argv[0] === 'scp')).toEqual([])
  await showFiles($)
  await w.tick()
  const pulls = w.ran.filter(one => one.argv[0] === 'scp')
  expect(pulls).toHaveLength(1)
  expect(pulls[0]?.argv.slice(0, 2)).toEqual(['scp', '-O'])
  expect(pulls[0]?.argv.at(-2)).toBe('Eric@100.121.7.107:dispatch-outbox/mac/fk1abc.bin')
  expect(pulls[0]?.argv.at(-1)).toBe('/Mgr/exchange/.incoming/fk1abc.part')
  expect(w.files.has('/Mgr/exchange/company/build (2).log')).toBe(true)
  expect(w.files.has('/Mgr/exchange/.incoming/fk1abc.part')).toBe(false)
  const received = (w.files.get('/Mgr/exchange/.received.jsonl') ?? '').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)
  expect(received).toEqual([expect.objectContaining({ from: 'company', name: 'build (2).log', path: '/Mgr/exchange/company/build (2).log', size: 2700000, sha256: HASH })])
  expect(sentScripts(w.ran).filter(script => script.includes('FILE-CLEARED'))).toEqual([expect.stringContaining('dispatch-outbox\\mac\\fk1abc.bin')])
  // /dispatch cannot hand the line over (the command holds the turn): a later pass does, once (here the session's start).
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  expect(w.prompts.filter(text => text.startsWith('[dispatch] file from'))).toEqual([])
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  for (let turn = 0; turn < 20; turn++) await settled()
  expect(w.prompts.filter(text => text.startsWith('[dispatch] file from'))).toEqual(['[dispatch] file from company-pc: build (2).log (2.6 MB)'])
})

test('macOS head: a staged file whose SHA-256 differs here is not kept and stays on the PC (no clear), and nothing is told', async ($, on) => {
  const meta = b64(JSON.stringify({ name: 'other.log', size: 12, sha256: 'c'.repeat(64), from: 'company' }))
  const w = macHead(on, { ssh: (script, to) => (script.includes('OUT-END') && to.startsWith('Eric@') ? `OUT mac fk2abc ${meta}\r\nOUT-END\r\n` : 'OUT-END\r\n') })
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  for (let turn = 0; turn < 20; turn++) await settled()
  await showFiles($)
  await w.tick()
  expect(w.ran.filter(one => one.argv[0] === 'scp').map(one => one.argv.at(-2))).toEqual(['Eric@100.121.7.107:dispatch-outbox/mac/fk2abc.bin'])
  expect([...w.files.keys()].filter(path => path.includes('exchange'))).toEqual([])
  expect(sentScripts(w.ran).filter(script => script.includes('FILE-CLEARED'))).toEqual([])
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  for (let turn = 0; turn < 20; turn++) await settled()
  expect(w.prompts.filter(text => text.startsWith('[dispatch] file from'))).toEqual([])
})

test('macOS head: the drawer figure stands in the figure row; pressed, FILES shows the Inbox (newest first, from, time, size, ✓), Send with [Choose…] and the PCs to send to, and what waits on the PCs; English only', async ($, on) => {
  const w = macHead(on, { ssh: () => 'OUT-END\r\n' })
  w.files.set('/Mgr/exchange/.received.jsonl', `${JSON.stringify({ at: '2026-12-23T09:12:00Z', from: 'company', name: 'build.log', path: '/Mgr/exchange/company/build.log', size: 2700000, sha256: HASH })}\n`)
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  for (let turn = 0; turn < 20; turn++) await settled()
  const { text, keys } = await showFiles($)
  expect(text).toContain('Inbox')
  expect(text).toMatch(/Company PC\s+\d\d:\d\d\s+2\.6 MB\s+build\.log/)
  expect(text).toContain(' ✓')
  expect(text).toContain('[Choose…]')
  expect(text).toContain('( ) Home PC')
  expect(text).toContain('( ) Company PC')
  expect(text).toContain('From the PCs')
  expect(keys).toEqual(expect.arrayContaining(['files-open-folder', 'files-in-0', 'files-choose', 'files-to-home', 'files-to-company']))
  // SEND shows only once a file and a machine are chosen.
  expect(keys).not.toContain('files-send')
  expect(/[\u3000-\u9fff]/.test(text)).toBe(false)
})

test('the figure row with Jira and FILES on (0.1.38): at most three figures at any width, in fixed pages in tab order (1–3, 4–6), ‹ and › at the ends turning them (wrapping); no figure is kept in view: choosing one never reshuffles the pages; full-size figures, gaps of 3; three or fewer that fit: no arrows, spread across the whole row (0.1.39); narrower than three beside the arrows, pages of two, then one', async ($, on) => {
  const w = macHead(on, { ssh: () => 'OUT-END\r\n' })
  w.files.set('/Users/me/.claude/dispatch.json', JSON.stringify({ folder: '/Mgr', modules: { jira: true } }))
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  const at = (columns: number) => ({ ...PANE, props: { ...PANE.props, bodyColumns: columns } })
  const rowAt = async (columns: number): Promise<{ id: string; from: number; to: number }[]> => {
    const pane = await $.ui.mount(at(columns))
    const figures = (await figuresOf(pane)).map(one => ({ id: one.id, from: one.from, to: one.to }))
    await pane.unmount()

    return figures
  }
  const click = async (columns: number, id: string): Promise<void> => {
    const pane = await $.ui.mount(at(columns))
    const one = (await figuresOf(pane)).find(figure => figure.id === id)
    expect(one).toBeDefined()
    const pointer = (pane as unknown as { pointer: (args: unknown) => Promise<unknown> }).pointer.bind(pane)
    const x = one?.from ?? 0
    await pointer({ type: 'down', x, y: 2, button: 'left', in: 'figure-row' })
    await pointer({ type: 'up', x, y: 2, button: 'left', in: 'figure-row' })
    for (let turn = 0; turn < 10; turn++) await settled()
    await pane.unmount()
  }
  const ids = async (columns: number): Promise<string[]> => (await rowAt(columns)).map(one => one.id)
  // 53, 63 and 80 columns: the same fixed pages: the Manager, the Secretary and Jira; then FILES and the gear.
  // 0.1.39: spread evenly between ‹ (at 0) and › (at the row's end): the space 3 cells in from each arrow shared equally before, between and after the figures.
  const gapsOf = (row: { id: string; from: number; to: number }[]): number[] => row.slice(1).map((one, at) => one.from - (at === 0 ? FIGURE_ARROW_GAP + 1 : (row[at]?.to ?? 0)) - (one.id === '›' ? FIGURE_ARROW_GAP : 0))
  for (const [columns, froms] of [[53, [7, 22, 35]], [63, [9, 27, 42]], [80, [13, 36, 55]]] as const) {
    const first = await rowAt(columns)
    expect(first.map(one => one.id)).toEqual(['‹', 'manager', 'secretary', 'jira', '›'])
    expect(first.map(one => one.from)).toEqual([0, ...froms, columns - 5])
    // Every gap the same, give or take the one cell rounding leaves.
    const gaps = gapsOf(first)
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1)
  }
  await click(53, '›')
  const second = await rowAt(53)
  expect(second.map(one => one.id)).toEqual(['‹', 'filedrop', 'settings', '›'])
  // A short last page: centred the same way.
  expect(second.map(one => one.from)).toEqual([0, 11, 28, 48])
  const gaps = gapsOf(second)
  expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1)
  // › past the last page: the first again; ‹ on the first: the last.
  await click(53, '›')
  expect(await ids(53)).toEqual(['‹', 'manager', 'secretary', 'jira', '›'])
  await click(53, '‹')
  expect(await ids(53)).toEqual(['‹', 'filedrop', 'settings', '›'])
  // FILES chosen on page 2: the page stays as it is (FILES and the gear); › turns to page 1 without FILES (nothing pinned).
  await click(53, 'filedrop')
  expect(await ids(53)).toEqual(['‹', 'filedrop', 'settings', '›'])
  await click(53, '›')
  expect(await ids(53)).toEqual(['‹', 'manager', 'secretary', 'jira', '›'])
  // The Secretary chosen on page 1: still page 1, in the same order.
  await click(53, 'secretary')
  expect(await ids(53)).toEqual(['‹', 'manager', 'secretary', 'jira', '›'])
  // 40 columns: three do not fit beside the arrows: pages of two (M S, Jira FILES, the gear).
  expect(await ids(40)).toEqual(['‹', 'manager', 'secretary', '›'])
  await click(40, '›')
  expect(await ids(40)).toEqual(['‹', 'jira', 'filedrop', '›'])
  await click(40, '›')
  expect(await ids(40)).toEqual(['‹', 'settings', '›'])
  await click(40, '›')
  expect(await ids(40)).toEqual(['‹', 'manager', 'secretary', '›'])
  // 29 columns: one at a time, in tab order.
  expect(await ids(29)).toEqual(['‹', 'manager', '›'])
  await click(29, '›')
  expect(await ids(29)).toEqual(['‹', 'secretary', '›'])
  await click(29, '‹')
  expect(await ids(29)).toEqual(['‹', 'manager', '›'])
  // Jira and FILES off: the Manager, the Secretary and the gear: three that fit: no arrows.
  w.files.set('/Users/me/.claude/dispatch.json', JSON.stringify({ folder: '/Mgr', modules: { jira: false, filedrop: false } }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  expect(await ids(53)).toEqual(['manager', 'secretary', 'settings'])
  // 0.1.39: no arrows, the figures spread evenly across the whole row (the same space before, between and after).
  const fromsAt = async (columns: number): Promise<number[]> => (await rowAt(columns)).map(one => one.from)
  expect([await fromsAt(53), await fromsAt(80)]).toEqual([[5, 21, 35], [11, 35, 55]])
  // The row as wide as the pane's room (49 and 76 cells), so the last figure is not cut off.
  const rowWidthAt = async (columns: number): Promise<number | undefined> => {
    const pane = await $.ui.mount(at(columns))
    const row = ((await pane.findAll({ type: 'Client', key: 'figure-row' } as never)) as { props?: { width?: number } }[])[0]
    await pane.unmount()

    return row?.props?.width
  }
  expect([await rowWidthAt(53), await rowWidthAt(80)]).toEqual([49, 76])
  // Two (the Secretary off too): the Manager and the gear.
  w.files.set('/Users/me/.claude/dispatch.json', JSON.stringify({ folder: '/Mgr', modules: { jira: false, filedrop: false, secretary: false } }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  expect(await ids(53)).toEqual(['manager', 'settings'])
  expect([await fromsAt(53), await fromsAt(80)]).toEqual([[9, 30], [18, 48]])
  // One (the Manager off, Jira on): Jira alone, centred.
  w.files.set('/Users/me/.claude/dispatch.json', JSON.stringify({ folder: '/Mgr', modules: { manager: false, jira: true } }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  expect(await ids(53)).toEqual(['jira'])
  expect([await fromsAt(53), await fromsAt(80)]).toEqual([[21], [34]])
})

test('FILES [Open folder] (0.1.38, pure): on Windows one PowerShell call makes the folders with New-Item -Force, each quoted, stopping at the first error; on a Mac mkdir -p', () => {
  // Windows: one PowerShell call, each folder quoted, stopping at the first error.
  const win = makeDirsArgvOf(["C:\\Users\\Eric\\manager\\exchange", "C:\\Users\\Eric\\manager\\exchange\\mac", "C:\\Users\\O'Brien\\exchange\\home"])
  expect(win.slice(0, 4)).toEqual(['powershell', '-NoProfile', '-NonInteractive', '-Command'])
  expect(win[4]).toBe("$ErrorActionPreference = 'Stop'; New-Item -ItemType Directory -Force -Path 'C:\\Users\\Eric\\manager\\exchange' | Out-Null; New-Item -ItemType Directory -Force -Path 'C:\\Users\\Eric\\manager\\exchange\\mac' | Out-Null; New-Item -ItemType Directory -Force -Path 'C:\\Users\\O''Brien\\exchange\\home' | Out-Null")
  expect(makeDirsArgvOf(['/Mgr/exchange', '/Mgr/exchange/home'])).toEqual(['mkdir', '-p', '/Mgr/exchange', '/Mgr/exchange/home'])
})

for (const fail of [undefined, 'mkdir', 'open'] as const) {
  test(`FILES [Open folder] (0.1.38): the exchange folder and one per other machine are made first (nothing may have arrived yet), then opened; where making or opening fails, a line in the tab says why (${fail ?? 'all well'})`, async ($, on) => {
    const w = macHead(on, { ssh: () => 'OUT-END\r\n', ...(fail === 'mkdir' ? { mkdir: 1 } : fail === 'open' ? { open: 1 } : {}) })
    await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    for (let turn = 0; turn < 20; turn++) await settled()
    await pressFigureOn($, 'filedrop')
    w.ran.length = 0
    let pane = await $.ui.mount(PANE)
    await pane.press({ key: 'files-open-folder' })
    for (let turn = 0; turn < 20; turn++) await settled()
    await pane.unmount()
    const calls = w.ran.map(one => one.argv).filter(argv => argv[0] === 'mkdir' || argv[0] === 'open')
    // The Mac head: exchange/, exchange/home and exchange/company, then open.
    expect(calls[0]).toEqual(['mkdir', '-p', '/Mgr/exchange', '/Mgr/exchange/home', '/Mgr/exchange/company'])
    expect(calls.slice(1)).toEqual(fail === 'mkdir' ? [] : [['open', '/Mgr/exchange']])
    pane = await $.ui.mount(PANE)
    const texts = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
    await pane.unmount()
    if (fail === undefined) expect(texts.some(text => text.startsWith('Could not'))).toBe(false)
    if (fail === 'mkdir') expect(texts).toContain('Could not make /Mgr/exchange (mkdir: /Mgr/exchange: Permission denied)')
    if (fail === 'open') expect(texts).toContain('Could not open /Mgr/exchange (The file /Mgr/exchange does not exist.)')
    filesState.said = []
  })
}

test('the figure row spread (0.1.39, pure): the space between the arrows shared equally before, between and after the figures (a short page centred); rounded to whole cells in order; where an equal share would be narrower than the gap of 3, the gaps stay 3 and the group is centred', () => {
  // 53 columns (49 cells of row): between the arrows 43 cells from cell 3.
  expect(spreadOf([12, 9, 8], 3, 43, 3)).toEqual([7, 22, 35])
  expect(spreadOf([8, 10], 3, 43, 3)).toEqual([11, 28])
  expect(spreadOf([10], 3, 43, 3)).toEqual([20])
  // 80 columns.
  expect(spreadOf([12, 9, 8], 3, 70, 3)).toEqual([13, 36, 55])
  // Tight: 35 cells for 29 of figures leave 1.5 a share: gaps of 3, no spare cell; 26 for 21 leave 2 spare: one each side.
  expect(spreadOf([12, 9, 8], 3, 35, 3)).toEqual([3, 18, 30])
  expect(spreadOf([12, 9], 0, 26, 3)).toEqual([1, 16])
})

test('the connection (0.1.40): with Tailscale showing the Company PC offline (tonight\'s status), send_file fails at once with that cause and dials nothing; online again, a connection that timed out on the way twice is tried a third time and the file goes; FILES shows a Connection line per machine, the offline one standing out', async ($, on) => {
  let status = TONIGHT
  const flaky = { left: 0 }
  const w = macHead(on, { ssh: script => (script.includes('FILE-READY') ? 'FILE-READY\r\n' : script.includes('OUT-END') || script.includes('dispatch-outbox') ? 'OUT-END\r\n' : 'FILE-OK C:\\Users\\Eric\\manager\\exchange\\mac\\report.pdf\r\n'), tailscale: () => status, flaky })
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  for (let turn = 0; turn < 10; turn++) await settled()
  const send = async (): Promise<string> => String((await $.tool.call({ tool: 'mcp__dispatch__send_file', machine: 'company', path: '/Users/me/report.pdf' } as never)).result ?? '')
  let start = w.ran.length
  const said = await send()
  expect(said).toMatch(/^Company PC: not reached \(Company PC is offline on Tailscale \(last seen \d\d:\d\d\): its network may be down, or it is off or asleep\)$/)
  expect(said).not.toMatch(/logged on/)
  expect(w.ran.slice(start).filter(one => one.argv[0] === 'ssh' || one.argv[0] === 'scp')).toEqual([])
  // The FILES tab: a Connection line per machine; the Company PC offline, in amber.
  await pressFigureOn($, 'filedrop')
  let pane = await $.ui.mount(PANE)
  const lines = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string; props?: { color?: string } }[]).filter(one => /^(Company|Home) PC: /.test(one.text ?? ''))
  await pane.unmount()
  expect(lines.map(one => one.text)).toEqual([expect.stringMatching(/^Home PC: online · direct · /), expect.stringMatching(/^Company PC: offline · seen \d\d:\d\d · no ok yet$/)])
  expect(lines[1]?.props?.color).toBe('#e0af4f')
  // Online again (a peer last seen offline is asked of anew at each step): two time-outs on the way, the third try gets there.
  status = TONIGHT.replace('"Online":false', '"Online":true').replace('"CurAddr":"","Relay":"hkg"', '"CurAddr":"203.0.113.7:41641","Relay":"hkg"')
  flaky.left = 2
  start = w.ran.length
  expect(await send()).toBe('Company PC: sent report.pdf (9 B), hash checked, C:\\Users\\Eric\\manager\\exchange\\mac\\report.pdf')
  const first = w.ran.slice(start).filter(one => one.argv[0] === 'ssh').slice(0, 3)
  expect(first.map(one => one.argv.at(-1))).toEqual([first[0]?.argv.at(-1), first[0]?.argv.at(-1), first[0]?.argv.at(-1)])
  pane = await $.ui.mount(PANE)
  const after = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text ?? '').filter(text => text.startsWith('Company PC: '))
  await pane.unmount()
  expect(after.some(text => /^Company PC: .* · ok \d\d:\d\d$/.test(text))).toBe(true)
})

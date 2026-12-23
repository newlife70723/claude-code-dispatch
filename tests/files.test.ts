// FILES (0.1.36): the drawer figure's tab, send_file, the head's look in the PCs' outboxes, the notice.

import { expect } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { Files } from './helpers'
import { test, RUN, PANE, engine, settled, figureKeysOf, figuresOf, pressFigure, viewTo } from './helpers'
import { FILES_ICON, FILES_RAISED } from '../hooks/modules/files'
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
    if (command.includes('Invoke-Expression ([IO.File]::ReadAllText(')) out.push(new TextDecoder().decode(new Uint8Array(bytes)))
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
function macHead(on: Parameters<TestBody>[1], options: { ssh: (script: string, to: string) => string; hash?: () => string; scp?: (argv: string[]) => number; settings?: Record<string, unknown> }) {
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
    if (e.argv[0] === 'ssh') {
      // A script in pieces: answered once its last piece runs.
      const scripts = sentScripts(ran)
      if (scripts.length === pending.length) return answer(0, '')
      pending = scripts

      return answer(0, options.ssh(scripts.at(-1) ?? '', e.argv.find(part => part.includes('@')) ?? ''))
    }
    if (e.argv[0] === 'scp') return answer(options.scp?.([...e.argv]) ?? 0, '', options.scp?.([...e.argv]) ? 'scp: Connection closed' : '')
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

test('the figure row with Jira on too (0.1.36): too narrow for all five, it keeps its gaps and full-size figures, shows as many as fit with ‹ and › at its ends, and the chosen figure always stays in view; the arrows page through the others (wrapping); all fit: no arrows; narrower than the chosen one and any other, one figure at a time, the chosen first', async ($, on) => {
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
  // 63 columns: all five, no arrows, the gaps of 3 as before.
  const wide = await rowAt(63)
  expect(wide.map(one => one.id)).toEqual(['manager', 'secretary', 'jira', 'filedrop', 'settings'])
  expect(wide.map(one => one.from)).toEqual([0, 15, 27, 38, 49])
  // 53 columns: ‹ at the left end, the Manager (chosen) and as many as fit, › at the right end; same gaps.
  const narrow = await rowAt(53)
  expect(narrow.map(one => one.id)).toEqual(['‹', 'manager', 'secretary', 'jira', '›'])
  expect(narrow.map(one => one.from)).toEqual([0, 3, 18, 30, 48])
  // › pages to the hidden ones, the Manager still in view; again: back round to the first page.
  await click(53, '›')
  expect(await ids(53)).toEqual(['‹', 'manager', 'filedrop', 'settings', '›'])
  await click(53, '›')
  expect(await ids(53)).toEqual(['‹', 'manager', 'secretary', 'jira', '›'])
  await click(53, '‹')
  expect(await ids(53)).toEqual(['‹', 'manager', 'filedrop', 'settings', '›'])
  await click(53, '‹')
  expect(await ids(53)).toEqual(['‹', 'manager', 'secretary', 'jira', '›'])
  // ‹ on the first page wraps round to the last.
  await click(53, '‹')
  expect(await ids(53)).toEqual(['‹', 'manager', 'filedrop', 'settings', '›'])
  // FILES chosen: its figure stays in view whatever the page.
  await click(53, 'filedrop')
  for (let page = 0; page < 3; page++) {
    expect(await ids(53)).toContain('filedrop')
    await click(53, '›')
  }
  // Too narrow for any other beside the chosen one (29 columns): one figure at a time, the chosen first; › steps through all.
  // The Manager again (paged to with ›, as a person would): the first page again.
  await viewTo($, 'd', at(53))
  expect(await ids(53)).toEqual(['‹', 'manager', 'secretary', 'jira', '›'])
  expect(await ids(29)).toEqual(['‹', 'manager', '›'])
  await click(29, '›')
  expect(await ids(29)).toEqual(['‹', 'secretary', '›'])
  await click(29, '‹')
  expect(await ids(29)).toEqual(['‹', 'manager', '›'])
})

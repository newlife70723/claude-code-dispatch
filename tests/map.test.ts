// The network map and the roles file's tests (README, Network map): the map's layout and labels, the full-screen pane,
// network.json as proxy mode reads it (a change that frees waits for ACCEPT), SYNC over ssh. Helpers in helpers.ts.

import { expect } from 'claude-code/testing'
import { HEAD_LABEL, NODE_LABEL, freedOf, layoutOf, listLinesOf, machineLineOf, mapCellsOf, networkOf, rolesOf } from '../hooks/core/network'
import { CHECK_BUDGET_S, PIECE_CHARS, REMOVE_WATCHDOG_S, SWITCH_WATCHDOG_S, scriptCommandsOf, switchLogOf, watchdogPs, attachScriptOf, encodedOf, installScriptOf, prepareScriptOf, removeScriptOf, uninstallScriptOf, wakeScriptOf, wakeStepOf } from '../hooks/core/desktop'
import { SWITCH_CHECK_MS } from '../hooks/core/switch'
import { liveOf } from '../hooks/core/sessions'
import { sessionStateOf } from '../hooks/core/reports'
import { secretaryAmong } from '../hooks/modules/secretary/logic'
import { attachArgvOf, isManagerName, preparedOf, removeKeyOf, scriptArgvsOf, switchKeyOf, switchTo, switchableNow, windowArgvsOf } from '../hooks/core/switch'
import { SWITCH_LABEL } from '../hooks/core/network'
import { ACCEPT_KEY, SYNC_KEY, forgetHost, acceptRoles, base64Of, encodedCommandOf, isSelfCompany, readRoles, syncArgvOf, syncRoles } from '../hooks/core/roles'
import { here } from '../hooks/core/constants'
import { cellsOf, keyOf } from '../hooks/core/util'
import { GEAR_ICON, escapeTargetOf } from '../hooks/manager/settings'
import { isCloseBack } from '../hooks/manager/map'
import { pixelLinesOf } from '../hooks/core/draw'
import { pageOf, blockLayoutOf, blockMachinesOf, blockTextOf, centredOf } from '../hooks/manager/mapblock'
import { clickedOf, counterOf, cutRunsOf, pageStepOf, targetAtOf } from '../hooks/manager/mapblockclient'
import type { Files } from './helpers'
import { allFigureKeysOf, figureKeysOf, figuresOf, pressFigure, pressFigureOn, showFigure } from './helpers'
import { figureAtOf, figureClickedOf } from '../hooks/shell/figureclient'
import { MANAGER_ICON, MANAGER_RAISED } from '../hooks/manager/view'
import { SECRETARY_ICON, SECRETARY_RAISED } from '../hooks/modules/secretary'
import { FILES_RAISED } from '../hooks/modules/files'
import { test, RUN, PANE as SMALL_PANE, viewTo, engine, briefFiles, settled, lastOpen } from './helpers'

/** The person's setup (#331), as network.json says it. */
const SETUP = {
  machines: [
    { id: 'mac', name: 'MacBook', role: 'head', kind: 'laptop', host: 'Weis-MacBook-Pro', note: 'this machine', links: [{ to: 'home', kind: 'ssh' }, { to: 'home', kind: 'uses' }, { to: 'company', kind: 'ssh' }, { to: 'company', kind: 'relay' }] },
    { id: 'home', name: 'Home PC', kind: 'desktop', host: 'desktop-dfkjb6o', note: 'desktop-dfkjb6o', services: ['llama.cpp', 'ComfyUI'], ssh: { address: '100.109.9.36', user: 'wei', key: '~/.ssh/windows-pc', knownHosts: '~/.ssh/known_hosts_windows-pc', os: 'windows' } },
    { id: 'company', name: 'Company PC', kind: 'desktop', host: 'EricChunag', note: 'EricChunag', company: true, ssh: { address: '100.121.7.107', user: 'Eric', key: '~/.ssh/company-pc', knownHosts: '~/.ssh/known_hosts_company-pc', os: 'windows' } },
  ],
  companyRepos: [],
}

const textOf = (rows: { ch: string }[][]): string => rows.map(row => row.map(cell => cell.ch).join('').trimEnd()).join('\n')

test('the map (pure): HEAD on top with a crown, NODE for the others, a name and role under each picture, what a machine runs on a line of its own (the model server is the Home PC\'s, no machine of its own); the links drawn SSH / relay / uses / runs on; English only; narrower than it needs: a list', () => {
  const net = networkOf(SETUP, false)
  expect(net.machines.map(one => [one.name, one.isHead])).toEqual([['MacBook', true], ['Home PC', false], ['Company PC', false]])
  const rows = layoutOf(net, 150) ?? []
  const text = textOf(rows)
  expect(text.split(` ${HEAD_LABEL} `).length - 1).toBe(2) // the legend and the head
  expect(text.split(` ${NODE_LABEL} `).length - 1).toBe(3) // the legend and two machines
  for (const words of ['MacBook', 'Home PC', 'Company PC', 'runs llama.cpp · ComfyUI', 'head · this machine', 'EricChunag · company', 'SSH over Tailscale', 'SSH + uses', 'SSH + relay']) expect(text).toContain(words)
  // No Chinese (nor any other wide character) anywhere on the map.
  expect([...text].filter(char => char.charCodeAt(0) >= 0x2e80)).toEqual([])
  for (const line of ['━', '┃', '┅', '┇', '╌', '╎']) expect(text).toContain(line)
  // The head's lines are ordered so that none crosses another here.
  expect(text).not.toContain('┼')
  // The pictures are half blocks; the head's crown is amber.
  expect(rows.flat().some(cell => cell.ch === '▄')).toBe(true)
  expect(rows.slice(2, 4).flat().some(cell => cell.background === '#e0af4f' || cell.colour === '#e0af4f')).toBe(true)
  // The labels under the pictures are the presses.
  expect(new Set(rows.flat().map(cell => cell.press).filter(Boolean))).toEqual(new Set(['mac', 'home', 'company']))
  expect(text).not.toContain('model server')
  // The machine pressed: its line under the map.
  expect(textOf(layoutOf(net, 150, 'company') ?? [])).toContain('▸ Company PC · NODE · EricChunag · company · SSH over Tailscale from MacBook · relay from MacBook')
  expect(machineLineOf(net, net.machines[1] as never)).toBe('Home PC · NODE · desktop-dfkjb6o · runs llama.cpp, ComfyUI · SSH over Tailscale from MacBook · uses from MacBook')
  // A link between two nodes (a machine that runs on another) runs under their names, labelled.
  const nas = networkOf({ machines: [...SETUP.machines, { id: 'nas', name: 'NAS', kind: 'server', links: [{ to: 'home', kind: 'runs on' }] }] }, false)
  const nasText = textOf(layoutOf(nas, 150) ?? [])
  expect(nasText).toContain(' NAS runs on Home PC ')
  expect(nasText).toContain('runs llama.cpp · ComfyUI')
  // Too narrow: undefined (the pane draws the list).
  expect(mapCellsOf(net)).toBe(60)
  expect(layoutOf(net, 59)).toBeUndefined()
  expect(layoutOf(net, 60)).toBeDefined()
  expect(listLinesOf(net)[0]).toBe('MacBook · HEAD · this machine · SSH over Tailscale to Home PC · uses to Home PC · SSH over Tailscale to Company PC · relay to Company PC')
  // No file: this machine alone, as HEAD (a laptop on a Mac, a desktop on Windows).
  const alone = networkOf(undefined, true)
  expect([alone.isDefault, alone.machines.length, alone.machines[0]?.isHead, alone.machines[0]?.kind]).toEqual([true, 1, true, 'desktop'])
  expect(textOf(layoutOf(alone, 80) ?? [])).toContain('only this machine is known')
  // Bad entries are left out: no id, a second of an id, a link to no machine; the first marked head wins, else the first.
  const odd = networkOf({ machines: [{ name: 'x' }, { id: 'a', kind: 'toaster', links: [{ to: 'nowhere', kind: 'ssh' }, { to: 'b', kind: 'teleport' }, { to: 'b', kind: 'ssh' }] }, { id: 'A' }, { id: 'b', role: 'head' }, { id: 'c', role: 'head' }] }, false)
  expect(odd.machines.map(one => [one.id, one.isHead, one.kind])).toEqual([['b', true, 'desktop'], ['a', false, 'desktop'], ['c', false, 'desktop']])
  expect(odd.machines[1]?.links).toEqual([{ to: 'b', kind: 'ssh' }])
})

test('the roles (pure): by host name; a change that only adds company counts, one that takes a company mark away or moves the head is named (it waits for ACCEPT)', () => {
  const roles = rolesOf(networkOf({ ...SETUP, companyRepos: ['E:\\wt\\IUW'] }, false), keyOf)
  expect(roles).toEqual({ head: 'weis-macbook-pro', hosts: ['weis-macbook-pro', 'desktop-dfkjb6o', 'ericchunag'], company: ['ericchunag'], companyRepos: ['e:/wt/iuw'] })
  const more = { ...roles, company: [...roles.company, 'desktop-dfkjb6o'], companyRepos: [...roles.companyRepos, 'c:/x'] }
  expect(freedOf(roles, more)).toEqual([])
  expect(freedOf(more, roles)).toEqual(['desktop-dfkjb6o would no longer be company', 'c:/x would no longer be a company repo'])
  expect(freedOf(roles, { ...roles, head: 'ericchunag' })).toEqual(['the head would be ericchunag instead of weis-macbook-pro'])
  // A machine left out of the file is no longer company either.
  expect(freedOf(roles, rolesOf(networkOf({ machines: SETUP.machines.filter(one => one.id !== 'company') }, false), keyOf))).toEqual(['ericchunag would no longer be company', 'e:/wt/iuw would no longer be a company repo'])
})

test('SYNC (pure): fixed ssh options (no prompt, known hosts only, its key alone), the file gives only address, user and key; a value ssh could read as an option or a second word is refused; the script is UTF-16LE base64 as -EncodedCommand takes it', () => {
  expect([base64Of(new TextEncoder().encode('Man')), base64Of(new TextEncoder().encode('Ma')), base64Of(new TextEncoder().encode('M'))]).toEqual(['TWFu', 'TWE=', 'TQ=='])
  expect(encodedCommandOf('a')).toBe('YQA=')
  const way = SETUP.machines[1]?.ssh as { address: string; user: string; key: string; knownHosts: string; os: 'windows' }
  const argv = syncArgvOf(way) ?? []
  expect(argv.slice(0, -1)).toEqual(['ssh', '-i', '~/.ssh/windows-pc', '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile=~/.ssh/known_hosts_windows-pc', 'wei@100.109.9.36'])
  expect(argv.at(-1)).toMatch(/^powershell -NoProfile -EncodedCommand [A-Za-z0-9+/=]+$/)
  expect(syncArgvOf({ ...way, os: 'mac' } as never)?.at(-1)).toBe('mkdir -p ~/.claude && base64 -d > ~/.claude/dispatch-network.json && echo written')
  for (const bad of [{ address: '-oProxyCommand=sh' }, { address: '1.2.3.4 evil' }, { user: 'a;b' }, { key: '-F/tmp/x' }, { knownHosts: 'x"y' }, { address: '' }]) expect(syncArgvOf({ ...way, ...bad })).toBeUndefined()
})

/** The map's pane as the engine seats it: the whole terminal. */
const MAP = { ...SMALL_PANE, requestId: 'dispatch', viewport: { columns: 160, rows: 60 }, props: { ...SMALL_PANE.props, title: 'NETWORK', bodyColumns: 158, placement: 'full', scroll: { offset: 0, bodyRows: 58 } } }
/** NETWORK (0.1.25: the DISPATCH pane itself, full): /dispatch map, as the person asks it, then the pane mounted full. */
async function mountMap($: Parameters<Parameters<typeof test>[1]>[0], target: typeof MAP = MAP) {
  await $.command.run({ command: 'dispatch', args: 'map', ...RUN })
  for (let turn = 0; turn < 10; turn++) await settled()

  return $.ui.mount(target)
}
/** The roles read as the map reads them, then back on DISPATCH: /dispatch map, the full pane drawn once (the next dock drawing leaves NETWORK). */
async function rolesRead($: Parameters<Parameters<typeof test>[1]>[0]): Promise<void> {
  const pane = await mountMap($)
  await pane.unmount()
}
/** The DISPATCH pane, tall enough for the PROXY panel. */
const TALL = { ...SMALL_PANE, viewport: { columns: 160, rows: 200 }, props: { ...SMALL_PANE.props, scroll: { offset: 0, bodyRows: 200 } } }

type Ran = { argv: string[]; stdin?: string }

/** A manager on a Mac (/Mgr) or Windows (C:\Mgr, briefFiles), this machine's host name given, ssh answered by `ssh`. */
function world($: Parameters<Parameters<typeof test>[1]>[0], on: Parameters<Parameters<typeof test>[1]>[1], options: { mac?: boolean; host: string; ssh?: (to: string) => { code: number; out: string; err?: string }; other?: (argv: string[]) => { code: number; out: string; err?: string } | undefined }) {
  const files: Files = options.mac === true ? new Map([['/Users/me/.claude/dispatch.json', JSON.stringify({ folder: '/Mgr' })], ['/Mgr/tasks.md', '# Tasks\n\n| Id | Status | Where | Waiting on | Updated |\n|---|---|---|---|---|\n']]) : briefFiles()
  const store = new Map<string, unknown>()
  const opened: string[] = []
  engine(on, files, options.mac === true ? '/Mgr' : 'C:\\Mgr', [], store, opened, [], [], [], options.mac === true ? {} : { COMPUTERNAME: options.host })
  const ran: Ran[] = []
  on('process.run', (_, e) => {
    ran.push({ argv: [...e.argv], ...(e.init?.stdin === undefined ? {} : { stdin: e.init.stdin }) })
    const answer = (code: number, out: string, err = '') => ({ value: { exitCode: code, stdout: out, stderr: err, isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[0] === 'hostname') return answer(0, `${options.host}.local\n`)
    if (e.argv[0] === 'ssh') {
      const said = options.ssh?.(e.argv.find(part => part.includes('@')) ?? '') ?? { code: 255, out: '' }

      return answer(said.code, said.out, said.err ?? '')
    }

    const other = options.other?.([...e.argv])
    if (other !== undefined) return answer(other.code, other.out, other.err ?? '')

    return answer(1, '', 'not a repo')
  })
  const folder = options.mac === true ? '/Mgr' : 'C:\\Mgr'
  const file = options.mac === true ? '/Mgr/network.json' : 'C:\\Mgr\\network.json'

  return { files, store, opened, ran, folder, file, setRoles: (roles: unknown) => files.set(file, JSON.stringify(roles)) }
}

/** The scripts the ssh calls carried to a Windows PC (0.1.34: in pieces on the command line), each decoded whole, in order. */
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

const texts = async (pane: { findAll: (query: { type: 'Text' }) => Promise<unknown> }): Promise<string> => ((await pane.findAll({ type: 'Text' })) as { text?: string }[]).map(one => one.text ?? '').join('\n')

/** The DISPATCH pane after /dispatch, with the PROXY panel open: its text. */
async function proxyPanelText($: Parameters<Parameters<typeof test>[1]>[0]): Promise<string> {
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  for (let turn = 0; turn < 40; turn++) await settled()
  // The PROXY panel is in SETTINGS (0.1.22).
  await viewTo($, 's', TALL)
  let pane = await $.ui.mount(TALL)
  if ((await pane.findAll({ type: 'Button', key: 'proxy-cancel' }) as unknown[]).length === 0) {
    await pane.press({ key: 'proxy' })
    for (let turn = 0; turn < 10; turn++) await settled()
    await pane.unmount()
    pane = await $.ui.mount(TALL)
  }
  const text = await texts(pane)
  await pane.unmount()

  return text
}

test('macOS: /dispatch map and the MAP block\'s [⤢ Expand] show the map in the DISPATCH pane over the whole terminal (placement full, Escape goes back); it draws network.json\'s machines; a name pressed shows its line; too narrow, a list', async ($, on) => {
  const w = world($, on, { mac: true, host: 'Weis-MacBook-Pro' })
  w.setRoles(SETUP)
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const said = await $.command.run({ command: 'dispatch', args: 'map', ...RUN })
  expect(said?.text).toBe('The network map fills the terminal; Esc goes back.')
  expect(lastOpen).toMatchObject({ id: 'dispatch', title: 'NETWORK', placement: 'full' })
  expect(lastOpen?.closeOnEscape).toBeUndefined()
  let pane = await mountMap($)
  const text = await texts(pane)
  for (const words of ['MacBook', 'Home PC', 'Company PC', 'runs llama.cpp · ComfyUI', ' HEAD ', ' NODE ', 'Roles: /Mgr/network.json']) expect(text).toContain(words)
  expect([...text].filter(char => char.charCodeAt(0) >= 0x2e80)).toEqual([])
  const company = ((await pane.findAll({ type: 'Button' })) as { key?: string }[]).map(one => one.key ?? '').find(key => key.startsWith('map-machine-company-'))
  expect(company).toBeDefined()
  await pane.press({ key: company as string })
  await pane.unmount()
  pane = await mountMap($)
  expect(await texts(pane)).toContain('▸ Company PC · NODE · EricChunag · company')
  await pane.unmount()
  // Narrow: one line a machine.
  pane = await mountMap($, { ...MAP, props: { ...MAP.props, bodyColumns: 50 } })
  expect(await texts(pane)).toContain('Too narrow for the map')
  await pane.unmount()
  // [⤢ Expand] on the MAP block in the DISPATCH pane opens it too; the old ≡ MAP key is gone (0.1.21).
  w.opened.length = 0
  pane = await $.ui.mount(TALL)
  expect(await pane.findAll({ type: 'Button', key: 'map' })).toHaveLength(0)
  await pane.press({ key: 'map-block-big' })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  expect(w.opened.at(-1)).toBe('dispatch')
  expect(lastOpen).toMatchObject({ id: 'dispatch', title: 'NETWORK', placement: 'full' })
})

test('Windows, the company PC: network.json says which machine is the company\'s (by host name), not "any Windows"; a change that takes the mark away waits for the person\'s ACCEPT in the map (no command, no file, no other press accepts); one that adds counts at once', async ($, on) => {
  const w = world($, on, { host: 'EricChunag' })
  w.setRoles(SETUP)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  expect(await proxyPanelText($)).toContain('this machine counts as the company PC')
  expect(await proxyPanelText($)).toContain('roles: C:\\Mgr\\network.json')
  // A session writes the file: the company PC no longer company. It waits: still company, the panel and the map say why.
  w.setRoles({ ...SETUP, machines: SETUP.machines.map(one => (one.id === 'company' ? { ...one, company: false } : one)) })
  let text = await proxyPanelText($)
  expect(text).toContain('this machine counts as the company PC')
  expect(text).toContain('network.json would make proxy mode freer (ericchunag would no longer be company)')
  // Not by a command, nor by the store's key written with anything else.
  await $.command.run({ command: 'dispatch', args: 'accept', ...RUN })
  await $.command.run({ command: 'dispatch', args: 'map accept', ...RUN })
  expect(await proxyPanelText($)).toContain('this machine counts as the company PC')
  // ACCEPT, pressed in the map: the file counts.
  let pane = await mountMap($)
  expect(await texts(pane)).toContain('The roles file changed and would make proxy mode freer')
  await pane.press({ key: 'map-accept' })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  text = await proxyPanelText($)
  expect(text).not.toContain('this machine counts as the company PC')
  expect(text).not.toContain('would make proxy mode freer')
  expect(w.store.get('network-roles')).toMatchObject({ company: [] })
  // Adding the mark again counts at once, with no ACCEPT.
  w.setRoles(SETUP)
  expect(await proxyPanelText($)).toContain('this machine counts as the company PC')
  pane = await mountMap($)
  expect(await pane.findAll({ type: 'Button', key: 'map-accept' })).toHaveLength(0)
  await pane.unmount()
})

test('Windows, the home PC (not company in network.json): the old rule made every Windows machine company, so the file\'s "not company" waits for ACCEPT; a file gone after that waits too; with no file at all the old rule stands', async ($, on) => {
  const w = world($, on, { host: 'DESKTOP-DFKJB6O' })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  // No file: the old rule (a Windows manager folder is the company's).
  let text = await proxyPanelText($)
  expect(text).toContain('this machine counts as the company PC')
  expect(text).toContain('roles: no network.json in the manager folder')
  expect(w.ran.filter(one => one.argv[0] === 'hostname')).toHaveLength(0)
  w.setRoles(SETUP)
  text = await proxyPanelText($)
  expect(text).toContain('this machine counts as the company PC')
  expect(text).toContain('desktop-dfkjb6o would no longer be company')
  let pane = await mountMap($)
  await pane.press({ key: 'map-accept' })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  expect(await proxyPanelText($)).not.toContain('this machine counts as the company PC')
  // The company PC's mark is kept from the file; taking the file away would free it: it waits.
  w.files.delete(w.file)
  text = await proxyPanelText($)
  expect(text).toContain('the roles file is gone or empty')
  // Until ACCEPT the roles accepted stand (this machine not company); after it, the old rule again.
  expect(text).not.toContain('this machine counts as the company PC')
  pane = await mountMap($)
  expect(await pane.findAll({ type: 'Button', key: 'map-accept' })).toHaveLength(1)
  await pane.press({ key: 'map-accept' })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  text = await proxyPanelText($)
  expect(text).toContain('this machine counts as the company PC')
  expect(text).not.toContain('the roles file is gone or empty')
})

test('macOS head: SYNC, pressed in the map, copies network.json to each other machine with an ssh entry (base64 on standard input, fixed options), says which were copied; nothing else starts it; a machine whose entry ssh would misread is not dialled', async ($, on) => {
  const w = world($, on, { mac: true, host: 'Weis-MacBook-Pro', ssh: to => (to.startsWith('wei@') ? { code: 0, out: 'written\r\n' } : { code: 255, out: '', err: 'ssh: connect to host 100.121.7.107 port 22: Operation timed out\nmore' }) })
  const roles = { ...SETUP, machines: [...SETUP.machines, { id: 'odd', name: 'Odd PC', ssh: { address: '-oProxyCommand=sh', user: 'x' } }] }
  w.setRoles(roles)
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'map', ...RUN })
  await $.command.run({ command: 'dispatch', args: 'map sync', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  expect(w.ran.filter(one => one.argv[0] === 'ssh')).toHaveLength(0)
  let pane = await mountMap($)
  await pane.press({ key: 'map-sync' })
  for (let turn = 0; turn < 40; turn++) await settled()
  await pane.unmount()
  const ssh = w.ran.filter(one => one.argv[0] === 'ssh')
  // 0.1.40: a connection that timed out is tried three times in all (hooks/core/connection.tsx).
  expect(ssh.map(one => one.argv.find(part => part.includes('@')))).toEqual(['wei@100.109.9.36', 'Eric@100.121.7.107', 'Eric@100.121.7.107', 'Eric@100.121.7.107'])
  expect(ssh.every(one => one.stdin === base64Of(new TextEncoder().encode(JSON.stringify(roles))))).toBe(true)
  expect(ssh.every(one => one.argv.includes('BatchMode=yes') && one.argv.includes('StrictHostKeyChecking=yes'))).toBe(true)
  pane = await mountMap($)
  const text = await texts(pane)
  await pane.unmount()
  expect(text).toContain('Home PC: copied')
  expect(text).toContain('Company PC: not copied (Company PC did not answer on port 22 (3 tries): it may be off, asleep or off the network)')
  expect(text).toContain('Odd PC: not copied (its ssh entry has a space, a quote or a leading -)')
})

test('a node\'s copy: where the manager folder has no network.json, ~/.claude/dispatch-network.json (what SYNC wrote) is read; SYNC is offered only on the head\'s own file', async ($, on) => {
  const w = world($, on, { host: 'EricChunag' })
  w.files.set('C:\\Home\\.claude\\dispatch-network.json', JSON.stringify(SETUP))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const text = await proxyPanelText($)
  expect(text).toContain('this machine counts as the company PC')
  expect(text).toContain('roles: …\\dispatch-network.json (NETWORK view)')
  // The map names the whole path.
  const map = await mountMap($)
  expect(await texts(map)).toContain('Roles: C:\\Home\\.claude\\dispatch-network.json')
  await map.unmount()
  const pane = await mountMap($)
  expect(await pane.findAll({ type: 'Button', key: 'map-sync' })).toHaveLength(0)
  await pane.unmount()
})

test('ACCEPT and SYNC (pure): only the press of their own key does anything; no press, or another key\'s, leaves the roles waiting and dials no machine', async () => {
  const files = new Map<string, string>([['/Mgr/network.json', JSON.stringify(SETUP)]])
  const store = new Map<string, unknown>()
  const runs: string[][] = []
  const fake = {
    env: { get: async (name: string) => (name === 'HOME' ? '/Users/me' : undefined) },
    fs: { read: async (path: string) => { if (!files.has(path)) throw new Error('no such file'); return files.get(path) } },
    store: { get: async (key: string) => store.get(key), set: async (key: string, value: unknown) => void store.set(key, value) },
    process: { run: async (argv: string[]) => { runs.push(argv); return { exitCode: 0, stdout: argv[0] === 'hostname' ? 'EricChunag\n' : 'written', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } },
  } as never
  here.folder = '/Mgr'
  await readRoles(fake, false)
  expect(isSelfCompany()).toBe(true)
  files.set('/Mgr/network.json', JSON.stringify({ ...SETUP, machines: SETUP.machines.map(one => (one.id === 'company' ? { ...one, company: false } : one)) }))
  await readRoles(fake, false)
  expect(isSelfCompany()).toBe(true)
  for (const press of [undefined, { element: 'map' }, { element: SYNC_KEY }, { element: 'proxy-switch-commit' }]) expect(await acceptRoles(fake, press as never)).toBe(false)
  expect(isSelfCompany()).toBe(true)
  expect(await acceptRoles(fake, { element: ACCEPT_KEY } as never)).toBe(true)
  expect(isSelfCompany()).toBe(false)
  for (const press of [undefined, { element: 'map' }, { element: ACCEPT_KEY }]) expect(await syncRoles(fake, press as never)).toBe(false)
  expect(runs.filter(argv => argv[0] === 'ssh')).toHaveLength(0)
  expect(await syncRoles(fake, { element: SYNC_KEY } as never)).toBe(true)
  // This machine (EricChunag) is skipped; the home PC is dialled.
  expect(runs.filter(argv => argv[0] === 'ssh').map(argv => argv.find(part => part.includes('@')))).toEqual(['wei@100.109.9.36'])
})

/** The setup with each machine's manager session (#415): the Mac's here, the home and company PCs' over ssh. */
const MANAGED = { ...SETUP, machines: SETUP.machines.map(one => ({ ...one, manager: `${one.id}-manager` })) }

test('the switch (pure): network.json gives each machine its manager session name (plain only); the attach call is ssh -t with SYNC\'s fixed options less BatchMode, then claude attach <name> (a login zsh on a Mac); the window: Terminal by osascript on a Mac (the command its argument), Windows Terminal then start on Windows; ⇄ SWITCH under a machine given as switchable, the layout unchanged otherwise', () => {
  const net = networkOf({ ...MANAGED, machines: [...MANAGED.machines, { id: 'odd', name: 'Odd', manager: 'a b; rm' }] }, false)
  expect(net.machines.map(one => one.manager)).toEqual(['mac-manager', 'home-manager', 'company-manager', undefined])
  for (const [name, ok] of [['company-manager', true], ['dispatch.v2_x', true], ['-x', false], ['a b', false], ["a'b", false], ['', false], ['x'.repeat(65), false]] as const) expect([name, isManagerName(name)]).toEqual([name, ok])
  const way = SETUP.machines[2]?.ssh as { address: string; user: string; key: string; knownHosts: string; os: 'windows' }
  const attach = attachArgvOf(way, '1a2b3c4d') ?? []
  // Windows: -t and -C, the fixed options, no BatchMode; the attach runs in PowerShell, only while the service runs in the desktop session.
  const attachPs = `powershell -NoProfile -EncodedCommand ${encodedOf(attachScriptOf('1a2b3c4d'))}`
  expect(attach).toEqual(['ssh', '-t', '-C', '-i', '~/.ssh/company-pc', '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile=~/.ssh/known_hosts_company-pc', 'Eric@100.121.7.107', attachPs])
  expect(attach).not.toContain('BatchMode=yes')
  expect(attachScriptOf('1a2b3c4d')).toContain('claude attach 1a2b3c4d')
  expect(attachScriptOf('1a2b3c4d')).toContain("if (-not $d -or $d.s -eq 0) { 'Not attached")
  // cmd.exe, the PC's ssh shell, takes 8191 characters at most: the window's command fits.
  expect(attachPs.length).toBeLessThan(8191)
  expect(attachArgvOf({ ...way, os: 'mac' } as never, 'mac-manager')?.at(-1)).toBe("/bin/zsh -lc 'claude attach mac-manager'")
  for (const bad of [{ address: '-oProxyCommand=sh' }, { user: 'a b' }, { key: '$(x)' }, { knownHosts: 'a%b' }]) expect(attachArgvOf({ ...way, ...bad }, 'company-manager')).toBeUndefined()
  expect(attachArgvOf(way, 'x y')).toBeUndefined()
  // The check before it (0.1.34): BatchMode, no terminal, the script on the command line in pieces, never on standard
  // input (that stalled on the PC from some size on); each call within cmd.exe's 8191 characters, none of its characters.
  const prepare = prepareScriptOf('company-manager')
  const argvs = scriptArgvsOf(way, 'switch-company-manager', prepare) ?? []
  expect(argvs.length).toBe(Math.ceil(Math.ceil(prepare.length / 3) * 4 / PIECE_CHARS))
  expect(argvs.length).toBeGreaterThan(1)
  for (const [index, argv] of argvs.entries()) {
    expect(argv.slice(0, -1)).toEqual(['ssh', '-i', '~/.ssh/company-pc', '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile=~/.ssh/known_hosts_company-pc', '-o', 'BatchMode=yes', 'Eric@100.121.7.107'])
    const command = argv.at(-1) ?? ''
    expect(command.length).toBeLessThan(7000)
    expect(command).not.toMatch(/["%^&|<>]/)
    expect(command.startsWith("powershell -NoProfile -NonInteractive -Command $b=[Convert]::FromBase64String('")).toBe(true)
    expect(command).toContain(`$s=[IO.File]::Open((Join-Path $env:TEMP 'dispatch-switch-company-manager.ps1'),'${index === 0 ? 'Create' : 'Append'}');$s.Write($b,0,$b.Length);$s.Close()`)
    // The last runs the file's text after removing the file (0.1.40: nothing left in %TEMP%).
    expect(command.includes("$c=[IO.File]::ReadAllText((Join-Path $env:TEMP 'dispatch-switch-company-manager.ps1'));Remove-Item -LiteralPath (Join-Path $env:TEMP 'dispatch-switch-company-manager.ps1') -ErrorAction SilentlyContinue;Invoke-Expression $c")).toBe(index === argvs.length - 1)
    expect(command).not.toContain('ReadToEnd')
  }
  expect(sentScripts(argvs.map(argv => ({ argv })))).toEqual([prepare])
  // Not ASCII travels as UTF-8, whole across a piece's end.
  const odd = `${'x'.repeat(4499)}…é${'y'.repeat(9000)}`
  expect(sentScripts(scriptCommandsOf('t', odd).map(command => ({ argv: ['ssh', command] })))).toEqual([odd])
  expect(scriptArgvsOf({ ...way, os: 'mac' }, 'switch-company-manager', prepare)).toBeUndefined()
  expect(scriptArgvsOf(way, 'a b', prepare)).toBeUndefined()
  expect(prepareScriptOf('company-manager').length).toBeGreaterThan(8191 / 2)
  // A Mac: Ghostty first (a new window, the command as -e words), else Terminal (the command a single argument, each word a shell word).
  const mac = windowArgvsOf(attach, 'Company PC manager', false)
  expect(mac).toHaveLength(2)
  expect(mac[0]).toEqual(['open', '-na', 'Ghostty', '--args', '--title=Company PC manager', '-e', ...attach])
  expect(mac[1]?.slice(0, 12)).toEqual(['osascript', '-e', 'on run argv', '-e', 'tell application "Terminal"', '-e', 'activate', '-e', 'do script (item 1 of argv)', '-e', 'end tell', '-e'])
  expect(mac[1]?.at(-1)).toBe(`ssh -t -C -i ~/.ssh/company-pc -o IdentitiesOnly=yes -o IdentityAgent=none -o ConnectTimeout=10 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=~/.ssh/known_hosts_company-pc Eric@100.121.7.107 '${attachPs}'`)
  // Windows: Windows Terminal in a new window, else a console window.
  expect(windowArgvsOf(attach, 'Company PC manager', true)).toEqual([['wt.exe', '-w', 'new', '--title', 'Company PC manager', ...attach], ['cmd.exe', '/d', '/c', 'start', 'Company PC manager', ...attach]])
  // What the check answers.
  expect(preparedOf('noise\r\nSWITCH-OK 1a2b3c4d 9f8e7d6c,0a0b0c0d\r\n')).toEqual({ id: '1a2b3c4d', old: ['9f8e7d6c', '0a0b0c0d'] })
  expect(preparedOf('SWITCH-OK 1a2b3c4d \r\n')).toEqual({ id: '1a2b3c4d', old: [] })
  expect(preparedOf('SWITCH-NO is the person logged on?')).toEqual({ why: 'is the person logged on?' })
  expect(preparedOf('SWITCH-OK x;y')).toBeUndefined()
  expect(preparedOf('')).toBeUndefined()
  // The map: ⇄ SWITCH under the machines given, its cells their switch press; none given, none drawn.
  const managed = networkOf(MANAGED, false)
  expect(textOf(layoutOf(managed, 150) ?? [])).not.toContain('SWITCH')
  const rows = layoutOf(managed, 150, undefined, new Set(['home', 'company'])) ?? []
  const text = textOf(rows)
  expect(text.split(SWITCH_LABEL.trim()).length - 1).toBe(2)
  expect(new Set(rows.flat().map(cell => cell.press).filter(press => press?.startsWith('switch:')))).toEqual(new Set(['switch:home', 'switch:company']))
  expect(text).not.toContain('┼')
  // Under its services on the Home PC, under its note on the Company PC: no line runs through a key.
  const at = (press: string) => rows.findIndex(row => row.some(cell => cell.press === press))
  const runs = rows.findIndex(row => row.map(cell => cell.ch).join('').includes('runs llama.cpp'))
  expect([at('switch:home') - runs, at('switch:company')]).toEqual([1, runs])
  // The head switchable too (seen from another machine): its key under its note, the lines below it.
  const fromHome = textOf(layoutOf(managed, 150, undefined, new Set(['mac'])) ?? [])
  expect(fromHome.split(SWITCH_LABEL.trim()).length - 1).toBe(1)
  expect(fromHome).not.toContain('┼')
  // A machine's line names its manager.
  expect(machineLineOf(managed, managed.machines[2] as never)).toContain('manager company-manager')
  // A link between nodes still starts under a key.
  const nas = layoutOf(networkOf({ machines: [...MANAGED.machines, { id: 'nas', name: 'NAS', kind: 'server', links: [{ to: 'company', kind: 'runs on' }] }] }, false), 150, undefined, new Set(['company'])) ?? []
  expect(textOf(nas)).toContain(' NAS runs on Company PC ')
  const key = nas.findIndex(row => row.some(cell => cell.press === 'switch:company'))
  const centre = nas[key]?.findIndex(cell => cell.press === 'switch:company') ?? -1
  expect(nas[key]?.[centre]?.ch).toBe(' ')
})

test('0.1.34: the switch check writes its steps to a log on the PC (begun anew each check, the time since its start in ms), and a check that gave no answer says where that log is', async ($, on) => {
  const prepare = prepareScriptOf('company-manager')
  expect(switchLogOf('company-manager')).toBe('%TEMP%\\dispatch-switch-company-manager.log')
  expect(prepare).toContain("$log = Join-Path $env:TEMP 'dispatch-switch-company-manager.log'")
  expect(prepare).toContain("('began ' + $t0.ToString('s')) | Set-Content -LiteralPath $log -Encoding UTF8")
  expect(prepare).toContain("[int]((Get-Date) - $t0).TotalMilliseconds")
  // Each step, in order: the script read, the service, the entries, a wake and its wait, the session attached to.
  const steps = ["DispatchLog 'script read'", "DispatchLog ('service: session ", "DispatchLog ('entries: ", "DispatchLog ('woken by ' + $n)", "DispatchLog ('waited: running ", "DispatchLog ('attach to ' + $c.id)"]
  const at = steps.map(step => prepare.indexOf(step))
  expect(at.every(one => one > 0)).toBe(true)
  expect([...at].sort((a, b) => a - b)).toEqual(at)
  expect(prepare.indexOf('function DispatchLog')).toBeLessThan(prepare.indexOf("DispatchLog 'script read'"))
  // A check that hangs is ended on the PC by a watchdog started apart from it, before the Mac gives up (0.1.34).
  expect(prepare.indexOf(watchdogPs(SWITCH_WATCHDOG_S))).toBeGreaterThan(0)
  expect(prepare.indexOf(watchdogPs(SWITCH_WATCHDOG_S))).toBeLessThan(prepare.indexOf('$d = DispatchService'))
  expect(removeScriptOf('company-manager', ['9f8e7d6c'])).toContain(watchdogPs(REMOVE_WATCHDOG_S))
  expect(watchdogPs(55)).toContain("Start-Process powershell.exe -WindowStyle Hidden -ArgumentList ('-NoProfile -NonInteractive -Command Start-Sleep 55; $p = Get-Process -Id ' + $PID")
  expect(watchdogPs(55)).toContain("if ($p -and $p.StartTime.Ticks -eq ' + $me.StartTime.Ticks + ') { Stop-Process -Id ' + $PID + ' -Force }')")
  expect(SWITCH_WATCHDOG_S).toBeGreaterThan(CHECK_BUDGET_S)
  expect(SWITCH_WATCHDOG_S * 1000 + 10_000).toBeLessThanOrEqual(SWITCH_CHECK_MS)
  expect(REMOVE_WATCHDOG_S * 1000 + 10_000).toBeLessThanOrEqual(60_000)
  // One entry (or one running): no look at the transcripts at all.
  expect(prepare).toContain('function DispatchPick($list) { if (@($list).Count -le 1) { return @($list)[0] };')
  const w = world($, on, { mac: true, host: 'Weis-MacBook-Pro', ssh: () => ({ code: 255, out: '', err: 'dispatch: $.process.run(ssh) aborted: still running after 75000ms' }) })
  w.setRoles(MANAGED)
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'map', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  let pane = await mountMap($)
  await pane.press({ key: switchKeyOf('company') })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  pane = await mountMap($)
  expect(await texts(pane)).toContain('Company PC: no window opened (Company PC did not finish in time (dispatch: $.process.run(ssh) aborted: still running after 75000ms); its steps: %TEMP%\\dispatch-switch-company-manager.log on the PC)')
  await pane.unmount()
})

test('0.1.33: a click on a Windows PC while its check still runs checks nothing more (each such click once woke the manager again, 2026-12-23); once it ends, the next click checks again', async ($, on) => {
  const w = world($, on, { mac: true, host: 'Weis-MacBook-Pro', ssh: () => ({ code: 0, out: 'SWITCH-NO company-manager did not wake in the desktop session (a one-off task): is the person logged on at the PC?\r\n' }) })
  w.setRoles(MANAGED)
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'map', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  // The hooks run in the engine's own copy of the mod: the presses go through the pane, as the person's would.
  let pane = await mountMap($)
  const checks = () => sentScripts(w.ran).length
  const first = pane.press({ key: switchKeyOf('company') })
  const second = pane.press({ key: switchKeyOf('company') })
  await Promise.all([first, second])
  for (let turn = 0; turn < 10; turn++) await settled()
  expect(checks()).toBe(1)
  await pane.unmount()
  pane = await mountMap($)
  await pane.press({ key: switchKeyOf('company') })
  for (let turn = 0; turn < 10; turn++) await settled()
  expect(checks()).toBe(2)
  await pane.unmount()
})

test('macOS head: ⇄ SWITCH under the Home and Company PCs (manager and ssh given), none under this Mac; pressed on a Windows PC, its manager is checked over SSH first (the script on stdin; woken in its desktop by a task, never started over SSH), then a window opens on that session (Ghostty, else Terminal); a refusal is said and opens nothing; old entries get REMOVE; no host name or no manager: no switch', async ($, on) => {
  const ran: string[][] = []
  let isGhostty = true
  const answers: Record<string, string> = { 'Eric@100.121.7.107': 'SWITCH-OK 1a2b3c4d 9f8e7d6c\r\n', 'wei@100.109.9.36': 'SWITCH-NO home-manager did not wake in the desktop session (a one-off task): is the person logged on at the PC?\r\n' }
  const w = world($, on, {
    mac: true,
    host: 'Weis-MacBook-Pro',
    ssh: to => ({ code: 0, out: answers[to] ?? '' }),
    other: argv => (argv[0] === 'osascript' || argv[0] === 'open' ? (ran.push(argv), argv[0] === 'open' && !isGhostty ? { code: 1, out: '', err: "Unable to find application named 'Ghostty'" } : { code: 0, out: '' }) : undefined),
  })
  w.setRoles(MANAGED)
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'map', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  let pane = await mountMap($)
  const keys = ((await pane.findAll({ type: 'Button' })) as { key?: string }[]).map(one => one.key ?? '')
  expect(keys.filter(key => key.startsWith('map-switch-')).sort()).toEqual([switchKeyOf('company'), switchKeyOf('home')])
  expect(await texts(pane)).toContain('⇄ SWITCH opens a terminal window here (Ghostty where installed)')
  expect(ran).toHaveLength(0)
  expect(w.ran.filter(one => one.argv[0] === 'ssh')).toHaveLength(0)
  // The Company PC: checked (BatchMode, the check in pieces on the command line), then Ghostty opens on the session it gave.
  await pane.press({ key: switchKeyOf('company') })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  const checks = w.ran.filter(one => one.argv[0] === 'ssh')
  expect(checks.every(one => one.argv.includes('BatchMode=yes') && one.stdin === undefined)).toBe(true)
  expect(sentScripts(w.ran)).toEqual([prepareScriptOf('company-manager')])
  expect(ran).toHaveLength(1)
  expect(ran[0]?.slice(0, 6)).toEqual(['open', '-na', 'Ghostty', '--args', '--title=Company PC manager', '-e'])
  expect(ran[0]?.at(-1)).toBe(`powershell -NoProfile -EncodedCommand ${encodedOf(attachScriptOf('1a2b3c4d'))}`)
  pane = await mountMap($)
  const said = await texts(pane)
  expect(said).toContain('Company PC: a window opened on its manager (Eric@100.121.7.107, claude attach company-manager, session 1a2b3c4d)')
  expect(said).toContain('Company PC: 1 old entry of company-manager that do not run (9f8e7d6c): REMOVE takes them away (claude rm there)')
  // REMOVE: over SSH, the ids given (each left where it runs); what came back is said, and the key goes.
  answers['Eric@100.121.7.107'] = '9f8e7d6c: removed 9f8e7d6c\r\n'
  await pane.press({ key: removeKeyOf('company') })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  expect(sentScripts(w.ran).at(-1)).toBe(removeScriptOf('company-manager', ['9f8e7d6c']))
  expect(w.ran.filter(one => one.argv[0] === 'ssh').at(-1)?.argv.at(-1)).toContain("'dispatch-remove-company-manager.ps1'")
  pane = await mountMap($)
  expect(await texts(pane)).toContain('Company PC: 9f8e7d6c: removed 9f8e7d6c')
  expect(((await pane.findAll({ type: 'Button' })) as { key?: string }[]).map(one => one.key ?? '')).not.toContain(removeKeyOf('company'))
  // The Home PC's check says no: said, in amber, and no window.
  await pane.press({ key: switchKeyOf('home') })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  expect(ran).toHaveLength(1)
  pane = await mountMap($)
  expect(await texts(pane)).toContain('Home PC: no window opened (home-manager did not wake in the desktop session (a one-off task): is the person logged on at the PC?)')
  // No Ghostty: Terminal.
  isGhostty = false
  answers['wei@100.109.9.36'] = 'SWITCH-OK 0a0b0c0d \r\n'
  await pane.press({ key: switchKeyOf('home') })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  expect(ran.slice(1).map(one => one[0])).toEqual(['open', 'osascript'])
  pane = await mountMap($)
  expect(await texts(pane)).toContain('Home PC: a window opened on its manager (wei@100.109.9.36, claude attach home-manager, session 0a0b0c0d)')
  // Narrow: the list, with a ⇄ SWITCH key for each.
  await pane.unmount()
  pane = await mountMap($, { ...MAP, props: { ...MAP.props, bodyColumns: 50 } })
  expect(((await pane.findAll({ type: 'Button' })) as { key?: string }[]).map(one => one.key ?? '').filter(key => key.startsWith('map-switch-'))).toEqual([switchKeyOf('home'), switchKeyOf('company')])
  await pane.unmount()
  // No manager names: no switch.
  w.setRoles(SETUP)
  await $.command.run({ command: 'dispatch', args: 'map', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  pane = await mountMap($)
  expect(((await pane.findAll({ type: 'Button' })) as { key?: string }[]).filter(one => (one.key ?? '').startsWith('map-switch-'))).toHaveLength(0)
  await pane.unmount()
})

test('the desktop session (pure): nothing reached over SSH starts a session; the wake runs in a task with an Interactive logon for the person\'s own user (at logon, or once and removed); the wake leaves a service in session 0 and a running manager alone; the person\'s install and removal', () => {
  const prepare = prepareScriptOf('company-manager')
  // Never a start over SSH: no claude --bg, no attach; only the task is started, a one-off one removed again.
  // (What it says to the person is in quotes: run at the PC.)
  expect(prepare.replace(/'[^']*'|"[^"]*"/g, '')).not.toMatch(/claude (--bg|attach)/)
  expect(prepare).toContain("at the PC, in the manager folder, run: claude --bg --name company-manager")
  // 0.1.33: always a one-off task with this wake script, never the at-logon task (it may hold an older script).
  expect(prepare).not.toContain("Start-ScheduledTask -TaskName 'dispatch-wake-company-manager'")
  expect(prepare).toContain('Start-ScheduledTask -TaskName $n')
  expect(prepare).toContain('-LogonType Interactive -RunLevel Limited')
  expect(prepare).toContain('Unregister-ScheduledTask -TaskName $n -Confirm:$false')
  expect(prepare).toContain(`-EncodedCommand ${encodedOf(wakeScriptOf('company-manager'))}`)
  expect(prepare).toContain("if ($d -and $d.s -eq 0) { $zero; exit }")
  // The entries from the jobs folder (stopped ones too), lists wrapped (PowerShell 5 unrolls one), no one-letter function (R is Invoke-History).
  expect(prepare).toContain("$x.name -eq 'company-manager' -and $x.backend -eq 'daemon'")
  expect(prepare).toContain('$m = @(DispatchEntries)')
  expect(prepare).not.toMatch(/function [A-Z]\b|[^@]\(DispatchRunning/)
  // The wake: in the desktop session, the newest entry resumed where it ran; nothing where the service runs in session 0 or one runs.
  const wake = wakeScriptOf('company-manager')
  // 0.1.40: each way out writes its step to the wake's own log, read by the check where the manager did not wake.
  expect(wake).toContain("if ($d -and $d.s -eq 0) { WakeLog 'left: the background service runs in session 0'; exit }")
  expect(wake).toContain("if ($m.Count -eq 0) { WakeLog 'left: no background session named company-manager'; exit }")
  expect(wake).toContain("if (@(DispatchRunning $d $m).Count -gt 0) { WakeLog 'left: the service already runs it'; exit }")
  expect(wake).toContain("if (-not (Get-Command claude -ErrorAction SilentlyContinue)) { WakeLog 'left: claude was not found in the desktop session'; exit }")
  expect(wake).toContain("Join-Path $env:TEMP 'dispatch-wake-company-manager.log'")
  expect(wake).toContain("WakeLog ('resume ended, exit ' + $LASTEXITCODE)")
  // 0.1.33: never a resume of a session that runs (that starts a copy, as four did on 2026-12-23): the service's list
  // and claude agents (asked in the desktop session) both say none of that name runs; then the manager's own
  // conversation (the largest transcript, else the oldest), never simply the newest entry.
  // 0.1.54: claude agents counts only with a live pid (a session the service retired is listed without one).
  expect(wake).toContain("function DispatchListed { @(try { claude agents --json 2>$null | Out-String | ConvertFrom-Json | ForEach-Object { $_ } | Where-Object { $_.name -eq 'company-manager' } } catch { }) }")
  expect(wake).toContain("function DispatchAlive($l) { @($l | Where-Object { $_.pid -and (Get-Process -Id ([int]$_.pid) -ErrorAction SilentlyContinue) }) }")
  expect(wake).toContain('$live = @(DispatchAlive $all)')
  expect(wake).toContain("WakeLog ('listed without a running process (retired by the service): ' + ($gone -join ','))")
  expect(wake).toContain("if ($live.Count -gt 0) { WakeLog ('left: claude agents names it running (' + (@($live | ForEach-Object { [string]$_.id }) -join ',') + ') but the service roster does not'); exit }")
  expect(wake.indexOf('if ($live.Count -gt 0) {')).toBeLessThan(wake.indexOf('claude --bg --resume'))
  expect(wake).toContain('$e = DispatchPick $m')
  expect(wake).toContain('Set-Location -LiteralPath $e.cwd')
  expect(wake).toContain('claude --bg --resume $e.sessionId')
  expect(wake).not.toContain('$m[0].sessionId')
  expect(wake.match(/claude --bg/g)).toHaveLength(1)
  for (const script of [prepare, wake]) {
    expect(script).toContain("Sort-Object @{ Expression = { DispatchSize $_ }; Descending = $true }, @{ Expression = { $_.createdAt }; Descending = $false }")
    expect(script).toContain("Join-Path $_.FullName ($e.sessionId + '.jsonl')")
  }
  // The attach goes to the manager's own conversation of those running, and the check answers by its own clock.
  expect(prepare).toContain('$c = DispatchPick @(DispatchRunning $d $m)')
  expect(prepare).toContain('$t0 = Get-Date')
  expect(prepare).toContain(`$until = $t0.AddSeconds(${CHECK_BUDGET_S})`)
  expect(CHECK_BUDGET_S * 1000 + 30_000).toBeLessThanOrEqual(SWITCH_CHECK_MS)
  // The person's at-logon task, and its removal.
  const install = installScriptOf('company-manager')
  expect(install).toContain('New-ScheduledTaskTrigger -AtLogOn')
  expect(install).toContain('-LogonType Interactive -RunLevel Limited')
  expect(install).toContain("Register-ScheduledTask -TaskName 'dispatch-wake-company-manager'")
  expect(install).toContain(`-WindowStyle Hidden -EncodedCommand ${encodedOf(wake)}`)
  expect(uninstallScriptOf('company-manager')).toBe("Unregister-ScheduledTask -TaskName 'dispatch-wake-company-manager' -Confirm:$false")
  // 0.1.32: a running manager is found by any name it goes by, not by its conversation id alone (a /clear or a hand-off
  // moves that on; on 2026-12-23 a running company-manager was taken for a stopped one and "did not wake").
  for (const script of [prepare, wake, removeScriptOf('company-manager', ['9f8e7d6c'])]) {
    // 0.1.34, by the roster's shape on the PC: each worker's key (its short id), sessionId, dispatch.short,
    // dispatch.sessionId, dispatch.launch.sessionId and dispatch.seed.name; not any text (a session the manager started
    // holds the manager's session id in dispatch.env, and must not make it count as running).
    expect(script).toContain('$w = @($j.workers.PSObject.Properties | ForEach-Object { $v = $_.Value; $_.Name; $v.sessionId; $v.dispatch.short; $v.dispatch.sessionId; $v.dispatch.launch.sessionId; $v.dispatch.seed.name } | Where-Object { $_ -is [string] -and $_ })')
    expect(script).not.toMatch(/dispatch\.env|-like|foreach \(\$v in/)
    expect(script).not.toContain('$_.Value.sessionId')
    // An entry's names, each compared whole: its job id, the manager's name, its session id and the session it resumed.
    expect(script).toContain("names = @(@($jid, 'company-manager', $x.sessionId, $x.resumeSessionId, $x.daemonShort) | Where-Object { $_ -is [string] -and $_ } | Select-Object -Unique)")
    expect(script).toContain('@($e.names | Where-Object { $d.w -contains $_ }).Count -gt 0')
    expect(script).not.toMatch(/\$d\.w -(not)?contains \$_\.sessionId|\$d\.w -contains \$e\[0\]\.sessionId/)
    expect(script).not.toMatch(/function [A-Z]\b|[^@]\(DispatchRunning|[^@]\(DispatchNames|DispatchNames/)
  }
  // What it saw goes with a "did not wake", so a next one says why.
  // 0.1.40: no guess about the logon: the facts go to the Mac (SWITCH-WHY), read before the task is taken away.
  expect(prepare).not.toContain('is the person logged on')
  expect(prepare).toContain("'SWITCH-WHY ' + [Convert]::ToBase64String(")
  expect(prepare.indexOf('$ti = Get-ScheduledTaskInfo -TaskName $n')).toBeLessThan(prepare.indexOf('Unregister-ScheduledTask -TaskName $n'))
  expect(prepare).toContain('(Get-CimInstance Win32_ComputerSystem -ErrorAction Stop).UserName')
  expect(prepare).toContain("if (Get-Command quser -ErrorAction SilentlyContinue)")
  // Only a wake log written in this check is read (one left from an earlier wake would mislead).
  expect(prepare).toContain("if ((Get-Item -LiteralPath $wf -ErrorAction Stop).LastWriteTime -ge $t0) { Get-Content -LiteralPath $wf -Tail 1 } else { '' }")
  expect(prepare).toContain('@(DispatchRunning $d @($_)).Count -eq 0')
  // REMOVE: only a background entry of that name that does not run.
  const remove = removeScriptOf('company-manager', ['9f8e7d6c', '0a0b0c0d'])
  expect(remove).toContain("foreach ($id in @('9f8e7d6c', '0a0b0c0d'))")
  expect(remove).toContain('if (@(DispatchRunning $d $e).Count -gt 0) { "$($id): running, left"; continue }')
  expect(remove).toContain('claude rm $id')
})

test('Windows, the company PC: no switch to itself; the Mac (manager and ssh given) gets one; pressed, Windows Terminal is tried first, then a console window by start; the attach on a Mac runs in a login zsh', async ($, on) => {
  const ran: string[][] = []
  const w = world($, on, { host: 'EricChunag', other: argv => (argv[0] === 'wt.exe' || argv[0] === 'cmd.exe' ? (ran.push(argv), argv[0] === 'wt.exe' ? { code: -1, out: '', err: 'wt.exe was not found' } : { code: 0, out: '' }) : undefined) })
  const mac = { ...MANAGED.machines[0], ssh: { address: '100.64.0.1', user: 'wei', key: '~/.ssh/mac', knownHosts: '~/.ssh/known_hosts_mac', os: 'mac' } }
  w.setRoles({ ...MANAGED, machines: [mac, ...MANAGED.machines.slice(1)] })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'map', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  let pane = await mountMap($)
  expect(((await pane.findAll({ type: 'Button' })) as { key?: string }[]).map(one => one.key ?? '').filter(key => key.startsWith('map-switch-'))).toEqual([switchKeyOf('mac'), switchKeyOf('home')])
  await pane.press({ key: switchKeyOf('mac') })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  expect(ran.map(one => one[0])).toEqual(['wt.exe', 'cmd.exe'])
  expect(ran[1]).toEqual(['cmd.exe', '/d', '/c', 'start', 'MacBook manager', 'ssh', '-t', '-C', '-i', '~/.ssh/mac', '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile=~/.ssh/known_hosts_mac', 'wei@100.64.0.1', "/bin/zsh -lc 'claude attach mac-manager'"])
  pane = await mountMap($)
  expect(await texts(pane)).toContain('MacBook: a window opened on its manager (wei@100.64.0.1, claude attach mac-manager)')
  await pane.unmount()
})

test('⇄ SWITCH (pure): only its own key\'s press opens a window, for that machine only; never for this machine; with this machine\'s host name unknown, no switch at all', async () => {
  const files = new Map<string, string>([['/Mgr/network.json', JSON.stringify(MANAGED)]])
  const runs: string[][] = []
  let host = 'Weis-MacBook-Pro\n'
  const fake = {
    env: { get: async (name: string) => (name === 'HOME' ? '/Users/me' : undefined) },
    fs: { read: async (path: string) => { if (!files.has(path)) throw new Error('no such file'); return files.get(path) } },
    store: { get: async () => undefined, set: async () => undefined },
    process: { run: async (argv: string[]) => { runs.push(argv); return { exitCode: argv[0] === 'hostname' && host === '' ? 1 : 0, stdout: argv[0] === 'hostname' ? host : argv[0] === 'ssh' ? 'SWITCH-OK 1a2b3c4d \n' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } },
  } as never
  here.folder = '/Mgr'
  forgetHost()
  await readRoles(fake, false)
  expect([...switchableNow()].sort()).toEqual(['company', 'home'])
  for (const [press, id] of [[undefined, 'company'], [{ element: 'map' }, 'company'], [{ element: switchKeyOf('home') }, 'company'], [{ element: SYNC_KEY }, 'home'], [{ element: switchKeyOf('mac') }, 'mac']] as const) expect(await switchTo(fake, press as never, id)).toBe(false)
  expect(runs.filter(argv => argv[0] !== 'hostname')).toHaveLength(0)
  expect(await switchTo(fake, { element: switchKeyOf('company') } as never, 'company')).toBe(true)
  // The Company PC is Windows: its check over SSH, then the window (Ghostty here) on the session it gave.
  // Tailscale's status is asked first (0.1.40); the rest as before.
  expect(runs.filter(argv => argv[0] !== 'hostname' && !/tailscale/i.test(argv[0] ?? '')).map(argv => [argv[0], argv.at(-1) === `powershell -NoProfile -EncodedCommand ${encodedOf(attachScriptOf('1a2b3c4d'))}`]).filter((one, index, all) => one[0] !== 'ssh' || all[index - 1]?.[0] !== 'ssh')).toEqual([['ssh', false], ['open', true]])
  // The host name unknown: no machine counts as another, so none is offered.
  host = ''
  forgetHost()
  await readRoles(fake, false)
  expect(switchableNow().size).toBe(0)
  expect(await switchTo(fake, { element: switchKeyOf('company') } as never, 'company')).toBe(false)
})

test('0.1.24: no switch bar; NETWORK opens from the MAP block\'s [⤢ Expand] (and /dispatch map) alone and shows the same figure row, none lit, the rule saying network; a figure pressed there closes the map and shows its view; Escape leaves SETTINGS for DISPATCH', async ($, on) => {
  const w = world($, on, { mac: true, host: 'Weis-MacBook-Pro' })
  w.setRoles(SETUP)
  const closed: string[] = []
  on('ui.close', (_, e, next) => {
    closed.push(e.id)

    return next(e)
  })
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  const wait = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn++) await settled()
  }
  await wait()
  const clientsOf = async (pane: { findAll: (query: { type: 'Client' }) => Promise<unknown> }) => ((await pane.findAll({ type: 'Client' })) as { key?: string }[]).map(one => one.key)
  // DISPATCH: no bar; the figure row first.
  let pane = await $.ui.mount(TALL)
  expect(await clientsOf(pane)).not.toContain('view-switch')
  expect(await texts(pane)).not.toMatch(/◧ DISPATCH|≡ NETWORK/)
  w.opened.length = 0
  await pane.press({ key: 'map-block-big' })
  await wait()
  // 0.1.25: no second pane (so Claude Code draws no tab row): the DISPATCH pane itself asks for the whole window.
  expect(w.opened).toEqual(['dispatch'])
  expect(lastOpen).toMatchObject({ id: 'dispatch', title: 'NETWORK', placement: 'full' })
  await pane.unmount()
  // NETWORK: the figure row (the modules' and the gear), none lit, the rule naming network, then the map.
  expect(await allFigureKeysOf($, MAP)).toEqual(['tab-manager', 'tab-secretary', 'tab-filedrop', 'tab-schedule', 'tab-linkedin', 'tab-settings'])
  pane = await $.ui.mount(MAP)
  expect(await texts(pane)).toMatch(/── network ─/)
  expect(await clientsOf(pane)).not.toContain('view-switch')
  await pane.unmount()
  // The gear (on the row's second page, 0.1.38): the pane goes back to its dock seat (opened again, no placement) and SETTINGS shows; nothing closes.
  await pressFigureOn($, 'settings', MAP)
  await wait()
  expect(closed).toEqual([])
  expect(lastOpen).toMatchObject({ id: 'dispatch', title: 'DISPATCH' })
  expect(lastOpen?.placement).toBeUndefined()
  pane = await $.ui.mount(TALL)
  expect(await pane.find({ type: 'Box', key: 'settings-heading' })).toBeDefined()
  await pane.unmount()
  // Escape in the pane (the ui.key hook's test; the harness raises no ui.key): DISPATCH again; elsewhere, or on DISPATCH, the key goes on.
  expect([escapeTargetOf('dispatch', 'settings'), escapeTargetOf('dispatch', 'mousetest'), escapeTargetOf('dispatch', 'dispatch'), escapeTargetOf('other', 'settings')]).toEqual(['dispatch', 'dispatch', undefined, undefined])
  // ✕ (the person's close) on NETWORK or MOUSE TEST is back (the ui.close hook's rule; the harness closes as a plugin): elsewhere a close.
  expect([isCloseBack('dispatch', 'person', 'network'), isCloseBack('dispatch', 'person', 'mousetest'), isCloseBack('dispatch', 'person', 'dispatch'), isCloseBack('dispatch', 'plugin', 'network'), isCloseBack('other', 'person', 'network')]).toEqual([true, true, false, false, false])
  await viewTo($, 'd', TALL)
  // From NETWORK the Manager's figure: the dock seat again, DISPATCH shows.
  await $.command.run({ command: 'dispatch', args: 'map', ...RUN })
  await wait()
  pane = await $.ui.mount(MAP)
  await pressFigure(pane, 'manager')
  await wait()
  await pane.unmount()
  expect(closed).toEqual([])
  expect(lastOpen).toMatchObject({ id: 'dispatch', title: 'DISPATCH' })
  pane = await $.ui.mount(TALL)
  expect(await texts(pane)).toMatch(/── manager ─/)
  expect(await pane.find({ type: 'Box', key: 'map-block-box' })).toBeDefined()
  await pane.unmount()
})

/** The MAP block as Eric's mockup draws it (map-block-mockup.txt), 56 cells inside its frame. */
const BLOCK_56 = [
  '     HEAD             NODE              NODE',
  '    ▗▄▄▄▄▄▄▄▄▄▄▖     ▗▄▄▄▄▄▄▄▖ ▗▄▄▖    ▗▄▄▄▄▄▄▄▖ ▗▄▄▖',
  '    ▐▓▓▓▓▓▓▓▓▓▓▌     ▐▓▓▓▓▓▓▓▌ ▐▀▀▌    ▐▓▓▓▓▓▓▓▌ ▐▀▀▌',
  '    ▐▓▓▓▓▓▓▓▓▓▓▌     ▐▓▓▓▓▓▓▓▌ ▐▄▄▌    ▐▓▓▓▓▓▓▓▌ ▐▄▄▌',
  '  ▗▄▟▄▄▄▄▄▄▄▄▄▄▙▄▖   ▝▀▀▀█▀▀▀▘ ▐  ▌    ▝▀▀▀█▀▀▀▘ ▐  ▌',
  '  ▝▀▀▀▀▀▀▀▀▀▀▀▀▀▀▘     ▄▄█▄▄   ▝▀▀▘      ▄▄█▄▄   ▝▀▀▘',
  '     ★ MacBook          Home PC         Company PC',
].join('\n')

test('the MAP block (pure): one machine a page (0.1.23; a page\'s drawing lays any it holds side by side in equal columns), the head first, a laptop for the Mac and monitor + tower for the PCs; HEAD amber, NODE in its machine\'s colour; the name alone, centred by display width (★ on this machine); lit while reachable or not tried, dim grey where the last ssh could not connect; too narrow for all, as many as fit a page with ‹ › to page through the rest (one a page: a carousel)', () => {
  // The head listed last in network.json still comes first.
  const net = networkOf({ ...SETUP, machines: [...SETUP.machines.slice(1), SETUP.machines[0]] }, false)
  const machines = blockMachinesOf(net, one => one.id === 'mac', id => (id === 'company' ? false : undefined), new Set(['home', 'company']))
  expect(machines.map(one => [one.id, one.isHere, one.isLit, one.canSwitch])).toEqual([['mac', true, true, false], ['home', false, true, true], ['company', false, false, true]])
  // This machine is never one to switch to, even where a list names it.
  expect(blockMachinesOf(net, one => one.id === 'mac', () => undefined, new Set(['mac', 'home'])).map(one => one.canSwitch)).toEqual([false, true, false])
  // One a page since 0.1.23, however wide; the drawing of a page (pageOf) still lays machines side by side, as checked here.
  const all = blockLayoutOf(machines, 56)
  expect([all.arrows, all.pages.length, all.perPage]).toEqual([true, 3, 1])
  expect(all.pages.map(page => page.columns.map(one => [one.id, one.at]))).toEqual([[['mac', 0]], [['home', 1]], [['company', 2]]])
  expect(blockLayoutOf(machines.slice(0, 1), 56).arrows).toBe(false)
  // The counter's room: the tag row less its last cells (spaces), the runs kept otherwise.
  expect(cutRunsOf([{ text: ' HEAD ', col: 0, part: 'tag' }, { text: '         ', col: 0, part: 'space' }], 6).map(run => run.text)).toEqual([' HEAD ', '   '])
  expect(cutRunsOf([{ text: 'ab', col: 0, part: 'tag' }, { text: 'cd', col: 0, part: 'space' }], 3).map(run => run.text)).toEqual(['a'])
  const wide = pageOf(machines, 56, 0)
  expect(blockTextOf(wide.rows)).toBe(BLOCK_56)
  expect(wide.columns.map(one => [one.id, one.at, one.from, one.to])).toEqual([['mac', 0, 1, 19], ['home', 1, 19, 37], ['company', 2, 37, 55]])
  // Every row is as wide as the block: no wide glyph or name pushes the columns.
  for (const row of wide.rows) expect(row.reduce((sum, run) => sum + cellsOf(run.text), 0)).toBe(56)
  // The tags: HEAD amber; NODE in the machine's colour (the home PC's green), dim grey where it was not reached.
  const tags = wide.rows[0]?.filter(run => run.part === 'tag').map(run => [run.text, run.background])
  expect(tags).toEqual([[' HEAD ', '#e0af4f'], [' NODE ', '#3f9e8f'], [' NODE ', '#4a5060']])
  // The screens: lit in the machine's colour (the Mac blue, the home PC green); the company PC, not reached, dim grey.
  const screens = wide.rows[2]?.filter(run => run.text.includes('▓')).map(run => run.colour)
  expect(screens).toEqual(['#5b7fd0', '#3f9e8f', '#3a4050'])
  // Lit once it is reached again: its own violet.
  const lit = pageOf(blockMachinesOf(net, one => one.id === 'mac', () => true, new Set()), 56, 0)
  expect(lit?.rows[2]?.filter(run => run.text.includes('▓')).map(run => run.colour)).toEqual(['#5b7fd0', '#3f9e8f', '#8a6cc9'])
  // A CJK name is centred by its display width (two cells a character), and the row keeps its width.
  const cjk = pageOf(blockMachinesOf(networkOf({ ...SETUP, machines: SETUP.machines.map(one => (one.id === 'home' ? { ...one, name: '家裡電腦' } : one)) }, false), () => false, () => undefined, new Set()), 56, 0) as { rows: { text: string }[][] }
  const nameRow = cjk.rows[6] ?? []
  expect(nameRow.reduce((sum, run) => sum + cellsOf(run.text), 0)).toBe(56)
  expect(centredOf('家裡電腦', 17)).toEqual({ text: '家裡電腦', left: 4 })
  expect(blockTextOf(cjk.rows).split('\n')[6]).toBe('      MacBook          家裡電腦         Company PC')
  // The default dock (45 cells): one a page, ‹ › at the sides, each row as wide as the page.
  const two = blockLayoutOf(machines, 45)
  expect([two.arrows, two.pages.length, two.perPage]).toEqual([true, 3, 1])
  for (const page of two.pages) for (const row of page.rows) expect(row.reduce((sum, run) => sum + cellsOf(run.text), 0)).toBe(41)
  expect(blockTextOf(two.pages[2]?.rows ?? []).split('\n')[6]?.trim()).toBe('Company PC')
  // Narrower: the same.
  const one = blockLayoutOf(machines, 30)
  expect([one.arrows, one.pages.length, one.perPage]).toEqual([true, 3, 1])
  expect(blockTextOf(one.pages[0]?.rows ?? []).split('\n')[6]?.trim()).toBe('★ MacBook')
})

test('the MAP block\'s clicks (pure): what is under the press: ‹ or › at the sides (where they show), else a machine of the page shown, by its place among all; a release within a few cells is a click, a longer drag or a press outside none; ‹ › wrap', () => {
  const page = (ids: string[], first: number) => ({ rows: [], columns: ids.map((id, at) => ({ id, at: first + at, from: at * 20, to: at * 20 + 20, canSwitch: true, isHere: false, hereText: '' })) })
  const props = { pages: [page(['mac', 'home'], 0), page(['company'], 2)], arrows: true, width: 45 }
  expect(targetAtOf(props, 0, 0, 3)).toEqual({ kind: 'prev' })
  expect(targetAtOf(props, 0, 44, 3)).toEqual({ kind: 'next' })
  expect(targetAtOf(props, 0, 25, 3)).toEqual({ kind: 'machine', at: 1 })
  expect(targetAtOf(props, 1, 5, 3)).toEqual({ kind: 'machine', at: 2 })
  expect(targetAtOf(props, 1, 30, 3)).toBeUndefined()
  expect(targetAtOf(props, 0, 25, 7)).toBeUndefined()
  expect(targetAtOf({ ...props, arrows: false }, 0, 0, 3)).toEqual({ kind: 'machine', at: 0 })
  expect(clickedOf(props, 0, { x: 25, y: 2 }, { x: 28, y: 3 })).toEqual({ kind: 'machine', at: 1 })
  expect(clickedOf(props, 0, { x: 43, y: 3 }, { x: 40, y: 3 })).toEqual({ kind: 'next' })
  expect(clickedOf(props, 0, { x: 25, y: 2 }, { x: 35, y: 2 })).toBeUndefined()
  expect(clickedOf(props, 0, undefined, { x: 25, y: 2 })).toBeUndefined()
  expect(pageStepOf(2, 1, 1)).toBe(0)
  expect(pageStepOf(2, 0, -1)).toBe(1)
})

test('macOS head: the MAP block in the DISPATCH pane: a click on the Company PC (with a small move) does what ⇄ SWITCH does, a drag nothing, a click on this Mac only "you are here"; no keys (0.1.28); an ssh that cannot connect turns that machine dim; [⤢ Expand] opens the NETWORK view', async ($, on) => {
  const ran: string[][] = []
  const answers: Record<string, { code: number; out: string }> = { 'Eric@100.121.7.107': { code: 0, out: 'SWITCH-OK 1a2b3c4d\r\n' }, 'wei@100.109.9.36': { code: 255, out: '' } }
  const w = world($, on, {
    mac: true,
    host: 'Weis-MacBook-Pro',
    ssh: to => answers[to] ?? { code: 0, out: '' },
    other: argv => (argv[0] === 'osascript' || argv[0] === 'open' ? (ran.push(argv), { code: 0, out: '' }) : undefined),
  })
  w.setRoles(MANAGED)
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await rolesRead($)
  for (let turn = 0; turn < 20; turn++) await settled()
  const WIDE = { ...TALL, props: { ...TALL.props, bodyColumns: 64 } }
  const wait = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn++) await settled()
  }
  const blockOf = async (pane: { findAll: (query: { type: 'Client' }) => Promise<unknown> }) => ((await pane.findAll({ type: 'Client' })) as { key?: string; props?: { props?: { arrows?: boolean; pages?: { rows: { text: string; colour?: string; part: string }[][]; columns: { id: string; from: number; to: number }[] }[] } } }[]).find(one => one.key === 'map-block')?.props?.props
  const sshes = () => w.ran.filter(one => one.argv[0] === 'ssh')
  let pane = await $.ui.mount(WIDE)
  const block = await blockOf(pane)
  // One machine a page (0.1.23), even where three would fit side by side.
  expect(block?.arrows).toBe(true)
  expect(block?.pages?.map(page => page.columns.map(one => one.id))).toEqual([['mac'], ['home'], ['company']])
  expect(await texts(pane)).toContain('≡ MAP')
  // A drag across the Mac: nothing.
  await pane.pointer({ type: 'down', x: 20, y: 2, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'up', x: 30, y: 2, button: 'left', in: 'map-block' })
  await wait()
  expect(sshes()).toHaveLength(0)
  // This Mac: nothing run (it flashes "you are here").
  await pane.pointer({ type: 'down', x: 20, y: 3, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'up', x: 21, y: 3, button: 'left', in: 'map-block' })
  await wait()
  expect(sshes()).toHaveLength(0)
  expect(ran).toHaveLength(0)
  // ‹ (wrapping) shows the Company PC; a click that moved 2 cells and a row: checked over SSH, then the window opens, as ⇄ SWITCH.
  await pane.pointer({ type: 'down', x: 0, y: 3, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'up', x: 1, y: 3, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'down', x: 24, y: 2, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'up', x: 26, y: 3, button: 'left', in: 'map-block' })
  await wait()
  expect(sentScripts(sshes())).toEqual([prepareScriptOf('company-manager')])
  expect(ran[0]?.slice(0, 6)).toEqual(['open', '-na', 'Ghostty', '--args', '--title=Company PC manager', '-e'])
  // Keys do nothing (0.1.28: the block takes none, so a click leaves the keyboard with the prompt).
  const pieces = sshes().length
  for (const key of ['right', 'right', 'return']) await pane.key({ key, in: 'map-block' }).catch(() => undefined)
  await wait()
  expect(sshes()).toHaveLength(pieces)
  // ‹ again shows the Home PC; a click on it: its ssh cannot connect (255): no window, and it turns dim.
  await pane.pointer({ type: 'down', x: 0, y: 3, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'up', x: 0, y: 3, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'down', x: 24, y: 2, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'up', x: 24, y: 2, button: 'left', in: 'map-block' })
  await wait()
  // The first piece's call could not connect: the rest are not tried.
  expect(sshes()).toHaveLength(pieces + 1)
  expect(ran).toHaveLength(1)
  await pane.unmount()
  pane = await $.ui.mount(WIDE)
  const after = await blockOf(pane)
  expect(after?.pages?.flatMap(page => page.rows[2]?.filter(run => run.text.includes('▓')).map(run => run.colour) ?? [])).toEqual(['#5b7fd0', '#3a4050', '#8a6cc9'])
  expect(await texts(pane)).toContain('Home PC: no window opened')
  // [⤢ Expand]: the NETWORK view, as it is.
  w.opened.length = 0
  await pane.press({ key: 'map-block-big' })
  await wait()
  expect(lastOpen).toMatchObject({ id: 'dispatch', title: 'NETWORK', placement: 'full' })
  await pane.unmount()
})

test('macOS head: the MAP block at the default dock width: on top of the DISPATCH pane\'s content, above the notes and tasks (the folder is in SETTINGS); one machine a page (0.1.23) with ‹ ›; › (a tap with a small move) twice shows the Company PC, a click on it switches; it takes no keys (0.1.28): ← and Enter do nothing', async ($, on) => {
  const ran: string[][] = []
  const w = world($, on, {
    mac: true,
    host: 'Weis-MacBook-Pro',
    ssh: () => ({ code: 0, out: 'SWITCH-OK 1a2b3c4d\r\n' }),
    other: argv => (argv[0] === 'osascript' || argv[0] === 'open' ? (ran.push(argv), { code: 0, out: '' }) : undefined),
  })
  w.setRoles(MANAGED)
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await rolesRead($)
  for (let turn = 0; turn < 20; turn++) await settled()
  const wait = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn++) await settled()
  }
  const titles = () => ran.map(argv => argv.find(arg => arg.startsWith('--title=')))
  const pane = await $.ui.mount(TALL)
  const all = await texts(pane)
  // Machines, then the folder: the block comes before the FOLDER panel.
  expect(all.indexOf('≡ MAP')).toBeGreaterThan(-1)
  expect(all.indexOf('≡ MAP')).toBeLessThan(all.indexOf('NOTES ('))
  // 0.1.23: an empty row between the figures' rule and the block.
  expect((await pane.find({ type: 'Box', key: 'map-block-box' }))?.props.marginTop).toBe(1)
  expect(all).not.toContain(' FOLDER ')
  const block = ((await pane.findAll({ type: 'Client' })) as { key?: string; props?: { props?: { arrows?: boolean; pages?: { columns: { id: string }[] }[] } } }[]).find(one => one.key === 'map-block')?.props?.props
  expect(block?.arrows).toBe(true)
  expect(block?.pages?.map(page => page.columns.map(one => one.id))).toEqual([['mac'], ['home'], ['company']])
  // The page counter at the right end of the tag row (0.1.23; the Client's drawing is its own, so checked by its parts): 3 pages.
  expect([counterOf(0, block?.pages?.length ?? 0), counterOf(2, 3), counterOf(0, 1)]).toEqual([' 1 / 3', ' 3 / 3', ''])
  // ›, tapped with a small move, twice: page 3; a click on the Company PC there switches to it.
  await pane.pointer({ type: 'down', x: 46, y: 3, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'up', x: 44, y: 3, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'down', x: 46, y: 3, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'up', x: 45, y: 3, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'down', x: 20, y: 2, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'up', x: 21, y: 2, button: 'left', in: 'map-block' })
  await wait()
  expect(titles()).toEqual(['--title=Company PC manager'])
  // A press after ‹ (page 2): that is the Home PC.
  await pane.pointer({ type: 'down', x: 0, y: 3, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'up', x: 0, y: 3, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'down', x: 30, y: 2, button: 'left', in: 'map-block' })
  await pane.pointer({ type: 'up', x: 30, y: 2, button: 'left', in: 'map-block' })
  await wait()
  expect(titles()).toEqual(['--title=Company PC manager', '--title=Home PC manager'])
  // 0.1.28: the block takes no keys, so a click leaves the keyboard with the prompt: ← ← Enter (which once switched to the Home PC) do nothing.
  for (const key of ['left', 'left', 'return', ' ']) await pane.key({ key, in: 'map-block' }).catch(() => undefined)
  await wait()
  expect(titles()).toEqual(['--title=Company PC manager', '--title=Home PC manager'])
  await pane.unmount()
})

test('0.1.21/0.1.25: leaving the NETWORK view\'s full seat any way (Escape, ctrl+x tab, a dialog: the seat turns dock) shows DISPATCH and its MAP block again, the pane kept; a dock seat it never left full keeps it; its top line is the legend alone (the bar above names the view); the MAP block has no frame', async ($, on) => {
  const w = world($, on, { mac: true, host: 'Weis-MacBook-Pro' })
  w.setRoles(SETUP)
  const closed: string[] = []
  on('ui.close', (_, e, next) => {
    closed.push(e.id)

    return next(e)
  })
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: 'map', ...RUN })
  const wait = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn++) await settled()
  }
  await wait()
  // Opened in a dock seat and never full (a surface with no full seat): NETWORK stays.
  let pane = await $.ui.mount({ ...MAP, props: { ...MAP.props, placement: 'dock' } })
  await wait()
  expect(await texts(pane)).toMatch(/── network ─/)
  await pane.unmount()
  // Full, then the seat turns dock (the person left it): DISPATCH again, under its own title; nothing closes (0.1.25: one pane).
  pane = await $.ui.mount(MAP)
  const all = await texts(pane)
  expect(all).not.toContain('DISPATCH · NETWORK')
  expect(all).toContain(' HEAD ')
  expect(all).toContain('the others')
  await pane.redraw({ ...MAP.props, placement: 'dock' } as never)
  await wait()
  expect(closed).toEqual([])
  expect(lastOpen).toMatchObject({ id: 'dispatch', title: 'DISPATCH' })
  expect(lastOpen?.placement).toBeUndefined()
  await pane.unmount()
  pane = await $.ui.mount(TALL)
  expect(await texts(pane)).toMatch(/── manager ─/)
  await pane.unmount()
  await $.command.run({ command: 'dispatch', args: 'map', ...RUN })
  await wait()
  // Too narrow for the map: no title chip either.
  pane = await $.ui.mount({ ...MAP, props: { ...MAP.props, bodyColumns: 50 } })
  expect(await texts(pane)).not.toContain('DISPATCH · NETWORK')
  await pane.unmount()
  // The MAP block: its ground, no border.
  pane = await $.ui.mount(TALL)
  const box = await pane.find({ type: 'Box', key: 'map-block-box' })
  expect([box?.props.borderStyle, box?.props.backgroundColor]).toEqual([undefined, '#14223d'])
  expect(await texts(pane)).toContain('[⤢ Expand]')
  await pane.unmount()
})

/** Chinese, Japanese and Korean text, and their full-width forms and punctuation. */
const CJK = /[\u2e80-\u2fdf\u3000-\u303f\u3040-\u30ff\u3100-\u312f\u3130-\u318f\u31a0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/u

test('0.1.21: the mod\'s own words are English: no CJK in anything the DISPATCH pane (the MAP block and its Client included), the NETWORK view or their keys\' labels draw, when the data (network.json, tasks, notes) has none', async ($, on) => {
  const w = world($, on, { mac: true, host: 'Weis-MacBook-Pro' })
  w.setRoles(MANAGED)
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await rolesRead($)
  for (let turn = 0; turn < 20; turn++) await settled()
  const wordsOf = async (mount: Parameters<typeof $.ui.mount>[0]): Promise<string[]> => {
    const pane = await $.ui.mount(mount)
    const words = [await texts(pane)]
    for (const one of (await pane.findAll({ type: 'Button' })) as { props?: { label?: unknown } }[]) words.push(String(one.props?.label ?? ''))
    for (const one of (await pane.findAll({ type: 'Client' })) as { props?: { props?: unknown } }[]) words.push(JSON.stringify(one.props?.props ?? {}))
    await pane.unmount()

    return words
  }
  const words = [...(await wordsOf(TALL)), ...(await wordsOf({ ...TALL, props: { ...TALL.props, bodyColumns: 64 } }))]
  await $.command.run({ command: 'dispatch', args: 'map', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  words.push(...(await wordsOf(MAP)), ...(await wordsOf({ ...MAP, props: { ...MAP.props, bodyColumns: 50 } })))
  // SETTINGS (0.1.22), with the PROXY panel open.
  await viewTo($, 's', TALL)
  const settings = await $.ui.mount(TALL)
  await settings.press({ key: 'proxy' })
  for (let turn = 0; turn < 10; turn++) await settled()
  await settings.unmount()
  words.push(...(await wordsOf(TALL)))
  expect(words.join('\n')).toContain('Set once, rarely touched')
  expect(words.join('\n')).toContain(' CLOSE ')
  expect(words.join('\n')).toContain(' ●  off ')
  expect(words.join('\n')).toContain('[⤢ Expand]')
  expect(words.flatMap(one => [...one].filter(char => CJK.test(char)))).toEqual([])
})

test('0.1.22: SETTINGS: a gear in pixel art (10 × 10 pixels, so four figures fit the dock with their gaps; 5 rows of half blocks, one colour) stands in the tab row beside the modules\' figures; pressed, it shows SETTINGS (the rule says settings, the gear lit, the Manager dimmed), the Manager\'s figure shows DISPATCH again; the bar stays DISPATCH ⇄ NETWORK; SETTINGS holds PROXY and FOLDER, not the MAP block, the notes or the tasks; PROXY is turned on only by START there, as before; while it is on, DISPATCH shows one PROXY ON line whose press shows SETTINGS', async ($, on) => {
  expect(GEAR_ICON.rows).toHaveLength(10)
  expect(GEAR_ICON.rows.every(row => row.length === 10)).toBe(true)
  expect(Object.keys(GEAR_ICON.palette)).toEqual(['g'])
  const w = world($, on, { mac: true, host: 'Weis-MacBook-Pro' })
  w.setRoles(MANAGED)
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  const boxesOf = async (): Promise<string[]> => {
    const pane = await $.ui.mount(TALL)
    const boxes = (await pane.findAll({ type: 'Box' })).map(one => one.key ?? '')
    await pane.unmount()

    return boxes
  }
  // Drawn as the tab icons are (a full cell a ground with no glyph): the shape, as pixelLinesOf gives it.
  expect(pixelLinesOf(GEAR_ICON).map(runs => runs.map(run => [...run.text].map(char => (run.background !== undefined && char === ' ' ? '█' : run.isInverse === true ? '▀' : char)).join('')).join(''))).toEqual([' ▄█▄██▄█▄ ', '▀██    ██▀', '███    ███', '▄██    ██▄', ' ▀█▀██▀█▀ '])
  const textsOf = async (): Promise<string[]> => {
    const pane = await $.ui.mount(TALL)
    const found = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
    await pane.unmount()

    return found
  }
  // The first view is DISPATCH: no PROXY, no FOLDER; the gear in the tab row, after the modules' figures; the bar has two halves.
  expect((await boxesOf()).filter(key => ['manager-row', 'folder-box', 'settings-heading', 'proxy-indicator'].includes(key))).toEqual([])
  const tabKeys = await allFigureKeysOf($, TALL)
  expect(tabKeys.at(-1)).toBe('tab-settings')
  expect(tabKeys[0]).toBe('tab-manager')
  let pane = await $.ui.mount(TALL)
  expect((await pane.findAll({ type: 'Client' })).map(one => one.key)).not.toContain('view-switch')
  await pane.unmount()
  expect((await textsOf()).some(one => one.startsWith('── manager ─'))).toBe(true)
  await viewTo($, 's', TALL)
  expect((await textsOf()).some(one => one.startsWith('── settings ─'))).toBe(true)
  pane = await $.ui.mount(TALL)
  expect((await pane.findAll({ type: 'Client' })).map(one => one.key)).not.toContain('view-switch')
  expect((await pane.find({ type: 'Box', key: 'settings-heading' }))?.text).toContain('Set once, rarely touched')
  const boxes = (await pane.findAll({ type: 'Box' })).map(one => one.key ?? '')
  for (const key of ['settings-heading', 'manager-row', 'folder-box']) expect(boxes).toContain(key)
  for (const key of ['map-block-box', 'notes', 'work']) expect(boxes).not.toContain(key)
  // PROXY opens its panel; a switch turns it on; the ON bar and OFF stay in SETTINGS.
  await pane.press({ key: 'proxy' })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  pane = await $.ui.mount(TALL)
  await pane.press({ key: 'proxy-switch-commit' })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  expect(await boxesOf()).toContain('proxy-on')
  // DISPATCH: the PROXY ON line, no OFF there; its press shows SETTINGS.
  await viewTo($, 'd', TALL)
  pane = await $.ui.mount(TALL)
  expect(((await pane.find({ type: 'Box', key: 'proxy-indicator' })) as { text?: string } | undefined)?.text).toMatch(/^ PROXY · commit · SETTINGS › $/)
  expect(await pane.findAll({ type: 'Button', key: 'proxy-off' })).toHaveLength(0)
  await pane.press({ key: 'proxy-indicator-key' })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  expect(await boxesOf()).toContain('settings-heading')
})

test('0.1.24/0.1.25: /dispatch mousetest shows a probe view in the DISPATCH pane (no second pane): each press, held move and release over its region and each press of its three keys is one line in .dispatch/mousetest.log (cells, the pixel fraction where given, the button); English; a figure goes back', async ($, on) => {
  const w = world($, on, { mac: true, host: 'Weis-MacBook-Pro' })
  w.setRoles(SETUP)
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  const wait = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn++) await settled()
  }
  await wait()
  w.opened.length = 0
  expect((await $.command.run({ command: 'dispatch', args: 'mousetest', ...RUN }))?.text).toContain('MOUSE TEST shows in the DISPATCH pane')
  expect(w.opened).toEqual(['dispatch'])
  expect(lastOpen).toMatchObject({ id: 'dispatch', title: 'DISPATCH' })
  let pane = await $.ui.mount(TALL)
  expect(await texts(pane)).toMatch(/── mouse test ─/)
  await pane.pointer({ type: 'down', x: 10, y: 2, button: 'left', in: 'mouse-probe' })
  await pane.pointer({ type: 'move', x: 10, y: 2, button: 'left', in: 'mouse-probe' })
  await pane.pointer({ type: 'move', x: 12, y: 2, in: 'mouse-probe' })
  await pane.pointer({ type: 'up', x: 11, y: 2, button: 'left', in: 'mouse-probe' })
  await pane.press({ key: 'mouse-key-b' })
  await wait()
  expect(await texts(pane)).not.toMatch(/[\u3000-\u9fff]/)
  await pressFigure(pane, 'manager')
  await wait()
  await pane.unmount()
  pane = await $.ui.mount(TALL)
  expect(await pane.findAll({ type: 'Client', key: 'mouse-probe' })).toHaveLength(0)
  expect(await texts(pane)).toMatch(/── manager ─/)
  await pane.unmount()
  const log = (w.files.get('/Mgr/.dispatch/mousetest.log') ?? '').split('\n').filter(line => line !== '')
  expect(log[0]).toMatch(/^mouse test started /)
  expect(log.slice(1).map(line => line.replace(/^\+\d+ms /, ''))).toEqual(['probe down cell 10,2 no pixels left', 'probe move cell 10,2 no pixels left', 'probe up cell 11,2 no pixels left', 'key B pressed (1)'])
})

test('0.1.26: the figures are one Client (no Button for the terminal to invert): under the pointer the Manager and the Secretary raise a hand, the others show at full strength; a click (a small move allowed, or a release whose press was lost) presses the figure; ← → Enter; no status strip under the counters', async ($, on) => {
  // The pure parts: what lies under a cell, what a release clicks, the walk.
  const props = { figures: [{ id: 'manager', from: 0, to: 12 }, { id: 'secretary', from: 15, to: 24 }, { id: 'settings', from: 27, to: 37 }] as never[], width: 37, rows: 5 }
  expect([figureAtOf(props, 3, 2), figureAtOf(props, 13, 2), figureAtOf(props, 20, 4), figureAtOf(props, 20, 5)]).toEqual([0, undefined, 1, undefined])
  expect(figureClickedOf(props, { x: 3, y: 2 }, { x: 5, y: 3 })).toBe(0)
  expect(figureClickedOf(props, { x: 3, y: 2 }, { x: 20, y: 2 })).toBeUndefined()
  expect(figureClickedOf(props, undefined, { x: 30, y: 1 })).toBe(2)
  // The raised frames: as tall and as wide as the figures; the hand where the figure has none.
  expect([MANAGER_RAISED.rows.length, SECRETARY_RAISED.rows.length]).toEqual([MANAGER_ICON.rows.length, SECRETARY_ICON.rows.length])
  expect(MANAGER_RAISED.rows.every(row => row.length === 12) && SECRETARY_RAISED.rows.every(row => row.length === 9)).toBe(true)
  expect([MANAGER_RAISED.rows[0]?.slice(10), SECRETARY_RAISED.rows[0]?.slice(8)]).toEqual(['ss', 's'])
  // In the pane.
  const w = world($, on, { mac: true, host: 'Weis-MacBook-Pro' })
  w.setRoles(SETUP)
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  let pane = await $.ui.mount(TALL)
  expect(await pane.findAll({ type: 'Button', key: 'tab-manager' })).toHaveLength(0)
  // 0.1.38: three on the first page, the gear on the second (› to it).
  const firstPage = (await figuresOf(pane)).filter(one => one.id !== '‹' && one.id !== '›')
  await pane.unmount()
  await showFigure($, 'settings', TALL)
  pane = await $.ui.mount(TALL)
  const figures = [...firstPage, ...(await figuresOf(pane)).filter(one => one.id === 'settings')]
  expect(figures.map(one => one.id)).toEqual(['manager', 'secretary', 'filedrop', 'settings'])
  const shapeOfRows = (rows: { text: string }[][]): string => rows.map(runs => runs.map(run => run.text).join('')).join('\n')
  // Under the pointer: the Manager's and the Secretary's other frame, the hand up; the gear the same shape, undimmed.
  expect(shapeOfRows(figures[0]?.up ?? [])).toBe(shapeOfRows(pixelLinesOf(MANAGER_RAISED)))
  expect(shapeOfRows(figures[1]?.up ?? [])).toContain(shapeOfRows(pixelLinesOf(SECRETARY_RAISED)).split('\n')[0] ?? '?')
  expect(shapeOfRows(figures[3]?.up ?? [])).toBe(shapeOfRows(figures[3]?.rest ?? []))
  // FILES: a sheet rises out of the drawer.
  expect(shapeOfRows(figures[2]?.up ?? [])).toBe(shapeOfRows(pixelLinesOf(FILES_RAISED)))
  expect(figures[1]?.rest.flat().some(run => run.colour === '#2f9e6f')).toBe(false)
  expect(figures[1]?.up.flat().some(run => run.colour === '#2f9e6f' || run.background === '#2f9e6f')).toBe(true)
  expect(await pane.findAll({ type: 'Box', key: 'strip' })).toHaveLength(0)
  // A release whose press was lost still presses the figure under it: the gear shows SETTINGS.
  const gear = figures[3] as { from: number }
  await pane.pointer({ type: 'up', x: gear.from + 2, y: 1, button: 'left', in: 'figure-row' })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  pane = await $.ui.mount(TALL)
  expect(await pane.find({ type: 'Box', key: 'settings-heading' })).toBeDefined()
  // A drag from the gear to the row's left end: nothing.
  await pane.pointer({ type: 'down', x: gear.from + 2, y: 1, button: 'left', in: 'figure-row' })
  await pane.pointer({ type: 'up', x: 2, y: 1, button: 'left', in: 'figure-row' })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  pane = await $.ui.mount(TALL)
  expect(await pane.find({ type: 'Box', key: 'settings-heading' })).toBeDefined()
  await pane.unmount()
})

test('0.1.27: coming back from NETWORK gives the dock the width it had: every open of the DISPATCH pane (Expand, a figure, Escape, the mouse test) asks for the dock width last drawn, never the default share', async ($, on) => {
  const w = world($, on, { mac: true, host: 'Weis-MacBook-Pro' })
  w.setRoles(SETUP)
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  const wait = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn++) await settled()
  }
  await wait()
  // The dock as the person left it: 61 columns.
  const DOCK = { ...TALL, props: { ...TALL.props, bodyColumns: 61 } }
  let pane = await $.ui.mount(DOCK)
  await pane.press({ key: 'map-block-big' })
  await wait()
  await pane.unmount()
  // Expand: full, and the dock width asked for all the same (an open without it would reset the dock to the share).
  expect(lastOpen).toMatchObject({ id: 'dispatch', placement: 'full', columns: 61 })
  // A figure: back to the dock at 61.
  pane = await $.ui.mount(MAP)
  await pressFigure(pane, 'manager')
  await wait()
  await pane.unmount()
  expect(lastOpen).toMatchObject({ id: 'dispatch', title: 'DISPATCH', columns: 61 })
  expect(lastOpen?.placement).toBeUndefined()
  // Escape (the seat turns dock), first drawn wider while the seat settles: the open still asks for 61, and that drawing is not taken as the width.
  await $.command.run({ command: 'dispatch', args: 'map', ...RUN })
  await wait()
  expect(lastOpen).toMatchObject({ placement: 'full', columns: 61 })
  pane = await $.ui.mount(MAP)
  await pane.redraw({ ...MAP.props, placement: 'dock', bodyColumns: 104 } as never)
  await wait()
  await pane.unmount()
  expect(lastOpen).toMatchObject({ id: 'dispatch', title: 'DISPATCH', columns: 61 })
  await $.command.run({ command: 'dispatch', args: 'mousetest', ...RUN })
  await wait()
  expect(lastOpen).toMatchObject({ id: 'dispatch', columns: 61 })
})

test('0.1.28: the figure row takes no keys, so a figure clicked from the full window leaves the keyboard with the prompt: → and Enter sent to it press nothing, while a click on the Secretary still brings the pane back to the dock on her tab', async ($, on) => {
  const w = world($, on, { mac: true, host: 'Weis-MacBook-Pro' })
  w.setRoles(SETUP)
  await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  const wait = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn++) await settled()
  }
  await wait()
  await $.command.run({ command: 'dispatch', args: 'map', ...RUN })
  await wait()
  let pane = await $.ui.mount(MAP)
  // Keys sent to the row: a row that listened would light the Manager on → and press him on Enter (back to the dock).
  const before = lastOpen
  for (const key of ['right', 'return', ' ']) await pane.key({ key, in: 'figure-row' }).catch(() => undefined)
  await wait()
  expect(lastOpen).toBe(before)
  // A click on the Secretary: back to the dock, her tab chosen.
  await pressFigure(pane, 'secretary')
  await wait()
  await pane.unmount()
  expect(lastOpen).toMatchObject({ id: 'dispatch', title: 'DISPATCH' })
  expect(lastOpen?.placement).toBeUndefined()
  pane = await $.ui.mount(TALL)
  expect((await figuresOf(pane)).find(one => one.id === 'secretary')).toBeDefined()
  await pane.unmount()
})

// ---- 0.1.54: a manager the service retired is woken again, the same conversation, never a copy ----------------------
// The shapes as read on the company PC (2026-12-24, Claude Code 2.1.347, masked): daemon.log "bg retire 094ee936:
// idle-prompt, idle 61m", then "bg settled 094ee936 (done)"; roster.json with one worker, 945f5d1f (another session);
// `claude agents --json` listing 094ee936 with state "blocked" and neither pid nor status, and 945f5d1f with both.

const MANAGER_ENTRY = { id: '094ee936', sessionId: '094ee936-1111-4222-8333-944455556666', names: ['094ee936', 'company-manager', '094ee936-1111-4222-8333-944455556666'], cwd: 'C:\\Mgr', size: 2_400_000, createdAt: '2026-12-20T09:00:00Z' }
const COPY_ENTRY = { id: '5c5c5c5c', sessionId: '5c5c5c5c-aaaa-4bbb-8ccc-ddddeeeeffff', names: ['5c5c5c5c', 'company-manager', '5c5c5c5c-aaaa-4bbb-8ccc-ddddeeeeffff'], cwd: 'C:\\Mgr', size: 9_000, createdAt: '2026-12-23T10:00:00Z' }
const RETIRED = { id: '094ee936', name: 'company-manager', state: 'blocked', sessionId: MANAGER_ENTRY.sessionId }
const RUNNING = { id: '094ee936', name: 'company-manager', state: 'idle', status: 'idle', pid: 4242, sessionId: MANAGER_ENTRY.sessionId }

test('0.1.54 (pure, the shapes from the PC): listed without a pid (retired by the service) is not running: the wake resumes the same conversation; listed with a live pid is left alone', () => {
  const seen = { service: 1, roster: ['945f5d1f', '945f5d1f-0000-4000-8000-000000000000', 'secretary'], entries: [MANAGER_ENTRY], listed: [RETIRED], alive: new Set([7777]) }
  expect(wakeStepOf('company-manager', seen)).toEqual({ kind: 'resume', sessionId: MANAGER_ENTRY.sessionId, cwd: 'C:\\Mgr', retired: ['094ee936'] })
  // Listed with a pid whose process is alive: it runs; a resume would start a copy.
  expect(wakeStepOf('company-manager', { ...seen, listed: [RUNNING], alive: new Set([4242]) })).toEqual({ kind: 'left', why: 'claude agents names it running (094ee936) but the service roster does not' })
  // A pid that is no process any more: not running.
  expect(wakeStepOf('company-manager', { ...seen, listed: [RUNNING], alive: new Set() }).kind).toBe('resume')
})

test('0.1.54 (pure): the roster and the list disagreeing, both ways; several entries of the name; no service, session 0', () => {
  const base = { service: 1, roster: [] as string[], entries: [MANAGER_ENTRY], listed: [] as { id?: string; pid?: number }[], alive: new Set<number>() }
  // The roster runs it, the list does not (or lists it retired): left, never a second one.
  expect(wakeStepOf('company-manager', { ...base, roster: ['094ee936'], listed: [RETIRED] })).toEqual({ kind: 'left', why: 'the service already runs it' })
  // The list runs it (a live pid), the roster does not: left.
  expect(wakeStepOf('company-manager', { ...base, listed: [RUNNING], alive: new Set([4242]) }).kind).toBe('left')
  // Neither: resumed.
  expect(wakeStepOf('company-manager', base).kind).toBe('resume')
  // Several entries of the name, all retired: the manager's own conversation (the largest), never the newer copy.
  const several = wakeStepOf('company-manager', { ...base, entries: [COPY_ENTRY, MANAGER_ENTRY], listed: [RETIRED, { id: '5c5c5c5c' }] })
  expect(several).toEqual({ kind: 'resume', sessionId: MANAGER_ENTRY.sessionId, cwd: 'C:\\Mgr', retired: ['094ee936', '5c5c5c5c'] })
  // Several, one of them running (a live pid): left, so no copy of the running one.
  expect(wakeStepOf('company-manager', { ...base, entries: [COPY_ENTRY, MANAGER_ENTRY], listed: [RETIRED, { id: '5c5c5c5c', pid: 9 }], alive: new Set([9]) }).kind).toBe('left')
  // The service in session 0: left; none runs: only the list decides.
  expect(wakeStepOf('company-manager', { ...base, service: 0 })).toEqual({ kind: 'left', why: 'the background service runs in session 0' })
  expect(wakeStepOf('company-manager', { ...base, service: undefined, roster: ['094ee936'] }).kind).toBe('resume')
  expect(wakeStepOf('company-manager', { ...base, entries: [] })).toEqual({ kind: 'left', why: 'no background session named company-manager' })
})

test('0.1.54: the wake script takes the same steps in the same order as wakeStepOf; one resume, after every check; the at-logon task and the one-off task carry the new script', () => {
  const wake = wakeScriptOf('company-manager')
  const at = (text: string): number => {
    const found = wake.indexOf(text)
    expect(found).toBeGreaterThan(-1)

    return found
  }
  const order = [
    "if ($d -and $d.s -eq 0) { WakeLog 'left: the background service runs in session 0'; exit }",
    "if ($m.Count -eq 0) { WakeLog 'left: no background session named company-manager'; exit }",
    "if (@(DispatchRunning $d $m).Count -gt 0) { WakeLog 'left: the service already runs it'; exit }",
    '$live = @(DispatchAlive $all)',
    'if ($live.Count -gt 0) {',
    '$e = DispatchPick $m',
    'claude --bg --resume $e.sessionId',
  ].map(at)
  expect([...order].sort((a, b) => a - b)).toEqual(order)
  // No other test of the list as running is left: every claude agents read goes through DispatchAlive.
  expect(wake.match(/claude agents --json/g)).toHaveLength(1)
  expect(wake).not.toContain('$live = @(try {')
  expect(installScriptOf('company-manager')).toContain(encodedOf(wake))
  expect(prepareScriptOf('company-manager')).toContain(encodedOf(wake))
})

test('0.1.54 (pure): on the mod\'s own side a listed session counts as running only with a pid, everywhere: an executor the service retired is "stopped" and is woken (send_executor), the secretary likewise', () => {
  const retired = { id: '0a0a0a0a', name: 'dispatch-devlog-2', state: 'blocked', sessionId: '0a0a0a0a-1111-4222-8333-944455556666' }
  const running = { ...retired, id: '0b0b0b0b', pid: 31, status: 'idle', state: 'idle' }
  expect(liveOf([retired], 'devlog-2')).toBeUndefined()
  expect(sessionStateOf(liveOf([retired], 'devlog-2'))).toBe('stopped')
  expect(liveOf([retired, running], 'devlog-2')?.id).toBe('0b0b0b0b')
  expect(secretaryAmong([{ ...retired, name: 'dispatch-secretary' }], '/Mgr', retired.sessionId)).toBeUndefined()
})

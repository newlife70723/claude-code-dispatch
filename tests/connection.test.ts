// The connection to the other machines (0.1.40): Tailscale's word before ssh, tries again, and the causes in words.

import { expect } from 'claude-code/testing'
import { test, TONIGHT, TONIGHT_AT as NOW } from './helpers'
import { localCauseOf, offlineCauseOf, peerStateOf, peerWordsOf, whenTextOf } from '../hooks/core/tailscale'
import { connectionLineOf, isOnTheWay, isTailscaleAddress, isTransient, sshCauseOf } from '../hooks/core/connection'
import { quserUsersOf, taskResultOf, wakeCauseOf, wakeFactsOf } from '../hooks/core/desktop'
import { base64Of } from '../hooks/core/roles'

test('Tailscale (pure): tonight\'s status read: the Company PC offline, last seen 00:30 through the hkg relay, so its step fails at once saying so (never a guess about the logon); the home PC online and direct; a peer found by its host name where the address is not its own; Tailscale stopped or logged out here said as such; a zero LastSeen is "never"', () => {
  const company = peerStateOf(TONIGHT, '100.121.7.107', 'EricChunag')
  expect(company).toEqual({ online: false, lastSeen: '2026-12-24T00:30:00+08:00', how: 'relay', relay: 'hkg', host: 'ericchunag' })
  const seen = whenTextOf('2026-12-24T00:30:00+08:00', NOW)
  expect(offlineCauseOf('Company PC', company, NOW)).toBe(`Company PC is offline on Tailscale (last seen ${seen}): its network may be down, or it is off or asleep`)
  expect(offlineCauseOf('Company PC', company, NOW)).not.toMatch(/logged on/)
  const home = peerStateOf(TONIGHT, '100.109.9.36', 'desktop-dfkjb6o')
  expect(home).toEqual({ online: true, how: 'direct', relay: 'tok', host: 'desktop-dfkjb6o' })
  expect(offlineCauseOf('Home PC', home, NOW)).toBeUndefined()
  expect(peerWordsOf(home, NOW)).toBe('online · direct')
  expect(peerWordsOf(peerStateOf(TONIGHT, '100.99.1.1'), NOW)).toBe('online · relay tok')
  expect(peerWordsOf(company, NOW)).toBe(`offline · seen ${seen}`)
  // By host name (a LAN address in network.json); nothing known: nothing said.
  expect(peerStateOf(TONIGHT, '192.168.1.50', 'EricChunag.corp.local')?.host).toBe('ericchunag')
  expect(peerStateOf(TONIGHT, '10.0.0.9', 'nobody')).toBeUndefined()
  expect(peerStateOf('not json', '100.121.7.107')).toBeUndefined()
  expect(offlineCauseOf('X', undefined, NOW)).toBeUndefined()
  expect(offlineCauseOf('X', { online: false, how: 'idle', host: 'x' }, NOW)).toBe('X is offline on Tailscale (never seen): its network may be down, or it is off or asleep')
  // Tailscale on this machine.
  expect([localCauseOf('Running'), localCauseOf(undefined), localCauseOf('Stopped'), localCauseOf('NeedsLogin')]).toEqual([undefined, undefined, 'Tailscale on this machine is stopped', 'Tailscale on this machine needs a login'])
  expect([isTailscaleAddress('100.121.7.107'), isTailscaleAddress('100.63.0.1'), isTailscaleAddress('192.168.1.5')]).toEqual([true, false, false])
  // Another day: the date too.
  expect(whenTextOf('2026-12-20T09:05:00+08:00', NOW)).toMatch(/^Dec 20 \d\d:05$/)
})

test('ssh failures (pure): on the way (a time-out, a reset, no route) tried again, a refused key, host key or connection not; each said by its cause: tonight\'s time-out after three tries, with what Tailscale showed; Windows\' own: no sftp subsystem (scp -O), a command line too long; a run that did not finish in time', () => {
  const who = { id: 'company', name: 'Company PC', address: '100.121.7.107', knownHosts: '~/.ssh/known_hosts_company-pc' }
  const timedOut = { exitCode: 255, stdout: '', stderr: 'ssh: connect to host 100.121.7.107 port 22: Operation timed out\r\n' }
  expect([isOnTheWay(timedOut), isTransient(timedOut)]).toEqual([true, true])
  expect(sshCauseOf(who, timedOut, 3, undefined)).toBe('Company PC did not answer on port 22 (3 tries): it may be off, asleep or off the network')
  expect(sshCauseOf(who, timedOut, 3, { online: true, how: 'relay', relay: 'hkg', host: 'ericchunag' })).toBe('Company PC did not answer on port 22 (3 tries); Tailscale shows it online (relay hkg): its ssh server or firewall may not answer')
  // scp's own exit on the way (1, not 255) is on the way too.
  expect(isTransient({ exitCode: 1, stdout: '', stderr: 'ssh: connect to host 100.121.7.107 port 22: Connection timed out\r\nlost connection\r\n' })).toBe(true)
  const refused = { exitCode: 255, stdout: '', stderr: 'ssh: connect to host 100.121.7.107 port 22: Connection refused' }
  expect([isOnTheWay(refused), isTransient(refused)]).toEqual([true, false])
  expect(sshCauseOf(who, refused, 1, undefined)).toBe('Company PC refused the connection on port 22: its ssh server may be stopped')
  const key = { exitCode: 255, stdout: '', stderr: 'Eric@100.121.7.107: Permission denied (publickey,keyboard-interactive).' }
  expect([isTransient(key), sshCauseOf(who, key, 1, undefined)]).toEqual([false, 'Company PC refused the key (Permission denied): the key in network.json is not in its authorized_keys'])
  expect(sshCauseOf(who, { exitCode: 255, stdout: '', stderr: 'Host key verification failed.' }, 1, undefined)).toBe("Company PC's host key does not match ~/.ssh/known_hosts_company-pc: ssh refused to connect")
  expect(sshCauseOf(who, { exitCode: 255, stdout: '', stderr: 'ssh: connect to host 100.121.7.107 port 22: No route to host' }, 3, undefined)).toBe("no route to Company PC (3 tries): this machine's network or Tailscale may be down")
  expect(sshCauseOf(who, { exitCode: 1, stdout: '', stderr: 'subsystem request failed on channel 0\r\nConnection closed' }, 1, undefined)).toBe('Company PC has no sftp subsystem: copies there need scp -O')
  expect(sshCauseOf(who, { exitCode: 1, stdout: '', stderr: 'The command line is too long.' }, 1, undefined)).toBe("the command was too long for Company PC's cmd.exe (8191 characters)")
  expect(sshCauseOf(who, { exitCode: 255, stdout: '', stderr: 'dispatch: $.process.run(ssh) aborted: still running after 75000ms' }, 1, undefined)).toBe('Company PC did not finish in time (dispatch: $.process.run(ssh) aborted: still running after 75000ms)')
  // A command that ran and failed there is not on the way: said as itself.
  const ran = { exitCode: 1, stdout: '', stderr: 'Get-Item : Cannot find path' }
  expect([isOnTheWay(ran), sshCauseOf(who, ran, 1, undefined)]).toEqual([false, 'Get-Item : Cannot find path'])
})

/** The facts line a wake check sends (as WHY_PS writes it: JSON, UTF-8, base64). */
const whyLine = (facts: Record<string, unknown>): string => `SWITCH-WHY ${base64Of(new TextEncoder().encode(JSON.stringify(facts)))}`

const QUSER_ACTIVE = [' USERNAME              SESSIONNAME        ID  STATE   IDLE TIME  LOGON TIME', '>eric                  console             1  Active      none   12/23/2026 9:01 AM'].join('\r\n')
const QUSER_DISC = [' USERNAME              SESSIONNAME        ID  STATE   IDLE TIME  LOGON TIME', ' eric                                      2  Disc         3:12  12/22/2026 8:40 AM'].join('\r\n')

test('a wake that did not bring the manager up (pure): its cause from the PC\'s facts: "nobody is logged on" only where quser, the console user and the desktop sessions all show nobody; else who is logged on and where, what the task did (its result code in words), its last step, the entries and the service; Windows Home (no quser) by the console user and explorer', () => {
  expect(quserUsersOf(QUSER_ACTIVE)).toEqual([{ user: 'eric', session: 'console', state: 'Active' }])
  expect(quserUsersOf(QUSER_DISC)).toEqual([{ user: 'eric', session: '', state: 'Disc' }])
  // Eric on the console (the case of 2026-12-23): the task ran, the wake left because claude agents named it running while the roster did not.
  const eric = wakeFactsOf(whyLine({ task: 0, wake: '23:14:05 left: claude agents names it running (094ee936) but the service roster does not', user: 'ERICCHUNAG\\eric', desktops: [1], quser: QUSER_ACTIVE, entries: 1, newest: '094ee936', names: 1, service: 1 }))
  expect(eric).toBeDefined()
  const said = wakeCauseOf('company-manager', eric as NonNullable<typeof eric>)
  expect(said).toBe('company-manager did not wake although ERICCHUNAG\\eric is logged on (desktop session 1): the wake task ran and ended; its last step: left: claude agents names it running (094ee936) but the service roster does not; 1 entry named company-manager (newest 094ee936), 1 name in the background service (session 1)')
  expect(said).not.toMatch(/nobody|is the person logged on/)
  // Nobody at the PC: no console user, no explorer in a desktop session, quser shows only a disconnected session.
  for (const quser of ['', QUSER_DISC]) {
    const none = wakeFactsOf(whyLine({ task: 2147946720, wake: '', user: '', desktops: [], quser, entries: 1, newest: '094ee936', names: 0, service: null }))
    expect(wakeCauseOf('company-manager', none as NonNullable<typeof none>)).toMatch(/^company-manager did not wake: nobody is logged on at the PC \(no console user, no desktop session/)
  }
  // Windows Home (no quser): the console user and explorer say who is there; one desktop session given as a single number.
  const home = wakeFactsOf(whyLine({ task: 267011, wake: '', user: 'DESKTOP-DFKJB6O\\wei', desktops: 1, quser: '', entries: 2, newest: 'a76aa248', names: 0, service: null }))
  expect(wakeCauseOf('home-manager', home as NonNullable<typeof home>)).toBe('home-manager did not wake although DESKTOP-DFKJB6O\\wei is logged on (desktop session 1): the wake task never ran; it wrote no step; 2 entries named home-manager (newest a76aa248), 0 names in the background service (none runs)')
  // The task's codes.
  expect([taskResultOf(0), taskResultOf(267009), taskResultOf(267011), taskResultOf(2147946720), taskResultOf(-2147020576), taskResultOf(5), taskResultOf(null)]).toEqual([
    'the wake task ran and ended',
    'the wake task was still running',
    'the wake task never ran',
    'Windows refused to run the wake task (0x800710E0: its user has no interactive desktop session)',
    'Windows refused to run the wake task (0x800710E0: its user has no interactive desktop session)',
    'the wake task ended with 0x5',
    'the wake task could not be read',
  ])
  expect(wakeFactsOf('SWITCH-WHY not-base64-json')).toBeUndefined()
  expect(wakeFactsOf('SWITCH-OK 1a2b3c4d')).toBeUndefined()
})

test('the Connection line (pure): a machine\'s name, what Tailscale says (online direct or through a relay, or offline and when last seen) and when ssh last got there; offline or with a cause it stands out', () => {
  const seen = whenTextOf('2026-12-24T00:30:00+08:00', NOW)
  const company = peerStateOf(TONIGHT, '100.121.7.107', 'EricChunag')
  expect(connectionLineOf('Company PC', { ...(company === undefined ? {} : { peer: company }), checkedAt: NOW }, NOW)).toEqual({ text: `Company PC: offline · seen ${seen} · no ok yet`, isBad: true })
  const home = peerStateOf(TONIGHT, '100.109.9.36')
  const ok = Date.parse('2026-12-24T00:36:58+08:00')
  expect(connectionLineOf('Home PC', { ...(home === undefined ? {} : { peer: home }), checkedAt: NOW, lastOk: ok }, NOW)).toEqual({ text: `Home PC: online · direct · ok ${whenTextOf(new Date(ok).toISOString(), NOW)}`, isBad: false })
  expect(connectionLineOf('Lab PC', undefined, NOW)).toEqual({ text: 'Lab PC: not looked at yet · no ok yet', isBad: false })
  // No Tailscale here (or not read yet) but ssh got there: said so, not "not looked at".
  expect(connectionLineOf('Lab PC', { lastOk: ok }, NOW).text).toMatch(/^Lab PC: Tailscale not read · ok \d\d:\d\d$/)
  expect(connectionLineOf('Lab PC', { checkedAt: NOW, cause: 'Lab PC refused the key (Permission denied): …' }, NOW)).toEqual({ text: 'Lab PC: not on Tailscale · no ok yet', isBad: true })
})

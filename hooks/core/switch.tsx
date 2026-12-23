// ---- the map as a switcher: a terminal window on another machine's manager -----------------
//
// README, Network map (Switch). A machine with a manager session name ("manager" in
// network.json) and an ssh entry, other than this one, gets ⇄ SWITCH under its name.
// The person's press opens a new terminal window here (Ghostty where installed, else
// Terminal, on a Mac; Windows Terminal, else a console window, on Windows) that runs
// ssh -t -C to that machine and `claude attach` there: the person is put in front of that
// manager and presses its keys there. Nothing is pressed or sent for them.
// A Windows machine first gets a check over SSH (hooks/core/desktop.tsx): its manager must
// run as a background session in the desktop session; where it does not run, it is woken
// there by a scheduled task, never over SSH. The window then attaches to that session by
// its id (the name may also be on a foreground session), only while the service still runs
// in the desktop session. Old entries of that name are offered for REMOVE.
import type { EngineInterface, UiPressArgument } from 'claude-code'
import type { Machine, SshWay } from './network'
import { hostKeyOf } from './network'
import { hostNow, networkNow } from './roles'
import { here } from './constants'
import { sshRun, whoOf } from './connection'
import { isWindowsPath } from './util'
import { attachScriptOf, encodedOf, isEntryId, prepareScriptOf, removeScriptOf, scriptCommandsOf, switchLogOf, wakeCauseOf, wakeFactsOf } from './desktop'

/** The press key of a machine's ⇄ SWITCH in the map. */
export const switchKeyOf = (id: string): string => `map-switch-${id}`

/** A manager session's name as network.json may give it: letters, digits, . _ - (no space, quote or leading -). */
export const isManagerName = (name: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name)

/** Nothing that ssh would read as an option or a second host, nor a shell would split. */
const isPlain = (text: string): boolean => text !== '' && !text.startsWith('-') && !/[\s"'`;|&<>$%^()]/.test(text)

const isPlainWay = (way: SshWay): boolean => isPlain(way.address) && isPlain(way.user) && (way.key === '' || isPlain(way.key)) && (way.knownHosts === '' || isPlain(way.knownHosts))

/** ssh's fixed options: its key alone, known hosts only, a time limit. */
export const sshOptionsOf = (way: SshWay): string[] => [
  ...(way.key === '' ? [] : ['-i', way.key, '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none']),
  '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes',
  ...(way.knownHosts === '' ? [] : ['-o', `UserKnownHostsFile=${way.knownHosts}`]),
]

/**
 * The ssh call that attaches to a machine's manager (a Mac: its name; Windows: the session id
 * the check gave): -t (a terminal there), -C (the screen's redraws are many; compressed they
 * cross a slow link sooner), the same fixed options as SYNC but no BatchMode, so a key's
 * passphrase or a password can be asked in the window. On Windows the attach runs only
 * while the background service runs in the desktop session (else it would start it in
 * session 0). Undefined where the entry is not plain.
 */
export function attachArgvOf(way: SshWay, target: string): string[] | undefined {
  if (!isManagerName(target) || !isPlainWay(way)) return undefined

  return [
    'ssh',
    '-t',
    '-C',
    ...sshOptionsOf(way),
    `${way.user}@${way.address}`,
    // A Mac's ssh command runs in a shell that has not read the login files: a login zsh finds claude.
    way.os === 'mac' ? `/bin/zsh -lc 'claude attach ${target}'` : `powershell -NoProfile -EncodedCommand ${encodedOf(attachScriptOf(target))}`,
  ]
}

/**
 * The ssh calls that carry a script to a Windows PC and run it (0.1.34: on the command line in pieces, never on
 * standard input, see scriptCommandsOf): BatchMode, no terminal, the fixed options. Undefined where the entry is not plain.
 */
export function scriptArgvsOf(way: SshWay, name: string, script: string): string[][] | undefined {
  if (!isPlainWay(way) || way.os !== 'windows' || !isManagerName(name)) return undefined

  return scriptCommandsOf(name, script).map(command => ['ssh', ...sshOptionsOf(way), '-o', 'BatchMode=yes', `${way.user}@${way.address}`, command])
}

/** How long a call that only writes a piece may take. */
export const PIECE_MS = 20_000

/** Runs the calls in turn; the first that fails, or the last (which runs the script), is the answer. */
async function runPieces($: EngineInterface, machine: Machine, argvs: string[][], timeoutMs: number): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  let ran = { exitCode: -1, stdout: '', stderr: 'nothing to run' }
  for (const [index, argv] of argvs.entries()) {
    const isLast = index === argvs.length - 1
    // Through Tailscale's word and tries again on the way (0.1.40, hooks/core/connection.tsx).
    ran = await sshRun($, whoOf(machine), () => $.process.run(argv, { timeoutMs: isLast ? timeoutMs : PIECE_MS }))
    if (ran.exitCode !== 0) return ran
  }

  return ran
}

/** One word for a POSIX shell: single-quoted where it holds anything but plain characters. */
const shellWordOf = (word: string): string => (/^[A-Za-z0-9@%+=:,./_~-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`)

/**
 * The ways to open the window, tried in order until one starts: on a Mac, Ghostty (a new
 * window, the command its -e words; `open` fails where it is not installed), else Terminal
 * (the command given as osascript's argument, never written into the script); on Windows,
 * Windows Terminal in a new window, else a console window by `start`.
 */
export function windowArgvsOf(attach: string[], title: string, isWindows: boolean): string[][] {
  if (!isWindows) {
    return [
      ['open', '-na', 'Ghostty', '--args', `--title=${title}`, '-e', ...attach],
      ['osascript', '-e', 'on run argv', '-e', 'tell application "Terminal"', '-e', 'activate', '-e', 'do script (item 1 of argv)', '-e', 'end tell', '-e', 'end run', attach.map(shellWordOf).join(' ')],
    ]
  }

  return [
    ['wt.exe', '-w', 'new', '--title', title, ...attach],
    ['cmd.exe', '/d', '/c', 'start', title, ...attach],
  ]
}

/** Whether this machine is the one named (by host name); unknown host: not. */
export const isThisMachine = (machine: Machine): boolean => hostNow() !== '' && hostKeyOf(machine.host) === hostNow()

/** The machines ⇄ SWITCH is offered for: a plain manager name and ssh entry, not this machine, this machine's own host name known. */
export function switchableNow(): Set<string> {
  if (hostNow() === '') return new Set()

  return new Set(networkNow().machines.filter(one => one.manager !== undefined && one.ssh !== undefined && !isThisMachine(one) && attachArgvOf(one.ssh, one.manager) !== undefined).map(one => one.id))
}

const switches = { said: [] as string[], old: undefined as { id: string; ids: string[] } | undefined, busy: new Set<string>() }

/** The ssh check's limit (0.1.33): the PC's check stops waiting CHECK_BUDGET_S after it starts, so it ends well within it. */
export const SWITCH_CHECK_MS = 75_000

/** What the last ⇄ SWITCH did, a line. */
export const switchedNow = (): string[] => switches.said

/** The old entries of the manager the last ⇄ SWITCH found (Windows): REMOVE takes them away. */
export const oldEntriesNow = (): { id: string; ids: string[] } | undefined => switches.old

/** The press key of REMOVE (the old entries of a machine's manager). */
export const removeKeyOf = (id: string): string => `map-remove-${id}`

/** A failed run's first line. */
const reasonOf = (ran: { exitCode: number; stdout: string; stderr: string }): string => (ran.stderr.trim().split(/\r?\n/)[0] ?? '') || `exit ${ran.exitCode}`

/** What the Windows check said: the session to attach to and the old entries, or why not. */
export function preparedOf(stdout: string, manager = 'the manager'): { id: string; old: string[] } | { why: string } | undefined {
  const line = stdout.split(/\r?\n/).map(one => one.trim()).filter(one => one.startsWith('SWITCH-')).at(-1)
  if (line === undefined) return undefined
  // A wake that did not bring the manager up (0.1.40): its cause from the PC's facts.
  if (line.startsWith('SWITCH-WHY ')) {
    const facts = wakeFactsOf(line)

    return { why: facts === undefined ? `${manager} did not wake in the desktop session (its facts did not read)` : wakeCauseOf(manager, facts) }
  }
  if (line.startsWith('SWITCH-NO ')) return { why: line.slice('SWITCH-NO '.length) }
  const [, id = '', old = ''] = line.split(' ')
  if (!line.startsWith('SWITCH-OK ') || !isEntryId(id)) return undefined

  return { id, old: old.split(',').filter(isEntryId) }
}

/** ⇄ SWITCH, the person's press in the map: opens the window on that machine's manager. Anything but that key's own press does nothing. */
export async function switchTo($: EngineInterface, press: UiPressArgument | undefined, id: string): Promise<boolean> {
  if (press?.element !== switchKeyOf(id)) return false

  return openSwitch($, id)
}

/**
 * Opens the window on a machine's manager, as ⇄ SWITCH does: only for a machine it is offered
 * for (switchableNow). Reached from the person's own press only: ⇄ SWITCH's key (switchTo), or
 * a click or key on that machine in the MAP block (hooks/manager/mapblock.tsx).
 */
export async function openSwitch($: EngineInterface, id: string): Promise<boolean> {
  if (!switchableNow().has(id)) return false
  const machine = networkNow().machines.find(one => one.id === id)
  if (machine?.ssh === undefined || machine.manager === undefined) return false
  // One at a time a machine (0.1.33): a click while its check runs does nothing more (on 2026-12-23 clicks during a long
  // check each woke the manager again).
  if (switches.busy.has(id)) {
    switches.said = [`${machine.name}: still checking its manager…`]

    return true
  }
  switches.busy.add(id)
  try {
    return await checkAndAttach($, id, machine)
  } finally {
    switches.busy.delete(id)
  }
}

async function checkAndAttach($: EngineInterface, id: string, machine: Machine): Promise<boolean> {
  if (machine.ssh === undefined || machine.manager === undefined) return false
  switches.old = undefined
  // Windows: the manager in the desktop session first (woken there by a task where it does not run); the window attaches to that session.
  let target = machine.manager
  if (machine.ssh.os === 'windows') {
    const argvs = scriptArgvsOf(machine.ssh, `switch-${machine.manager}`, prepareScriptOf(machine.manager))
    if (argvs === undefined) return false
    switches.said = [`${machine.name}: checking its manager…`]
    const ran = await runPieces($, machine, argvs, SWITCH_CHECK_MS)
    const prepared = preparedOf(ran.stdout, machine.manager)
    if (prepared === undefined || 'why' in prepared) {
      // Its steps are in a log on the PC (0.1.34): where the check gave no answer, the Mac says where.
      const where = prepared === undefined ? `; its steps: ${switchLogOf(machine.manager)} on the PC` : ''
      switches.said = [`${machine.name}: no window opened (${prepared === undefined ? reasonOf(ran) : prepared.why}${where})`]

      return true
    }
    target = prepared.id
    if (prepared.old.length > 0) switches.old = { id, ids: prepared.old }
  }
  const attach = attachArgvOf(machine.ssh, target)
  if (attach === undefined) return false
  const title = `${machine.name} manager`
  let last = ''
  for (const argv of windowArgvsOf(attach, title, here.folder !== undefined && isWindowsPath(here.folder))) {
    const ran = await $.process.run(argv, { timeoutMs: 15_000 }).catch((error: unknown) => ({ exitCode: -1, stdout: '', stderr: error instanceof Error ? error.message : String(error) }))
    if (ran.exitCode === 0) {
      switches.said = [`${machine.name}: a window opened on its manager (${machine.ssh.user}@${machine.ssh.address}, claude attach ${target === machine.manager ? target : `${machine.manager}, session ${target}`})`]
      if (switches.old !== undefined) switches.said.push(`${machine.name}: ${switches.old.ids.length} old ${switches.old.ids.length === 1 ? 'entry' : 'entries'} of ${machine.manager} that do not run (${switches.old.ids.join(', ')}): REMOVE takes them away (claude rm there)`)

      return true
    }
    last = reasonOf(ran)
  }
  switches.said = [`${machine.name}: no window opened (${last})`]

  return true
}

/** REMOVE, the person's press: the old entries the last ⇄ SWITCH found on that machine, each only where it still does not run. */
export async function removeOld($: EngineInterface, press: UiPressArgument | undefined, id: string): Promise<boolean> {
  const old = switches.old
  if (press?.element !== removeKeyOf(id) || old?.id !== id) return false
  const machine = networkNow().machines.find(one => one.id === id)
  const argvs = machine?.ssh === undefined || machine.manager === undefined ? undefined : scriptArgvsOf(machine.ssh, `remove-${machine.manager}`, removeScriptOf(machine.manager, old.ids))
  if (machine?.manager === undefined || argvs === undefined) return false
  const ran = await runPieces($, machine, argvs, 60_000)
  const lines = ran.stdout.split(/\r?\n/).map(one => one.trim()).filter(one => old.ids.some(entry => one.startsWith(`${entry}:`)))
  switches.old = undefined
  switches.said = lines.length > 0 ? lines.map(line => `${machine.name}: ${line}`) : [`${machine.name}: old entries not removed (${reasonOf(ran)})`]

  return true
}

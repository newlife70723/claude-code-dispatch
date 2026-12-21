// ---- the map as a switcher: a terminal window on another machine's manager -----------------
//
// README, Network map (Switch). A machine with a manager session name ("manager" in
// network.json) and an ssh entry, other than this one, gets ⇄ SWITCH under its name.
// The person's press opens a new terminal window here (Terminal on a Mac; Windows
// Terminal, else a console window, on Windows) that runs ssh -t to that machine and
// `claude attach <manager>` there: the person is put in front of that manager and
// presses its keys there. Nothing is pressed or sent for them; the window is all.
import type { EngineInterface, UiPressArgument } from 'claude-code'
import type { Machine, SshWay } from './network'
import { hostKeyOf } from './network'
import { hostNow, networkNow } from './roles'
import { here } from './constants'
import { isWindowsPath } from './util'

/** The press key of a machine's ⇄ SWITCH in the map. */
export const switchKeyOf = (id: string): string => `map-switch-${id}`

/** A manager session's name as network.json may give it: letters, digits, . _ - (no space, quote or leading -). */
export const isManagerName = (name: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name)

/** Nothing that ssh would read as an option or a second host, nor a shell would split. */
const isPlain = (text: string): boolean => text !== '' && !text.startsWith('-') && !/[\s"'`;|&<>$%^()]/.test(text)

/**
 * The ssh call that attaches to a machine's manager: -t (a terminal there), the same fixed
 * options as SYNC (known hosts only, its key alone, a time limit) but no BatchMode, so a key's
 * passphrase or a password can be asked in the window. Undefined where the entry is not plain.
 */
export function attachArgvOf(way: SshWay, manager: string): string[] | undefined {
  if (!isManagerName(manager) || !isPlain(way.address) || !isPlain(way.user) || (way.key !== '' && !isPlain(way.key)) || (way.knownHosts !== '' && !isPlain(way.knownHosts))) return undefined

  return [
    'ssh',
    '-t',
    ...(way.key === '' ? [] : ['-i', way.key, '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none']),
    '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes',
    ...(way.knownHosts === '' ? [] : ['-o', `UserKnownHostsFile=${way.knownHosts}`]),
    `${way.user}@${way.address}`,
    // A Mac's ssh command runs in a shell that has not read the login files: a login zsh finds claude.
    way.os === 'mac' ? `/bin/zsh -lc 'claude attach ${manager}'` : `claude attach ${manager}`,
  ]
}

/** One word for a POSIX shell: single-quoted where it holds anything but plain characters. */
const shellWordOf = (word: string): string => (/^[A-Za-z0-9@%+=:,./_~-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`)

/**
 * The ways to open the window, tried in order until one starts: on a Mac, Terminal (the
 * command given as osascript's argument, never written into the script); on Windows, Windows
 * Terminal in a new window, else a console window by `start`.
 */
export function windowArgvsOf(attach: string[], title: string, isWindows: boolean): string[][] {
  if (!isWindows) return [['osascript', '-e', 'on run argv', '-e', 'tell application "Terminal"', '-e', 'activate', '-e', 'do script (item 1 of argv)', '-e', 'end tell', '-e', 'end run', attach.map(shellWordOf).join(' ')]]

  return [
    ['wt.exe', '-w', 'new', '--title', title, ...attach],
    ['cmd.exe', '/d', '/c', 'start', title, ...attach],
  ]
}

/** Whether this machine is the one named (by host name); unknown host: not. */
const isThisMachine = (machine: Machine): boolean => hostNow() !== '' && hostKeyOf(machine.host) === hostNow()

/** The machines ⇄ SWITCH is offered for: a plain manager name and ssh entry, not this machine, this machine's own host name known. */
export function switchableNow(): Set<string> {
  if (hostNow() === '') return new Set()

  return new Set(networkNow().machines.filter(one => one.manager !== undefined && one.ssh !== undefined && !isThisMachine(one) && attachArgvOf(one.ssh, one.manager) !== undefined).map(one => one.id))
}

const switches = { said: [] as string[] }

/** What the last ⇄ SWITCH did, a line. */
export const switchedNow = (): string[] => switches.said

/** ⇄ SWITCH, the person's press in the map: opens the window on that machine's manager. Anything but that key's own press does nothing. */
export async function switchTo($: EngineInterface, press: UiPressArgument | undefined, id: string): Promise<boolean> {
  if (press?.element !== switchKeyOf(id) || !switchableNow().has(id)) return false
  const machine = networkNow().machines.find(one => one.id === id)
  const attach = machine?.ssh === undefined || machine.manager === undefined ? undefined : attachArgvOf(machine.ssh, machine.manager)
  if (machine === undefined || attach === undefined) return false
  const title = `${machine.name} manager`
  let last = ''
  for (const argv of windowArgvsOf(attach, title, here.folder !== undefined && isWindowsPath(here.folder))) {
    const ran = await $.process.run(argv, { timeoutMs: 15_000 }).catch((error: unknown) => ({ exitCode: -1, stdout: '', stderr: error instanceof Error ? error.message : String(error) }))
    if (ran.exitCode === 0) {
      switches.said = [`${machine.name}: a window opened on its manager (${machine.ssh?.user}@${machine.ssh?.address}, claude attach ${machine.manager})`]

      return true
    }
    last = (ran.stderr.trim().split(/\r?\n/)[0] ?? '') || `exit ${ran.exitCode}`
  }
  switches.said = [`${machine.name}: no window opened (${last})`]

  return true
}

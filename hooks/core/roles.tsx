// ---- the roles: which machine is the head, which are the company's ----------------------
//
// One file the person sets, <manager folder>/network.json, says which machine
// is the head, which machines are the company's and which repos count as
// company; the map draws it (hooks/core/network.tsx) and proxy mode goes by
// it (hooks/core/proxy.tsx). Another machine's dispatch reads the copy SYNC
// made of it, ~/.claude/dispatch-network.json, where its own manager folder
// has none. A machine knows its own entry by its host name.
//
// A session can write the file, so what it says counts only where it adds
// company: a change that would take a company mark away (or move the head)
// waits, the roles last accepted standing, until the person presses ACCEPT
// in the map. The roles accepted are kept in the store (ROLES_KEPT), which
// only the mod writes. SYNC (also a press of the person's) copies the head's
// file to each other machine over SSH, with fixed arguments and a fixed
// script: the file gives only the address, user and key.
import type { EngineInterface, UiPressArgument } from 'claude-code'
import type { Network, Roles } from './network'
import { freedOf, hostKeyOf, networkOf, rolesOf } from './network'
import { readText } from './config'
import { here } from './constants'
import { isWindowsPath, join, keyOf } from './util'
import { markReach } from './reach'

/** The roles file in a manager folder, and the copy SYNC writes on the other machines (in ~/.claude). */
export const NETWORK_FILE = 'network.json'
export const NETWORK_COPY = 'dispatch-network.json'
/** The store key of the roles last accepted (the Manager's state). */
export const ROLES_KEPT = 'network-roles'
/** The map's ACCEPT and SYNC keys (the press must be one of them, as START's is). */
export const ACCEPT_KEY = 'map-accept'
export const SYNC_KEY = 'map-sync'

const roles = {
  /** This machine's host name, short and lower case ('' until read). */
  host: '',
  isHostRead: false,
  /** The file read (its path), and the network it gives; undefined: none. */
  path: undefined as string | undefined,
  net: undefined as Network | undefined,
  /** The roles that count (accepted, or only adding), and what the file would take away while it waits for ACCEPT. */
  inForce: undefined as Roles | undefined,
  freed: [] as string[],
  waiting: undefined as Roles | undefined,
  /** What the last SYNC did, a line a machine. */
  synced: [] as string[],
  isSyncing: false,
}

/** The network the map draws: the file's, or this machine alone. */
export const networkNow = (): Network => roles.net ?? networkOf(undefined, here.folder !== undefined && isWindowsPath(here.folder))
export const rolesPathNow = (): string | undefined => roles.path
export const rolesFreedNow = (): string[] => roles.freed
export const syncedNow = (): string[] => roles.synced
export const isSyncingNow = (): boolean => roles.isSyncing
export const hostNow = (): string => roles.host

/** Whether the roles in force make this machine the company's: undefined where no roles file lists it (the old rule then stands). */
export function isSelfCompany(): boolean | undefined {
  const inForce = roles.inForce
  if (inForce === undefined || roles.host === '') return undefined
  if (inForce.company.includes(roles.host)) return true

  return inForce.hosts.includes(roles.host) ? false : undefined
}

/** The company repos the roles in force name (by keyOf). */
export const companyReposOfRoles = (): string[] => roles.inForce?.companyRepos ?? []

/** The roles as the old rule had them, before any file: this machine the company's where it was (a Windows manager folder, or companyMachine). */
const oldRolesOf = (isOldCompany: boolean): Roles => ({ head: '', hosts: [], company: isOldCompany && roles.host !== '' ? [roles.host] : [], companyRepos: [] })

/**
 * Reads this machine's host name (once) and the roles file; decides which
 * roles are in force. `isOldCompany`: what the old rule says of this machine.
 */
export async function readRoles($: EngineInterface, isOldCompany: boolean): Promise<void> {
  const home = (await $.env.get('USERPROFILE').catch(() => undefined)) ?? (await $.env.get('HOME').catch(() => undefined))
  const places = [here.folder === undefined ? undefined : join(here.folder, NETWORK_FILE), home === undefined ? undefined : join(home, '.claude', NETWORK_COPY)].filter((one): one is string => one !== undefined)
  let found: { path: string; json: unknown } | undefined
  for (const path of places) {
    const text = await readText($, path)
    if (text === undefined) continue
    try {
      found = { path, json: JSON.parse(text) as unknown }
    } catch {
      found = { path, json: undefined }
    }
    break
  }
  roles.path = found?.path
  // The host name, once, only where there are roles to place this machine in: Windows says it in COMPUTERNAME; else `hostname`.
  if (!roles.isHostRead && (found !== undefined || (await $.store.get(ROLES_KEPT).catch(() => undefined)) !== undefined)) {
    roles.isHostRead = true
    const named = await $.env.get('COMPUTERNAME').catch(() => undefined)
    const ran = typeof named === 'string' && named.trim() !== '' ? undefined : await $.process.run(['hostname'], { timeoutMs: 10_000 }).catch(() => undefined)
    roles.host = typeof named === 'string' && named.trim() !== '' ? hostKeyOf(named) : ran === undefined || ran.exitCode !== 0 ? '' : hostKeyOf(ran.stdout)
  }
  roles.net = found === undefined ? undefined : networkOf(found.json, here.folder !== undefined && isWindowsPath(here.folder))
  const kept = await keptRoles($, isOldCompany)
  if (roles.net === undefined || roles.net.isDefault) {
    // No file (or nothing in it): the roles kept stand where there are any; else the old rule (isSelfCompany: undefined).
    roles.inForce = kept.isStored ? kept.roles : undefined
    const isFreeing = kept.isStored && kept.roles.company.length + kept.roles.companyRepos.length > 0
    roles.freed = isFreeing ? ['the roles file is gone or empty: the old rule would stand'] : []
    roles.waiting = isFreeing ? { head: '', hosts: [], company: [], companyRepos: [] } : undefined

    return
  }
  const next = rolesOf(roles.net, keyOf)
  const freed = freedOf(kept.roles, next)
  if (freed.length === 0) {
    roles.inForce = next
    roles.freed = []
    roles.waiting = undefined
    if (JSON.stringify(next) !== JSON.stringify(kept.roles) || !kept.isStored) await $.store.set(ROLES_KEPT, next).catch(() => undefined)

    return
  }
  // It would free something: the kept roles stand, and what it adds counts at once too.
  roles.inForce = { head: kept.roles.head, hosts: [...new Set([...kept.roles.hosts, ...next.hosts])], company: [...new Set([...kept.roles.company, ...next.company])], companyRepos: [...new Set([...kept.roles.companyRepos, ...next.companyRepos])] }
  roles.freed = freed
  roles.waiting = next
}

/** The roles last accepted (the store), or the old rule's where none were. */
async function keptRoles($: EngineInterface, isOldCompany: boolean): Promise<{ roles: Roles; isStored: boolean }> {
  const value = await $.store.get(ROLES_KEPT).catch(() => undefined)
  const list = (field: unknown): string[] => (Array.isArray(field) ? field.filter((one): one is string => typeof one === 'string') : [])
  if (typeof value !== 'object' || value === null) return { roles: oldRolesOf(isOldCompany), isStored: false }
  const one = value as Record<string, unknown>

  return { roles: { head: typeof one.head === 'string' ? one.head : '', hosts: list(one.hosts), company: list(one.company), companyRepos: list(one.companyRepos) }, isStored: true }
}

/** ACCEPT, the person's press in the map: the file's roles count, though they take a company mark away. Anything but that key's own press does nothing. */
export async function acceptRoles($: EngineInterface, press: UiPressArgument | undefined): Promise<boolean> {
  if (press?.element !== ACCEPT_KEY || roles.waiting === undefined) return false
  await $.store.set(ROLES_KEPT, roles.waiting)
  roles.inForce = roles.waiting
  roles.freed = []
  roles.waiting = undefined

  return true
}

// ---- SYNC: the head's file, copied to the other machines ----------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Bytes as base64. */
export function base64Of(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i] ?? 0, bytes[i + 1], bytes[i + 2]]
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0)
    out += `${B64[(n >> 18) & 63]}${B64[(n >> 12) & 63]}${b === undefined ? '=' : B64[(n >> 6) & 63]}${c === undefined ? '=' : B64[n & 63]}`
  }

  return out
}

/** A PowerShell script as -EncodedCommand takes it: UTF-16LE, base64. */
export function encodedCommandOf(script: string): string {
  const bytes = new Uint8Array(script.length * 2)
  for (let i = 0; i < script.length; i++) {
    const code = script.charCodeAt(i)
    bytes[i * 2] = code & 255
    bytes[i * 2 + 1] = code >> 8
  }

  return base64Of(bytes)
}

/** What runs on a Windows machine: the file's text, base64 on standard input, written to ~/.claude/dispatch-network.json. */
const WINDOWS_WRITE = `$ProgressPreference='SilentlyContinue'; $b = [Console]::In.ReadToEnd().Trim(); $d = Join-Path $env:USERPROFILE '.claude'; New-Item -ItemType Directory -Force $d | Out-Null; [IO.File]::WriteAllText((Join-Path $d '${NETWORK_COPY}'), [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b)), (New-Object Text.UTF8Encoding $false)); 'written'`
const MAC_WRITE = `mkdir -p ~/.claude && base64 -d > ~/.claude/${NETWORK_COPY} && echo written`

/** The ssh call that copies the file to one machine: fixed options (no prompt, known hosts only), the file giving only address, user and key. */
export function syncArgvOf(way: NonNullable<Network['machines'][number]['ssh']>): string[] | undefined {
  // Nothing that ssh would read as an option or a second host.
  const isPlain = (text: string): boolean => text !== '' && !text.startsWith('-') && !/[\s"'`;|&<>]/.test(text)
  if (!isPlain(way.address) || !isPlain(way.user) || (way.key !== '' && !isPlain(way.key)) || (way.knownHosts !== '' && !isPlain(way.knownHosts))) return undefined

  return [
    'ssh',
    ...(way.key === '' ? [] : ['-i', way.key, '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none']),
    '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes',
    ...(way.knownHosts === '' ? [] : ['-o', `UserKnownHostsFile=${way.knownHosts}`]),
    `${way.user}@${way.address}`,
    way.os === 'mac' ? MAC_WRITE : `powershell -NoProfile -EncodedCommand ${encodedCommandOf(WINDOWS_WRITE)}`,
  ]
}

/** SYNC, the person's press in the map: copies this machine's roles file to every other machine with an ssh entry. Anything but that key's own press does nothing. */
export async function syncRoles($: EngineInterface, press: UiPressArgument | undefined): Promise<boolean> {
  if (press?.element !== SYNC_KEY || roles.isSyncing || roles.net === undefined || roles.path === undefined || here.folder === undefined || keyOf(roles.path) !== keyOf(join(here.folder, NETWORK_FILE))) return false
  const text = await readText($, roles.path)
  if (text === undefined) return false
  roles.isSyncing = true
  roles.synced = []
  const stdin = base64Of(new TextEncoder().encode(text))
  try {
    for (const machine of roles.net.machines) {
      if (machine.ssh === undefined || (roles.host !== '' && hostKeyOf(machine.host) === roles.host)) continue
      const argv = syncArgvOf(machine.ssh)
      if (argv === undefined) {
        roles.synced.push(`${machine.name}: not copied (its ssh entry has a space, a quote or a leading -)`)
        continue
      }
      const ran = await $.process.run(argv, { stdin, timeoutMs: 30_000 }).catch((error: unknown) => ({ exitCode: -1, stdout: '', stderr: error instanceof Error ? error.message : String(error) }))
      markReach(machine.id, ran.exitCode)
      roles.synced.push(ran.exitCode === 0 && ran.stdout.includes('written') ? `${machine.name}: copied` : `${machine.name}: not copied (${(ran.stderr.trim().split(/\r?\n/)[0] ?? '') || `exit ${ran.exitCode}`})`)
    }
    if (roles.synced.length === 0) roles.synced.push('no other machine has an ssh entry in network.json')
  } finally {
    roles.isSyncing = false
  }

  return true
}

/** For the tests: forgets the host name read, so the next read asks again. */
export function forgetHost(): void {
  roles.isHostRead = false
  roles.host = ''
}

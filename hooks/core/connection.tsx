// ---- the connection to the other machines (0.1.40) ---------------------------------------------
//
// README, Network map (Connection). Every ssh step to another machine (⇄ SWITCH's check and its
// wake, REMOVE, FILES, SYNC) goes through sshRun:
// 1. Tailscale is asked first (hooks/core/tailscale.tsx): a peer it shows offline is not tried,
//    and the step fails at once saying so, with when it was last seen.
// 2. A connection that failed on the way (ssh's own exit 255 with a time-out, a reset or no
//    route) is tried again after a short wait, three tries in all over about 20 s; a refused key
//    or host key is not (it would fail the same way).
// 3. What still fails is said by its cause (sshCauseOf), never guessed.
// What each machine last showed (online or not, direct or relay, last seen, last ok) is kept here
// for the Connection lines (the MAP block, FILES).
import type { EngineInterface } from 'claude-code'
import type { PeerState } from './tailscale'
import { here } from './constants'
import { isReachedBy, markReach } from './reach'
import { isWindowsPath } from './util'
import { backendStateOf, localCauseOf, offlineCauseOf, peerStateOf, peerWordsOf, tailscaleArgvsOf, whenTextOf } from './tailscale'

/** What an ssh run answered. */
export type Ran = { exitCode: number; stdout: string; stderr: string }

/** The machine a step goes to: its id and name (for the words), its ssh address and host name (to find it in Tailscale), its known-hosts file. */
export type Who = { id: string; name: string; address: string; host?: string; knownHosts?: string }

/** Per machine id: what Tailscale last said of it, when ssh last got there, and the last cause said. */
export type Health = { peer?: PeerState; lastOk?: number; cause?: string; checkedAt?: number }

const health = new Map<string, Health>()

/** Tailscale's status, asked at most this often (one ask serves every step of a press). */
export const TAILSCALE_FRESH_MS = 10_000

/** The waits between tries of a connection that failed on the way: three tries over about 20 s with ssh's 10 s connect limit. */
export const SSH_BACKOFF_MS = [3_000, 6_000] as const

const status = { at: 0, json: undefined as string | undefined }

/** The time now by the engine's clock (a plain one where there is none to ask). */
async function nowOf($: EngineInterface): Promise<number> {
  try {
    return await $.clock.now()
  } catch {
    return Date.now()
  }
}

/** What is known of each machine's connection, for the Connection lines. */
export const healthOf = (id: string): Health | undefined => health.get(id)

/** For the tests: forgets every machine's connection and Tailscale's last status. */
export function forgetHealth(): void {
  health.clear()
  status.at = 0
  status.json = undefined
}

/** Tailscale's status on this machine (its JSON), asked anew where the last is older than TAILSCALE_FRESH_MS; undefined where it is not installed. */
export async function tailscaleStatus($: EngineInterface, isWindows: boolean, now: number, isFresh = false): Promise<string | undefined> {
  if (!isFresh && status.json !== undefined && now - status.at < TAILSCALE_FRESH_MS) return status.json
  for (const argv of tailscaleArgvsOf(isWindows)) {
    const ran = await $.process.run(argv, { timeoutMs: 8_000 }).catch(() => undefined)
    // Stopped, Tailscale still prints its status (BackendState), with a non-zero exit.
    if (ran !== undefined && backendStateOf(ran.stdout) !== undefined) {
      status.at = now
      status.json = ran.stdout

      return ran.stdout
    }
  }

  return undefined
}

/** Tailscale's addresses: 100.64.0.0/10 (where a step can only go through it). */
export const isTailscaleAddress = (address: string): boolean => {
  const [a, b] = address.split('.').map(Number)

  return a === 100 && b !== undefined && b >= 64 && b <= 127
}

/** Asks Tailscale of one machine and keeps the answer: why a step to it is not tried (offline, or Tailscale here stopped), or undefined. */
export async function lookAhead($: EngineInterface, who: Who, isWindows: boolean, now: number): Promise<string | undefined> {
  const cached = await tailscaleStatus($, isWindows, now)
  // A peer the last status showed offline is asked of anew: one back online is tried at once.
  const json = cached !== undefined && peerStateOf(cached, who.address, who.host)?.online === false ? await tailscaleStatus($, isWindows, now, true) : cached
  if (json === undefined) return undefined
  const local = localCauseOf(backendStateOf(json))
  const peer = peerStateOf(json, who.address, who.host)
  const { peer: _old, ...kept } = health.get(who.id) ?? {}
  health.set(who.id, { ...kept, checkedAt: now, ...(peer === undefined ? {} : { peer }) })
  // Tailscale stopped here: only a Tailscale address is out of reach for that.
  if (local !== undefined) return isTailscaleAddress(who.address) ? `${who.name} not tried: ${local}` : undefined

  return offlineCauseOf(who.name, peer, now)
}

/** A machine of network.json as a step names it. */
export function whoOf(machine: { id: string; name: string; host?: string; ssh?: { address: string; knownHosts?: string } }): Who {
  return { id: machine.id, name: machine.name, address: machine.ssh?.address ?? '', ...(machine.host === undefined ? {} : { host: machine.host }), ...(machine.ssh?.knownHosts === undefined ? {} : { knownHosts: machine.ssh.knownHosts }) }
}

/** Whether a run failed on the way there, before the command ran (ssh's or scp's own connection message, whatever the exit). */
export const isOnTheWay = (ran: Ran): boolean =>
  ran.exitCode !== 0 && /ssh: connect to host|connection timed out|operation timed out|connection reset|connection closed by remote host|kex_exchange_identification|no route to host|network is unreachable|broken pipe|connection refused|could not resolve hostname/i.test(ran.stderr)

/** Whether a failed run is worth one more try: it failed on the way with a time-out, a reset, a close or no route (a refused connection, key or host key would fail the same way again). */
export const isTransient = (ran: Ran): boolean => isOnTheWay(ran) && !/connection refused|could not resolve hostname/i.test(ran.stderr)

/** The cause of a run that still failed, in words: ssh's own failure named, with what Tailscale showed; else the run's own first line. */
export function sshCauseOf(who: Who, ran: Ran, tries: number, peer: PeerState | undefined): string {
  const err = ran.stderr
  const first = (err.trim().split(/\r?\n/)[0] ?? '') || `exit ${ran.exitCode}`
  const after = tries > 1 ? ` (${tries} tries)` : ''
  const via = peer === undefined ? '' : peer.online ? `; Tailscale shows it online (${peer.how === 'relay' ? `relay ${peer.relay ?? ''}`.trim() : peer.how})` : ''
  if (/permission denied/i.test(err)) return `${who.name} refused the key (Permission denied): the key in network.json is not in its authorized_keys`
  if (/host key verification failed|remote host identification has changed|no .*host key is known/i.test(err)) return `${who.name}'s host key does not match ${who.knownHosts === undefined || who.knownHosts === '' ? 'known_hosts' : who.knownHosts}: ssh refused to connect`
  if (/connection refused/i.test(err)) return `${who.name} refused the connection on port 22: its ssh server may be stopped${via}`
  if (/timed out/i.test(err)) return `${who.name} did not answer on port 22${after}${via === '' ? ': it may be off, asleep or off the network' : `${via}: its ssh server or firewall may not answer`}`
  if (/no route to host|network is unreachable/i.test(err)) return `no route to ${who.name}${after}: this machine's network or Tailscale may be down`
  if (/could not resolve hostname/i.test(err)) return `${who.name}'s address ${who.address} could not be resolved`
  if (/subsystem request failed|sftp/i.test(err)) return `${who.name} has no sftp subsystem: copies there need scp -O`
  if (/command line is too long/i.test(err)) return `the command was too long for ${who.name}'s cmd.exe (8191 characters)`
  if (/still running after|timed? ?out after/i.test(err) || ran.exitCode === -1) return `${who.name} did not finish in time (${first})`

  return first
}

/**
 * One ssh step to a machine (run: the process call), through Tailscale's word first and with tries again where the
 * connection failed on the way. What still fails comes back with its cause as its stderr, and exit 255 where
 * it never got there (so the map dims the machine).
 */
export async function sshRun($: EngineInterface, who: Who, run: () => Promise<Ran>): Promise<Ran> {
  const isWindows = here.folder !== undefined && isWindowsPath(here.folder)
  const now = await nowOf($)
  const ahead = await lookAhead($, who, isWindows, now).catch(() => undefined)
  if (ahead !== undefined) {
    markReach(who.id, 255)
    health.set(who.id, { ...health.get(who.id), cause: ahead })

    return { exitCode: 255, stdout: '', stderr: ahead }
  }
  let ran: Ran = { exitCode: -1, stdout: '', stderr: 'nothing ran' }
  let tries = 0
  for (const wait of [0, ...SSH_BACKOFF_MS]) {
    if (wait > 0) await Promise.resolve().then(() => $.clock.sleep(wait)).catch(() => undefined)
    tries++
    ran = await run().catch((error: unknown) => ({ exitCode: -1, stdout: '', stderr: error instanceof Error ? error.message : String(error) }))
    if (!isTransient(ran)) break
  }
  const isReached = isReachedBy(ran.exitCode) && !isOnTheWay(ran)
  markReach(who.id, isReached ? 0 : 255)
  if (isReached) {
    const kept = health.get(who.id) ?? {}
    delete kept.cause
    health.set(who.id, { ...kept, lastOk: await nowOf($) })

    return ran
  }
  const cause = sshCauseOf(who, ran, tries, health.get(who.id)?.peer)
  health.set(who.id, { ...health.get(who.id), cause })

  return { ...ran, stderr: cause }
}

/** How often the Connection lines ask Tailscale anew while they show. */
export const CONNECTION_LOOK_MS = 30_000

const looking = { at: 0, busy: false }

/**
 * The Connection lines' look (0.1.40): Tailscale asked of each machine given, at most every CONNECTION_LOOK_MS, in the
 * background; `redraw` once it is in. Nothing is dialled: only `tailscale status` runs here.
 */
export function lookAround($: EngineInterface, machines: readonly Who[], redraw: () => void): void {
  const now = Date.now()
  if (looking.busy || now - looking.at < CONNECTION_LOOK_MS || machines.length === 0) return
  looking.busy = true
  looking.at = now
  void (async () => {
    for (const who of machines) await lookAhead($, who, here.folder !== undefined && isWindowsPath(here.folder), now).catch(() => undefined)
  })()
    .catch(() => undefined)
    .finally(() => {
      looking.busy = false
      redraw()
    })
}

/** A machine's Connection line: its name, what Tailscale says (online or offline, direct or relay, last seen), and when ssh last got there. */
export function connectionLineOf(name: string, kept: Health | undefined, now: number): { text: string; isBad: boolean } {
  const peer = kept?.peer === undefined ? (kept?.checkedAt !== undefined ? 'not on Tailscale' : kept?.lastOk !== undefined ? 'Tailscale not read' : 'not looked at yet') : peerWordsOf(kept.peer, now)
  const ok = kept?.lastOk === undefined ? 'no ok yet' : `ok ${whenTextOf(new Date(kept.lastOk).toISOString(), now)}`

  return { text: `${name}: ${peer} · ${ok}`, isBad: kept?.peer?.online === false || kept?.cause !== undefined }
}

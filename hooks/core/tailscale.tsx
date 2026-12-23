// ---- what Tailscale says of the other machines (0.1.40) ----------------------------------------
//
// README, Network map (Connection). Before an ssh step to a machine (⇄ SWITCH and its wake, FILES,
// SYNC), `tailscale status --json` on this machine says whether that peer is online, how it is
// reached (direct, or through a DERP relay) and when it was last seen. A peer that is offline is
// not tried: the step fails at once with that cause (2026-12-24: the Company PC's network was cut,
// Tailscale said "offline, last seen 7m ago", and the wake said "is the person logged on?").
// Pure here; the run is in hooks/core/connection.tsx.

/** What Tailscale knows of one peer. */
export type PeerState = {
  /** Whether Tailscale's coordination server sees it now. */
  online: boolean
  /** When it was last seen (ISO), where Tailscale gives it. */
  lastSeen?: string
  /** direct (a peer-to-peer path), relay (through DERP, named), or idle (online, no traffic yet). */
  how: 'direct' | 'relay' | 'idle'
  /** The DERP relay's region where it goes through one (e.g. hkg). */
  relay?: string
  /** Its host name as Tailscale shows it. */
  host: string
}

/** The ways to ask Tailscale, tried in turn: its CLI on the PATH, then where the app keeps it. */
export function tailscaleArgvsOf(isWindows: boolean): string[][] {
  return isWindows
    ? [['tailscale', 'status', '--json'], ['C:\\Program Files\\Tailscale\\tailscale.exe', 'status', '--json']]
    : [['tailscale', 'status', '--json'], ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', 'status', '--json']]
}

type RawPeer = { HostName?: unknown; DNSName?: unknown; TailscaleIPs?: unknown; Online?: unknown; LastSeen?: unknown; CurAddr?: unknown; Relay?: unknown; Active?: unknown }

/** Tailscale's own state on this machine (BackendState: Running, Stopped, NeedsLogin…); undefined where the text is not its status. */
export function backendStateOf(json: string): string | undefined {
  try {
    const state = (JSON.parse(json) as { BackendState?: unknown }).BackendState

    return typeof state === 'string' ? state : undefined
  } catch {
    return undefined
  }
}

/**
 * The peer with that address (its Tailscale IP) or, failing that, that host name (the first label, case ignored), from
 * `tailscale status --json`. Undefined where the text is not its status or no peer matches (the machine may be reached
 * another way: nothing is said of it then).
 */
export function peerStateOf(json: string, address: string, host = ''): PeerState | undefined {
  let peers: RawPeer[] = []
  try {
    const parsed = JSON.parse(json) as { Peer?: Record<string, RawPeer> }
    peers = Object.values(parsed.Peer ?? {})
  } catch {
    return undefined
  }
  const label = (text: unknown): string => (typeof text === 'string' ? text.split('.')[0]?.toLowerCase() ?? '' : '')
  const wanted = host.split('.')[0]?.toLowerCase() ?? ''
  const peer =
    peers.find(one => Array.isArray(one.TailscaleIPs) && one.TailscaleIPs.includes(address)) ??
    (wanted === '' ? undefined : peers.find(one => label(one.HostName) === wanted || label(one.DNSName) === wanted))
  if (peer === undefined) return undefined
  const online = peer.Online === true
  const curAddr = typeof peer.CurAddr === 'string' ? peer.CurAddr : ''
  const relay = typeof peer.Relay === 'string' && peer.Relay !== '' ? peer.Relay : undefined
  // A zero time (0001-01-01) is Tailscale's "never".
  const lastSeen = typeof peer.LastSeen === 'string' && !peer.LastSeen.startsWith('0001-') ? peer.LastSeen : undefined

  return {
    online,
    ...(lastSeen === undefined ? {} : { lastSeen }),
    how: curAddr !== '' ? 'direct' : relay !== undefined ? 'relay' : 'idle',
    ...(relay === undefined ? {} : { relay }),
    host: typeof peer.HostName === 'string' ? peer.HostName : '',
  }
}

/** A time as a person reads it here: HH:MM today, else Mon D HH:MM (local time). */
export function whenTextOf(iso: string, now: number): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  const pad = (n: number): string => String(n).padStart(2, '0')
  const clock = `${pad(at.getHours())}:${pad(at.getMinutes())}`
  const today = new Date(now)
  if (at.getFullYear() === today.getFullYear() && at.getMonth() === today.getMonth() && at.getDate() === today.getDate()) return clock

  return `${at.toLocaleString('en-US', { month: 'short' })} ${at.getDate()} ${clock}`
}

/** Why an ssh step to that machine is not tried, where Tailscale says the peer is offline; undefined where it is online or unknown. */
export function offlineCauseOf(name: string, peer: PeerState | undefined, now: number): string | undefined {
  if (peer === undefined || peer.online) return undefined
  const seen = peer.lastSeen === undefined ? 'never seen' : `last seen ${whenTextOf(peer.lastSeen, now)}`

  return `${name} is offline on Tailscale (${seen}): its network may be down, or it is off or asleep`
}

/** Why no peer could be asked, where Tailscale on this machine is not running (BackendState Stopped, NeedsLogin…); undefined where it runs or is not there. */
export function localCauseOf(state: string | undefined): string | undefined {
  if (state === undefined || state === 'Running') return undefined

  return state === 'NeedsLogin' ? 'Tailscale on this machine needs a login' : `Tailscale on this machine is ${state.toLowerCase()}`
}

/** The Connection line's words for a peer: online or offline, direct or through a relay, when last seen. */
export function peerWordsOf(peer: PeerState | undefined, now: number): string {
  if (peer === undefined) return 'not on Tailscale'
  if (!peer.online) return `offline${peer.lastSeen === undefined ? '' : ` · seen ${whenTextOf(peer.lastSeen, now)}`}`

  return `online · ${peer.how === 'relay' ? `relay ${peer.relay ?? ''}`.trim() : peer.how}`
}

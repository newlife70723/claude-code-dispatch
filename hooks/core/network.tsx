// ---- the network map: what it shows, laid out on the terminal's cells --------------------
//
// The map (/dispatch map, or ≡ MAP beside NEW TASK) fills the whole terminal
// with the person's machines: each a pixel picture (half blocks, as the tab
// icons), its name and role under it, the HEAD on top with a crown, every
// other machine a NODE in a row under it, and the links between them (SSH
// over Tailscale, relay, uses, runs on) in box-drawing lines. No states, no
// executors, no paths: the person asked for the picture alone (#337, #339).
//
// The machines come from the roles file, <manager folder>/network.json (or, on a
// machine it was copied to by SYNC, ~/.claude/dispatch-network.json): the
// same file says which machine is the head, which are the company's and
// which repos count as company (hooks/core/roles.tsx; proxy mode reads it).
// With none, this machine alone, as HEAD. Everything here is plain data (no
// $), so the tests lay it out.
import { AMBER, CALM, GREEN, INK, MUTED, TRACK } from './constants'
import type { IconRun, PixelIcon } from './draw'
import { pixelCellsOf, pixelLinesOf } from './draw'

/** What a machine looks like on the map. */
export type MachineKind = 'laptop' | 'desktop' | 'server'

/** How two machines are linked; each is drawn its own way (LINK_STYLES). */
export type LinkKind = 'ssh' | 'relay' | 'uses' | 'runs on'

export type Link = { to: string; kind: LinkKind }

/** How the head reaches a machine to copy the roles file to it (SYNC): its address, user, key, known-hosts file and system. */
export type SshWay = { address: string; user: string; key: string; knownHosts: string; os: 'windows' | 'mac' }

/** One machine on the map; `note` is the line under its name; `services`: what runs on it (llama.cpp, ComfyUI), a line of its own; `host`: its host name, how a machine knows its own entry. */
export type Machine = { id: string; name: string; kind: MachineKind; isHead: boolean; isCompany: boolean; host: string; note: string; services: string[]; links: Link[]; ssh?: SshWay; manager?: string }

export type Network = { machines: Machine[]; companyRepos: string[]; isDefault: boolean }

/** What the roles are, by host name (lower case) and repo key: what proxy mode goes by, and what ACCEPT compares. */
export type Roles = { head: string; hosts: string[]; company: string[]; companyRepos: string[] }

/** Violet: the company's colour (its machine's picture and the word "company"). */
export const VIOLET = '#c49cf5'

/** The labels under the pictures: the head, and every other machine. */
export const HEAD_LABEL = 'HEAD'
export const NODE_LABEL = 'NODE'

/** Each link's line: across, down, its corners, and its words in the legend. */
export const LINK_STYLES: Record<LinkKind, { across: string; down: string; colour: string; words: string; corners: [string, string, string, string] }> = {
  ssh: { across: '━', down: '┃', colour: CALM, words: 'SSH over Tailscale', corners: ['┏', '┓', '┗', '┛'] },
  relay: { across: '┅', down: '┇', colour: CALM, words: 'relay', corners: ['┏', '┓', '┗', '┛'] },
  uses: { across: '╌', down: '╎', colour: MUTED, words: 'uses', corners: ['┌', '┐', '└', '┘'] },
  'runs on': { across: '╌', down: '╎', colour: MUTED, words: 'runs on', corners: ['┌', '┐', '└', '┘'] },
}
const LINK_ORDER: readonly LinkKind[] = ['ssh', 'relay', 'uses', 'runs on']

const KINDS: readonly MachineKind[] = ['laptop', 'desktop', 'server']

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** The short host name, lower case (DESKTOP-DFKJB6O.local → desktop-dfkjb6o). */
export const hostKeyOf = (host: string): string => host.trim().toLowerCase().split('.')[0] ?? ''

/** Reads the roles file's JSON, keeping only what makes sense; none (or no machine): this machine alone, as HEAD. */
export function networkOf(file: unknown, isWindows: boolean): Network {
  const top = typeof file === 'object' && file !== null && !Array.isArray(file) ? (file as Record<string, unknown>) : {}
  const machines: Machine[] = []
  const seen = new Set<string>()
  for (const raw of Array.isArray(top.machines) ? top.machines : []) {
    if (typeof raw !== 'object' || raw === null) continue
    const one = raw as Record<string, unknown>
    const id = textOf(one.id)
    if (id === '' || seen.has(id.toLowerCase())) continue
    seen.add(id.toLowerCase())
    const kind = KINDS.includes(one.kind as MachineKind) ? (one.kind as MachineKind) : 'desktop'
    const links: Link[] = []
    for (const link of Array.isArray(one.links) ? one.links : []) {
      if (typeof link !== 'object' || link === null) continue
      const { to, kind: linkKind } = link as Record<string, unknown>
      if (typeof to === 'string' && LINK_ORDER.includes(linkKind as LinkKind)) links.push({ to: to.trim(), kind: linkKind as LinkKind })
    }
    const ssh = typeof one.ssh === 'object' && one.ssh !== null ? (one.ssh as Record<string, unknown>) : undefined
    const way: SshWay | undefined = ssh !== undefined && textOf(ssh.address) !== '' && textOf(ssh.user) !== '' ? { address: textOf(ssh.address), user: textOf(ssh.user), key: textOf(ssh.key), knownHosts: textOf(ssh.knownHosts), os: ssh.os === 'mac' ? 'mac' : 'windows' } : undefined
    // Its manager's background session name (claude --bg --name), for ⇄ SWITCH; only a plain one.
    const manager = textOf(one.manager)
    machines.push({ id, name: textOf(one.name) || id, kind, isHead: one.role === 'head', isCompany: one.company === true, host: textOf(one.host), note: textOf(one.note), services: (Array.isArray(one.services) ? one.services : []).map(textOf).filter(one => one !== ''), links, ...(way === undefined ? {} : { ssh: way }), ...(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(manager) ? { manager } : {}) })
  }
  const companyRepos = (Array.isArray(top.companyRepos) ? top.companyRepos : []).map(textOf).filter(one => one !== '')
  if (machines.length === 0) return { machines: [{ id: 'this', name: 'this machine', kind: isWindows ? 'desktop' : 'laptop', isHead: true, isCompany: false, host: '', note: '', services: [], links: [] }], companyRepos, isDefault: true }
  // One head: the first marked so, or the first machine.
  const head = machines.find(one => one.isHead) ?? machines[0]
  for (const one of machines) one.isHead = one === head
  // Links only between machines on the map.
  for (const one of machines) one.links = one.links.filter(link => link.to.toLowerCase() !== one.id.toLowerCase() && seen.has(link.to.toLowerCase()))

  return { machines: [head as Machine, ...machines.filter(one => one !== head)], companyRepos, isDefault: false }
}

/** The roles a network gives, by host name: the head's, every host listed, the company's; the company repos by key. */
export function rolesOf(net: Network, keyOf: (path: string) => string): Roles {
  const hosted = net.machines.filter(one => one.host !== '')

  return {
    head: hostKeyOf(hosted.find(one => one.isHead)?.host ?? ''),
    hosts: hosted.map(one => hostKeyOf(one.host)),
    company: hosted.filter(one => one.isCompany).map(one => hostKeyOf(one.host)),
    companyRepos: net.companyRepos.map(keyOf),
  }
}

/**
 * What `next` takes away from `kept` (empty: nothing): a machine or repo no
 * longer the company's, or another head. Only the person's ACCEPT lets such
 * a change count (proxy mode would be freer with it); one that only adds
 * counts at once.
 */
export function freedOf(kept: Roles, next: Roles): string[] {
  const freed: string[] = []
  for (const host of kept.company) if (!next.company.includes(host)) freed.push(`${host} would no longer be company`)
  for (const repo of kept.companyRepos) if (!next.companyRepos.includes(repo)) freed.push(`${repo} would no longer be a company repo`)
  if (kept.head !== '' && next.head !== kept.head) freed.push(`the head would be ${next.head || 'none'} instead of ${kept.head}`)

  return freed
}

/** True where the machine is the company's: drawn violet, "company" under its name. */
export const isCompanyOf = (machine: Machine): boolean => machine.isCompany

// ---- the pictures ---------------------------------------------------------------------------

const LAPTOP = ['..gggggggggggggggg..', '..gbbbbbbbbbbbbbbg..', '..gbllbbbbbbbbbbbg..', '..gbbbbbbbbbbbbbbg..', '..gbbbbbbbbbbbbbbg..', '..gbbbbbbbbbbbbbbg..', '..gbbbbbbbbbbbbbbg..', '..gggggggggggggggg..', '.ssssssssssssssssss.', 'ssssssskkkkkksssssss', '.dddddddddddddddddd.', '....................']
const DESKTOP = ['gggggggggggggg...kkkkkk', 'gbbbbbbbbbbbbg...kmmmmk', 'gbllbbbbbbbbbg...kkkkkk', 'gbbbbbbbbbbbbg...kmmmmk', 'gbbbbbbbbbbbbg...kkkkkk', 'gbbbbbbbbbbbbg...kkkkkk', 'gbbbbbbbbbbbbg...kkknkk', 'gggggggggggggg...kkkkkk', '......gg.........kkkkkk', '....gggggg.......kkkkkk']
const SERVER = ['kkkkkkkkkkkkkk', 'knkmmmmmmmmmmk', 'kkkkkkkkkkkkkk', 'knkmmmmmmmmmmk', 'kkkkkkkkkkkkkk', 'kokmmmmmmmmmmk', 'kkkkkkkkkkkkkk', '..............']
const CROWN = ['a..a..a', 'aaaaaaa']
const BASE: Record<string, string> = { g: '#9aa3b5', s: '#c3cad8', d: '#6b7385', k: '#3a4050', m: '#596173', n: '#4ec98a', o: AMBER, l: '#c8d8ff', a: AMBER }
/** The screens of the machines that are not the head's or the company's, in turn. */
const SCREENS = ['#3f9e8f', '#b0705a', '#5a8f3f', '#8a8f3f']

/** A machine's own colour, its screen's in the pictures: the head's blue, the company's violet, the others' in turn (`at`: its place among the others). */
export const screenOf = (machine: Machine, at: number): string => (machine.isHead ? '#5b7fd0' : isCompanyOf(machine) ? '#8a6cc9' : (SCREENS[at % SCREENS.length] as string))

/** A machine's picture: its kind's pixels, its screen's colour; the head's wears a crown. */
export function pictureOf(machine: Machine, at: number): PixelIcon {
  const rows = machine.kind === 'laptop' ? LAPTOP : machine.kind === 'server' ? SERVER : DESKTOP
  const isCompany = isCompanyOf(machine)
  const palette = { ...BASE, b: screenOf(machine, at), ...(isCompany ? { k: '#4a3d66', m: '#6b5a90' } : {}) }
  if (!machine.isHead) return { rows, palette }
  const width = Math.max(...rows.map(row => row.length))
  const pad = Math.floor((width - (CROWN[0] as string).length) / 2)
  const crown = CROWN.map(row => `${'.'.repeat(pad)}${row}`.padEnd(width, '.'))

  return { rows: [...crown, ...rows], palette }
}

// ---- the layout ---------------------------------------------------------------------------

/** One cell of the map: its character and how it is drawn; `press`: the machine whose label it is. */
export type Cell = { ch: string; colour?: string; background?: string; isBold?: boolean; isInverse?: boolean; press?: string }

/** The least columns a machine takes in the row under the head. */
export const SLOT_CELLS = 30

/** The switch's key under a machine (README, Network map: Switch). */
export const SWITCH_LABEL = ' ⇄ SWITCH '

/** The rows under a machine's picture: its label and name, its note, then what it runs and ⇄ SWITCH. */
const underOf = (machine: Machine, switchable: ReadonlySet<string>): number => 2 + (machine.services.length > 0 ? 1 : 0) + (switchable.has(machine.id) ? 1 : 0)

/** The least columns the map is drawn in; narrower, it is a list (listLinesOf). */
export const mapCellsOf = (net: Network): number => Math.max(SLOT_CELLS * Math.max(1, net.machines.length - 1), 60)

class Grid {
  rows: Cell[][] = []
  constructor(readonly width: number) {}
  at(x: number, y: number): Cell | undefined {
    while (this.rows.length <= y) this.rows.push(Array.from({ length: this.width }, () => ({ ch: ' ' })))

    return x >= 0 && x < this.width ? this.rows[y]?.[x] : undefined
  }
  put(x: number, y: number, text: string, how: Omit<Cell, 'ch'> = {}): void {
    ;[...text].forEach((ch, i) => {
      const cell = this.at(x + i, y)
      if (cell !== undefined) Object.assign(cell, { ch }, how)
    })
  }
  /** A line cell: where another line already crosses, a crossing. */
  line(x: number, y: number, ch: string, colour: string): void {
    const cell = this.at(x, y)
    if (cell === undefined) return
    const isLine = /[━┃┅┇╌╎┏┓┗┛┌┐└┘┳┻┬┴╋┼]/.test(cell.ch)
    cell.ch = isLine && cell.ch !== ch ? '┼' : ch
    cell.colour = colour
  }
  icon(x: number, y: number, lines: IconRun[][]): void {
    lines.forEach((runs, dy) => {
      let cx = x
      for (const run of runs) {
        for (const ch of run.text) {
          if (run.colour !== undefined || run.background !== undefined) this.put(cx, y + dy, ch, { ...(run.colour === undefined ? {} : { colour: run.colour }), ...(run.background === undefined ? {} : { background: run.background }), ...(run.isInverse === true ? { isInverse: true } : {}) })
          cx++
        }
      }
    })
  }
}

/** A machine's place on the map: the middle of its picture, and its picture's top and height in rows. */
type Spot = { machine: Machine; centre: number; top: number; rows: number; left: number }

/** Every link once, from the head where it is the head's (either way), else as written. */
function linksOf(net: Network): { from: Machine; to: Machine; kind: LinkKind }[] {
  const byId = new Map(net.machines.map(one => [one.id.toLowerCase(), one]))
  const links: { from: Machine; to: Machine; kind: LinkKind }[] = []
  const seen = new Set<string>()
  for (const from of net.machines) {
    for (const link of from.links) {
      const to = byId.get(link.to.toLowerCase())
      if (to === undefined) continue
      const [a, b] = to.isHead ? [to, from] : [from, to]
      const key = `${a.id}\n${b.id}\n${link.kind}`
      if (seen.has(key)) continue
      seen.add(key)
      links.push({ from: a, to: b, kind: link.kind })
    }
  }

  return links
}

/**
 * The map in `width` cells: the header and legend, the head with its crown,
 * the links down from it, the other machines in a row, the links between
 * them under their names, and the line of the machine pressed (`shown`).
 * Undefined where it does not fit: the pane draws listLinesOf instead.
 */
export function layoutOf(net: Network, width: number, shown?: string, switchable: ReadonlySet<string> = new Set()): Cell[][] | undefined {
  if (width < mapCellsOf(net)) return undefined
  const grid = new Grid(width)
  const links = linksOf(net)
  const kinds = LINK_ORDER.filter(kind => links.some(link => link.kind === kind))
  // The header: the title, the two labels, the lines in use (the engine's own row above it says Esc closes the map).
  grid.put(0, 0, ' DISPATCH · NETWORK ', { colour: INK, background: CALM, isBold: true })
  let x = 22
  grid.put(x, 0, ` ${HEAD_LABEL} `, { colour: INK, background: AMBER, isBold: true })
  grid.put(x + HEAD_LABEL.length + 3, 0, 'the head', { colour: AMBER })
  x += HEAD_LABEL.length + 14
  grid.put(x, 0, ` ${NODE_LABEL} `, { colour: INK, background: '#d6dae4', isBold: true })
  grid.put(x + NODE_LABEL.length + 3, 0, 'the others', { colour: MUTED })
  x += NODE_LABEL.length + 16
  for (const kind of kinds.filter(kind => kind !== 'runs on' || !kinds.includes('uses'))) {
    const style = LINK_STYLES[kind]
    const words = kind === 'uses' && kinds.includes('runs on') ? 'uses, runs on' : style.words
    if (x + words.length + 3 > width) break
    grid.put(x, 0, style.across.repeat(2), { colour: style.colour })
    grid.put(x + 3, 0, words, { colour: MUTED })
    x += words.length + 6
  }

  // The head, in the middle under the header.
  const [head, ...others] = net.machines as [Machine, ...Machine[]]
  const spots: Spot[] = []
  const place = (machine: Machine, centre: number, top: number, at: number): Spot => {
    const picture = pictureOf(machine, at)
    const lines = pixelLinesOf(picture)
    const left = centre - Math.floor(pixelCellsOf(picture) / 2)
    grid.icon(left, top, lines)
    const label = machine.isHead ? HEAD_LABEL : NODE_LABEL
    grid.put(left, top + lines.length, ` ${label} `, { colour: INK, background: machine.isHead ? AMBER : '#d6dae4', isBold: true, press: machine.id })
    grid.put(left + label.length + 3, top + lines.length, machine.name, { colour: '#d6dae4', isBold: true, press: machine.id })
    const note = [machine.isHead ? 'head' : '', machine.note, machine.isCompany ? 'company' : ''].filter(one => one !== '').join(' · ')
    if (note !== '') {
      const company = isCompanyOf(machine) ? /company$/.exec(note) : null
      grid.put(left, top + lines.length + 1, note, { colour: machine.isHead ? AMBER : MUTED, press: machine.id })
      if (company !== null) grid.put(left + company.index, top + lines.length + 1, company[0], { colour: VIOLET, isBold: true, press: machine.id })
    }
    if (machine.services.length > 0) grid.put(left, top + lines.length + 2, `runs ${machine.services.join(' · ')}`, { colour: GREEN, press: machine.id })
    // ⇄ SWITCH: a window on its manager.
    if (switchable.has(machine.id)) grid.put(left, top + lines.length + 2 + (machine.services.length > 0 ? 1 : 0), SWITCH_LABEL, { colour: INK, background: CALM, isBold: true, press: `switch:${machine.id}` })
    const spot = { machine, centre, top, rows: lines.length, left }
    spots.push(spot)

    return spot
  }
  const headSpot = place(head, Math.floor(width / 2), 2, 0)
  if (others.length === 0) return finish(grid, net, spots, shown)

  // The others in a row, each in its slot.
  const slot = Math.floor(width / others.length)
  // Under each picture three rows: its label and name, its note, what it runs.
  const headBottom = headSpot.top + headSpot.rows + underOf(head, switchable)
  const headKinds = kinds.filter(kind => links.some(link => link.kind === kind && link.from === head))
  const nodeTop = headBottom + headKinds.length + 3
  others.forEach((machine, at) => place(machine, slot * at + Math.floor(slot / 2), nodeTop, at))
  const spotOf = (machine: Machine) => spots.find(one => one.machine === machine) as Spot

  // The head's links: each kind a drop from the head (left of the middle for the kind whose machines lie left), a row of
  // its own across, and a drop down to each machine it reaches; the rows in the order that crosses the fewest lines.
  const targetsOf = (kind: LinkKind) => links.filter(link => link.kind === kind && link.from === head).map(link => spotOf(link.to).centre)
  const meanOf = (kind: LinkKind) => targetsOf(kind).reduce((sum, one) => sum + one, 0) / Math.max(1, targetsOf(kind).length)
  const byPlace = [...headKinds].sort((a, b) => meanOf(a) - meanOf(b))
  const offsetOf = (kind: LinkKind) => (byPlace.indexOf(kind) - Math.floor((byPlace.length - 1) / 2)) * 3
  const lines = headKinds.map(kind => {
    const from = headSpot.centre + offsetOf(kind)
    const tos = targetsOf(kind).map(centre => centre + offsetOf(kind))

    return { kind, from, tos, lo: Math.min(from, ...tos), hi: Math.max(from, ...tos) }
  })
  // A drop from the head crosses the rows above its own; a drop to a machine, the rows under it.
  const crossingsOf = (order: typeof lines) =>
    order.reduce((sum, one, at) => sum + order.filter((other, row) => (row < at && one.from > other.lo && one.from < other.hi) || (row > at && one.tos.some(to => to > other.lo && to < other.hi))).length, 0)
  const ordersOf = (rest: typeof lines): (typeof lines)[] => (rest.length <= 1 ? [rest] : rest.flatMap((one, at) => ordersOf(rest.filter((_, i) => i !== at)).map(tail => [one, ...tail])))
  const best = ordersOf(lines).reduce((kept, order) => (crossingsOf(order) < crossingsOf(kept) ? order : kept), lines)
  best.forEach(({ kind, from, tos, lo, hi }, at) => {
    const style = LINK_STYLES[kind]
    const y = headBottom + 1 + at
    for (let row = headBottom; row < y; row++) grid.line(from, row, style.down, style.colour)
    for (let cx = lo; cx <= hi; cx++) grid.line(cx, y, style.across, style.colour)
    for (const to of tos) {
      for (let row = y + 1; row < nodeTop; row++) grid.line(to, row, style.down, style.colour)
      grid.put(to, y, to === lo ? style.corners[0] : to === hi ? style.corners[1] : '┳', { colour: style.colour })
    }
    grid.put(from, y, from === lo && from === hi ? style.down : from === lo ? style.corners[2] : from === hi ? style.corners[3] : '┻', { colour: style.colour })
  })
  // Each machine the head reaches: the words of its links, just above its picture, right of its drops.
  for (const spot of spots.slice(1)) {
    const words = headKinds.filter(kind => links.some(link => link.kind === kind && link.from === head && link.to === spot.machine)).map(kind => (kind === 'ssh' ? 'SSH' : kind))
    if (words.length === 0) continue
    const text = words.length === 1 && words[0] === 'SSH' ? LINK_STYLES.ssh.words : words.join(' + ')
    const style = LINK_STYLES[headKinds.find(kind => words.includes(kind === 'ssh' ? 'SSH' : kind)) as LinkKind]
    const right = Math.max(...headKinds.filter(kind => words.includes(kind === 'ssh' ? 'SSH' : kind)).map(offsetOf))
    grid.put(spot.centre + right + 2, nodeTop - 2, text.slice(0, Math.max(0, Math.floor(slot / 2) - right - 3)), { colour: style.colour })
  }

  // The links between the others: each under the names, on a row of its own, down from one and up to the other.
  const nodeUnder = (spot: Spot): number => Math.max(3, underOf(spot.machine, switchable))
  let row = nodeTop + Math.max(...spots.slice(1).map(one => one.rows + nodeUnder(one))) + 1
  for (const link of links.filter(one => one.from !== head)) {
    const style = LINK_STYLES[link.kind]
    const [a, b] = [spotOf(link.from), spotOf(link.to)]
    const [lo, hi] = [Math.min(a.centre, b.centre), Math.max(a.centre, b.centre)]
    for (const spot of [a, b]) for (let y = spot.top + spot.rows + nodeUnder(spot); y < row; y++) grid.line(spot.centre, y, style.down, style.colour)
    for (let cx = lo; cx <= hi; cx++) grid.line(cx, row, style.across, style.colour)
    grid.put(lo, row, style.corners[2], { colour: style.colour })
    grid.put(hi, row, style.corners[3], { colour: style.colour })
    const words = ` ${link.from.name} ${style.words} ${link.to.name} `
    grid.put(Math.floor((lo + hi - words.length) / 2), row, words, { colour: MUTED })
    row += 2
  }

  return finish(grid, net, spots, shown)
}

/** The lines under the map: the machine pressed, and where the machines come from while none are set. */
function finish(grid: Grid, net: Network, spots: Spot[], shown?: string): Cell[][] {
  let y = grid.rows.length + 1
  const machine = spots.find(one => one.machine.id === shown)?.machine
  if (machine !== undefined) grid.put(1, y++, `▸ ${machineLineOf(net, machine)}`, { colour: CALM })
  else grid.put(1, y++, '▸ press a machine\'s name: its role and how it is reached', { colour: MUTED })
  if (net.isDefault) grid.put(1, y++, '▸ only this machine is known: the machines and their roles are listed in network.json in the manager folder (README, Network map)', { colour: MUTED })

  return grid.rows
}

/** A machine in one line: its name, its role, how it is reached and what it reaches. */
export function machineLineOf(net: Network, machine: Machine): string {
  const all = linksOf(net)
  const ways = (list: { from: Machine; to: Machine; kind: LinkKind }[], isFrom: boolean) => list.map(link => `${link.kind === 'ssh' ? 'SSH over Tailscale' : link.kind} ${isFrom ? 'to' : 'from'} ${(isFrom ? link.to : link.from).name}`)
  const parts = [...ways(all.filter(link => link.from === machine), true), ...ways(all.filter(link => link.to === machine), false)]

  return [machine.name, machine.isHead ? HEAD_LABEL : NODE_LABEL, machine.note, machine.isCompany ? 'company' : '', machine.services.length > 0 ? `runs ${machine.services.join(', ')}` : '', machine.manager === undefined ? '' : `manager ${machine.manager}`, ...parts].filter(one => one !== '').join(' · ')
}

/** The map where the terminal is too narrow for it: one line a machine. */
export function listLinesOf(net: Network): string[] {
  return net.machines.map(machine => machineLineOf(net, machine))
}

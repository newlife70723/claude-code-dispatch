import type { EngineInterface, RenderElement, RenderInput, ToolSpec } from 'claude-code'
import type { PixelIcon } from '../core/draw'
import type { Machine } from '../core/network'
import type { ModuleContract } from '../shell/registry'
import type { Received, Staged } from './files/logic'
import { here } from '../core/constants'
import { readText } from '../core/config'
import { networkNow } from '../core/roles'
import { connectionLineOf, healthOf, lookAround, whoOf } from '../core/connection'
import { filesBoardOf, type BoardRun, type FilesView } from './files/board'
import { isThisMachine } from '../core/switch'
import { isWindowsPath, join } from '../core/util'
import { moduleSettingOf } from '../shell/registry'
import { COPY_MS, RECEIVED_FILE, clearOutboxScript, exchangeDirOf, fileIdOf, hashOf, listOutboxScript, machineWordOf, noticeOf, outboxRemoteOf, pushFile, sshStep, receivedOf, runOnPc, safeNameOf, scpArgvOf, sizeTextOf, stagedOf, whyOf } from './files/logic'

// ---- the FILES tab (0.1.36) --------------------------------------------------------
//
// Inbox: what the mod filed in <manager folder>/exchange/<machine>/ (exchange/.received.jsonl),
// newest first; a click opens one. Send: a file chosen with the system's picker, a machine,
// SEND. The head (the machine with ssh entries for the others) sends straight there and looks
// in each PC's outbox once a minute; any other machine stages its file for the head. Each
// arrival is told to the manager in one line. Transport and checks: ./files/logic.tsx.

/** The FILES figure (0.1.41): a folder as the Mac's Finder draws it, its tab at the top left, the back a shade darker than the front, a light lip, muted blues; 10 × 10 pixels like the people. */
export const FILES_ICON: PixelIcon = {
  rows: ['..........', '.tttt.....', 'tttttttttt', 'tttttttttt', 'hhhhhhhhhh', 'ffffffffff', 'ffffffffff', 'ffffffffff', 'ffffffffff', '.dddddddd.'],
  palette: { t: '#4a78a8', h: '#a3c6e6', f: '#6a9bcc', d: '#3d618a' },
}

/** Under the pointer: a sheet of paper half out of the folder. */
export const FILES_RAISED: PixelIcon = {
  rows: ['...wwww...', '.ttwwwww..', 'tttwwwwwtt', 'tttwwwwwtt', 'hhhhhhhhhh', 'ffffffffff', 'ffffffffff', 'ffffffffff', 'ffffffffff', '.dddddddd.'],
  palette: { ...FILES_ICON.palette, w: '#e4e8ef' },
}

/** The module's id (its settings: dispatch.json "settings": { "filedrop": { "maxMB": … } }). */
export const FILES_ID = 'filedrop'

/** The largest file sent, in MB: dispatch.json "settings": { "filedrop": { "maxMB": … } }. */
export const DEFAULT_MAX_MB = 200

/** How often the head looks in the PCs' outboxes: while the FILES tab shows, and else. */
export const OUTBOX_EVERY_MS = 60_000
export const OUTBOX_IDLE_MS = 300_000

/** Where a machine other than the head stages a file for it: %USERPROFILE%/dispatch-outbox/<to>/. */
const outboxDirOf = (home: string, to: string): string => join(home, 'dispatch-outbox', to)

/** What the tab shows, and the work in flight. */
export const filesState: {
  received: Received[]
  chosen?: { path: string; size: number }
  target?: string
  said: string[]
  busy: boolean
  waiting: Record<string, number>
  lastLook: number
  shownAt: number
  looking: boolean
} = { received: [], said: [], busy: false, waiting: {}, lastLook: Date.now(), shownAt: 0, looking: false }

/** When this Claude loaded the mod: a first count tells nothing filed before it. */
const STARTED_AT = Date.now()

/** The store key: how many .received.jsonl lines the manager has been told of. */
const FILES_TOLD = 'filedrop.told'

const maxBytesNow = (): number => {
  const mb = moduleSettingOf(FILES_ID, 'maxMB')

  return (typeof mb === 'number' && mb > 0 ? mb : DEFAULT_MAX_MB) * 1024 * 1024
}

/** This machine's entry in network.json, and the machines a file can go to from here. */
export function placesNow(): { self?: Machine; targets: Machine[]; isHead: boolean } {
  const machines = networkNow().machines
  const self = machines.find(isThisMachine)
  const isHead = self?.isHead === true
  // The head sends to each machine with an ssh entry for Windows; any other machine to the head (staged) or, through it, the rest.
  const targets = machines.filter(one => one.id !== self?.id && (isHead ? one.ssh?.os === 'windows' : true))

  return { ...(self === undefined ? {} : { self }), targets, isHead }
}

async function homeOf($: EngineInterface): Promise<string | undefined> {
  return ((await $.env.get('USERPROFILE').catch(() => undefined)) ?? (await $.env.get('HOME').catch(() => undefined))) || undefined
}

/** Appends a filed file to this machine's .received.jsonl. */
async function noteReceived($: EngineInterface, folder: string, one: Received): Promise<void> {
  const path = join(exchangeDirOf(folder), RECEIVED_FILE)
  const old = (await readText($, path)) ?? ''
  await $.fs.write(path, `${old}${old === '' || old.endsWith('\n') ? '' : '\n'}${JSON.stringify(one)}\n`)
}

/** A name not taken in a folder: "name (2).ext" and on. */
async function freeNameOf($: EngineInterface, dir: string, name: string): Promise<string> {
  const dot = name.lastIndexOf('.')
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  for (let n = 1; n < 1000; n++) {
    const path = join(dir, n === 1 ? name : `${base} (${n})${ext}`)
    if (!(await $.fs.exists(path).catch(() => false))) return path
  }

  return join(dir, `${base} ${fileIdOf()}${ext}`)
}

/**
 * Sends a file: from the head straight to the machine; from any other machine, staged for the head (it passes it on).
 * The size limit and the hash first. The result line, for the tab and the send_file tool.
 */
export async function sendFile($: EngineInterface, machineId: string, path: string): Promise<string> {
  const { self, targets, isHead } = placesNow()
  const target = targets.find(one => one.id === machineId || one.name.toLowerCase() === machineId.toLowerCase() || machineWordOf(one) === machineId.toLowerCase())
  if (target === undefined) return `No machine "${machineId}" to send to from here (${targets.map(one => one.id).join(', ') || 'none in network.json'}).`
  const stat = await $.fs.stat(path).catch(() => undefined)
  if (stat === undefined || stat.kind !== 'file') return `Not a file: ${path}`
  if (stat.size > maxBytesNow()) return `Too large: ${sizeTextOf(stat.size)}, the limit is ${sizeTextOf(maxBytesNow())} (dispatch.json "settings": { "filedrop": { "maxMB": … } }).`
  const name = safeNameOf(path)
  const sha256 = await hashOf($, path)
  if (sha256 === undefined) return `Could not read ${name} to hash it.`
  const from = self?.id ?? 'unknown'
  if (isHead) {
    const pushed = await pushFile($, target, path, name, sha256, stat.size, from)

    return pushed.line
  }
  // Not the head: staged in this machine's outbox for the head, which collects it within a minute or so (while its manager runs).
  const home = await homeOf($)
  const head = networkNow().machines.find(one => one.isHead)
  if (home === undefined || head === undefined) return 'No head machine in network.json to collect it.'
  const id = fileIdOf()
  const dir = outboxDirOf(home, target.id)
  await $.fs.copy(path, join(dir, `${id}.bin`))
  await $.fs.write(join(dir, `${id}.json`), JSON.stringify({ name, size: stat.size, sha256, from }))

  return `${target.name}: ${name} (${sizeTextOf(stat.size)}) staged for ${head.name} to collect${target.id === head.id ? '' : ` and pass on`}.`
}

/** The head collects what the PCs staged: each file pulled, its hash checked, filed (or passed on), then taken off the PC. */
export async function collectStaged($: EngineInterface, folder: string): Promise<void> {
  const { self, isHead } = placesNow()
  if (!isHead || self === undefined || filesState.looking) return
  filesState.looking = true
  try {
    for (const machine of networkNow().machines.filter(one => one.id !== self.id && one.ssh?.os === 'windows')) {
      const way = machine.ssh
      if (way === undefined) continue
      const listed = await runOnPc($, way, 'files-list', listOutboxScript, 30_000)
      if (!listed.stdout.includes('OUT-END')) continue
      const staged: Staged[] = stagedOf(listed.stdout)
      filesState.waiting[machine.id] = staged.length
      for (const one of staged) {
        const tmp = join(exchangeDirOf(folder), '.incoming', `${one.id}.part`)
        await $.fs.write(tmp, '')
        const pulled = await sshStep($, way, scpArgvOf(way, outboxRemoteOf(way, one.to, one.id), tmp), COPY_MS)
        const hash = pulled.exitCode === 0 ? await hashOf($, tmp) : undefined
        if (hash !== one.sha256) {
          await $.fs.remove(tmp).catch(() => undefined)
          filesState.said = [`${machine.name}: ${one.name} ${pulled.exitCode === 0 ? 'arrived with another hash: not kept, left on the PC' : `could not be fetched (${whyOf(pulled)})`}`]
          continue
        }
        const fromId = one.from === '' ? machine.id : one.from
        if (one.to !== self.id) {
          // For another machine: passed on, then taken off the PC.
          const target = networkNow().machines.find(m => m.id === one.to)
          const passed = target === undefined ? { ok: false, line: `no machine "${one.to}"` } : await pushFile($, target, tmp, one.name, one.sha256, one.size, fromId)
          await $.fs.remove(tmp).catch(() => undefined)
          filesState.said = [passed.ok ? `${machine.name} → ${passed.line}` : `${machine.name}: ${one.name} for ${one.to} not passed on (${passed.line})`]
          if (!passed.ok) continue
        } else {
          const dir = join(exchangeDirOf(folder), fromId)
          const final = await freeNameOf($, dir, safeNameOf(one.name))
          await $.fs.rename(tmp, final)
          await noteReceived($, folder, { at: new Date().toISOString(), from: fromId, name: final.split(/[\\/]/).pop() ?? one.name, path: final, size: one.size, sha256: one.sha256 })
        }
        await runOnPc($, way, 'files-clear', clearOutboxScript(one.to, one.id), 30_000)
        filesState.waiting[machine.id] = Math.max(0, (filesState.waiting[machine.id] ?? 1) - 1)
      }
    }
  } finally {
    filesState.looking = false
  }
}

/** Tells the manager of each file filed since the last told (one line each), and keeps the count. */
async function tellArrivals($: EngineInterface, received: readonly Received[]): Promise<void> {
  if (!here.isManager) return
  const kept = await $.store.get(FILES_TOLD).catch(() => undefined)
  // Never counted yet (the first run here): what arrived before this Claude started is not told; what arrived since is.
  const told = typeof kept !== 'number' ? received.filter(one => Date.parse(one.at) < STARTED_AT).length : kept > received.length ? 0 : kept
  const machines = networkNow().machines
  // Counted only as each is handed over: one refused (a /dispatch command holds the turn) is told on a later tick.
  let count = told
  for (const one of received.slice(told)) {
    const from = machines.find(m => m.id === one.from)
    const isGiven = await $.prompt.submit({ text: noticeOf(from === undefined ? one.from : machineWordOf(from), one.name, one.size) }).then(
      result => result?.drop === undefined,
      () => false,
    )
    if (!isGiven) break
    count++
  }
  if (count !== kept) await $.store.set(FILES_TOLD, count).catch(() => undefined)
}

/** Reads what the tab shows; on the tick also collects (the head, once a minute) and tells the manager what arrived. */
export async function refreshFiles($: EngineInterface, isTick = false): Promise<void> {
  if (here.folder === undefined) return
  const folder = here.folder
  // Only once this machine is known as the head (the roles are read after the modules on the first pass). Every minute
  // while the tab shows (and at once when it is chosen), else every 5 minutes; the first idle look 5 minutes after the start.
  const isShown = Date.now() - filesState.shownAt < 15_000
  const due = isShown ? OUTBOX_EVERY_MS : OUTBOX_IDLE_MS
  if (placesNow().isHead && Date.now() - filesState.lastLook >= due) {
    filesState.lastLook = Date.now()
    void collectStaged($, folder).then(() => refreshFiles($)).catch(() => undefined)
  }
  const received = receivedOf((await readText($, join(exchangeDirOf(folder), RECEIVED_FILE))) ?? '')
  if (isTick) await tellArrivals($, received)
  if (JSON.stringify(received) === JSON.stringify(filesState.received)) return
  filesState.received = received
  $.ui.invalidate('ui.render')
}

/** Opens a file or folder with the system's opener; where that fails, a line in the tab says so (0.1.38). */
async function openPath($: EngineInterface, path: string): Promise<boolean> {
  const argv = isWindowsPath(path) ? ['powershell', '-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath '${psQuoteOf(path)}'`] : ['open', path]
  const ran = await $.process.run(argv, { timeoutMs: 15_000 }).catch(() => ({ exitCode: -1, stdout: '', stderr: '' }))
  if (ran.exitCode === 0) return true
  filesState.said = [`Could not open ${path} (${whyOf(ran)})`]
  $.ui.invalidate('ui.render')

  return false
}

const psQuoteOf = (text: string): string => text.replace(/'/g, "''")

/** The exchange folder and a folder in it for each other machine of network.json (0.1.38: made before they are opened, as nothing may have arrived yet). */
export function exchangeDirsOf(folder: string): string[] {
  const { self } = placesNow()
  const others = networkNow().machines.filter(one => one.id !== self?.id).map(one => join(exchangeDirOf(folder), one.id))

  return [exchangeDirOf(folder), ...others]
}

/** The command that makes folders where missing: mkdir -p on a Mac; on Windows New-Item -Force, stopping at the first error. */
export function makeDirsArgvOf(dirs: readonly string[]): string[] {
  return dirs.some(isWindowsPath)
    ? ['powershell', '-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; ${dirs.map(dir => `New-Item -ItemType Directory -Force -Path '${psQuoteOf(dir)}' | Out-Null`).join('; ')}`]
    : ['mkdir', '-p', ...dirs]
}

/** [Open folder]: the exchange folder (and each machine's in it) made where missing, then opened; a line where either fails. */
export async function openExchange($: EngineInterface, folder: string): Promise<boolean> {
  const made = await $.process.run(makeDirsArgvOf(exchangeDirsOf(folder)), { timeoutMs: 15_000 }).catch(() => ({ exitCode: -1, stdout: '', stderr: '' }))
  if (made.exitCode !== 0) {
    filesState.said = [`Could not make ${exchangeDirOf(folder)} (${whyOf(made)})`]
    $.ui.invalidate('ui.render')

    return false
  }

  return openPath($, exchangeDirOf(folder))
}

/** The system's file picker: the chosen path, or undefined (cancelled). */
export async function pickFile($: EngineInterface): Promise<string | undefined> {
  const isWindows = here.folder !== undefined && isWindowsPath(here.folder)
  const argv = isWindows
    ? ['powershell', '-NoProfile', '-STA', '-Command', "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = 'Send a file'; if ($d.ShowDialog() -eq 'OK') { [Console]::OutputEncoding = [Text.Encoding]::UTF8; $d.FileName }"]
    : ['osascript', '-e', 'POSIX path of (choose file with prompt "Send a file")']
  const ran = await $.process.run(argv, { timeoutMs: 600_000 }).catch(() => undefined)
  const path = ran?.exitCode === 0 ? ran.stdout.trim().split(/\r?\n/).at(-1)?.trim() : undefined

  return path === undefined || path === '' ? undefined : path
}

/** The FILES tab: Inbox, Send, and what waits on the PCs. */
export function drawFiles($: EngineInterface, e: RenderInput<'Pane'>, room: number): RenderElement {
  const { Box, Text, Button } = $.ui.resolve(e)
  const state = filesState
  // Drawn: the outboxes are looked at every minute while it shows (a tab just chosen gets a look at once).
  if (Date.now() - state.shownAt >= 15_000) state.lastLook = Math.min(state.lastLook, Date.now() - OUTBOX_EVERY_MS)
  state.shownAt = Date.now()
  const { targets, isHead } = placesNow()
  lookAround($, targets.filter(one => one.ssh !== undefined).map(whoOf), () => $.ui.invalidate('ui.render'))
  const machines = networkNow().machines
  const nameOf = (id: string): string => machines.find(one => one.id === id)?.name ?? id
  const inbox = state.received.slice(-10).reverse()
  const time = (at: string): string => {
    const d = new Date(at)
    return Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  const send = (): void => {
    const chosen = state.chosen
    const target = state.target
    if (chosen === undefined || target === undefined || state.busy) return
    state.busy = true
    state.said = [`${nameOf(target)}: sending ${safeNameOf(chosen.path)}…`]
    $.ui.invalidate('ui.render')
    void sendFile($, target, chosen.path)
      .then(line => {
        state.said = [line]
      })
      .catch(error => {
        state.said = [`Not sent: ${error instanceof Error ? error.message : String(error)}`]
      })
      .finally(() => {
        state.busy = false
        $.ui.invalidate('ui.render')
      })
  }
  const choose = (): void => {
    void pickFile($).then(async path => {
      if (path === undefined) return
      const stat = await $.fs.stat(path).catch(() => undefined)
      if (stat?.kind === 'file') state.chosen = { path, size: stat.size }
      $.ui.invalidate('ui.render')
    })
  }
  const waiting = Object.entries(state.waiting).filter(([, n]) => n > 0)
  const sep = here.folder !== undefined && isWindowsPath(here.folder) ? '\\' : '/'
  // The tab as manila folders (0.1.41): ./files/board.tsx lays it out; here its keys become Buttons.
  const view: FilesView = {
    inbox: inbox.map(one => ({ from: nameOf(one.from), at: time(one.at), size: sizeTextOf(one.size), name: one.name })),
    ...(here.folder === undefined ? {} : { folder: `${exchangeDirOf(here.folder)}${sep}` }),
    ...(state.chosen === undefined ? {} : { chosen: `${safeNameOf(state.chosen.path)} (${sizeTextOf(state.chosen.size)})` }),
    targets: targets.map(one => ({ id: one.id, name: one.name, isChosen: state.target === one.id })),
    canSend: state.chosen !== undefined && state.target !== undefined && !state.busy,
    said: state.said.map(line => ({ text: line, isBad: /not |could not|failed|did not|Too large|No machine/i.test(line) })),
    // Connection (0.1.40): per machine a file can go to, what Tailscale says and when ssh last got there.
    connection: targets.filter(one => one.ssh !== undefined).map(one => connectionLineOf(one.name, healthOf(one.id), Date.now())),
    ...(isHead ? { waiting: waiting.length === 0 ? 'Nothing waiting; their outboxes are looked at once a minute.' : waiting.map(([id, n]) => `${nameOf(id)}: ${n} waiting`).join(' · ') } : {}),
  }
  const pressOf = (press: string): { label: string; onPress: () => void } | undefined => {
    if (press === 'files-open-folder') return { label: 'Open folder', onPress: () => void openExchange($, here.folder ?? '') }
    if (press === 'files-choose') return { label: 'Choose…', onPress: choose }
    if (press === 'files-send') return { label: 'SEND', onPress: send }
    if (press.startsWith('files-to-')) {
      const one = targets.find(target => `files-to-${target.id}` === press)
      return one === undefined ? undefined : { label: `To ${one.name}`, onPress: () => { state.target = one.id; $.ui.invalidate('ui.render') } }
    }
    const file = press.startsWith('files-in-') ? inbox[Number(press.slice('files-in-'.length))] : undefined
    return file === undefined ? undefined : { label: `Open ${file.name}`, onPress: () => void openPath($, file.path) }
  }
  const textOf = (run: BoardRun, k: string): RenderElement => (
    <Text key={k} {...(run.colour === undefined ? {} : { color: run.colour })} {...(run.background === undefined ? {} : { backgroundColor: run.background })} {...(run.isBold === true ? { weight: 'bold' as const } : {})}>
      {run.text}
    </Text>
  )

  return (
    <Box key="files-board" flexDirection="column">
      {filesBoardOf(view, room).map((runs, y) => {
        // Runs of one key side by side are one Button.
        const groups: { press?: string; runs: BoardRun[] }[] = []
        for (const run of runs) {
          const last = groups.at(-1)
          if (last !== undefined && run.press !== undefined && last.press === run.press) last.runs.push(run)
          else groups.push({ ...(run.press === undefined ? {} : { press: run.press }), runs: [run] })
        }

        return (
          <Box key={`files-row-${y}`} flexDirection="row">
            {groups.map((group, g) => {
              const key = group.press === undefined ? undefined : pressOf(group.press)
              const texts = group.runs.map((run, r) => textOf(run, `files-${y}-${g}-${r}`))

              return key === undefined || group.press === undefined ? (
                texts
              ) : (
                <Button key={group.press} plain label={key.label} onPress={key.onPress}>
                  {texts}
                </Button>
              )
            })}
          </Box>
        )
      })}
    </Box>
  )
}

/** The manager's tool: send a file to a machine of network.json. */
export const FILES_TOOLS: ToolSpec[] = [
  {
    name: 'send_file',
    description:
      'Sends a file to another machine of network.json (e.g. the company PC): it lands in that machine\'s manager folder, exchange/<this machine>/, its SHA-256 checked on arrival, and that machine\'s manager is told. From the head it goes over ssh at once; from another machine it is staged for the head, which passes it on within a minute or two. Files only (no folders); the size limit is the FILES tab\'s (200 MB unless set).',
    inputSchema: {
      type: 'object',
      properties: {
        machine: { type: 'string', description: 'The machine: its id in network.json (company, home, mac) or its name (Company PC).' },
        path: { type: 'string', description: 'The full path of the file here.' },
      },
      required: ['machine', 'path'],
    },
  },
]

/** The tool's answer. */
export async function filesTool($: EngineInterface, name: string, call: Record<string, unknown>): Promise<string | undefined> {
  if (name !== 'send_file') return undefined
  const [machine, path] = [call.machine, call.path]
  if (typeof machine !== 'string' || typeof path !== 'string' || machine.trim() === '' || path.trim() === '') return 'send_file needs a machine and a path.'

  return sendFile($, machine.trim(), path.trim())
}

/** The FILES module: its tab (a figure in the figure row), its tool, and the manager's rule. */
export function filesModule(): ModuleContract {
  return {
    id: FILES_ID,
    icon: 'F',
    title: 'files',
    label: 'Files',
    pixels: FILES_ICON,
    raised: FILES_RAISED,
    order: 3,
    isDefaultOn: true,
    requires: ['manager'],
    settings: { maxMB: DEFAULT_MAX_MB },
    tools: FILES_TOOLS,
    state: [FILES_TOLD],
    hooks: ['refresh', 'draw', 'tool'],
    words: ['files tab'],
    rules: folder => [
      `- Files from the other machines of network.json land in ${exchangeDirOf(folder)}${isWindowsPath(folder) ? '\\' : '/'}<machine>${isWindowsPath(folder) ? '\\' : '/'} (their SHA-256 checked); each arrival comes to you as one line, "[dispatch] file from <machine>: <name> (<size>)". To send one, call mcp__dispatch__send_file {machine, path}; the person can also use the FILES tab of the DISPATCH pane.`,
    ],
  }
}

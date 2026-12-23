import type { EngineInterface } from 'claude-code'
import type { Machine, SshWay } from '../../core/network'
import type { Who } from '../../core/connection'
import { sshRun, whoOf } from '../../core/connection'
import { networkNow } from '../../core/roles'
import { scriptArgvsOf, sshOptionsOf } from '../../core/switch'
import { isWindowsPath, join, textOfBase64 } from '../../core/util'

// ---- FILES: moving files between the machines of network.json (0.1.36) ----------------
//
// Over ssh from the head (the machine that has an ssh entry for the others), with
// `scp -O` (the legacy SCP protocol: the company PC's sshd has no SFTP subsystem):
//
// - Head to a PC: scp into %USERPROFILE%\dispatch-incoming\<id>.part, then one call
//   checks its SHA-256 and moves it into <its manager folder>\exchange\<head>\<name>
//   (the folder dispatch.json names there, else the user folder), adding a line to
//   exchange\.received.jsonl there (what that machine's mod tells its manager).
// - A PC to the head: the PC's SEND stages the file in %USERPROFILE%\dispatch-outbox\
//   <to>\<id>.bin with <id>.json beside it (name, size, sha256, from); the head looks
//   there once a minute, pulls each with scp, checks the hash, and files it in its own
//   exchange/<from>/ (or passes it on where it is for another machine).
//
// Names travel only inside scripts (base64 on the command line) and meta files: on the
// scp command line there are only ids, so no space or quote reaches a remote shell.

/** The exchange folder in a manager folder. */
export const exchangeDirOf = (folder: string): string => join(folder, 'exchange')

/** The list of files the mod filed (both ways), one JSON line each: what the Inbox shows and the notice counts. */
export const RECEIVED_FILE = '.received.jsonl'

/** A filed file: when, from which machine (its id), its name and where it is, its size and SHA-256. */
export type Received = { at: string; from: string; name: string; path: string; size: number; sha256: string }

/** A file a PC staged for the head: its id there, for which machine, and its meta. */
export type Staged = { id: string; to: string; name: string; size: number; sha256: string; from: string }

/** A machine's name as the notice gives it: "Company PC" → company-pc. */
export const machineWordOf = (machine: Pick<Machine, 'name' | 'id'>): string => (machine.name.trim() === '' ? machine.id : machine.name.trim().toLowerCase().replace(/\s+/g, '-'))

/** A size for people: 412 B, 84 KB, 1.2 MB. */
export function sizeTextOf(bytes: number): string {
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  const mb = bytes / (1024 * 1024)

  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
}

/** The notice the manager gets when a file arrives. */
export const noticeOf = (from: string, name: string, size: number): string => `[dispatch] file from ${from}: ${name} (${sizeTextOf(size)})`

/** A new id for a file in flight: 12 letters and digits. */
export const fileIdOf = (): string => `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`

/** A file name as kept: its last part only, no path, no characters Windows refuses; never empty. */
export function safeNameOf(name: string): string {
  const last = name.split(/[\\/]/).pop() ?? ''
  const clean = last.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/^[. ]+|[. ]+$/g, '')

  return clean === '' ? 'file' : clean.slice(0, 180)
}

/** A text as a PowerShell single-quoted string. */
const psQuote = (text: string): string => `'${text.replace(/'/g, "''")}'`

/** PowerShell: $x, the exchange folder of the manager folder dispatch.json names there (else the user folder). */
const EXCHANGE_PS = "$f = $null; try { $f = (Get-Content -Raw -LiteralPath (Join-Path $env:USERPROFILE '.claude\\dispatch.json') | ConvertFrom-Json).folder } catch { }; if (-not $f) { $f = $env:USERPROFILE }; $x = Join-Path $f 'exchange'"

/** Before a push: the folder scp writes into on the PC. */
export const preparePushScript = "New-Item -ItemType Directory -Force (Join-Path $env:USERPROFILE 'dispatch-incoming') | Out-Null; 'FILE-READY'"

/** After a push: the hash checked on the PC, then the file moved into exchange\<from>\ under a name not taken, and a line added to .received.jsonl. */
export function finishPushScript(id: string, name: string, sha256: string, from: string, size: number): string {
  const safe = safeNameOf(name)
  const dot = safe.lastIndexOf('.')
  const [base, ext] = dot > 0 ? [safe.slice(0, dot), safe.slice(dot)] : [safe, '']

  return [
    "$ProgressPreference='SilentlyContinue'",
    EXCHANGE_PS,
    `$p = Join-Path $env:USERPROFILE ${psQuote(`dispatch-incoming\\${id}.part`)}`,
    "if (-not (Test-Path -LiteralPath $p)) { 'FILE-BAD not there'; exit }",
    '$h = (Get-FileHash -Algorithm SHA256 -LiteralPath $p).Hash',
    `if ($h -ne ${psQuote(sha256)}) { Remove-Item -LiteralPath $p -Force; 'FILE-BAD hash ' + $h; exit }`,
    `$d = Join-Path $x ${psQuote(from)}; New-Item -ItemType Directory -Force $d | Out-Null`,
    `$t = Join-Path $d ${psQuote(safe)}; $n = 2`,
    `while (Test-Path -LiteralPath $t) { $t = Join-Path $d (${psQuote(base)} + ' (' + $n + ')' + ${psQuote(ext)}); $n++ }`,
    'Move-Item -LiteralPath $p -Destination $t',
    `$line = [pscustomobject]@{ at = (Get-Date).ToUniversalTime().ToString('o'); from = ${psQuote(from)}; name = (Split-Path -Leaf $t); path = $t; size = ${size}; sha256 = $h.ToLower() } | ConvertTo-Json -Compress`,
    `[IO.File]::AppendAllText((Join-Path $x '${RECEIVED_FILE}'), $line + [Environment]::NewLine, (New-Object Text.UTF8Encoding $false))`,
    "'FILE-OK ' + $t",
  ].join('\n')
}

/** The head's look at a PC's outbox: one line a staged file, "OUT <id> <base64 of its meta JSON>" (base64: a name in any script survives the console). */
export const listOutboxScript = [
  "$ProgressPreference='SilentlyContinue'",
  "$o = Join-Path $env:USERPROFILE 'dispatch-outbox'",
  "Get-ChildItem -LiteralPath $o -Directory -ErrorAction SilentlyContinue | ForEach-Object { $to = $_.Name; Get-ChildItem -LiteralPath $_.FullName -Filter '*.json' -File | ForEach-Object { $b = [IO.Path]::ChangeExtension($_.FullName, '.bin'); if (Test-Path -LiteralPath $b) { 'OUT ' + $to + ' ' + $_.BaseName + ' ' + [Convert]::ToBase64String([IO.File]::ReadAllBytes($_.FullName)) } } }",
  "'OUT-END'",
].join('\n')

/** A pulled file taken off the PC's outbox. */
export const clearOutboxScript = (to: string, id: string): string =>
  `Remove-Item -LiteralPath (Join-Path $env:USERPROFILE ${psQuote(`dispatch-outbox\\${to}\\${id}.bin`)}), (Join-Path $env:USERPROFILE ${psQuote(`dispatch-outbox\\${to}\\${id}.json`)}) -Force -ErrorAction SilentlyContinue; 'FILE-CLEARED'`


/** The outbox listing read: each staged file with a complete meta; others left out. */
export function stagedOf(stdout: string): Staged[] {
  return stdout.split(/\r?\n/).flatMap(line => {
    const [word, to, id, meta] = line.trim().split(' ')
    if (word !== 'OUT' || to === undefined || id === undefined || meta === undefined || !/^[a-z0-9]{6,24}$/i.test(id) || !/^[A-Za-z0-9._-]{1,32}$/.test(to)) return []
    try {
      const m = JSON.parse(textOfBase64(meta)) as Record<string, unknown>
      const [name, size, sha256, from] = [m.name, m.size, m.sha256, m.from]
      if (typeof name !== 'string' || typeof size !== 'number' || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256) || typeof from !== 'string') return []

      return [{ id, to, name, size, sha256: sha256.toLowerCase(), from }]
    } catch {
      return []
    }
  })
}

/** The .received.jsonl lines, oldest first; a broken line left out. */
export function receivedOf(text: string): Received[] {
  return text.split(/\r?\n/).flatMap(line => {
    try {
      const one = JSON.parse(line) as Received
      return typeof one.name === 'string' && typeof one.from === 'string' && typeof one.size === 'number' ? [one] : []
    } catch {
      return []
    }
  })
}

/** scp -O (the legacy SCP protocol) with the map's fixed options and BatchMode. */
export const scpArgvOf = (way: SshWay, from: string, to: string): string[] => ['scp', '-O', ...sshOptionsOf(way), '-o', 'BatchMode=yes', from, to]

/** Where a pushed file lands before its check, as scp names it (relative to the user folder there). */
export const incomingRemoteOf = (way: SshWay, id: string): string => `${way.user}@${way.address}:dispatch-incoming/${id}.part`

/** A staged file on a PC, as scp names it. */
export const outboxRemoteOf = (way: SshWay, to: string, id: string): string => `${way.user}@${way.address}:dispatch-outbox/${to}/${id}.bin`

type Ran = { exitCode: number; stdout: string; stderr: string }

/** Runs one command; a run that could not start answers exit -1 and why. */
export async function runCommand($: EngineInterface, argv: string[], timeoutMs: number): Promise<Ran> {
  return $.process.run(argv, { timeoutMs }).catch((error: unknown) => ({ exitCode: -1, stdout: '', stderr: error instanceof Error ? error.message : String(error) }))
}

/** The first line that says why, from a run that failed. */
export const whyOf = (ran: Ran): string => (ran.stderr.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '') || ran.stdout.trim().split(/\r?\n/).at(-1) || `exit ${ran.exitCode}`

/** The machine of network.json with that ssh entry, as a step names it (its address where none has it). */
const whoOfWay = (way: SshWay): Who => {
  const machine = networkNow().machines.find(one => one.ssh?.address === way.address)

  return machine === undefined ? { id: way.address, name: way.address, address: way.address } : whoOf(machine)
}

/** One ssh or scp call to a PC, through Tailscale's word and tries again where it failed on the way (0.1.40, hooks/core/connection.tsx). */
export async function sshStep($: EngineInterface, way: SshWay, argv: string[], timeoutMs: number): Promise<Ran> {
  return sshRun($, whoOfWay(way), () => runCommand($, argv, timeoutMs))
}

/** Runs a short script on a PC (the command line in pieces: never standard input); its last calls' answer. */
export async function runOnPc($: EngineInterface, way: SshWay, name: string, script: string, timeoutMs = 60_000): Promise<Ran> {
  const argvs = scriptArgvsOf(way, name, script)
  if (argvs === undefined) return { exitCode: -1, stdout: '', stderr: 'not a plain ssh entry' }
  let ran: Ran = { exitCode: -1, stdout: '', stderr: 'nothing to run' }
  for (const argv of argvs) {
    ran = await sshStep($, way, argv, timeoutMs)
    if (ran.exitCode !== 0) return ran
  }

  return ran
}

/** A file's SHA-256 here (lower case), or undefined. */
export async function hashOf($: EngineInterface, path: string): Promise<string | undefined> {
  const argv = isWindowsPath(path)
    ? ['powershell', '-NoProfile', '-NonInteractive', '-Command', `(Get-FileHash -Algorithm SHA256 -LiteralPath ${psQuote(path)}).Hash`]
    : ['shasum', '-a', '256', path]
  const ran = await runCommand($, argv, 600_000)
  const hash = /\b([0-9a-fA-F]{64})\b/.exec(ran.stdout)?.[1]

  return ran.exitCode === 0 && hash !== undefined ? hash.toLowerCase() : undefined
}

/** How long a copy may take (10 minutes: about 250 MB at the company PC's 0.45 MB/s). */
export const COPY_MS = 600_000

/** Sends a file from the head to a PC: ready the folder there, copy it, check its hash there and file it. The result line. */
export async function pushFile($: EngineInterface, target: Machine, path: string, name: string, sha256: string, size: number, from: string): Promise<{ ok: boolean; line: string }> {
  const way = target.ssh
  if (way === undefined || way.os !== 'windows') return { ok: false, line: `${target.name}: no ssh entry for Windows in network.json` }
  const id = fileIdOf()
  const ready = await runOnPc($, way, `files-${id}`, preparePushScript)
  if (!ready.stdout.includes('FILE-READY')) return { ok: false, line: `${target.name}: not reached (${whyOf(ready)})` }
  const copied = await sshStep($, way, scpArgvOf(way, path, incomingRemoteOf(way, id)), COPY_MS)
  if (copied.exitCode !== 0) return { ok: false, line: `${target.name}: the copy failed (${whyOf(copied)})` }
  const done = await runOnPc($, way, `files-${id}`, finishPushScript(id, name, sha256, from, size))
  const ok = /FILE-OK (.+)/.exec(done.stdout)?.[1]?.trim()
  if (ok === undefined) return { ok: false, line: `${target.name}: ${/FILE-BAD (.+)/.exec(done.stdout)?.[1]?.trim() === undefined ? `not filed (${whyOf(done)})` : `the hash did not match there: removed (${name})`}` }

  return { ok: true, line: `${target.name}: sent ${name} (${sizeTextOf(size)}), hash checked, ${ok}` }
}

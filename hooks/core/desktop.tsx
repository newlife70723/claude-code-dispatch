// ---- Windows: background sessions in the person's desktop session ---------------------------
//
// README, Network map (Switch) and Executors (Windows). On Windows the first `claude --bg`
// (or wake, or attach) starts Claude Code's background service, and every background
// session then runs in the Windows session that started it. Started over SSH, that is
// session 0: no desktop, an elevated token (worktrees owned by Administrators), no
// Credential Manager login. Started from the desktop it is session 1, and an SSH
// `claude attach` still reaches it (its pipes are the user's, not the session's).
// So nothing here starts it over SSH: the manager is woken in the desktop by a scheduled
// task with an Interactive logon (the person's at-logon task, else a one-off one for the
// person's own user, removed right after), and an executor start on a machine whose
// service runs in session 0, or none runs and this process is in session 0, is refused.
// Tried on the company PC (r611): all of it, both ways.
import type { EngineInterface } from 'claude-code'
import { base64Of, encodedCommandOf } from './roles'
import { textOfBase64 } from './util'

/**
 * Where the background service runs, as PowerShell: DispatchService gives its Windows session (s) and the names its
 * running sessions go by (w). By the roster's shape on the company PC (2026-12-23, masked): each worker is keyed by its
 * short id and holds sessionId, dispatch.short, dispatch.sessionId, dispatch.launch.sessionId and dispatch.seed.name
 * (the name it was started with); those alone are taken, each compared whole (0.1.34). Not any text: a session a
 * manager started holds the manager's session id too (dispatch.env, as who launched it), and must not make the manager
 * count as running.
 */
const SERVICE_PS =
  "function DispatchService { try { $j = Get-Content -Raw (Join-Path $env:USERPROFILE '.claude\\daemon\\roster.json') | ConvertFrom-Json; $p = Get-Process -Id $j.supervisorPid -ErrorAction Stop; $w = @($j.workers.PSObject.Properties | ForEach-Object { $v = $_.Value; $_.Name; $v.sessionId; $v.dispatch.short; $v.dispatch.sessionId; $v.dispatch.launch.sessionId; $v.dispatch.seed.name } | Where-Object { $_ -is [string] -and $_ }); [pscustomobject]@{ s = $p.SessionId; w = $w } } catch { $null } }"

/**
 * The background sessions named so, newest first: each keeps ~/.claude/jobs/<id>/state.json
 * (its name, session id and folder) while stopped too; `claude agents` lists only those that run.
 */
const entriesPs = (manager: string): string =>
  `function DispatchEntries { @(Get-ChildItem (Join-Path $env:USERPROFILE '.claude\\jobs') -Directory -ErrorAction SilentlyContinue | ForEach-Object { $f = Join-Path $_.FullName 'state.json'; if (Test-Path -LiteralPath $f) { try { $x = Get-Content -Raw -LiteralPath $f | ConvertFrom-Json; if ($x.name -eq '${manager}' -and $x.backend -eq 'daemon' -and $x.sessionId) { $jid = $_.Name; [pscustomobject]@{ id = $jid; sessionId = $x.sessionId; names = @(@($jid, '${manager}', $x.sessionId, $x.resumeSessionId, $x.daemonShort) | Where-Object { $_ -is [string] -and $_ } | Select-Object -Unique); cwd = $x.cwd; createdAt = [string]$x.createdAt } } } catch { } } } | Sort-Object createdAt -Descending) }`

// A function's list comes back unrolled (one entry: no .Count in PowerShell 5): each call is wrapped in @().
// An entry runs where any name it goes by is one of the roster's, whole (0.1.34): its job id (its short id), the
// manager's name, its session id and the session it resumed. A conversation that moved on keeps the short id.
const RUNNING_PS =
  "function DispatchRunning($d, $m) { if (-not $d) { return @() }; @($m | Where-Object { $e = $_; @($e.names | Where-Object { $d.w -contains $_ }).Count -gt 0 }) }"

/**
 * Which entry of that name is the manager (0.1.33): the one with the most conversation (its transcript the largest),
 * else the oldest. Never simply the newest: a copy started by mistake (a resume of a session that was running starts
 * a copy of it, as four did on 2026-12-23) is newer and nearly empty.
 */
const PICK_PS =
  "function DispatchSize($e) { $f = @(Get-ChildItem (Join-Path $env:USERPROFILE '.claude\\projects') -Directory -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName ($e.sessionId + '.jsonl') } | Where-Object { Test-Path -LiteralPath $_ }); if ($f.Count -gt 0) { (Get-Item -LiteralPath $f[0]).Length } else { 0 } }; function DispatchPick($list) { if (@($list).Count -le 1) { return @($list)[0] }; @(@($list) | Sort-Object @{ Expression = { DispatchSize $_ }; Descending = $true }, @{ Expression = { $_.createdAt }; Descending = $false })[0] }"

/**
 * Which sessions of that name `claude agents --json` lists as running (0.1.54), as PowerShell: only those with a pid
 * whose process is alive. The list also keeps a session the background service retired (idle about an hour: the
 * daemon's "bg retire <id>: idle-prompt"), with no pid and no status; taken as running before 0.1.54, it stopped every
 * later wake (2026-12-24, company-manager 094ee936: "claude agents names it running … but the service roster does not").
 * DispatchListed gives every entry of that name, running or not, for the log.
 */
const listedPs = (manager: string): string =>
  `function DispatchListed { @(try { claude agents --json 2>$null | Out-String | ConvertFrom-Json | ForEach-Object { $_ } | Where-Object { $_.name -eq '${manager}' } } catch { }) }; function DispatchAlive($l) { @($l | Where-Object { $_.pid -and (Get-Process -Id ([int]$_.pid) -ErrorAction SilentlyContinue) }) }`

/** What the wake decides from what it saw (0.1.54): the same steps as wakeScriptOf, in TypeScript, for the tests and the README. */
export type WakeSeen = {
  /** The service's Windows session, or undefined where none runs. */
  service?: number
  /** The names the service's roster runs (DispatchService's w). */
  roster: readonly string[]
  /** The jobs-folder entries of that name (DispatchEntries): each with every name it goes by. */
  entries: readonly { id: string; sessionId: string; names: readonly string[]; cwd: string; size: number; createdAt: string }[]
  /** `claude agents --json`'s entries of that name. */
  listed: readonly { id?: string; pid?: number }[]
  /** The pids that are alive processes. */
  alive: ReadonlySet<number>
}
export type WakeStep = { kind: 'left'; why: string } | { kind: 'resume'; sessionId: string; cwd: string; retired: string[] }
export function wakeStepOf(manager: string, seen: WakeSeen): WakeStep {
  if (seen.service === 0) return { kind: 'left', why: 'the background service runs in session 0' }
  if (seen.entries.length === 0) return { kind: 'left', why: `no background session named ${manager}` }
  if (seen.service !== undefined && seen.entries.some(one => one.names.some(name => seen.roster.includes(name)))) return { kind: 'left', why: 'the service already runs it' }
  const running = seen.listed.filter(one => one.pid !== undefined && seen.alive.has(one.pid))
  if (running.length > 0) return { kind: 'left', why: `claude agents names it running (${running.map(one => one.id ?? '').join(',')}) but the service roster does not` }
  const picked = [...seen.entries].sort((a, b) => b.size - a.size || a.createdAt.localeCompare(b.createdAt))[0]
  if (picked === undefined) return { kind: 'left', why: `no background session named ${manager}` }

  return { kind: 'resume', sessionId: picked.sessionId, cwd: picked.cwd, retired: seen.listed.filter(one => !running.includes(one)).map(one => one.id ?? '') }
}

/** The at-logon task's name for a manager. */
export const wakeTaskOf = (manager: string): string => `dispatch-wake-${manager}`

/**
 * What the wake task runs, in the desktop session: the manager's own conversation (DispatchPick) is resumed where it
 * ran, unless one of that name runs already, by the service's list or by `claude agents` (asked here, in the desktop
 * session, where it starts nothing in session 0), or the service runs in session 0 (left alone: stopping it would
 * end its sessions). Both are asked because a resume of a session that runs starts a copy of it. `claude agents` counts
 * only with a live pid (0.1.54): one the service retired after an idle hour is listed without one, and is resumed.
 */
export function wakeScriptOf(manager: string): string {
  return [
    "$ProgressPreference='SilentlyContinue'",
    // Its own steps (0.1.40), the last one read by the check where the manager did not wake: what the task did.
    `$wl = Join-Path $env:TEMP '${wakeLogName(manager)}'; function WakeLog($text) { try { ((Get-Date).ToString('HH:mm:ss') + ' ' + $text) | Add-Content -LiteralPath $wl -Encoding UTF8 } catch { } }; try { ('began in session ' + (Get-Process -Id $PID).SessionId) | Set-Content -LiteralPath $wl -Encoding UTF8 } catch { }`,
    SERVICE_PS,
    entriesPs(manager),
    RUNNING_PS,
    PICK_PS,
    listedPs(manager),
    '$d = DispatchService',
    "if ($d -and $d.s -eq 0) { WakeLog 'left: the background service runs in session 0'; exit }",
    '$m = @(DispatchEntries)',
    `if ($m.Count -eq 0) { WakeLog 'left: no background session named ${manager}'; exit }`,
    "if (@(DispatchRunning $d $m).Count -gt 0) { WakeLog 'left: the service already runs it'; exit }",
    "if (-not (Get-Command claude -ErrorAction SilentlyContinue)) { WakeLog 'left: claude was not found in the desktop session'; exit }",
    // 0.1.54: running only with a live pid; a session the service retired is listed with none, and is resumed (the same conversation).
    '$all = @(DispatchListed)',
    '$live = @(DispatchAlive $all)',
    "if ($live.Count -gt 0) { WakeLog ('left: claude agents names it running (' + (@($live | ForEach-Object { [string]$_.id }) -join ',') + ') but the service roster does not'); exit }",
    "$gone = @($all | Where-Object { $live -notcontains $_ } | ForEach-Object { [string]$_.id }); if ($gone.Count -gt 0) { WakeLog ('listed without a running process (retired by the service): ' + ($gone -join ',')) }",
    '$e = DispatchPick $m',
    'Set-Location -LiteralPath $e.cwd',
    "WakeLog ('resume ' + $e.id + ' in ' + $e.cwd)",
    'claude --bg --resume $e.sessionId *> $null',
    "WakeLog ('resume ended, exit ' + $LASTEXITCODE)",
  ].join('\n')
}

/** The wake task's own log in %TEMP% on the PC (0.1.40). */
export const wakeLogName = (manager: string): string => `dispatch-wake-${manager}.log`

/** A PowerShell script as -EncodedCommand takes it (UTF-16LE, base64), as SYNC sends its own. */
export const encodedOf = encodedCommandOf

/** The scheduled task's action: a hidden PowerShell that runs the wake script. */
const wakeArgumentOf = (manager: string): string => `-NoProfile -WindowStyle Hidden -EncodedCommand ${encodedOf(wakeScriptOf(manager))}`

/** The Interactive principal of the person's own user (no password, no admin). */
const PRINCIPAL_PS = "New-ScheduledTaskPrincipal -UserId ($env:USERDOMAIN + '\\' + $env:USERNAME) -LogonType Interactive -RunLevel Limited"

/** What the person runs once at the PC, in PowerShell: the at-logon task that wakes the manager in the desktop session. */
export function installScriptOf(manager: string): string {
  return [
    `$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '${wakeArgumentOf(manager)}'`,
    "$t = New-ScheduledTaskTrigger -AtLogOn -User ($env:USERDOMAIN + '\\' + $env:USERNAME)",
    `$p = ${PRINCIPAL_PS}`,
    '$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)',
    `Register-ScheduledTask -TaskName '${wakeTaskOf(manager)}' -Action $a -Trigger $t -Principal $p -Settings $s -Force`,
  ].join('\n')
}

/** And to take it away. */
export const uninstallScriptOf = (manager: string): string => `Unregister-ScheduledTask -TaskName '${wakeTaskOf(manager)}' -Confirm:$false`

/** Where the switch check writes its steps on the PC (0.1.34): the time since its start, in ms, and what it reached. */
export const switchLogOf = (manager: string): string => `%TEMP%\\dispatch-switch-${manager}.log`

/**
 * The steps, as PowerShell: the log is begun anew each check (its first line the time it began), and a failing write
 * is ignored. A check the Mac gave up on leaves its last step there: what it was doing.
 */
const logPs = (manager: string): string =>
  `$log = Join-Path $env:TEMP 'dispatch-switch-${manager}.log'; function DispatchLog($text) { try { ('{0,6} {1}' -f [int]((Get-Date) - $t0).TotalMilliseconds, $text) | Add-Content -LiteralPath $log -Encoding UTF8 } catch { } }; try { ('began ' + $t0.ToString('s')) | Set-Content -LiteralPath $log -Encoding UTF8 } catch { }`

/**
 * A check over ssh that never ends (2026-12-23: checks from the clicks of that day and the day before still ran on the
 * PC, in session 0, hours later) is ended by a watchdog (0.1.34): a hidden PowerShell started apart from it (no handle
 * of the ssh session is passed on), which after that many seconds stops the check, only where that process is still
 * the same one (its start time), and then ends itself.
 */
export const watchdogPs = (seconds: number): string =>
  `try { $me = Get-Process -Id $PID; Start-Process powershell.exe -WindowStyle Hidden -ArgumentList ('-NoProfile -NonInteractive -Command Start-Sleep ${seconds}; $p = Get-Process -Id ' + $PID + ' -ErrorAction SilentlyContinue; if ($p -and $p.StartTime.Ticks -eq ' + $me.StartTime.Ticks + ') { Stop-Process -Id ' + $PID + ' -Force }') | Out-Null } catch { }`

/** The watchdog of the switch check, in seconds: after its own wait (CHECK_BUDGET_S) and well before the Mac gives up. */
export const SWITCH_WATCHDOG_S = 55

/** The watchdog of REMOVE, in seconds: before the Mac gives up on it (60 s). */
export const REMOVE_WATCHDOG_S = 45

/**
 * The switch check's own time, in seconds from its start (0.1.33): it stops waiting for a woken manager then, however
 * slowly it got there, so it answers well within the ssh call's limit (SWITCH_CHECK_MS). Before, it waited 40 s from
 * the wake on, and the call could pass 90 s with no answer.
 */
export const CHECK_BUDGET_S = 40

/**
 * What ⇄ SWITCH runs over SSH before it opens a window (BatchMode, no terminal). Its last
 * line: `SWITCH-OK <id> <old ids, comma-separated>` (the session to attach to, running in
 * the desktop session; the other entries of that name that do not run) or `SWITCH-NO <why>`.
 * It never starts a session itself: where the manager does not run, a one-off task (the
 * person's user, Interactive) with the wake script is made, started and removed (0.1.33: never
 * the at-logon task, which may hold an older script). Of several running, the manager's own
 * conversation is the one attached to (DispatchPick).
 */
export function prepareScriptOf(manager: string): string {
  const atPc = `at the PC, in the manager folder, run: claude --bg --name ${manager}`

  return [
    "$ProgressPreference='SilentlyContinue'",
    '$t0 = Get-Date',
    watchdogPs(SWITCH_WATCHDOG_S),
    logPs(manager),
    SERVICE_PS,
    entriesPs(manager),
    RUNNING_PS,
    PICK_PS,
    "$zero = 'SWITCH-NO its background service runs in Windows session 0 (started over SSH, no desktop): at the PC run claude daemon stop --any, then claude attach the manager there'",
    "DispatchLog 'script read'",
    '$d = DispatchService',
    "DispatchLog ('service: session ' + $(if ($d) { $d.s } else { 'none' }) + ', ' + @($d.w).Count + ' names')",
    'if ($d -and $d.s -eq 0) { $zero; exit }',
    '$m = @(DispatchEntries)',
    "DispatchLog ('entries: ' + (($m | ForEach-Object { $_.id }) -join ','))",
    `if ($m.Count -eq 0) { 'SWITCH-NO no background session named ${manager}: ${atPc}'; exit }`,
    'if (@(DispatchRunning $d $m).Count -eq 0) {',
    // Always a one-off task with this wake script (0.1.33): the logon task on the PC may hold an older one.
    "  $n = 'dispatch-wake-once-' + [guid]::NewGuid().ToString('N').Substring(0, 8)",
    `  $a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '${wakeArgumentOf(manager)}'`,
    `  Register-ScheduledTask -TaskName $n -Action $a -Principal (${PRINCIPAL_PS}) | Out-Null`,
    "  Start-ScheduledTask -TaskName $n; $how = 'a one-off task'; DispatchLog ('woken by ' + $n)",
    `  $until = $t0.AddSeconds(${CHECK_BUDGET_S})`,
    '  do { Start-Sleep 1; $d = DispatchService } until ((@(DispatchRunning $d $m).Count -gt 0) -or ($d -and $d.s -eq 0) -or (Get-Date) -gt $until)',
    "  DispatchLog ('waited: running ' + @(DispatchRunning $d $m).Count)",
    // What the task did and who is at the PC (0.1.40), read before the task is taken away; the Mac says the cause from them (wakeCauseOf).
    '  $ti = Get-ScheduledTaskInfo -TaskName $n -ErrorAction SilentlyContinue',
    '  if ($n) { Unregister-ScheduledTask -TaskName $n -Confirm:$false }',
    '  if ($d -and $d.s -eq 0) { $zero; exit }',
    `  if (@(DispatchRunning $d $m).Count -eq 0) { ${WHY_PS(manager)}; exit }`,
    '}',
    // Of several running (copies), the manager's own conversation.
    '$c = DispatchPick @(DispatchRunning $d $m)',
    "DispatchLog ('attach to ' + $c.id)",
    '$old = @($m | Where-Object { $_.sessionId -ne $c.sessionId -and @(DispatchRunning $d @($_)).Count -eq 0 } | ForEach-Object { $_.id })',
    "'SWITCH-OK ' + $c.id + ' ' + ($old -join ',')",
  ].join('\n')
}

/**
 * The facts of a wake that did not bring the manager up (0.1.40), as one line `SWITCH-WHY <base64 of JSON>`: the task's
 * last result, the wake script's last step, the console user, the desktop sessions with an explorer, quser's text where
 * there is quser (Windows Home has none), the entries of that name, the newest, the names in the service and its session.
 */
const WHY_PS = (manager: string): string =>
  [
    // Only a log the task wrote in this check (not one left from an earlier wake).
    `$wf = Join-Path $env:TEMP '${wakeLogName(manager)}'; $wk = try { if ((Get-Item -LiteralPath $wf -ErrorAction Stop).LastWriteTime -ge $t0) { Get-Content -LiteralPath $wf -Tail 1 } else { '' } } catch { '' }`,
    '$cu = try { [string](Get-CimInstance Win32_ComputerSystem -ErrorAction Stop).UserName } catch { \'\' }',
    '$ex = @(Get-Process explorer -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -gt 0 } | ForEach-Object { $_.SessionId } | Select-Object -Unique)',
    "$qu = try { if (Get-Command quser -ErrorAction SilentlyContinue) { (quser 2>&1 | Out-String) } else { '' } } catch { '' }",
    "$f = [pscustomobject]@{ task = $(if ($ti) { [int64]$ti.LastTaskResult } else { $null }); wake = [string]$wk; user = $cu; desktops = @($ex); quser = [string]$qu; entries = $m.Count; newest = [string]$m[0].id; names = @($d.w).Count; service = $(if ($d) { $d.s } else { $null }) }",
    "'SWITCH-WHY ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($f | ConvertTo-Json -Compress)))",
  ].join('; ')

/** A text's UTF-8 bytes. */
function utf8Of(text: string): Uint8Array {
  const out: number[] = []
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code < 0x80) out.push(code)
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63))
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63))
    else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63))
  }

  return new Uint8Array(out)
}

/** How much of a script's base64 one call carries: its command stays well under cmd.exe's 8191 characters. */
export const PIECE_CHARS = 6000

/**
 * How a script reaches a Windows PC over ssh (0.1.34): in pieces on the command line, never on standard input. A script
 * on standard input ([Console]::In.ReadToEnd() under the PC's sshd) stalled there for good from some size on (2026-12-23:
 * 3.7 KB answered, 6.6 KB and 10 KB never got their end of input), and each such check stayed in session 0. Each call
 * writes its piece (base64 of the UTF-8 text) to %TEMP%\dispatch-<name>.ps1, the first anew; the last also runs the
 * file's text and removes the file (0.1.40). Its words hold no character cmd.exe reads (no " % ^ & | < >): base64, single quotes, $ ( ) ; , . : [ ].
 */
export function scriptCommandsOf(name: string, script: string): string[] {
  const text = base64Of(utf8Of(script))
  const pieces: string[] = []
  for (let at = 0; at < text.length; at += PIECE_CHARS) pieces.push(text.slice(at, at + PIECE_CHARS))
  const file = `(Join-Path $env:TEMP 'dispatch-${name}.ps1')`

  return pieces.map((piece, index) => {
    const write = `$b=[Convert]::FromBase64String('${piece}');$s=[IO.File]::Open(${file},'${index === 0 ? 'Create' : 'Append'}');$s.Write($b,0,$b.Length);$s.Close()`
    // The last also removes the file before it runs its text (0.1.40: the pieces were left in %TEMP%).
    const run = index === pieces.length - 1 ? `;$ProgressPreference='SilentlyContinue';$c=[IO.File]::ReadAllText(${file});Remove-Item -LiteralPath ${file} -ErrorAction SilentlyContinue;Invoke-Expression $c` : ''

    return `powershell -NoProfile -NonInteractive -Command ${write}${run}`
  })
}

/** The attach in the window: only while the service runs in the desktop session (else an attach would start it in session 0). */
export function attachScriptOf(id: string): string {
  return [
    SERVICE_PS,
    '$d = DispatchService',
    "if (-not $d -or $d.s -eq 0) { 'Not attached: the background service does not run in the desktop session. Close this window and press SWITCH again.'; Read-Host 'Enter closes' | Out-Null; exit }",
    `claude attach ${id}`,
  ].join('\n')
}

/** REMOVE: the old entries of that name, each only where it is a background session of that name that does not run. */
export function removeScriptOf(manager: string, ids: readonly string[]): string {
  return [
    "$ProgressPreference='SilentlyContinue'",
    watchdogPs(REMOVE_WATCHDOG_S),
    SERVICE_PS,
    entriesPs(manager),
    RUNNING_PS,
    '$d = DispatchService',
    '$m = @(DispatchEntries)',
    `foreach ($id in @(${ids.map(one => `'${one}'`).join(', ')})) {`,
    '  $e = @($m | Where-Object { $_.id -eq $id })',
    "  if ($e.Count -eq 0) { \"$($id): not a background session of that name, left\"; continue }",
    "  if (@(DispatchRunning $d $e).Count -gt 0) { \"$($id): running, left\"; continue }",
    '  $out = (claude rm $id 2>&1 | Out-String).Trim()',
    '  "$($id): $out"',
    '}',
  ].join('\n')
}

/** A session id as `claude agents` shows it: hex, 8 or more. */
export const isEntryId = (id: string): boolean => /^[0-9a-f]{8,36}$/.test(id)

/** What the check below asks this machine: its own Windows session and the service's. */
export const SELF_PS = `${SERVICE_PS}; $d = DispatchService; 'self=' + (Get-Process -Id $PID).SessionId + ' service=' + $(if ($d) { $d.s } else { 'none' })`

/**
 * Windows only: why a background start or wake here would land in session 0, or undefined.
 * Refused only on what was seen (the service in session 0, or none and this process in
 * session 0); a check that cannot run says nothing.
 */
export async function sessionZeroOf($: EngineInterface): Promise<string | undefined> {
  const ran = await $.process.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedOf(SELF_PS)], { timeoutMs: 20_000 }).catch(() => undefined)
  const seen = /self=(\d+) service=(\d+|none)/.exec(ran?.stdout ?? '')
  if (ran?.exitCode !== 0 || seen === null) return undefined
  const [, self, service] = seen
  if (service === '0') return 'Claude Code\'s background service on this PC runs in Windows session 0 (it was started over SSH): a session started now would land there, with no desktop, no GitHub login and files owned by Administrators. At the PC run `claude daemon stop --any` once nothing runs, then start the manager from the desktop.'
  if (service === 'none' && self === '0') return 'this manager runs in Windows session 0 (over SSH) and no background service runs: a start now would put it, and every background session, in session 0. Start it from the desktop session instead (the manager attached at the PC, or its logon task).'

  return undefined
}

/** What a wake that did not bring the manager up left (0.1.40, WHY_PS). */
export type WakeFacts = { task: number | null; wake: string; user: string; desktops: number[]; quser: string; entries: number; newest: string; names: number; service: number | null }

/** The facts from a `SWITCH-WHY <base64>` line; undefined where the line is not one, or does not read. */
export function wakeFactsOf(line: string): WakeFacts | undefined {
  if (!line.startsWith('SWITCH-WHY ')) return undefined
  try {
    const raw = JSON.parse(textOfBase64(line.slice('SWITCH-WHY '.length))) as Record<string, unknown>
    const num = (value: unknown): number | null => (typeof value === 'number' ? value : null)
    const desktops = Array.isArray(raw.desktops) ? raw.desktops : typeof raw.desktops === 'number' ? [raw.desktops] : []

    return {
      task: num(raw.task),
      wake: typeof raw.wake === 'string' ? raw.wake.trim() : '',
      user: typeof raw.user === 'string' ? raw.user.trim() : '',
      desktops: desktops.filter((one): one is number => typeof one === 'number'),
      quser: typeof raw.quser === 'string' ? raw.quser : '',
      entries: num(raw.entries) ?? 0,
      newest: typeof raw.newest === 'string' ? raw.newest : '',
      names: num(raw.names) ?? 0,
      service: num(raw.service),
    }
  } catch {
    return undefined
  }
}

/** Who quser shows at the PC: per line its user and state (Active, Disc), from its own table (the > of the asking session dropped). */
export function quserUsersOf(text: string): { user: string; session: string; state: string }[] {
  return text
    .split(/\r?\n/)
    .slice(1)
    .map(line => line.replace(/^>/, ' ').trim().split(/\s+/))
    .filter(words => words.length >= 3)
    .map(words => {
      // USERNAME SESSIONNAME ID STATE …; a disconnected session has no SESSIONNAME.
      const isNamed = !/^\d+$/.test(words[1] ?? '')

      return { user: words[0] ?? '', session: isNamed ? words[1] ?? '' : '', state: (isNamed ? words[3] : words[2]) ?? '' }
    })
}

/** A scheduled task's last result in words (Task Scheduler's own codes). */
export function taskResultOf(code: number | null): string {
  if (code === null) return 'the wake task could not be read'
  const hex = `0x${(code >>> 0).toString(16).toUpperCase()}`
  const known: Record<string, string> = {
    '0x0': 'the wake task ran and ended',
    '0x41301': 'the wake task was still running',
    '0x41303': 'the wake task never ran',
    '0x41306': 'the wake task was stopped',
    '0x800710E0': 'Windows refused to run the wake task (0x800710E0: its user has no interactive desktop session)',
    '0x80070002': 'the wake task could not find powershell.exe (0x80070002)',
    '0x1': 'the wake task ended with an error (0x1)',
  }

  return known[hex] ?? `the wake task ended with ${hex}`
}

/**
 * Why the manager did not wake, from the facts the PC sent: "nobody is logged on" only where quser, the console user
 * and the desktop sessions all show nobody; else what the task did and its last step, with the entries and the service.
 */
export function wakeCauseOf(manager: string, facts: WakeFacts): string {
  const active = quserUsersOf(facts.quser).filter(one => /^active$/i.test(one.state))
  const isAnyone = facts.user !== '' || facts.desktops.length > 0 || active.length > 0
  if (!isAnyone) return `${manager} did not wake: nobody is logged on at the PC (no console user, no desktop session${facts.quser === '' ? '' : ', quser shows nobody active'}); it wakes only in a desktop session`
  const who = facts.user !== '' ? facts.user : active[0]?.user ?? 'someone'
  const where = facts.desktops.length > 0 ? `desktop session ${facts.desktops.join(', ')}` : active[0] !== undefined ? `session ${active[0].session || '?'}` : 'a desktop session'
  const step = facts.wake === '' ? 'it wrote no step' : `its last step: ${facts.wake.replace(/^\d\d:\d\d:\d\d /, '')}`

  return `${manager} did not wake although ${who} is logged on (${where}): ${taskResultOf(facts.task)}; ${step}; ${facts.entries} ${facts.entries === 1 ? 'entry' : 'entries'} named ${manager}${facts.newest === '' ? '' : ` (newest ${facts.newest})`}, ${facts.names} ${facts.names === 1 ? 'name' : 'names'} in the background service${facts.service === null ? ' (none runs)' : ` (session ${facts.service})`}`
}

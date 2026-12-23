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
import { encodedCommandOf } from './roles'

/**
 * Where the background service runs, as PowerShell: DispatchService gives its Windows session (s) and every name its
 * running sessions go by in the roster (w): each worker's key and every text it holds, one level down too (0.1.32).
 * Before, w held each worker's sessionId alone; a manager whose conversation id had moved on (a /clear or a hand-off
 * starts a new one) no longer matched its job's, so a running manager was taken for a stopped one, woken in vain and
 * said not to wake ("is the person logged on?"), as on 2026-12-23. A text longer than an id is no name: left out.
 */
const SERVICE_PS =
  "function DispatchService { try { $j = Get-Content -Raw (Join-Path $env:USERPROFILE '.claude\\daemon\\roster.json') | ConvertFrom-Json; $p = Get-Process -Id $j.supervisorPid -ErrorAction Stop; $w = @($j.workers.PSObject.Properties | ForEach-Object { $_.Name; foreach ($v in $_.Value.PSObject.Properties) { if ($v.Value -is [string]) { $v.Value } elseif ($v.Value -is [System.Management.Automation.PSCustomObject]) { foreach ($u in $v.Value.PSObject.Properties) { if ($u.Value -is [string]) { $u.Value } } } } } | Where-Object { $_ -and $_.Length -le 64 }); [pscustomobject]@{ s = $p.SessionId; w = $w } } catch { $null } }"

/**
 * The background sessions named so, newest first: each keeps ~/.claude/jobs/<id>/state.json
 * (its name, session id and folder) while stopped too; `claude agents` lists only those that run.
 */
const entriesPs = (manager: string): string =>
  `function DispatchEntries { @(Get-ChildItem (Join-Path $env:USERPROFILE '.claude\\jobs') -Directory -ErrorAction SilentlyContinue | ForEach-Object { $f = Join-Path $_.FullName 'state.json'; if (Test-Path -LiteralPath $f) { try { $x = Get-Content -Raw -LiteralPath $f | ConvertFrom-Json; if ($x.name -eq '${manager}' -and $x.backend -eq 'daemon' -and $x.sessionId) { [pscustomobject]@{ id = $_.Name; sessionId = $x.sessionId; resume = [string]$x.resumeSessionId; short = [string]$x.daemonShort; cwd = $x.cwd; createdAt = [string]$x.createdAt } } } catch { } } } | Sort-Object createdAt -Descending) }`

// A function's list comes back unrolled (one entry: no .Count in PowerShell 5): each call is wrapped in @().
// An entry runs where any name it goes by (its job id, session id, the session it resumes, its short id) is one of the
// roster's (0.1.32): a conversation id that moved on leaves the job id, which the service keeps.
const RUNNING_PS =
  'function DispatchNames($e) { @($e.id, $e.sessionId, $e.resume, $e.short) | Where-Object { $_ } }; function DispatchRunning($d, $m) { if (-not $d) { return @() }; @($m | Where-Object { $e = $_; @(DispatchNames $e | Where-Object { $d.w -contains $_ }).Count -gt 0 }) }'

/**
 * Which entry of that name is the manager (0.1.33): the one with the most conversation (its transcript the largest),
 * else the oldest. Never simply the newest: a copy started by mistake (a resume of a session that was running starts
 * a copy of it, as four did on 2026-12-23) is newer and nearly empty.
 */
const PICK_PS =
  "function DispatchSize($e) { $f = @(Get-ChildItem (Join-Path $env:USERPROFILE '.claude\\projects') -Directory -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName ($e.sessionId + '.jsonl') } | Where-Object { Test-Path -LiteralPath $_ }); if ($f.Count -gt 0) { (Get-Item -LiteralPath $f[0]).Length } else { 0 } }; function DispatchPick($list) { @(@($list) | Sort-Object @{ Expression = { DispatchSize $_ }; Descending = $true }, @{ Expression = { $_.createdAt }; Descending = $false })[0] }"

/** The at-logon task's name for a manager. */
export const wakeTaskOf = (manager: string): string => `dispatch-wake-${manager}`

/**
 * What the wake task runs, in the desktop session: the manager's own conversation (DispatchPick) is resumed where it
 * ran, unless one of that name runs already, by the service's list or by `claude agents` (asked here, in the desktop
 * session, where it starts nothing in session 0), or the service runs in session 0 (left alone: stopping it would
 * end its sessions). Both are asked because a resume of a session that runs starts a copy of it.
 */
export function wakeScriptOf(manager: string): string {
  return [
    "$ProgressPreference='SilentlyContinue'",
    SERVICE_PS,
    entriesPs(manager),
    RUNNING_PS,
    PICK_PS,
    '$d = DispatchService',
    'if ($d -and $d.s -eq 0) { exit }',
    '$m = @(DispatchEntries)',
    'if ($m.Count -eq 0 -or @(DispatchRunning $d $m).Count -gt 0) { exit }',
    `$live = @(try { claude agents --json 2>$null | Out-String | ConvertFrom-Json | ForEach-Object { $_ } | Where-Object { $_.name -eq '${manager}' } } catch { })`,
    'if ($live.Count -gt 0) { exit }',
    '$e = DispatchPick $m',
    'Set-Location -LiteralPath $e.cwd',
    'claude --bg --resume $e.sessionId *> $null',
  ].join('\n')
}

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
    SERVICE_PS,
    entriesPs(manager),
    RUNNING_PS,
    PICK_PS,
    "$zero = 'SWITCH-NO its background service runs in Windows session 0 (started over SSH, no desktop): at the PC run claude daemon stop --any, then claude attach the manager there'",
    '$d = DispatchService',
    'if ($d -and $d.s -eq 0) { $zero; exit }',
    '$m = @(DispatchEntries)',
    `if ($m.Count -eq 0) { 'SWITCH-NO no background session named ${manager}: ${atPc}'; exit }`,
    'if (@(DispatchRunning $d $m).Count -eq 0) {',
    // Always a one-off task with this wake script (0.1.33): the logon task on the PC may hold an older one.
    "  $n = 'dispatch-wake-once-' + [guid]::NewGuid().ToString('N').Substring(0, 8)",
    `  $a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '${wakeArgumentOf(manager)}'`,
    `  Register-ScheduledTask -TaskName $n -Action $a -Principal (${PRINCIPAL_PS}) | Out-Null`,
    "  Start-ScheduledTask -TaskName $n; $how = 'a one-off task'",
    `  $until = $t0.AddSeconds(${CHECK_BUDGET_S})`,
    '  do { Start-Sleep 1; $d = DispatchService } until ((@(DispatchRunning $d $m).Count -gt 0) -or ($d -and $d.s -eq 0) -or (Get-Date) -gt $until)',
    '  if ($n) { Unregister-ScheduledTask -TaskName $n -Confirm:$false }',
    '  if ($d -and $d.s -eq 0) { $zero; exit }',
    `  if (@(DispatchRunning $d $m).Count -eq 0) { "SWITCH-NO ${manager} did not wake in the desktop session ($how): is the person logged on at the PC? (seen: $($m.Count) of that name, newest $($m[0].id); $(@($d.w).Count) names in the service)"; exit }`,
    '}',
    // Of several running (copies), the manager's own conversation.
    '$c = DispatchPick @(DispatchRunning $d $m)',
    '$old = @($m | Where-Object { $_.sessionId -ne $c.sessionId -and @(DispatchRunning $d @($_)).Count -eq 0 } | ForEach-Object { $_.id })',
    "'SWITCH-OK ' + $c.id + ' ' + ($old -join ',')",
  ].join('\n')
}

/**
 * What ssh runs where a script comes on standard input (a long one would pass the 8191
 * characters cmd.exe takes on a command line, as -EncodedCommand): read it whole, then run it.
 */
export const STDIN_RUNNER = `powershell -NoProfile -NonInteractive -EncodedCommand ${encodedCommandOf("$ProgressPreference='SilentlyContinue'; Invoke-Expression ([Console]::In.ReadToEnd())")}`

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

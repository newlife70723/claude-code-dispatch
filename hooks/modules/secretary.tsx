import type { EngineInterface, RenderElement, RenderInput, ToolSpec } from 'claude-code'
import type { PixelIcon } from '../core/draw'
import type { ExecutorMode } from '../core/types'
import type { ModuleContract, SessionToolCall } from '../shell/registry'
import type { Capability, Proposal, SecretaryRequest, Toggles } from './secretary/logic'
import { AMBER, CALM, GREEN, MUTED, TOOL_PREFIX, TRACK, here } from '../core/constants'
import { fitCells } from '../core/util'
import { logbookOf } from './secretary/logbook'
import { MID_ON_MS, SECRETARY, logSecretary, proposeCapability, registerSecretaryTools, requestSecretary, secretaryDelete, secretaryHere, secretaryNoteOf, secretaryReported, activeOf, approveRequest, catalogOf, inFlightOf, decideProposal, keepSecretaryCurrent, readProposals, readRequests, readToggles, refuseRequest, secretaryDirOf, secretaryLive, setCapability, groupOf, groupsOf } from './secretary/logic'
import { join } from '../core/util'
import { readText } from '../core/config'

/** The blocked red, as the board draws it (kept here: importing board at load time makes a cycle). */
const RED = '#e5534b'

// ---- the secretary tab ------------------------------------------------------------
//
// Top to bottom: requests that wait for a capability that is off (Needs: …
// with Allow once / Keep on / Refuse), proposed capabilities (Approve / Refuse), the
// catalog with each capability's switch, the session and the last requests,
// the last log lines, and the batches in the trash.

/**
 * The Secretary's tab icon: a woman with short hair, head and shoulders, 9 × 10 pixels in half blocks (5 rows, the row a
 * label had under it given to the picture): hair (h), face (s) and eyes (e), a green blouse (g) and a pale scarf (c). It
 * belongs with the Manager's. The clipboard before is in git history up to e862ff4.
 */
export const SECRETARY_ICON: PixelIcon = {
  rows: ['...hhh...', '..hhhhh..', '..hsssh..', '..seses..', '..sssss..', '...sss...', '...sss...', '.ggcscgg.', 'gggcccggg', 'ggggcgggg'],
  palette: { h: '#8a5238', s: '#f3d3a6', e: '#4a2f20', g: '#2f9e6f', c: '#a9efd0' },
}

/** The Secretary under the pointer (0.1.26): the same figure, her left arm up beside her head, the hand (s) at the top. */
export const SECRETARY_RAISED: PixelIcon = {
  rows: ['...hhh..s', '..hhhhh.s', '..hsssh.g', '..seses.g', '..sssss.g', '...sss..g', '...sss.gg', '.ggcscgg.', 'gggcccgg.', 'ggggcggg.'],
  palette: SECRETARY_ICON.palette,
}

/** Its outline, clockwise from the top of the hair, in at the neck, over the shoulder and back: where the busy snake runs (30 pixels, a lap in 7.5 s). */
export const SECRETARY_OUTLINE: readonly (readonly [number, number])[] = [
  [3, 0], [4, 0], [5, 0], [6, 1], [6, 2], [6, 3], [6, 4], [5, 5], [5, 6],
  [6, 7], [7, 7], [8, 8], [8, 9], [7, 9], [6, 9], [5, 9], [4, 9], [3, 9], [2, 9], [1, 9], [0, 9],
  [0, 8], [1, 7], [2, 7], [3, 6], [3, 5], [2, 4], [2, 3], [2, 2], [2, 1],
]

/**
 * What waits for the person in the tab, the badge on the icon: requests waiting
 * for Allow once / Keep on / Refuse, and capability proposals waiting for
 * Approve / Refuse (the only two that ask for a decision; the switches, the
 * recent requests and the trash only show).
 */
export const waitingCountOf = (): number =>
  secretaryState.requests.filter(one => one.status === 'waiting').length + secretaryState.proposals.filter(one => one.status === 'waiting').length

/** The secretary works on a request: its listing says busy, or the mod sent one it has not reported while it runs. */
export const isSecretaryBusy = (): boolean =>
  secretaryState.session === sessionTextOf('working') || (secretaryState.session === sessionTextOf('idle') && inFlightOf(secretaryState.requests, Date.now()) !== undefined)

/** What the tab shows, read on the pane's tick. */
export const secretaryState: {
  catalog: Capability[]
  toggles: Toggles
  requests: SecretaryRequest[]
  proposals: Proposal[]
  log: { at: string; event: string; request?: string; tool?: string; input?: string; capability?: string }[]
  trash: { name: string; items: number }[]
  session: string
  /** The secretary's session id (the running one's, else session.json's); '' before its first start. */
  sessionId: string
} = { catalog: [], toggles: { on: {}, once: [] }, requests: [], proposals: [], log: [], trash: [], session: '', sessionId: '' }

/** The line under the session's state: its id, as the cards show theirs, and how to open it. */
export const sessionIdLineOf = (sessionId: string): string => (sessionId === '' ? '' : `session ${sessionId.slice(0, 8)} · claude attach ${sessionId.slice(0, 8)}`)

/**
 * The secretary's session in words, for the tab: it starts only with the
 * first request the person approves, and a stopped one is woken by the next.
 */
export function sessionTextOf(state: 'new' | 'stopped' | 'working' | 'idle'): string {
  if (state === 'new') return 'Secretary: not started yet; it starts with the first request you approve.'
  if (state === 'stopped') return 'Secretary: stopped; the next request you approve wakes it.'

  return state === 'working' ? 'Secretary: working on a request.' : 'Secretary: idle, waiting for a request.'
}

/** Reads the secretary's files for its tab; on the tick (`isTick`) also keeps its settings current and sends what waits (never when the tab is only chosen: that stays quick). */
export async function refreshSecretary($: EngineInterface, isTick = false): Promise<void> {
  if (here.folder === undefined) return
  const folder = here.folder
  if (isTick) await keepSecretaryCurrent($, folder).catch(() => undefined)
  const dir = secretaryDirOf(folder)
  const log = ((await readText($, join(dir, 'log.jsonl'))) ?? '')
    .split('\n')
    .flatMap(line => {
      try {
        return line.trim() === '' ? [] : [JSON.parse(line) as (typeof secretaryState.log)[number]]
      } catch {
        return []
      }
    })
    .slice(-LOG_KEPT)
  const trash: { name: string; items: number }[] = []
  for (const day of await $.fs.list('E:\\_trash\\secretary').catch(() => [])) {
    if (day.kind !== 'dir') continue
    for (const batch of await $.fs.list(join('E:\\_trash\\secretary', day.name)).catch(() => [])) {
      if (batch.kind !== 'dir') continue
      let items = 0
      try {
        items = (JSON.parse((await readText($, join('E:\\_trash\\secretary', day.name, batch.name, 'manifest.json'))) ?? '{}') as { items?: unknown[] }).items?.length ?? 0
      } catch {
        // a batch with no manifest: no count
      }
      trash.push({ name: `${day.name} ${batch.name}`, items })
    }
  }
  // No secretary folder yet: no session to look for (the session list is a process run, not read on every tick for nothing).
  const hasFolder = await $.fs.exists(dir).catch(() => false)
  const live = hasFolder ? await secretaryLive($, folder).catch(() => undefined) : undefined
  // Its session id, as the cards show theirs: the running one's, else the one session.json keeps (woken by it).
  let keptId = ''
  try {
    keptId = String((JSON.parse((await readText($, join(dir, 'session.json'))) ?? '{}') as { sessionId?: unknown }).sessionId ?? '')
  } catch {
    // no session.json, or a broken one: no id
  }
  // Started once before: its session.json keeps the session it is woken by.
  const wasStarted = hasFolder && (await $.fs.exists(join(dir, 'session.json')).catch(() => false))
  const next = {
    catalog: await catalogOf($, folder),
    toggles: await readToggles($, folder),
    requests: await readRequests($, folder),
    proposals: await readProposals($, folder),
    log,
    trash: trash.slice(-5).reverse(),
    session: sessionTextOf(live === undefined ? (wasStarted ? 'stopped' : 'new') : live.status === 'busy' ? 'working' : 'idle'),
    sessionId: (live?.sessionId ?? keptId).toLowerCase(),
  }
  if (JSON.stringify(next) === JSON.stringify(secretaryState)) return
  Object.assign(secretaryState, next)
  $.ui.invalidate('ui.render')
}

/** How many log lines the tab keeps to page through (0.1.37; 6 before). */
export const LOG_KEPT = 100

/** Where the Log's book stands, kept for the session: entries skipped from the newest. */
const logbook = { offset: 0 }

const RISK_COLOUR = { low: GREEN, mid: AMBER, high: RED } as const

/**
 * Which capability groups are open (0.1.29), kept for the session: all start closed; a click on a
 * group's row opens or closes it; a request first seen waiting opens its capability's group.
 */
const groupsOpen = { open: new Set<string>(), seen: new Set<string>() }

/** Opens the group of each request seen waiting for the first time; a group the person closed after stays closed until a new request. */
export function openGroupsForWaiting(waiting: readonly { id: string; capability: string }[], catalog: readonly Capability[]): void {
  for (const request of waiting) {
    if (groupsOpen.seen.has(request.id)) continue
    groupsOpen.seen.add(request.id)
    const capability = catalog.find(one => one.id === request.capability)
    groupsOpen.open.add(groupOf(capability ?? { id: request.capability, name: request.capability }))
  }
}

/** Starts over: every group closed (a new session). */
export function resetGroupsOpen(): void {
  groupsOpen.open.clear()
  groupsOpen.seen.clear()
}

/** The secretary tab's view. */
export function drawSecretary($: EngineInterface, e: RenderInput<'Pane'>, room: number): RenderElement {
  const { Box, Text, Button } = $.ui.resolve(e)
  const folder = here.folder ?? ''
  const state = secretaryState
  const active = activeOf(state.catalog, state.toggles, Date.now())
  const nameOf = (id: string): string => state.catalog.find(one => one.id === id)?.name ?? id
  const key = (name: string, label: string, colour: string, press: () => void) => (
    <Button key={name} plain label={label} onPress={press}>
      <Text color={colour} weight="bold">{`[${label}]`}</Text>
    </Button>
  )
  const act = (work: Promise<string | void>): void => {
    void work.then(said => {
      if (typeof said === 'string') $.ui.toast(said)
      return refreshSecretary($)
    }).catch(() => undefined)
  }
  const waiting = state.requests.filter(one => one.status === 'waiting')
  const proposals = state.proposals.filter(one => one.status === 'waiting')
  const recent = state.requests.slice(-4).reverse()
  openGroupsForWaiting(waiting, state.catalog)
  /** One capability's row inside an open group: as before 0.1.29, two cells in. */
  const capabilityRow = (capability: Capability) => {
    const isOn = active.has(capability.id)
    const since = state.toggles.on[capability.id]
    const left = capability.risk === 'mid' && since !== undefined && isOn ? Math.max(0, Math.round((MID_ON_MS - (Date.now() - Date.parse(since))) / 60_000)) : undefined
    const keyText = capability.risk === 'high' ? (isOn ? 'once' : '—') : isOn ? 'off' : 'on'

    return (
      <Box key={`cap-${capability.id}`} flexDirection="row" paddingLeft={2}>
        <Text color={isOn ? GREEN : TRACK}>{isOn ? '● ' : '○ '}</Text>
        <Box flexGrow={1} flexShrink={1}>
          <Text color={isOn ? undefined : MUTED}>{fitCells(`${capability.name}${left === undefined ? '' : ` (${left} min left)`}`, Math.max(8, room - 15))}</Text>
        </Box>
        <Text color={RISK_COLOUR[capability.risk]}>{capability.risk.padEnd(5)}</Text>
        {capability.risk === 'high' ? (
          <Text color={TRACK}>{` ${keyText}`.padEnd(6)}</Text>
        ) : (
          <Button key={`toggle-${capability.id}`} plain label={`${isOn ? 'Switch off' : 'Switch on'} ${capability.name}`} onPress={() => act(setCapability($, folder, capability.id, !isOn))}>
            <Text color={isOn ? AMBER : GREEN} weight="bold">{` [${keyText}]`.padEnd(6)}</Text>
          </Button>
        )}
      </Box>
    )
  }
  const neededOf = (name: string): number => waiting.filter(request => groupOf(state.catalog.find(one => one.id === request.capability) ?? { id: request.capability, name: request.capability }) === name).length

  return (
    <Box flexDirection="column">
      {/* Needs first: each request that waits for a capability that is off. */}
      {waiting.map(request => {
        const capability = state.catalog.find(one => one.id === request.capability)
        const isHigh = capability?.risk === 'high'

        return (
          <Box key={`need-${request.id}`} flexDirection="column" borderStyle="round" borderColor={AMBER} paddingX={1} marginBottom={1}>
            <Text color={AMBER} weight="bold">{fitCells(`Needs: ${nameOf(request.capability)}  ← ${request.task} ${request.ref}`, room - 4)}</Text>
            <Text wrap="wrap">{request.what}</Text>
            {request.commands.map((command, at) => (
              <Text key={`need-${request.id}-${at}`} color={MUTED}>{fitCells(`  ${command}`, room - 4)}</Text>
            ))}
            <Box flexDirection="row" columnGap={1}>
              {key(`once-${request.id}`, 'Allow once', GREEN, () => act(approveRequest($, folder, request, 'once')))}
              {!isHigh && key(`on-${request.id}`, 'Keep on', CALM, () => act(approveRequest($, folder, request, 'on')))}
              {key(`refuse-${request.id}`, 'Refuse', RED, () => act(refuseRequest($, folder, request)))}
            </Box>
          </Box>
        )
      })}
      {/* Proposed capabilities: the person's Approve adds one to the catalog, off. */}
      {proposals.map(proposal => (
        <Box key={`proposal-${proposal.id}`} flexDirection="column" borderStyle="round" borderColor={CALM} paddingX={1} marginBottom={1}>
          <Text color={CALM} weight="bold">{fitCells(`Proposal: ${proposal.name} (${proposal.risk}, by ${proposal.by})`, room - 4)}</Text>
          {proposal.rules.map((rule, at) => (
            <Text key={`proposal-${proposal.id}-${at}`} color={MUTED}>{fitCells(`  ${rule}`, room - 4)}</Text>
          ))}
          {proposal.why !== '' && <Text wrap="wrap" color={MUTED}>{proposal.why}</Text>}
          <Box flexDirection="row" columnGap={1}>
            {key(`approve-${proposal.id}`, 'Approve', GREEN, () => act(decideProposal($, folder, proposal, true)))}
            {key(`deny-${proposal.id}`, 'Refuse', RED, () => act(decideProposal($, folder, proposal, false)))}
          </Box>
        </Box>
      ))}
      {/* The catalog in groups (0.1.29), each a row a click opens or closes; inside, each capability's switch (high: once only, from a request). Clicks only: no keys taken. */}
      <Text color={MUTED} weight="bold">Capabilities</Text>
      {groupsOf(state.catalog).flatMap(group => {
        const isOpen = groupsOpen.open.has(group.name)
        const on = group.capabilities.filter(one => active.has(one.id)).length
        const needed = neededOf(group.name)
        const count = `${on} of ${group.capabilities.length} on`
        const needText = needed > 0 ? `${needed} needed  ` : ''
        const head = `${isOpen ? '▾' : '▸'} ${group.name}`
        const gap = Math.max(1, room - [...head].length - needText.length - count.length)
        const row = (
          <Button
            key={`group-${group.name}`}
            plain
            label={`${isOpen ? 'Close' : 'Open'} ${group.name}`}
            onPress={() => {
              if (isOpen) groupsOpen.open.delete(group.name)
              else groupsOpen.open.add(group.name)
              $.ui.invalidate('ui.render')
            }}
          >
            <Text weight="bold">{head}</Text>
            <Text>{' '.repeat(gap)}</Text>
            {needText !== '' && <Text color={AMBER} weight="bold">{needText}</Text>}
            <Text color={on > 0 ? GREEN : MUTED}>{count}</Text>
          </Button>
        )

        return [row, ...(isOpen ? group.capabilities.map(capability => capabilityRow(capability)) : [])]
      })}
      {/* The session and the last requests. */}
      <Box marginTop={1}>
        <Text color={MUTED} weight="bold">Requests</Text>
      </Box>
      {state.session !== '' && (
        <Text color={MUTED} wrap="wrap">
          {state.session}
        </Text>
      )}
      {state.sessionId !== '' && <Text color={MUTED}>{fitCells(sessionIdLineOf(state.sessionId), room)}</Text>}
      {recent.length === 0 && <Text color={MUTED}>No requests yet.</Text>}
      {recent.map(request => (
        <Text key={`request-${request.id}`} color={request.status === 'failed' || request.status === 'refused' ? RED : request.status === 'done' ? GREEN : undefined}>
          {fitCells(`${request.status.padEnd(8)} ${request.task} ${request.ref} · ${request.what}`, room)}
        </Text>
      ))}
      {/* The log as a book page (0.1.37), drawn like the NOTES blackboard; about half the tab's height; it pages with ‹ newer / older › (clicks only) where longer. */}
      {state.log.length > 0 && (() => {
        const height = Math.max(6, Math.floor(((e.props as { scroll?: { bodyRows?: number } }).scroll?.bodyRows ?? 20) / 2))
        const book = logbookOf(state.log, room, height, logbook.offset)
        logbook.offset = book.shown[0]
        const turn = (by: number): void => {
          logbook.offset = Math.max(0, logbook.offset + by)
          $.ui.invalidate('ui.render')
        }

        return (
          <Box key="log-book" flexDirection="column" marginTop={1}>
            {book.rows.map((runs, y) => (
              <Box key={`log-book-row-${y}`} flexDirection="row">
                {runs.map((run, r) => (
                  <Text key={`log-book-${y}-${r}`} {...(run.colour === undefined ? {} : { color: run.colour })} {...(run.background === undefined ? {} : { backgroundColor: run.background })} {...(run.isBold === true ? { weight: 'bold' as const } : {})}>
                    {run.text}
                  </Text>
                ))}
              </Box>
            ))}
            {book.pages > 1 && (
              <Box key="log-book-turn" flexDirection="row" columnGap={2}>
                {book.page > 1 ? (
                  <Button key="log-newer" plain label="Newer log entries" onPress={() => turn(-book.perPage)}>
                    <Text color={MUTED}>‹ newer</Text>
                  </Button>
                ) : (
                  <Text color={TRACK}>‹ newer</Text>
                )}
                {book.page < book.pages ? (
                  <Button key="log-older" plain label="Older log entries" onPress={() => turn(book.perPage)}>
                    <Text color={MUTED}>older ›</Text>
                  </Button>
                ) : (
                  <Text color={TRACK}>older ›</Text>
                )}
              </Box>
            )}
          </Box>
        )
      })()}
      {/* The trash batches (E:\_trash\secretary), newest first; nothing is purged. */}
      {state.trash.length > 0 && (
        <Box marginTop={1}>
          <Text color={MUTED} weight="bold">Trash E:\_trash\secretary</Text>
        </Box>
      )}
      {state.trash.map(batch => (
        <Text key={`trash-${batch.name}`} color={MUTED}>
          {fitCells(`${batch.name} · ${batch.items} items`, room)}
        </Text>
      ))}
    </Box>
  )
}

/** The secretary module (tab). */
/** The secretary's section of the session's rules (session mode only): how the manager asks it for outward work. Off, the rules do not mention it. */
export function secretaryRuleSections(_folder: string, mode: ExecutorMode): string[] {
  if (mode !== 'session') return []

  return [
    '## The secretary',
    `- Executors are denied outward and privileged work (deletes, az, Jira and Confluence writes, mail, package installs). When one reports it needs such a thing, tell the person what and why; on their go-ahead call ${TOOL_PREFIX}request_secretary with the task, its "#<n>", what, the exact commands and the catalog capability. The person approves those exact commands in the mod's own question, or, where the capability is off, in the secretary tab (Allow once / Keep on / Refuse): never relay a "yes" yourself. The secretary's report comes back as "[dispatch] Report from secretary"; tell the person, and send the result to the task's executor.`,
    `- A capability not in the catalog: propose it with ${TOOL_PREFIX}propose_capability (its exact rules); the person approves it in the secretary tab. The secretary is no task: no row in tasks.md. Commit and push never go through it (✓ / ↑).`,
    '',
  ]
}

/**
 * The Secretary's tools for the manager session (session mode): registered
 * while the Secretary is on, answered by serveTool (core/reports.tsx). The
 * secretary session's own tools (secretary_delete, propose_capability) are
 * registered in that session (core/secretary.tsx).
 */
export const SECRETARY_MANAGER_TOOLS: ToolSpec[] = [
  {
    name: 'request_secretary',
    description:
      'Asks the secretary (a background session of its own) to do outward or privileged work an executor may not: Azure uploads, Jira writes, deletes under E:\\ (moved to a trash), mail and the like. The person approves the exact commands in the mod\'s own question, or, where the capability is off, in the secretary tab (Allow once / Keep on / Refuse). The report comes back as "[dispatch] Report from secretary".',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'The task the request is for (its id), or "-".' },
        ref: { type: 'string', description: 'The reference number it answers, "#<n>".' },
        what: { type: 'string', description: 'What to do and why, in a sentence, for the person.' },
        commands: { type: 'array', items: { type: 'string' }, description: 'The exact commands, one each: a Bash command; a tool call as its full name, a space, then its arguments as JSON (e.g. mcp__claude_ai_Atlassian_Rovo__editJiraIssue {"cloudId":"…","issueIdOrKey":"ABC-1","fields":{…}}), where a long body (such as ADF) may be given as the string "file:<full path>" of a file the secretary reads and passes in; or for a delete the full paths under E:\\.' },
        capability: { type: 'string', description: 'The catalog id it needs: jira-read, jira-comment, jira-edit, jira-create, jira-worklog, confluence-edit, mail-draft, mail-send, az-read, az-upload, az-any, delete-e, pkg-install, or one the person added.' },
      },
      required: ['what', 'commands', 'capability'],
    },
  },
  {
    name: 'propose_capability',
    description: 'Proposes a new capability for the secretary\'s catalog (a name, its exact rules, a risk, why); the person approves or refuses it in the secretary tab.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Its name for the pane (Chinese is fine).' },
        rules: { type: 'array', items: { type: 'string' }, description: 'Bash(<command prefix>:*), exact mcp__<server>__<tool> names, or WebFetch(domain:<host>).' },
        risk: { type: 'string', enum: ['low', 'mid', 'high'] },
        why: { type: 'string', description: 'Which request needs it.' },
      },
      required: ['name', 'rules'],
    },
  },
]

/** The manager's call of one of its tools (request_secretary, propose_capability). */
export async function secretaryTool($: EngineInterface, name: string, call: Record<string, unknown>): Promise<string | undefined> {
  if (name === 'request_secretary') return requestSecretary($, call)
  if (name === 'propose_capability') return proposeCapability($, call, 'manager')

  return undefined
}

/** The secretary session started: its own tools. */
export async function secretarySessionStarted($: EngineInterface, _session: string): Promise<void> {
  await registerSecretaryTools($)
}

/** A prompt in the secretary session: which request it works on now (for its log), and what its model reads with every prompt. */
export async function secretarySessionPrompt(_$: EngineInterface, _session: string, text: string): Promise<string[]> {
  if (here.folder === undefined) return []
  const asked = /\[secretary\] request (r[0-9a-z]+)/i.exec(text)?.[1]
  if (asked !== undefined) secretaryHere.request = asked

  return [secretaryNoteOf(here.folder)]
}

/** A tool call in the secretary session: its own tools answered here (secretary_delete, propose_capability); any other runs. */
export async function secretarySessionTool($: EngineInterface, _session: string, tool: string, call: Record<string, unknown>): Promise<string | undefined> {
  if (tool === `${TOOL_PREFIX}secretary_delete`) return secretaryDelete($, call).catch((error: unknown) => `dispatch: ${String(error)}`)
  if (tool === `${TOOL_PREFIX}propose_capability`) return proposeCapability($, call, 'secretary').catch((error: unknown) => `dispatch: ${String(error)}`)

  return undefined
}

/** Every tool call of the secretary session goes into its log (by the mod, not the model). */
export async function secretarySessionToolDone($: EngineInterface, _session: string, done: SessionToolCall): Promise<void> {
  if (here.folder === undefined) return
  const input = JSON.stringify(Object.fromEntries(Object.entries(done.call).filter(([key]) => !['tool', 'agentId', 'toolUseId'].includes(key)))).slice(0, 400)
  await logSecretary($, here.folder, { event: 'tool', request: secretaryHere.request ?? '-', tool: done.tool, input, denied: done.deny, result: done.result.slice(0, 300) })
}

/** A secretary report, routed here by owner: what the manager reads, whole (the secretary has no card to hold it on). */
export async function secretarySessionReport(_$: EngineInterface, session: string, answer: string): Promise<string> {
  return `[dispatch] Report from ${session} (its executor session):\n\n${answer.trim() === '' ? '(an empty final message)' : answer.trim()}`
}

/** A secretary report reached the manager: its request is done (or failed), and the next one goes. */
export async function secretarySessionReported($: EngineInterface, _session: string, answer: string): Promise<void> {
  if (here.folder !== undefined) await secretaryReported($, here.folder, answer)
}

/** The person was given a trust window for the secretary's folder: the secretary is tried again at the next look, not after the usual wait. */
export async function secretaryTrustOpened(_$: EngineInterface, _session: string): Promise<void> {
  secretaryHere.triedAt = 0
}

export function secretaryModule(): ModuleContract {
  // On by default. It needs the Manager: its requests come from the manager session (request_secretary), its reports go back to it.
  return { id: 'secretary', icon: 'S', title: 'secretary', label: 'Secretary', pixels: SECRETARY_ICON, raised: SECRETARY_RAISED, order: 1, isDefaultOn: true, requires: ['manager'], ruleSections: secretaryRuleSections, badge: waitingCountOf, outline: SECRETARY_OUTLINE, busy: isSecretaryBusy, tools: SECRETARY_MANAGER_TOOLS,
    hooks: ['refresh', 'draw', 'tool', 'sessionStarted', 'sessionPrompt', 'sessionTool', 'sessionToolDone', 'sessionReport', 'sessionReported', 'trustOpened'],
    sessions: folder => [{ id: SECRETARY, folder: secretaryDirOf(folder), afterTrust: 'Then the mod starts the secretary and sends the waiting request by itself (within a few minutes).' }],
    words: ['secretary', 'secretary_delete'],
  }
}

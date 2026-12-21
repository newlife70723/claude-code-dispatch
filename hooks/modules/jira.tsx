import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'
import type { PixelIcon } from '../core/draw'
import type { ModuleContract } from '../shell/registry'
import { AMBER, MUTED, here } from '../core/constants'
import { readText } from '../core/config'
import { fitCells, join } from '../core/util'
import { errorTextOf } from '../core/refs'

// ---- the jira tab ---------------------------------------------------------------
//
// v1 reads <manager>\modules\jira\tickets.json, which the manager writes when
// the person asks ("refresh jira"), with its own Atlassian connector: no token
// in the mod. Format:
//   { "at": "<ISO time>", "query": "<the JQL used>",
//     "tickets": [{ "key": "IUW-2011", "summary": "…", "status": "In Progress",
//                   "assignee": "…", "updated": "<ISO time>", "url": "https://…" }] }
// key, summary and status are needed; the rest is optional.

export type Ticket = { key: string; summary: string; status: string; assignee?: string; updated?: string; url?: string }
export type JiraData = { at?: string; query?: string; tickets: Ticket[] }

/** Where the manager writes the tickets for the jira tab. */
export const jiraFileOf = (folder: string): string => join(folder, 'modules', 'jira', 'tickets.json')

/** The jira tab's state: the file as last read (undefined: none yet), or why it could not be read. */
export const jiraState: { data?: JiraData; problem?: string } = {}

/** A tickets.json read: the tickets with key, summary and status (others left out), or why not. */
export function jiraDataOf(text: string): { data: JiraData } | { problem: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return { problem: `not valid JSON (${errorTextOf(error)})` }
  }
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray((parsed as { tickets?: unknown }).tickets)) return { problem: 'no "tickets" list' }
  const raw = parsed as { at?: unknown; query?: unknown; tickets: unknown[] }
  const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
  const tickets = raw.tickets.flatMap(one => {
    if (one === null || typeof one !== 'object') return []
    const t = one as Record<string, unknown>
    const [key, summary, status] = [textOf(t.key), textOf(t.summary), textOf(t.status)]
    if (key === undefined || summary === undefined || status === undefined) return []
    const [assignee, updated, url] = [textOf(t.assignee), textOf(t.updated), textOf(t.url)]

    return [{ key, summary, status, ...(assignee === undefined ? {} : { assignee }), ...(updated === undefined ? {} : { updated }), ...(url === undefined ? {} : { url }) }]
  })
  const [at, query] = [textOf(raw.at), textOf(raw.query)]

  return { data: { tickets, ...(at === undefined ? {} : { at }), ...(query === undefined ? {} : { query }) } }
}

/** Reads tickets.json into the tab's state; redraws where it changed. */
export async function refreshJira($: EngineInterface): Promise<void> {
  if (here.folder === undefined) return
  const text = await readText($, jiraFileOf(here.folder))
  const read = text === undefined ? {} : jiraDataOf(text)
  const next = 'data' in read ? { data: read.data } : 'problem' in read ? { problem: read.problem } : {}
  if (JSON.stringify(next) === JSON.stringify(jiraState)) return
  delete jiraState.data
  delete jiraState.problem
  Object.assign(jiraState, next)
  $.ui.invalidate('ui.render')
}

/** The jira tab: the tickets, one row each, cut by terminal cells; or how the file gets filled; or why it could not be read. */
export function drawJira($: EngineInterface, e: RenderInput<'Pane'>, room: number): RenderElement {
  const { Box, Text } = $.ui.resolve(e)
  const path = here.folder === undefined ? 'tickets.json' : jiraFileOf(here.folder)
  if (jiraState.problem !== undefined) {
    return (
      <Box flexDirection="column">
        <Text color={AMBER} wrap="wrap">{`${path} could not be read: ${jiraState.problem}`}</Text>
      </Box>
    )
  }
  const data = jiraState.data
  if (data === undefined || data.tickets.length === 0) {
    return (
      <Box flexDirection="column">
        <Text color={MUTED} wrap="wrap">{data === undefined ? 'No tickets yet.' : 'No tickets in the last refresh.'}</Text>
        <Text color={MUTED} wrap="wrap">{`Ask the manager "refresh jira": it reads Jira with its connector and writes ${path}.`}</Text>
      </Box>
    )
  }
  const keyCells = Math.max(...data.tickets.map(one => one.key.length))
  const head = [data.query, data.at === undefined ? undefined : `updated ${data.at.replace('T', ' ').slice(0, 16)}`].filter(one => one !== undefined).join(' · ')

  return (
    <Box flexDirection="column">
      {head !== '' && <Text color={MUTED}>{fitCells(head, room)}</Text>}
      {data.tickets.map((one, at) => (
        <Box key={`ticket-${at}`} flexDirection="row">
          <Text weight="bold">{one.key.padEnd(keyCells + 1)}</Text>
          <Text color={MUTED}>{fitCells(`${one.status} · ${one.summary}`, Math.max(8, room - keyCells - 1))}</Text>
        </Box>
      ))}
    </Box>
  )
}

/** The jira tab's icon: 8 × 8 pixels in half blocks (8 cells × 4 rows), one colour: a blue tile, three chevrons stepping down to the left and the corners left empty. */
/** The Jira tab icon, 8 × 8 pixels with an empty pixel row above and below (as high as the others, 5 rows), two tones: the mark (B) lit along its top and left edge (L). The one-colour drawing is in git history up to 6c474aa. */
export const JIRA_ICON: PixelIcon = {
  rows: ['........', '.LLLLLL.', 'LLLL...B', 'LBBBBB.B', 'LB...B.B', 'LBBB.BBB', 'L..B.BBB', 'LB.BBBBB', '.BBBBBB.', '........'],
  palette: { B: '#2f6fe4', L: '#8fb4f5' },
}

/** The jira module: the tab, its refresh, and the manager's rule for filling it. */
export function jiraModule(): ModuleContract {
  return {
    id: 'jira',
    icon: 'J',
    title: 'jira',
    label: 'Jira',
    pixels: JIRA_ICON,
    // Off by default (dispatch.json "modules": { "jira": true } turns it on). Its tickets need nothing else; a task made from a ticket needs the Manager.
    order: 2,
    isDefaultOn: false,
    features: [
      { id: 'tickets', title: 'list and refresh tickets', requires: [] },
      { id: 'task-from-ticket', title: 'make a task from a ticket', requires: ['manager'] },
    ],
    hooks: ['refresh', 'draw'],
    words: ['jira tab', 'tickets.json'],
    rules: folder => [
      `- The DISPATCH pane's jira tab shows ${jiraFileOf(folder)}. When the person asks to refresh jira (or about their tickets), read Jira with your Atlassian connector (a JQL the person agrees, e.g. their open tickets) and write that file as {"at": "<ISO time>", "query": "<the JQL>", "tickets": [{"key", "summary", "status", "assignee", "updated", "url"}]} (key, summary and status needed). Never put a token or password in it.`,
    ],
  }
}

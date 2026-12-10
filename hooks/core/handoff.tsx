import type { EngineInterface } from 'claude-code'
import { dirOf, handoffText, isInManager, taskPrefix } from './board'
import { readText } from './config'
import { HANDOFF_CHOICE, HANDOFF_GLYPH, MADE_BY_DISPATCH, here } from './constants'
import { fillOf } from './context'
import { taskOfAgent } from './refs'
import { join, keyOf } from './util'

/** Looks whether the hand-off mod is there (as the dashboard mod does: its /handoff is listed); redraws where that changed. */
export async function findHandoff($: EngineInterface): Promise<void> {
  const commands = await $.command.list().catch(() => [])
  const has = commands.some(one => one.name === 'handoff' || one.name.endsWith(':handoff'))
  if (has === here.hasHandoff) return
  here.hasHandoff = has
  $.ui.invalidate('ui.render')
}

/** Keeps the person's answer about hand-off, and redraws. */
export async function chooseHandoff($: EngineInterface, choice: 'on' | 'off'): Promise<void> {
  here.handoffChoice = choice
  $.ui.invalidate('ui.render')
  await $.store.set(HANDOFF_CHOICE, choice).catch(() => undefined)
}

/** The 🤝 key shows: the hand-off mod is there and the person said yes to it. */
export const isHandoffOn = (): boolean => here.isManager && here.hasHandoff && here.handoffChoice === 'on'

/**
 * Whether the hand-off mod has settings for `repo`: an entry of
 * ~/.claude/hand-off-places.json whose key is that folder (as the hand-off mod
 * keys it: lower case, no trailing slash; matched by keyOf, so ignoring case,
 * slash direction and a trailing slash, as the executor rule says), naming a
 * notes folder. Read only.
 */
export function hasHandoffSettings(places: string, repo: string): boolean {
  try {
    const kept = JSON.parse(places) as Record<string, unknown>
    const entry = Object.entries(kept).find(([key]) => keyOf(key) === keyOf(repo))?.[1]
    if (typeof entry === 'string') return entry !== ''
    const folder = entry !== null && typeof entry === 'object' ? (entry as { folder?: unknown }).folder : undefined

    return typeof folder === 'string' && folder !== ''
  } catch {
    return false
  }
}

/**
 * A task folder (in the task root) has its own hand-off settings only once the
 * person saved them in hand-off's setup: an entry the hand-off mod wrote (it
 * always writes `exchanges`, and never the mod's mark). The entry the mod made
 * at the executor's start, or an older one with the folder alone, is not that.
 */
export function isTaskHandoffSet(places: string, dir: string): boolean {
  const raw = placesEntryOf(places, dir)
  if (raw === '') return false
  const entry = JSON.parse(raw) as unknown
  if (entry === null || typeof entry !== 'object') return false
  const one = entry as { folder?: unknown; exchanges?: unknown; madeBy?: unknown }

  return typeof one.folder === 'string' && one.folder !== '' && one.madeBy !== MADE_BY_DISPATCH && typeof one.exchanges === 'number'
}

/** The raw entry `repo` has in the places file ('' where none): what the setup key compares before and after. */
export function placesEntryOf(places: string, repo: string): string {
  try {
    const kept = JSON.parse(places) as Record<string, unknown>
    const entry = Object.entries(kept).find(([key]) => keyOf(key) === keyOf(repo))?.[1]

    return entry === undefined ? '' : JSON.stringify(entry)
  } catch {
    return ''
  }
}

/**
 * The settings in a few words, for the executor: `notes E:\repo\hand-off ·
 * last 10 steps · 5 commits`, with the hand-off mod's defaults where the entry
 * leaves them out. Undefined: no entry.
 */
export function settingsSummaryOf(places: string, repo: string): string | undefined {
  const parts = settingsPartsOf(places, repo)
  if (parts === undefined) return undefined

  return `notes ${parts.folder} · ${parts.steps} · ${parts.commits}${parts.auto === undefined ? '' : ` · auto at ${parts.auto}%`}`
}

/**
 * A repo's hand-off settings in words, the hand-off mod's defaults where the
 * entry leaves them out: its notes folder, `last 10 steps`, `5 commits`, and
 * the auto fill (undefined: off). Undefined: no entry.
 */
export function settingsPartsOf(places: string, repo: string): { folder: string; steps: string; commits: string; auto: number | undefined } | undefined {
  const raw = placesEntryOf(places, repo)
  if (raw === '') return undefined
  const entry = JSON.parse(raw) as unknown
  const one = (typeof entry === 'string' ? { folder: entry } : entry) as { folder?: unknown; exchanges?: unknown; commits?: unknown; auto?: unknown }
  const exchanges = typeof one.exchanges === 'number' ? one.exchanges : 10
  const commits = typeof one.commits === 'number' ? one.commits : 5

  return {
    folder: typeof one.folder === 'string' ? one.folder : '?',
    steps: exchanges === 0 ? 'all steps' : exchanges < 0 ? 'no steps' : `last ${exchanges} steps`,
    commits: commits <= 0 ? 'no commits' : `${commits} commits`,
    auto: typeof one.auto === 'number' && one.auto > 0 ? one.auto : undefined,
  }
}

/** The note an executor reads after a tool result once its context reached the task's auto hand-off fill. */
export const autoHandoffNote = (fill: number, auto: number): string =>
  `[dispatch] Your context is ${fill}% full, and this task has auto hand-off at ${auto}%. Hand off now, as your rules say: write the hand-off note the usual way and return STATUS: HANDED_OFF.`

/**
 * The auto hand-off note for an executor running as its own background
 * session (session mode), or undefined. The manager never sees that session's
 * tool calls, so the executor's own copy of the mod checks: its context fill
 * ($.session.usage, the number ctx.json keeps) against the auto fill of the
 * task's hand-off place (its task folder in the task root, else its repo),
 * read from the places file on each call. Once per crossing, as autoNoteFor:
 * again only after the fill fell below it (a hand-off's /clear) and rose back.
 * Not gated on the pane's hand-off choice, which is the manager's.
 */
export async function selfAutoNote($: EngineInterface, id: string): Promise<string | undefined> {
  const folder = handoffPlaceOf(id).folder
  if (folder === undefined) return undefined
  const auto = settingsPartsOf((await readPlaces($).catch(() => undefined)) ?? '{}', folder)?.auto
  if (auto === undefined) return undefined
  const fill = (await $.session.usage().catch(() => undefined))?.context.percent
  if (fill === undefined || fill === null || !Number.isFinite(fill)) return undefined
  const rounded = Math.max(0, Math.min(100, Math.round(fill)))
  if (rounded < auto) {
    here.selfAutoSaid = false

    return undefined
  }
  if (here.selfAutoSaid) return undefined
  here.selfAutoSaid = true

  return autoHandoffNote(rounded, auto)
}

/**
 * The auto hand-off note for the agent that just used a tool, or undefined.
 * Only for a dispatch executor (type dispatch:executor, found as a task's by taskOfAgent) whose
 * task's repo has hand-off settings with an auto fill, while hand-off is on,
 * and only once per crossing: said when the context (as its last model
 * response measured it) first reaches the fill, again only after it fell
 * below it and rose back. No settings, auto off, another agent: never.
 */
export async function autoNoteFor($: EngineInterface, agentId: string): Promise<string | undefined> {
  if (!isHandoffOn()) return undefined
  const tokens = here.agentTokens.get(agentId)
  if (tokens === undefined) return undefined
  const agents = await $.agent.list().catch(() => [])
  const agent = agents.find(one => one.id === agentId)
  if (agent === undefined || agent.type !== 'dispatch:executor') return undefined
  const task = await taskOfAgent($, agent, agents)
  const repo = task === undefined ? undefined : here.board.repos[task.id]
  const auto = repo === undefined ? undefined : settingsPartsOf(here.places, repo)?.auto
  const fill = auto === undefined ? undefined : await fillOf($, tokens, agentId)
  if (auto === undefined || fill === undefined) return undefined
  if (fill < auto) {
    here.autoSaid.delete(agentId)

    return undefined
  }
  if (here.autoSaid.has(agentId)) return undefined
  here.autoSaid.add(agentId)

  return autoHandoffNote(fill, auto)
}

/** Reads the places file again while hand-off is on, for the open card's HAND-OFF panel; redraws where it changed. */
export async function checkPlaces($: EngineInterface): Promise<void> {
  if (!isHandoffOn()) return
  const places = (await readPlaces($).catch(() => undefined)) ?? '{}'
  if (places === here.places) return
  here.places = places
  $.ui.invalidate('ui.render')
}

/** What the setup key puts in the prompt once the repo's settings changed: the manager relays it by the "[<id>]" rule. */
const settingsChangedText = (id: string, summary: string): string => `${taskPrefix(id)}hand-off settings changed: ${summary}`

/** How long the setup key watches for a save, at most (a setup cancelled while drawn in the band is never heard closing). */
const SETUP_WATCH_MS = 10 * 60_000

/**
 * The setup key pressed: hand-off's popup opens for the task's repo, and the
 * pane watches that repo's entry in the places file (as it stood before) until
 * it changes, the popup closes, or SETUP_WATCH_MS pass.
 */
export async function changeHandoffSettings($: EngineInterface, id: string, repo: string): Promise<void> {
  const before = placesEntryOf((await readPlaces($)) ?? '{}', repo)
  here.setupWatch = { id, repo, before, until: Date.now() + SETUP_WATCH_MS }
  await openHandoffSetup($, repo)
}

/**
 * Looks whether the watched repo's settings changed. Changed: the prompt gets
 * "[<id>] hand-off settings changed: <summary>" for the person to send, and the
 * watch ends. Unchanged past its time: the watch ends, nothing is said.
 */
export async function checkSetupWatch($: EngineInterface): Promise<void> {
  const watch = here.setupWatch
  if (watch === undefined) return
  const places = (await readPlaces($).catch(() => undefined)) ?? '{}'
  if (placesEntryOf(places, watch.repo) !== watch.before) {
    here.setupWatch = undefined
    const summary = settingsSummaryOf(places, watch.repo) ?? 'removed'
    await $.prompt.fill({ text: settingsChangedText(watch.id, summary) }).catch(() => undefined)

    return
  }
  if (Date.now() > watch.until) here.setupWatch = undefined
}

/** The hand-off mod's places file, read only; undefined where there is none (or no home folder). */
async function readPlaces($: EngineInterface): Promise<string | undefined> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))

  return home === undefined ? undefined : readText($, join(home, '.claude', 'hand-off-places.json'))
}

/** Opens the hand-off mod's own setup for `repo` (`/handoff setup <repo>`). */
async function openHandoffSetup($: EngineInterface, repo: string): Promise<void> {
  await $.command.run({ command: 'handoff', args: `setup ${/\s/.test(repo) ? `"${repo}"` : repo}` })
}

/**
 * Whose hand-off settings a task's hand-off follows: a task in the task root
 * its own task folder's (the executor's session runs there), an older task
 * inside the manager folder its repo's (undefined: no repo).
 */
export function handoffPlaceOf(id: string): { folder: string | undefined; isTaskDir: boolean } {
  const dir = dirOf(id)
  if (here.folder !== undefined && !isInManager(dir)) return { folder: dir, isTaskDir: true }

  return { folder: here.board.repos[id], isTaskDir: false }
}

/** Whether that place has settings the person set (see isTaskHandoffSet for a task folder). */
export const isHandoffSetFor = (places: string, place: { folder: string | undefined; isTaskDir: boolean }): boolean =>
  place.folder === undefined || (place.isTaskDir ? isTaskHandoffSet(places, place.folder) : hasHandoffSettings(places, place.folder))

/**
 * 🤝 pressed. The task's place (its task folder in the task root, else its
 * repo) has no hand-off settings of the person's yet: the hand-off mod's own
 * setup opens for it (/handoff setup <folder>), and nothing is sent. Else (or
 * no repo: the note then goes to the task folder) "Hand off <id>" waits in the
 * prompt for the person to send.
 */
export async function pressHandoff($: EngineInterface, id: string): Promise<void> {
  const place = handoffPlaceOf(id)
  if (place.folder !== undefined) {
    const places = await readPlaces($)
    if (!isHandoffSetFor(places ?? '{}', place)) {
      await openHandoffSetup($, place.folder)
      $.ui.toast(`${id}: set up hand-off for ${place.folder} first, then press ${HANDOFF_GLYPH} again`)

      return
    }
  }
  await $.prompt.fill({ text: handoffText(id) })
}

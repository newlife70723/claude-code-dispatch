import type { EngineInterface } from 'claude-code'
import { dirOf } from './board'
import { CTX_FILE, here } from './constants'
import { taskOfAgent } from './refs'
import { join } from './util'

/** The fill a ctx.json keeps, a whole percentage; undefined where none is readable. */
export function lastCtxOf(text: string): number | undefined {
  try {
    const kept = (JSON.parse(text) as { ctx?: unknown }).ctx

    return typeof kept === 'number' && Number.isFinite(kept) ? Math.max(0, Math.min(100, Math.round(kept))) : undefined
  } catch {
    return undefined
  }
}

/** When a ctx.json's fill was kept (its `at`), in ms; undefined where none is readable. */
export function lastCtxAtOf(text: string): number | undefined {
  try {
    const at = (JSON.parse(text) as { at?: unknown }).at
    const time = typeof at === 'string' ? Date.parse(at) : Number.NaN

    return Number.isNaN(time) ? undefined : time
  } catch {
    return undefined
  }
}

/**
 * A model's context window by its id, as far as this mod knows it; undefined
 * for a model it does not know. The mod API gives the window of the session's
 * own model alone ($.session.usage), so this table covers an executor that
 * runs on another model. A `[1m]` id has a million; the current families
 * (Fable, Mythos, Opus 4.6 and later, Sonnet 4.6 and later, Haiku 5 and later)
 * a million; older ones 200,000.
 */
export function knownWindowOf(model: string): number | undefined {
  const id = model.toLowerCase()
  if (id.includes('[1m]')) return 1_000_000
  if (/fable|mythos|opus-5|opus-4-[6-9]|sonnet-5|sonnet-4-[6-9]|haiku-5/.test(id)) return 1_000_000
  if (/claude-(3|haiku-4|sonnet-4|opus-4)/.test(id)) return 200_000

  return undefined
}

/**
 * The window an agent's fill is measured against: the session's where the
 * agent runs on the session's model (or its model is not known), else the
 * window of its own model; the session's again for a model the table lacks.
 */
export function windowOf(model: string | undefined, mainModel: string | undefined, sessionWindow: number): number {
  if (model === undefined || model === mainModel) return sessionWindow

  return knownWindowOf(model) ?? sessionWindow
}

/** The fill of `tokens` in the window of `agentId`'s model, a whole percentage; undefined where the window is unknown. */
export async function fillOf($: EngineInterface, tokens: number, agentId?: string): Promise<number | undefined> {
  const session = (await $.session.usage().catch(() => undefined))?.context.window ?? 0
  const window = windowOf(agentId === undefined ? undefined : here.agentModels.get(agentId), here.mainModel, session)

  return window > 0 ? Math.min(100, Math.round((tokens / window) * 100)) : undefined
}

/**
 * An executor's turn ended: it reported (DONE, NEEDS_INPUT, BLOCKED). Its
 * last measured fill is kept in its task's ctx.json, and its card shows that
 * kept number, not a live one, until the executor answers again.
 */
export async function keepLastCtx($: EngineInterface, agentId: string): Promise<void> {
  if (here.folder === undefined) return
  const tokens = here.agentTokens.get(agentId)
  const agents = await $.agent.list().catch(() => [])
  const agent = agents.find(one => one.id === agentId)
  if (tokens === undefined || agent === undefined || agent.type !== 'dispatch:executor') return
  const task = await taskOfAgent($, agent, agents)
  const fill = await fillOf($, tokens, agentId)
  if (task === undefined || fill === undefined) return
  here.reported.add(agentId)
  if (here.board.lastCtx[task.id] !== fill) {
    const at = new Date()
    await $.fs.write(join(dirOf(task.id), CTX_FILE), `${JSON.stringify({ ctx: fill, at: at.toISOString() })}\n`)
    here.board = { ...here.board, lastCtx: { ...here.board.lastCtx, [task.id]: fill }, lastCtxAt: { ...here.board.lastCtxAt, [task.id]: at.getTime() } }
  }
  await checkContext($)
  $.ui.invalidate('ui.render')
}

/** The executor states that still hold a context worth showing: one at work, or about to be. */
const LIVE = new Set(['pending', 'running', 'waiting', 'idle'])

/** A response's context, in tokens: every input token it was answered over, cached or not. */
export const contextTokensOf = (usage: { input_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number }): number =>
  usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens

/**
 * The context fill of each task's executor: the agents of this session of
 * type dispatch:executor, live, and found as a task's (taskOfAgent: by name,
 * else by agent id), whose last model response this mod saw. The window is
 * that of the executor's own model (windowOf), which may not be the session's.
 */
export async function checkContext($: EngineInterface): Promise<void> {
  if (!here.isManager) return
  if (here.mode === 'session') {
    // An executor session keeps its own fill in ctx.json; it shows live (bright) while the session works.
    const ctx: Record<string, number> = {}
    const live = new Set<string>()
    for (const [id, one] of Object.entries(here.sessionsLive)) {
      live.add(id)
      const kept = here.board.lastCtx[id]
      if (one.status === 'busy' && kept !== undefined) ctx[id] = kept
    }
    if (JSON.stringify(ctx) !== JSON.stringify(here.ctx) || [...live].join('\n') !== [...here.live].join('\n')) {
      here.ctx = ctx
      here.live = live
      $.ui.invalidate('ui.render')
    }

    return
  }
  const agents = await $.agent.list().catch(() => [])
  const ctx: Record<string, number> = {}
  const live = new Set<string>()
  // Each live executor's task, newest last, so the newest of a task wins.
  const working: { agent: (typeof agents)[number]; task: string }[] = []
  for (const one of agents) {
    if (one.type !== 'dispatch:executor' || !LIVE.has(one.status)) continue
    const task = await taskOfAgent($, one, agents)
    if (task !== undefined) working.push({ agent: one, task: task.id })
  }
  for (const task of here.board.tasks) {
    const agent = [...working].reverse().find(one => one.task === task.id)?.agent
    if (agent !== undefined) live.add(task.id)
    // One that reported and waits (idle) is not live: its card shows the kept number.
    const tokens = agent === undefined || here.reported.has(agent.id) ? undefined : here.agentTokens.get(agent.id)
    const fill = tokens === undefined || agent === undefined ? undefined : await fillOf($, tokens, agent.id)
    if (fill !== undefined) ctx[task.id] = fill
  }
  if (JSON.stringify(ctx) !== JSON.stringify(here.ctx) || [...live].join('\n') !== [...here.live].join('\n')) {
    here.ctx = ctx
    here.live = live
    $.ui.invalidate('ui.render')
  }
}

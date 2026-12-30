import type { EngineInterface } from 'claude-code'
import type { TaskMarks } from '../../types'
import type { Board, Task } from './types'
import { isDone, lookOf } from './board'
import { readText } from './config'
import { here } from './constants'
import { join } from './util'
import { isWaiting, isWarning } from './pending'
import { proxyStop } from './proxy'

// ---- the marks a transcript mod draws ----------------------------------------

/**
 * The colour pool (README, Design: task colours): 12 colours told apart at a glance on a chip and on
 * app-look's one-cell edge, none of them a status light's (running green, amber, red, waiting grey-blue).
 * The first six are the colours a task got from its id before the pool, so a task keeps its colour.
 */
export const TASK_COLOURS = ['#7aa2f7', '#bb9af7', '#2ac3de', '#f7768e', '#73daca', '#e6a0c4', '#ff9e64', '#c3e88d', '#ffd6a5', '#d0d4ff', '#ff6ac1', '#9ab0c8'] as const

/** The colours a task got from its id alone before the pool: its first choice from the pool. */
const EDGE_COLOURS = TASK_COLOURS.slice(0, 6)

/** Where each task's colour is kept: in the manager folder, beside tasks.md. */
export const COLOURS_FILE = 'colours.json'

/** Where the marks are kept for a mod that draws the transcript (app-look): only this mod writes them. */
const MARKS = { plugin: 'dispatch', key: 'marks' } as const

const STATUS_WORD = { needs: 'needs you', blocked: 'blocked', running: 'running', waiting: 'blocked', done: 'done' } as const

/** A task's edge colour: the one it holds from the pool (keepColours); before the pool is read, the one its id gives. */
export function edgeColourOf(id: string): string {
  return here.colours[id.toLowerCase()] ?? idColourOf(id)
}

/** The colour a task's id gives (a hash of it over the first six): its first choice from the pool. */
export function idColourOf(id: string): string {
  let hash = 2166136261
  for (const char of id.toLowerCase()) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0

  return EDGE_COLOURS[hash % EDGE_COLOURS.length] ?? TASK_COLOURS[0]
}

/**
 * Each task's colour from the pool (README, Design: task colours), by lower-case id. A task keeps the
 * colour it holds (`kept`); a task gone from the list gives its colour back. A task with none, in the
 * list's order, takes the colour its id gives where that is free, else the first free one in the pool;
 * with none free, a done task's colour (one not yet shared), else the least used. So on the first run
 * each colour stays with the first task in the list that had it, and no two tasks share while 12 are
 * enough.
 */
export function coloursOf(tasks: readonly Pick<Task, 'id' | 'status'>[], kept: Readonly<Record<string, string>>): Record<string, string> {
  const held: Record<string, string> = {}
  const keys = tasks.map(task => task.id.toLowerCase())
  for (const key of keys) {
    const colour = kept[key]
    if (colour !== undefined && /^#[0-9a-f]{6}$/i.test(colour)) held[key] = colour.toLowerCase()
  }
  const usesOf = (colour: string): number => Object.values(held).filter(one => one === colour).length
  for (const task of tasks) {
    const key = task.id.toLowerCase()
    if (held[key] !== undefined) continue
    const own = idColourOf(task.id)
    const free = usesOf(own) === 0 ? own : TASK_COLOURS.find(colour => usesOf(colour) === 0)
    const done = tasks.find(one => one.id.toLowerCase() !== key && isDone(one as Task) && held[one.id.toLowerCase()] !== undefined && usesOf(held[one.id.toLowerCase()] ?? '') === 1)
    const least = [...TASK_COLOURS].sort((a, b) => usesOf(a) - usesOf(b))[0] ?? TASK_COLOURS[0]
    held[key] = free ?? (done === undefined ? undefined : held[done.id.toLowerCase()]) ?? least
  }

  return held
}

/**
 * Reads colours.json, gives each task of the board its colour (coloursOf) and keeps them in
 * here.colours; the manager session writes the file back when it changed (others only read it,
 * and work out the same). The file outlives restarts and /clear: a task keeps its colour.
 * Says whether a colour changed.
 */
export async function keepColours($: EngineInterface, folder: string, tasks: readonly Task[]): Promise<boolean> {
  const path = join(folder, COLOURS_FILE)
  const text = await readText($, path)
  let kept: Record<string, string> = {}
  try {
    const parsed: unknown = text === undefined ? {} : JSON.parse(text)
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed))
      kept = Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter((one): one is [string, string] => typeof one[1] === 'string').map(([id, colour]) => [id.toLowerCase(), colour]))
  } catch {
    kept = {}
  }
  const held = coloursOf(tasks, kept)
  const isChanged = JSON.stringify(held) !== JSON.stringify(here.colours)
  here.colours = held
  const file = `${JSON.stringify(Object.fromEntries(tasks.map(task => [task.id, held[task.id.toLowerCase()]])), null, 2)}\n`
  if (here.isManager && file !== text) await $.fs.write(path, file)

  return isChanged
}

/**
 * The marks for the manager's conversation: each task's edge colour and its
 * status light now, and which task each executor (by agent id) works on.
 */
export function marksOf(board: Board, live: readonly { id: string; name?: string; type: string }[]): TaskMarks {
  const tasks: TaskMarks['tasks'] = {}
  const agents: TaskMarks['agents'] = {}
  for (const task of board.tasks) {
    const key = task.id.toLowerCase()
    const look = lookOf(task)
    // Reports held behind ✉ and a WARNING among them: what app-look's task tabs show (README, Task tabs).
    const held = here.held[key]?.length ?? 0
    // And the newest report given at once (stop row ASK or FLOW): it waits for the person, or has a warning not answered.
    const pending = here.pending[key]
    // 0.1.58: a warned report still gathering (its prompt a few seconds away) marks the tab at once too.
    const isWarned = ((held > 0 || here.gathering[key] === true) && here.heldWarned[key] === true) || isWarning(pending)
    tasks[key] = { id: task.id, colour: edgeColourOf(task.id), light: look.color, status: STATUS_WORD[look.kind], ...(held > 0 ? { held } : {}), ...(isWarned ? { warning: true } : {}), ...(isWaiting(pending, proxyStop()) ? { waits: true } : {}) }
    for (const agentId of board.agentIds[task.id] ?? []) agents[agentId] = key
  }
  for (const one of live) {
    const key = one.name?.toLowerCase()
    if (one.type === 'dispatch:executor' && key !== undefined && key in tasks) agents[one.id] = key
  }

  return { tasks, agents }
}

/**
 * Keeps the marks where a transcript mod reads them, in the manager session
 * only, and only when they differ from the value stored there now. Compared
 * with the stored value, not a copy in memory: a /clear starts a new session
 * (no session.start) whose store holds no marks, and a memory copy would say
 * "nothing changed" until a task changed, leaving every tag line plain text
 * and not clickable. Read again at each refresh, so they are back within one.
 */
export async function publishMarks($: EngineInterface): Promise<void> {
  if (!here.isManager) return
  const agents = await $.agent.list().catch(() => [])
  const marks = marksOf(here.board, agents)
  const stored = await $.state.get(MARKS).catch(() => undefined)
  if (stored?.value !== undefined && JSON.stringify(stored.value) === JSON.stringify(marks)) return
  await $.state.set(MARKS, marks)
}

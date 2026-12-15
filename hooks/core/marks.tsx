import type { EngineInterface } from 'claude-code'
import type { TaskMarks } from '../../types'
import type { Board } from './types'
import { lookOf } from './board'
import { here } from './constants'

// ---- the marks a transcript mod draws ----------------------------------------

/** The edge colours a task can get: none of them a status light's. */
const EDGE_COLOURS = ['#7aa2f7', '#bb9af7', '#2ac3de', '#f7768e', '#73daca', '#e6a0c4'] as const

/** Where the marks are kept for a mod that draws the transcript (app-look): only this mod writes them. */
const MARKS = { plugin: 'dispatch', key: 'marks' } as const

const STATUS_WORD = { needs: 'needs you', blocked: 'blocked', running: 'running', waiting: 'blocked', done: 'done' } as const

/** A task's edge colour: from its id alone, so it never changes. */
export function edgeColourOf(id: string): string {
  let hash = 2166136261
  for (const char of id.toLowerCase()) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0

  return EDGE_COLOURS[hash % EDGE_COLOURS.length] ?? EDGE_COLOURS[0]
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
    tasks[key] = { id: task.id, colour: edgeColourOf(task.id), light: look.color, status: STATUS_WORD[look.kind] }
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

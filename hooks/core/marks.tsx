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

const STATUS_WORD = { needs: 'needs you', blocked: 'blocked', running: 'running', done: 'done' } as const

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

/** Keeps the marks where a transcript mod reads them, in the manager session only, and only when they changed. */
export async function publishMarks($: EngineInterface): Promise<void> {
  if (!here.isManager) return
  const agents = await $.agent.list().catch(() => [])
  const marks = marksOf(here.board, agents)
  const text = JSON.stringify(marks)
  if (text === here.marks) return
  const { isSet } = await $.state.set(MARKS, marks)
  if (isSet) here.marks = text
}

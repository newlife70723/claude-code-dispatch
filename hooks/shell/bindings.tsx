import type { EngineInterface, RenderChildren, RenderElement, RenderInput } from 'claude-code'
import type { CardDrawContext, ModuleContract, SessionToolCall, ToolCallAbout, TopKey } from './contract'
import { managerModule } from '../manager/view'
import { drawJira, jiraModule, refreshJira } from '../modules/jira'
import { drawFiles, filesModule, filesTool, refreshFiles } from '../modules/files'
import { drawSchedule, refreshSchedule, scheduleModule, scheduleTaskGone } from '../modules/schedule'
import { drawLinkedin, linkedinModule, refreshLinkedin } from '../modules/linkedin'
import { drawSecretary, refreshSecretary, secretaryModule, secretarySessionPrompt, secretarySessionReport, secretarySessionReported, secretarySessionStarted, secretarySessionTool, secretarySessionToolDone, secretaryTool, secretaryTrustOpened } from '../modules/secretary'
import { drawHandoffKey, drawHandoffNotice, drawHandoffTab, drawRestoreList, drawSnapshotAction, handoffModule, handoffModuleCommand, handoffOwnReport, handoffPaneClosed, handoffTaskGone, handoffTaskStarted, handoffTool, handoffToolNote, handoffTopKeys, refreshHandoffModule } from '../modules/handoff'

// ---- the bindings: the one file that names the modules -------------------------------
//
// The engine follows $ only into functions called by name, so each hook of
// the module contract (hooks/shell/contract.tsx) is called here, one case per
// module that lists it in its `hooks`. Nothing else in the shell, the core or
// the Manager imports a module's files (scripts/check-line.mjs keeps it so,
// and checks that each case here is a hook its module lists). When and
// whether a hook is called (on, order, errors) is the registry's
// (hooks/shell/registry.tsx); these functions only route.

/** Every module the mod ships, on or off (a function, so nothing is read before every file has loaded). */
export function boundModules(): ModuleContract[] {
  return [managerModule(), secretaryModule(), jiraModule(), filesModule(), scheduleModule(), handoffModule(), linkedinModule()]
}

export async function boundRefresh($: EngineInterface, id: string, isTick: boolean): Promise<void> {
  switch (id) {
    case 'jira':
      return refreshJira($)
    case 'filedrop':
      return refreshFiles($, isTick)
    case 'schedule':
      return refreshSchedule($, isTick)
    case 'linkedin':
      return isTick ? undefined : refreshLinkedin($)
    case 'secretary':
      return refreshSecretary($, isTick)
    case 'handoff':
      return refreshHandoffModule($)
  }
}

export function boundDraw($: EngineInterface, e: RenderInput<'Pane'>, id: string, room: number): RenderElement | undefined {
  switch (id) {
    case 'jira':
      return drawJira($, e, room)
    case 'filedrop':
      return drawFiles($, e, room)
    case 'schedule':
      return drawSchedule($, e, room)
    case 'linkedin':
      return drawLinkedin($, e, room)
    case 'secretary':
      return drawSecretary($, e, room)
  }

  return undefined
}

export function boundNotices($: EngineInterface, e: RenderInput<'Pane'>, id: string): RenderElement | undefined {
  switch (id) {
    case 'handoff':
      return drawHandoffNotice($, e)
  }

  return undefined
}

export function boundCardKey($: EngineInterface, e: RenderInput<'Pane'>, id: string, key: string, card: CardDrawContext): RenderElement | undefined {
  switch (id) {
    case 'handoff':
      return key === 'handoff' ? drawHandoffKey($, e, card) : undefined
  }

  return undefined
}

export function boundCardTab($: EngineInterface, e: RenderInput<'Pane'>, id: string, tab: string, card: CardDrawContext): RenderChildren[] {
  switch (id) {
    case 'handoff':
      return tab === 'handoff' ? drawHandoffTab($, e, card) : []
  }

  return []
}

export function boundCardActions($: EngineInterface, e: RenderInput<'Pane'>, id: string, card: CardDrawContext): RenderChildren[] {
  switch (id) {
    case 'handoff':
      return drawSnapshotAction($, e, card)
  }

  return []
}

export function boundTopKeys($: EngineInterface, id: string): TopKey[] {
  switch (id) {
    case 'handoff':
      return handoffTopKeys($)
  }

  return []
}

export function boundTopLists($: EngineInterface, e: RenderInput<'Pane'>, id: string): RenderElement | undefined {
  switch (id) {
    case 'handoff':
      return drawRestoreList($, e)
  }

  return undefined
}

export async function boundCommand($: EngineInterface, id: string, word: string, rest: string): Promise<string | undefined> {
  switch (id) {
    case 'handoff':
      return handoffModuleCommand($, word, rest)
  }

  return undefined
}

export async function boundTaskStarted($: EngineInterface, id: string, dir: string, repo: string | undefined): Promise<void> {
  switch (id) {
    case 'handoff':
      return handoffTaskStarted($, dir, repo)
  }
}

export async function boundTaskGone($: EngineInterface, id: string, dir: string): Promise<void> {
  switch (id) {
    case 'handoff':
      return handoffTaskGone($, dir)
    case 'schedule':
      return scheduleTaskGone($, dir)
  }
}

export async function boundTool($: EngineInterface, id: string, name: string, call: Record<string, unknown>): Promise<string | undefined> {
  switch (id) {
    case 'secretary':
      return secretaryTool($, name, call)
    case 'filedrop':
      return filesTool($, name, call)
    case 'handoff':
      return handoffTool($, name, call)
  }

  return undefined
}

export async function boundToolNote($: EngineInterface, id: string, about: ToolCallAbout): Promise<string | undefined> {
  switch (id) {
    case 'handoff':
      return handoffToolNote($, about)
  }

  return undefined
}

export async function boundOwnReport($: EngineInterface, id: string, task: string, answer: string): Promise<void> {
  switch (id) {
    case 'handoff':
      return handoffOwnReport($, task, answer)
  }
}

export async function boundPaneClosed($: EngineInterface, id: string, pane: string): Promise<void> {
  switch (id) {
    case 'handoff':
      return handoffPaneClosed($, pane)
  }
}

export async function boundSessionStarted($: EngineInterface, id: string, session: string): Promise<void> {
  switch (id) {
    case 'secretary':
      return secretarySessionStarted($, session)
  }
}

export async function boundSessionPrompt($: EngineInterface, id: string, session: string, text: string): Promise<string[]> {
  switch (id) {
    case 'secretary':
      return secretarySessionPrompt($, session, text)
  }

  return []
}

export async function boundSessionTool($: EngineInterface, id: string, session: string, tool: string, call: Record<string, unknown>): Promise<string | undefined> {
  switch (id) {
    case 'secretary':
      return secretarySessionTool($, session, tool, call)
  }

  return undefined
}

export async function boundSessionToolDone($: EngineInterface, id: string, session: string, done: SessionToolCall): Promise<void> {
  switch (id) {
    case 'secretary':
      return secretarySessionToolDone($, session, done)
  }
}

export async function boundSessionReport($: EngineInterface, id: string, session: string, answer: string): Promise<string | undefined> {
  switch (id) {
    case 'secretary':
      return secretarySessionReport($, session, answer)
  }

  return undefined
}

export async function boundSessionReported($: EngineInterface, id: string, session: string, answer: string): Promise<void> {
  switch (id) {
    case 'secretary':
      return secretarySessionReported($, session, answer)
  }
}

export async function boundTrustOpened($: EngineInterface, id: string, session: string): Promise<void> {
  switch (id) {
    case 'secretary':
      return secretaryTrustOpened($, session)
  }
}

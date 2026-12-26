import type { EngineInterface, RenderChildren, RenderElement, RenderInput } from 'claude-code'
import type { CardContext, CardDrawContext, CardKey, CardTab, ModuleContract, ModuleHook, ModuleSession, ReportStatus, SessionToolCall, StatusMark, ToolCallAbout, TopKey } from './contract'
import { shell } from './state'
import { AMBER } from '../core/constants'
import { errorTextOf } from '../core/refs'
import { boundCardActions, boundCardKey, boundCardTab, boundCommand, boundDraw, boundModules, boundNotices, boundOwnReport, boundPaneClosed, boundRefresh, boundSessionPrompt, boundSessionReport, boundSessionReported, boundSessionStarted, boundSessionTool, boundSessionToolDone, boundTaskGone, boundTaskStarted, boundTool, boundToolNote, boundTopKeys, boundTopLists, boundTrustOpened } from './bindings'

export type { CardContext, CardDrawContext, CardKey, CardTab, ModuleCommand, ModuleContract, ModuleFeature, ModuleHook, ModuleSession, ModuleTool, ReportStatus, SessionToolCall, StatusMark, ToolCallAbout, TopKey } from './contract'

// ---- the registry: which modules are on, and asking them --------------------------
//
// The shell (hooks/shell/) draws the tab strip and the chosen module. Every
// module is described by its ModuleContract (hooks/shell/contract.tsx). Which
// are on comes from the settings (dispatch.json "modules": { "<id>": true |
// false }); a module whose requirement is off is off too, with a reason the
// tab strip shows. The functions here ask the modules that are on, in their
// order, for what the contract lets them add, each through its hook in
// hooks/shell/bindings.tsx, and keep one module's error from the others.

/** The Manager's id: the core's own view, a module like the others for the switch. */
export const MANAGER_ID = 'manager'

/** Every module the mod ships, in tab order, on or off. A function, so nothing is read before every file has loaded. */
export function allModules(): ModuleContract[] {
  return boundModules().sort((a, b) => a.order - b.order)
}

/** Whether a module lists a hook (its contract's `hooks`). */
const hasHook = (one: ModuleContract, hook: ModuleHook): boolean => one.hooks?.includes(hook) === true

/** The modules on now that list a hook, in order. */
const withHook = (hook: ModuleHook): ModuleContract[] => paneModules().filter(one => hasHook(one, hook))

/** A hook that threw or rejected: kept (the newest 20), its part left out; nothing else stops. */
export function noteModuleError(id: string, hook: ModuleHook | 'statusMark', error: unknown): void {
  shell.moduleErrors.push({ module: id, hook, error: errorTextOf(error), at: new Date().toISOString() })
  if (shell.moduleErrors.length > 20) shell.moduleErrors.splice(0, shell.moduleErrors.length - 20)
}

/**
 * What two modules both claim (the same module id, own session id or folder,
 * tool name, or /dispatch word), each naming both: never "the first one wins".
 * Such modules are off (moduleStatesOf says why in the tab strip) and own no
 * session, so neither is asked about it.
 */
export function contractClashesOf(modules: readonly ModuleContract[]): { ids: [string, string]; what: string }[] {
  const claims: { id: string; kind: string; key: string; shown: string }[] = modules.flatMap(one => [
    { id: one.id, kind: 'module id', key: one.id.toLowerCase(), shown: one.id },
    ...(one.sessions?.('C:\\folder') ?? []).flatMap(session => [
      { id: one.id, kind: 'own session', key: session.id.toLowerCase(), shown: session.id },
      { id: one.id, kind: 'own session folder', key: session.folder.toLowerCase(), shown: session.folder.replace('C:\\folder', '<manager folder>') },
    ]),
    ...(one.tools ?? []).map(tool => ({ id: one.id, kind: 'tool', key: tool.name, shown: tool.name })),
    ...(one.commands ?? []).map(command => ({ id: one.id, kind: '/dispatch word', key: command.word.toLowerCase(), shown: command.word })),
  ])
  const clashes: { ids: [string, string]; what: string }[] = []
  claims.forEach((claim, at) => {
    const other = claims.slice(0, at).find(one => one.kind === claim.kind && one.key === claim.key && (one.id !== claim.id || claim.kind === 'module id'))
    if (other !== undefined) clashes.push({ ids: [other.id, claim.id], what: `the same ${claim.kind} ${claim.shown}` })
  })

  return clashes
}

/** A module that is off though the settings want it on, and why. */
export type BlockedModule = { module: ModuleContract; reason: string }

/**
 * Which modules are on: each where the settings say so (else its default),
 * and only while every module it requires is on too (a requirement that is
 * off turns it off, with the reason). Off because the settings say so: not
 * listed (nothing to say).
 */
export function moduleStatesOf(settings: Readonly<Record<string, boolean>>, modules: readonly ModuleContract[] = allModules()): { on: ModuleContract[]; blocked: BlockedModule[] } {
  const wanted = modules.filter(one => settings[one.id] ?? one.isDefaultOn)
  // Two modules that claim the same thing: both off, each told why.
  const clashes = contractClashesOf(modules)
  const clashOf = (one: ModuleContract): string | undefined => {
    const found = clashes.find(clash => clash.ids.includes(one.id))

    return found === undefined ? undefined : `${found.ids[0]} and ${found.ids[1]} declare ${found.what}`
  }
  let on = wanted.filter(one => clashOf(one) === undefined)
  // A requirement may itself be blocked: drop until nothing changes.
  for (;;) {
    const ids = new Set(on.map(one => one.id))
    const next = on.filter(one => (one.requires ?? []).every(id => ids.has(id)))
    if (next.length === on.length) break
    on = next
  }
  const onIds = new Set(on.map(one => one.id))
  const titleOf = (id: string): string => modules.find(one => one.id === id)?.label ?? id
  const blocked = wanted
    .filter(one => !onIds.has(one.id))
    .map(one => ({ module: one, reason: clashOf(one) ?? `${one.label} needs ${(one.requires ?? []).filter(id => !onIds.has(id)).map(titleOf).join(', ')}, which is off` }))

  return { on, blocked }
}

/** The modules on now, in tab order (the settings as last read). */
export function paneModules(): ModuleContract[] {
  return moduleStatesOf(shell.switches).on
}

/** The modules on now that have a tab, in tab order: the tab strip. */
export function tabModules(): ModuleContract[] {
  return paneModules().filter(one => one.hasTab !== false)
}

/** Whether a module is on now. */
export function isModuleOn(id: string): boolean {
  return paneModules().some(one => one.id === id)
}

/** Whether a module's feature can be used now: the module is on, and every module the feature needs. */
export function isFeatureOn(moduleId: string, featureId: string): boolean {
  const module = paneModules().find(one => one.id === moduleId)
  const feature = module?.features?.find(one => one.id === featureId)
  if (module === undefined || feature === undefined) return false

  return feature.requires.every(isModuleOn)
}

/**
 * A module's setting: dispatch.json "settings": { "<id>": { "<key>": value } }
 * where that is of its default's type (an array for an array), else the
 * default its manifest declares; undefined for a key it does not declare.
 */
export function moduleSettingOf(id: string, key: string, modules: readonly ModuleContract[] = allModules(), settings: Readonly<Record<string, Record<string, unknown>>> = shell.settings): unknown {
  const declared = modules.find(one => one.id === id)?.settings
  if (declared === undefined || !(key in declared)) return undefined
  const fallback = declared[key]
  const value = settings[id.toLowerCase()]?.[key]
  const isSameType = value !== undefined && value !== null && typeof value === typeof fallback && Array.isArray(value) === Array.isArray(fallback)

  return isSameType ? value : fallback
}

/** The card keys of the modules on (or `modules`), each with its module, in row order. */
export function cardKeysOf(modules: readonly ModuleContract[] = paneModules()): { module: string; key: CardKey }[] {
  return modules.flatMap(one => (one.cardKeys ?? []).map(key => ({ module: one.id, key }))).sort((a, b) => a.key.order - b.key.order)
}

/** The card tabs of the modules on (or `modules`) shown on this card, each with its module, in order. */
export function cardTabsOf(card: CardContext, modules: readonly ModuleContract[] = paneModules()): { module: string; tab: CardTab }[] {
  return modules
    .flatMap(one => (one.cardTabs ?? []).map(tab => ({ module: one.id, tab })))
    .filter(one => one.tab.isShown(card))
    .sort((a, b) => a.tab.order - b.tab.order)
}

/** The mark after a task card's status word: the first module on that gives one (0.1.53: SCHEDULE's clock); one that throws is left out and noted. */
export function statusMarkOf(taskId: string, modules: readonly ModuleContract[] = paneModules()): StatusMark | undefined {
  for (const one of modules) {
    if (one.statusMark === undefined) continue
    try {
      const mark = one.statusMark(taskId)
      if (mark !== undefined) return mark
    } catch (error) {
      noteModuleError(one.id, 'statusMark', error)
    }
  }

  return undefined
}

/** A module's card key (the Manager draws its own in its view). */
export function drawCardKey($: EngineInterface, e: RenderInput<'Pane'>, module: string, key: string, card: CardDrawContext): RenderElement | undefined {
  const one = paneModules().find(each => each.id === module)
  if (one === undefined || !hasHook(one, 'cardKey')) return undefined
  try {
    return boundCardKey($, e, module, key, card)
  } catch (error) {
    noteModuleError(module, 'cardKey', error)

    return undefined
  }
}

/** A module's card tab rows (the Manager draws its own in its view). */
export function drawCardTab($: EngineInterface, e: RenderInput<'Pane'>, module: string, tab: string, card: CardDrawContext): RenderChildren[] {
  const one = paneModules().find(each => each.id === module)
  if (one === undefined || !hasHook(one, 'cardTab')) return []
  try {
    return boundCardTab($, e, module, tab, card)
  } catch (error) {
    noteModuleError(module, 'cardTab', error)

    return []
  }
}

/** What the modules on add above the Manager's FOLDER panel, in order. */
export function drawModuleNotices($: EngineInterface, e: RenderInput<'Pane'>): RenderElement[] {
  const notices: RenderElement[] = []
  for (const one of withHook('notices')) {
    try {
      const notice = boundNotices($, e, one.id)
      if (notice !== undefined) notices.push(notice)
    } catch (error) {
      noteModuleError(one.id, 'notices', error)
    }
  }

  return notices
}

/** The open card's TASK tab: the modules' action rows, before ARCHIVE and DELETE. */
export function drawCardActions($: EngineInterface, e: RenderInput<'Pane'>, card: CardDrawContext): RenderChildren[] {
  const rows: RenderChildren[] = []
  for (const one of withHook('cardActions')) {
    try {
      rows.push(...boundCardActions($, e, one.id, card))
    } catch (error) {
      noteModuleError(one.id, 'cardActions', error)
    }
  }

  return rows
}

/** The modules' framed keys beside NEW TASK. */
export function moduleTopKeys($: EngineInterface): TopKey[] {
  const keys: TopKey[] = []
  for (const one of withHook('topKeys')) {
    try {
      keys.push(...boundTopKeys($, one.id))
    } catch (error) {
      noteModuleError(one.id, 'topKeys', error)
    }
  }

  return keys
}

/** What the modules' top keys opened, under the keys. */
export function drawModuleTopLists($: EngineInterface, e: RenderInput<'Pane'>): RenderElement[] {
  const lists: RenderElement[] = []
  for (const one of withHook('topLists')) {
    try {
      const list = boundTopLists($, e, one.id)
      if (list !== undefined) lists.push(list)
    } catch (error) {
      noteModuleError(one.id, 'topLists', error)
    }
  }

  return lists
}

/** The text the shell answers for a module's /dispatch word while the module is off. */
export const moduleOffText = (one: ModuleContract): string => `The ${one.label} module is off (dispatch.json "modules": { "${one.id}": false }). Turn it on there, then /dispatch.`

/** /dispatch <word> <rest> for a word a module declares in `commands`: its answer, or that it is off; undefined: no module's word. */
export async function moduleCommand($: EngineInterface, args: string): Promise<string | undefined> {
  const parts = /^(\S+)\s*([\s\S]*)$/.exec(args.trim())
  if (parts === null) return undefined
  const word = (parts[1] ?? '').toLowerCase()
  const one = allModules().find(each => each.commands?.some(command => command.word.toLowerCase() === word) === true)
  if (one === undefined) return undefined
  if (!isModuleOn(one.id)) return moduleOffText(one)
  if (!hasHook(one, 'command')) return undefined

  return boundCommand($, one.id, word, parts[2] ?? '').catch((error: unknown) => {
    noteModuleError(one.id, 'command', error)

    return `/dispatch ${word}: the ${one.label} module failed (${errorTextOf(error)}).`
  })
}

/** The executor's sections the modules that are on add. */
export function moduleExecutorSections(folder: string): string[] {
  return paneModules().flatMap(one => one.executorRuleSections?.(folder) ?? [])
}

/** The lines the modules that are on add for an executor session of its own. */
export function moduleExecutorSessionLines(): string[] {
  return paneModules().flatMap(one => one.executorSessionLines?.() ?? [])
}

/** An executor's session is started in a task folder (session mode): each module on does its part. */
export async function moduleTaskStarted($: EngineInterface, dir: string, repo: string | undefined): Promise<void> {
  for (const one of withHook('taskStarted')) await boundTaskStarted($, one.id, dir, repo).catch((error: unknown) => noteModuleError(one.id, 'taskStarted', error))
}

/** A task's folder leaves (DELETE, ARCHIVE): each module clears what it made for it, on or off. */
export async function moduleTaskGone($: EngineInterface, dir: string): Promise<void> {
  for (const one of allModules().filter(each => hasHook(each, 'taskGone'))) await boundTaskGone($, one.id, dir).catch((error: unknown) => noteModuleError(one.id, 'taskGone', error))
}

/** Whether any tab's work runs now (its snake moves: the pane is drawn again each step). */
export function isAnyTabBusy(): boolean {
  return paneModules().some(one => one.outline !== undefined && one.busy?.() === true)
}

/** A module reads what it shows (its files, its state); `isTick`: on the pane's tick or /dispatch, where it may also act, not when a tab is chosen. Only a module that is on. */
export async function refreshModule($: EngineInterface, id: string, isTick = false): Promise<void> {
  const one = paneModules().find(each => each.id === id)
  if (one === undefined || !hasHook(one, 'refresh')) return
  await boundRefresh($, id, isTick).catch((error: unknown) => noteModuleError(id, 'refresh', error))
}

/** The chosen module's view under the tab row; undefined: the Manager's (drawn by the shell from managerViewOf), or a module that failed. */
export function drawModule($: EngineInterface, e: RenderInput<'Pane'>, id: string, room: number): RenderElement | undefined {
  const one = paneModules().find(each => each.id === id)
  if (one === undefined || !hasHook(one, 'draw')) return undefined
  try {
    return boundDraw($, e, id, room)
  } catch (error) {
    noteModuleError(id, 'draw', error)

    return drawFailedTab($, e, one.title, error)
  }
}

/** A tab whose draw threw: one line saying so, under the tab row (the tab strip and the other tabs go on). */
function drawFailedTab($: EngineInterface, e: RenderInput<'Pane'>, title: string, error: unknown): RenderElement | undefined {
  try {
    const { Text } = $.ui.resolve(e)

    return <Text color={AMBER} wrap="wrap">{`The ${title} tab could not be drawn: ${errorTextOf(error)}`}</Text>
  } catch {
    return undefined
  }
}

/** A call of a module's tool (its owner is on): the module's answer; undefined where it has no tool hook. */
export async function moduleTool($: EngineInterface, owner: ModuleContract, name: string, call: Record<string, unknown>): Promise<string | undefined> {
  if (!hasHook(owner, 'tool')) return undefined

  return boundTool($, owner.id, name, call).catch((error: unknown) => {
    noteModuleError(owner.id, 'tool', error)

    return `${name}: the ${owner.label} module failed (${errorTextOf(error)}).`
  })
}

/** The lines the modules on add after a tool call's result (a subagent executor's in the manager, or an executor session's own). */
export async function moduleToolNotes($: EngineInterface, about: ToolCallAbout): Promise<string[]> {
  const notes: string[] = []
  for (const one of withHook('toolNote')) {
    const note = await boundToolNote($, one.id, about).catch((error: unknown) => {
      noteModuleError(one.id, 'toolNote', error)

      return undefined
    })
    if (note !== undefined) notes.push(note)
  }

  return notes
}

/** An executor session's own report was written (in that session): each module on does its part. */
export async function moduleOwnReport($: EngineInterface, task: string, answer: string): Promise<void> {
  for (const one of withHook('ownReport')) await boundOwnReport($, one.id, task, answer).catch((error: unknown) => noteModuleError(one.id, 'ownReport', error))
}

/** A pane closed: each module on looks whether it was its own. */
export async function modulePaneClosed($: EngineInterface, pane: string): Promise<void> {
  for (const one of withHook('paneClosed')) await boundPaneClosed($, one.id, pane).catch((error: unknown) => noteModuleError(one.id, 'paneClosed', error))
}

// ---- the modules' own sessions --------------------------------------------------------

/** A module's own session, with the module that runs it. */
export type OwnedSession = ModuleSession & { owner: ModuleContract }

/** The sessions the modules run of their own in the manager folder `folder` (the modules on, by default). */
export const moduleSessionsOf = (folder: string, modules: readonly ModuleContract[] = paneModules()): OwnedSession[] =>
  modules.flatMap(owner => (owner.sessions?.(folder) ?? []).map(session => ({ ...session, owner })))

/** The module session named `id` (case ignored), on or off: a session is its module's even while the module is off (no hook is asked then). */
export const moduleSessionOf = (folder: string | undefined, id: string): OwnedSession | undefined =>
  folder === undefined ? undefined : moduleSessionsOf(folder, unclashedModules()).find(one => one.id.toLowerCase() === id.toLowerCase())

/** Every module but those that claim the same thing as another (they own no session). */
export function unclashedModules(modules: readonly ModuleContract[] = allModules()): ModuleContract[] {
  const clashed = new Set(contractClashesOf(modules).flatMap(one => one.ids))

  return modules.filter(one => !clashed.has(one.id))
}

/** Whether the module that runs a session is on and has a hook. */
const isAsked = (session: OwnedSession, hook: ModuleHook): boolean => isModuleOn(session.owner.id) && hasHook(session.owner, hook)

/** One of the modules' sessions started (in that session). */
export async function moduleSessionStarted($: EngineInterface, session: OwnedSession): Promise<void> {
  if (isAsked(session, 'sessionStarted')) await boundSessionStarted($, session.owner.id, session.id).catch((error: unknown) => noteModuleError(session.owner.id, 'sessionStarted', error))
}

/** A prompt in one of the modules' sessions: the context lines its module adds. */
export async function moduleSessionPrompt($: EngineInterface, session: OwnedSession, text: string): Promise<string[]> {
  if (!isAsked(session, 'sessionPrompt')) return []

  return boundSessionPrompt($, session.owner.id, session.id, text).catch((error: unknown) => {
    noteModuleError(session.owner.id, 'sessionPrompt', error)

    return []
  })
}

/** A tool call in one of the modules' sessions, before it runs: the module's answer for its own tool; undefined: the call runs. */
export async function moduleSessionTool($: EngineInterface, session: OwnedSession, tool: string, call: Record<string, unknown>): Promise<string | undefined> {
  if (!isAsked(session, 'sessionTool')) return undefined

  return boundSessionTool($, session.owner.id, session.id, tool, call).catch((error: unknown) => {
    noteModuleError(session.owner.id, 'sessionTool', error)

    return `dispatch: ${errorTextOf(error)}`
  })
}

/** That call's result, for its module (its log). */
export async function moduleSessionToolDone($: EngineInterface, session: OwnedSession, done: SessionToolCall): Promise<void> {
  if (isAsked(session, 'sessionToolDone')) await boundSessionToolDone($, session.owner.id, session.id, done).catch((error: unknown) => noteModuleError(session.owner.id, 'sessionToolDone', error))
}

/**
 * A report of one of the modules' sessions: routed by its owner (the module
 * that declares the session), whose sessionReport hook gives what the manager
 * reads. A module that fails, or gives nothing, still lets the report through
 * whole (a report is never lost).
 */
export async function moduleSessionReport($: EngineInterface, session: OwnedSession, answer: string): Promise<string> {
  const plain = `[dispatch] Report from ${session.id}:\n\n${answer.trim() === '' ? '(an empty final message)' : answer.trim()}`
  if (!isAsked(session, 'sessionReport')) return plain
  const text = await boundSessionReport($, session.owner.id, session.id, answer).catch((error: unknown) => {
    noteModuleError(session.owner.id, 'sessionReport', error)

    return undefined
  })

  return text ?? plain
}

/** That report reached the manager: its owner does what follows. */
export async function moduleSessionReported($: EngineInterface, session: OwnedSession, answer: string): Promise<void> {
  if (isAsked(session, 'sessionReported')) await boundSessionReported($, session.owner.id, session.id, answer).catch((error: unknown) => noteModuleError(session.owner.id, 'sessionReported', error))
}

/** The manager opened a trust window for one of the modules' sessions' folders. */
export async function moduleTrustOpened($: EngineInterface, session: OwnedSession): Promise<void> {
  if (isAsked(session, 'trustOpened')) await boundTrustOpened($, session.owner.id, session.id).catch((error: unknown) => noteModuleError(session.owner.id, 'trustOpened', error))
}

// ---- what the modules on add to the core's texts (plain data, no $) ----------------

/** The STATUS words the modules on add to an executor's report. */
export const moduleReportStatuses = (): ReportStatus[] => paneModules().flatMap(one => one.reportStatuses ?? [])

/** The action rows' labels of the modules on (the open card's chip width). */
export const moduleCardActionLabels = (): string[] => paneModules().flatMap(one => one.cardActionLabels ?? [])

/** What the modules on add to read at an executor's start, beside the references the brief names. */
export const moduleExecutorStartReads = (): string[] => paneModules().flatMap(one => one.executorStartReads ?? [])

/** What a task folder holds and what is read first there, beside brief.md and progress.md (its CLAUDE.md). */
export const moduleTaskFolderHolds = (): string[] => paneModules().flatMap(one => one.taskFolderHolds ?? [])
export const moduleTaskFirstReads = (): string[] => paneModules().flatMap(one => one.taskFirstReads ?? [])

/** What else is always the executor's, beside commit and push. */
export const moduleExecutorOwns = (): string[] => paneModules().flatMap(one => one.executorOwns ?? [])

/** How the manager brings a woken session onto new start options; undefined: no module says. */
export const moduleRestartAdvice = (): string | undefined => paneModules().flatMap(one => (one.restartAdvice === undefined ? [] : [one.restartAdvice])).at(-1)

/** What DELETE and ARCHIVE clear of the modules' own, and what they never touch of theirs (modules on or off: what a module made stays its to clear). */
export const moduleTaskGoneClears = (): string[] => allModules().flatMap(one => one.taskGoneClears ?? [])
export const moduleTaskGoneKeeps = (): string[] => paneModules().flatMap(one => one.taskGoneKeeps ?? [])

/** The words after /dispatch the modules on declare, with their few words for the command's description. */
export const moduleCommandHelps = (): string[] => paneModules().flatMap(one => (one.commands ?? []).flatMap(command => (command.help === undefined ? [] : [command.help])))

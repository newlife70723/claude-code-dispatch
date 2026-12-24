import { EXECUTOR_MODELS } from './constants'

export type ExecutorModel = (typeof EXECUTOR_MODELS)[number]

/** One row of tasks.md: | Id | Status | Where | Waiting on | Updated |. */
export type Task = { id: string; status: string; where: string; waiting: string; updated: string }

/** What a task's progress.md says now. */
export type Progress = { now: string; next: string[]; questions: string[] }

/**
 * `repos`: each task's repo, as its brief.md names it; a task without one has no git keys.
 * `lastCtx`: each task's executor's context fill when it last reported, as its ctx.json keeps it.
 * `executors`: each task's executor's agent id, the first on its brief.md's "- Executor:" line.
 * `agentIds`: every agent id that line names (the first and the earlier ones), for the transcript marks.
 */
export type Board = {
  tasks: Task[]
  chosen?: string
  detail?: Progress
  repos: Record<string, string>
  lastCtx: Record<string, number>
  /** When each task's ctx.json was kept (its `at`, ms): with tasks.md's Updated, the age on its card. */
  lastCtxAt?: Record<string, number>
  executors: Record<string, string>
  agentIds: Record<string, string[]>
  /** Each task's executor session as its brief.md's "- Session:" line names it: the id it resumes by. */
  sessions: Record<string, string>
  /** Each task's folder: under the manager's tasks folder (older tasks), else under a task root. */
  dirs: Record<string, string>
  /** Every repo each task's brief names on its "Repo / worktree:" line (the first is `repos`'). */
  repoLists?: Record<string, string[]>
  /** What each task's card says of its permission preset (in force, not applied, or a session started before 0.1.13). */
  presets?: Record<string, { text: string; isBad: boolean }>
  /** Which plans (commit-plan.json, push-plan.json) wait in each task's folder, not done yet. */
  plans?: Record<string, { commit: boolean; push: boolean; worktree?: string }>
}

/**
 * ~/.claude/dispatch.json: the manager folder, and where new task folders go
 * (`taskRoot`; the roots used before it in `taskRoots`, where older tasks are
 * still looked for).
 */
export type Config = { folder?: string; taskRoot?: string; taskRoots?: string[]; modules?: Record<string, boolean>; settings?: Record<string, Record<string, unknown>> }

/** kind: needs (amber), blocked (red: failed, stopped?, idle?), running (green), waiting (grey-blue: blocked, waits for someone else), done (grey). */
export type Look = { kind: 'needs' | 'blocked' | 'running' | 'waiting' | 'done'; word: string; color: string }

/** What a repo has for the git keys: files not committed, and commits not on the remote. */
export type GitState = { changes: boolean; ahead: boolean }

// ---- executors as Claude sessions of their own --------------------------------
//
// In session mode an executor is a background Claude session (`claude --bg`),
// named dispatch-<id>, in its task's repo. The manager starts, messages and
// stops it through this mod's tools; the session's own copy of this mod finds
// which task it is (by its name in `claude agents --json`), passes each report
// to the manager through the task folder (reports.jsonl), keeps its ctx.json
// and the brief's "- Session:" line, and a module may restart it after its
// report (clear the conversation and go on). It outlives the manager's /clear and
// restart: the brief keeps the id it is woken by (`claude --bg --resume`).

export type ExecutorMode = 'session' | 'subagent'

/** One session as `claude agents --json` lists it; `pid` only while it runs. */
/** A busy executor session's conversation file as the stuck check last saw it. */
export type Growth = { size: number; mtimeMs: number; since: number; inTool?: boolean }

/** What a task's newest report, given to the manager at once (stop row ASK or FLOW), still asks of the person (README, Proxy mode: when the loop stops). */
export type Pending = {
  /** The reference number it answers. */
  number?: number
  status: string
  /** When it was given (ms). */
  at: number
  /** Its questions marked [person!]: they always stop. */
  red: string[]
  /** Its questions marked [person] (or not marked) with no recommendation. */
  yellow: string[]
  /** Its questions marked [person] (or not marked) that name a recommendation: in FLOW the manager answers them by it. */
  recommended: string[]
  /** Its WARNING lines: they always stop. */
  warnings: string[]
  /** Its NEXT line names the person. */
  isNextPerson: boolean
  /** The person sent a prompt for the task since. */
  isAnswered: boolean
}

export type Listed = { id?: string; name?: string; sessionId?: string; status?: string; state?: string; pid?: number; cwd?: string }

export type Note = { date: string; task?: string; text: string; isPinned: boolean; line: string }

/** hashes: each changed file's content as planned (git hash-object), null for a file deleted. */
export type CommitPlan = { repo: string; branch: string; head: string | null; files: string[]; hashes: Record<string, string | null>; message: string; author: { name: string; email: string }; checks?: string[]; checksTimeoutS?: number }

export type PushPlan = { repo: string; branch: string; remote: string; into?: string }

/**
 * A plan file read: none (no file, empty, or done already), a usable plan
 * (with notes for the question, such as keys the mod does not use), or what is
 * wrong with it, each problem naming its key, for a toast.
 */
export type PlanRead<T> = undefined | { plan: T; notes: string[] } | { problems: string[] }

/** A plan file read whole: one plan, or a list of them (one per repo; `isList`), or what is wrong; undefined where none waits. */
export type PlansRead<T> = undefined | { plans: { plan: T; notes: string[] }[]; isList: boolean } | { problems: string[] }

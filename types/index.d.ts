/**
 * How one task is marked in the manager's conversation: the colour of its
 * edge (fixed for the task, from its id), and its status light now.
 */
export type TaskMark = {
  /** The task's id as tasks.md writes it. */
  id: string
  /** The edge's colour: the same for the task every time. */
  colour: string
  /** The status light's colour: amber needs you, green running, grey-blue blocked (waits for someone else), red failed / stopped? / idle?, grey done. */
  light: string
  /** The status word: `needs you`, `running`, `blocked` or `done`. */
  status: string
  /** How many of its reports wait behind ✉ for the person's press (the manager's session only); absent: none. app-look's task tab shows ✉ and the number. */
  held?: number
  /** One of those held reports carries a WARNING line, or the newest report given at once has one not answered: app-look's task tab shows a red !. */
  warning?: boolean
  /** The newest report given at once (stop row ASK or FLOW) stops for the person, not answered yet: app-look's task tab shows ●. */
  waits?: boolean
}

/**
 * What dispatch gives for the manager's conversation, read by a mod that
 * draws the transcript (app-look). Kept only in the manager session; never
 * written elsewhere, so it reads as undefined there.
 */
export type TaskMarks = {
  /** Each task's mark, by its id in lower case. */
  tasks: Record<string, TaskMark>
  /** Each executor's agent id (on its brief's "- Executor:" line, or a live one by name) to its task's id in lower case. */
  agents: Record<string, string>
}

declare module 'claude-code' {
  interface PluginState {
    dispatch: {
      marks: TaskMarks
      /** 0.1.46: the task whose tab the person asked for by pressing its card's report mark, and a number that grows with each ask; app-look 0.3.10 chooses that tab. */
      tabWanted: { id: string; serial: number }
    }
    // app-look's own values, read here only: its chosen tab ('' ALL, 'general', or a task id in lower case) and whether its tab strip is on.
    'app-look': {
      tab: string
      tabs: boolean
    }
  }
}

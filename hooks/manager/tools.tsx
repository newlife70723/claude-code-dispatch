import type { ToolSpec } from 'claude-code'

/**
 * The Manager's tools: the manager session calls them in session mode
 * (executors run as Claude sessions of their own). Registered by
 * registerTools (core/reports.tsx) while the Manager is on, answered by
 * serveTool there.
 */
export const MANAGER_TOOLS: ToolSpec[] = [
  {
    name: 'start_executor',
    description:
      "Starts a task's executor as a background Claude session of its own (named dispatch-<task>, in the repo the task's brief.md names), records it on the brief's \"- Session:\" line, and gives it the message. Its reports are held on the task's card (one line \"[dispatch] <task> #<n> <STATUS> — report held (✉)\" comes to you) and reach you as \"[dispatch] Report from <task>\" when the person presses ● (the report inbox). Refused while reports are held for the task.",
    inputSchema: {
      type: 'object',
      properties: { task: { type: 'string', description: 'The task id (its folder name under tasks/).' }, message: { type: 'string', description: 'The message, starting with "[#<n>] ".' } },
      required: ['task', 'message'],
    },
  },
  {
    name: 'send_executor',
    description: "Sends a message to a task's executor session; a stopped one is woken from the brief's Session line first. Its report is held on the task's card (you get one line) and reaches you as a \"[dispatch] Report from <task>\" message when the person presses ● (the report inbox). Refused while reports are held for the task.",
    inputSchema: {
      type: 'object',
      properties: { task: { type: 'string', description: 'The task id.' }, message: { type: 'string', description: 'The message, starting with "[#<n>] ".' } },
      required: ['task', 'message'],
    },
  },
  {
    name: 'stop_executor',
    description: "Stops a task's executor session (its conversation is kept; send_executor wakes it).",
    inputSchema: { type: 'object', properties: { task: { type: 'string', description: 'The task id.' } }, required: ['task'] },
  },
  {
    name: 'open_trust_window',
    description: "Opens a terminal window in a task's repo (or, for a module's own session, the id it gives, that session's folder) running Claude, so the person answers Claude's own folder-trust question. Only after the person said yes.",
    inputSchema: { type: 'object', properties: { task: { type: 'string', description: 'The task id, or the id of a module\'s own session.' } }, required: ['task'] },
  },
]

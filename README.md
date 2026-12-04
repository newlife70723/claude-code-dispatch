# Claude Code dispatch

A manager folder for your work. A Claude session started in it is the **manager**: you tell it what you need, it hands each task to an **executor** agent, relays the executor's questions to you and your answers back, and keeps a task list. You talk to the manager alone, so its conversation stays short, and an urgent task is just one more executor while the others keep going.

This is an unofficial mod, not made or supported by Anthropic.

## Install

```
/plugin install dispatch --marketplace newlife70723/claude-code-dispatch
```

## Set up

Once installed, the **DISPATCH** pane opens beside the conversation (in a wide terminal) and says **Not assigned**:

```
┌ DISPATCH ──────────────────────────────────┐
│ ○ Not assigned                             │
│                                            │
│ Pick the folder that will be your manager. │
│ A Claude started there hands tasks to      │
│ executors.                                 │
│                                            │
│ [ Use this folder ]                        │
│   C:\Users\you\some-project                │
│ [ Choose a folder… ]                       │
└────────────────────────────────────────────┘
```

**Use this folder** takes the folder this session started in; **Choose a folder…** opens the system's folder window. Close the pane instead and it no longer opens by itself; `/dispatch` opens it again. Once a folder is assigned, the pane shows only in sessions started there.

From the prompt: `/dispatch setup` shows the choice again (to move the manager), and `/dispatch setup D:\work\manager` assigns that folder at once.

The folder is kept in `~/.claude/dispatch.json`, and these are laid out there (a file already there is kept):

```
<manager folder>\
├─ tasks.md               the task list: | Id | Status | Where | Waiting on | Updated |
└─ tasks\
   ├─ _template\brief.md      goal, repo / worktree, what is allowed, done when
   ├─ _template\progress.md   Now / Done / Next / Questions
   └─ <id>\                   one folder per task: brief.md, progress.md
```

Put your own rules (what never to commit, how secrets are shared, ...) in the folder's `CLAUDE.md`: the manager copies them into every brief.

## In the manager session

Only a session started in the manager folder is changed; every other session is left as it was.

- The manager's way of working: one brief and one executor per task, relay questions, keep `tasks.md` current, report only what matters. The mod keeps it in `<manager folder>/.dispatch/manager.md` (rewritten when the mod changes) and adds one line, `@.dispatch/manager.md`, to the folder's `CLAUDE.md`, so Claude Code reads it as the session starts. Your own `CLAUDE.md` keeps everything else it says.
- The agent type `dispatch:executor` is defined. It reads the task's brief, progress and references, works in the repo the brief names until the task is done, keeps `progress.md` current, and stops with `STATUS: DONE`, `NEEDS_INPUT` or `BLOCKED` when it needs you.
- The **DISPATCH** pane (beside the conversation in a wide terminal) lists the tasks and shows the Now / Next / Questions of one: the one you picked, else the first that waits for you. It reads the files every 5 seconds, and a toast says when a task starts waiting for you.

```
┌ DISPATCH ──────────────────────────────────┐
│ ● IUW-2011-secrets              running    │
│ ! CA-graphmail                  needs you  │
│ ✓ hand-off-repos                done       │
│                                            │
│ CA-graphmail                               │
│ Now : Waiting for the time to rotate.      │
│ Next: Rotate the ClientSecret              │
│ Q1  : Rotate now or on Friday?             │
└────────────────────────────────────────────┘
```

## Commands

| Command | What it does |
|---|---|
| `/dispatch` | Lists the tasks; in the manager session, opens the pane |
| `/dispatch setup` | Shows the choice of manager folder in the pane |
| `/dispatch setup <folder>` | Assigns that folder and lays out its files |
| `/dispatch show <id>` | The task the pane details |

## Works well with

[claude-code-hand-off](https://github.com/newlife70723/claude-code-hand-off): `/handoff` in the manager session keeps the manager's own notes; an executor's notes can go in its task folder.

## What it needs

Claude Code with mods (function-hooks plugins), in a terminal. The pane is drawn beside the conversation from 144 columns, or when you run `/dispatch`.

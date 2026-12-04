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
   ├─ _template\brief.md      goal, repo / worktree, executor, what is allowed, done when
   ├─ _template\progress.md   Now / Done / Next / Questions
   └─ <id>\                   one folder per task: brief.md, progress.md,
                              ctx.json (the executor's context at its last report)
```

Put your own rules (what never to commit, how secrets are shared, ...) in the folder's `CLAUDE.md`: the manager copies them into every brief.

## In the manager session

Only a session started in the manager folder is changed; every other session is left as it was.

- The manager's way of working: one brief and one executor per task, relay questions, keep `tasks.md` current, report only what matters. When it starts an executor it records the executor's agent id in the brief, as `- Executor: <agentId>` under the Branch line (earlier ids kept after it: `- Executor: <new id> (earlier: <old ids>)`). When an executor is gone (after a restart), the manager first resumes it with SendMessage to that id, and starts a new one on the task folder only if that fails, recording the new id. The template brief the mod lays out has the line; a template already in the folder is never overwritten, so add the line there yourself. The mod keeps it in `<manager folder>/.dispatch/manager.md` (rewritten when the mod changes) and adds one line, `@.dispatch/manager.md`, to the folder's `CLAUDE.md`, so Claude Code reads it as the session starts. Your own `CLAUDE.md` keeps everything else it says.
- The agent type `dispatch:executor` is defined. It reads the task's brief, progress and references, works in the repo the brief names until the task is done, keeps `progress.md` current, and stops with `STATUS: DONE`, `NEEDS_INPUT` or `BLOCKED` when it needs you.
- The **DISPATCH** pane (beside the conversation in a wide terminal) lists the tasks as cards, each in a frame of its status color. Closed, a card is one line: a status light (● amber: needs you, green: running, red: blocked, grey: done) and the task's name, and every closed card is the same size. The chevron (▾) at a card's end opens it to show where the task works, when it was updated, its executor's agent id (`agent <id>`, whole, the first id on the brief's `- Executor:` line; no line, nothing shown), and its Now / Next / Questions; ▴ closes it. One card is open at a time.
  Before the chevron, in the manager session, a card shows how full its executor's context is (`ctx 45%`): the executor that the manager started under the task's id, while it is live (pending, running, waiting or idle). The number comes from the executor's last model response, which the mod watches without changing it (input tokens, cached or not, over the session's context window: an executor inherits the session's model). When an executor reports (its turn ends: DONE, NEEDS_INPUT or BLOCKED), its last number is kept in `tasks/<id>/ctx.json` (`{ "ctx": 45, "at": "<time>" }`, the only file the pane writes in a task folder) and the card shows that number dim (`ctx 45%` in the colour of the dim keys) until the executor answers again; after a restart too. Blank only when no executor of the task has reported and none live has answered since the mod loaded.
  After the chevron, a task whose brief.md names a repo (its "Repo / worktree:" line) has two git keys: **✓** commit and **↑** push. They are dim (and do nothing) on a task that is not done, and while git has nothing for them: ✓ lights up when the repo has files not committed, ↑ when it has commits not on the remote (a branch never pushed counts). The pane reads that with one read-only `git status --porcelain=v2 --branch` per done task's repo: at once when the task files change (an executor reporting a commit) or on `/dispatch`, else at most every 30 seconds. Pressed, a key reads git again first: if there is nothing to do after all, a toast says so and nothing is sent; else it puts `Commit <id>` or `Push <id>` in the prompt for you to send. The manager hands it to the task's executor, which shows you what it would commit or push (files, message, branch, remote, GitHub account) and does it only after your yes. A wrong account, it stops and asks; it never switches accounts. The two glyphs are constants (`COMMIT_GLYPH`, `PUSH_GLYPH`) in `hooks/register.tsx`.
  It reads the files every 5 seconds, and a toast says when a task starts waiting for you.

```
┌ DISPATCH ──────────────────────────────────┐
│ ╭────────────────────────────────────────╮ │
│ │ ● CA-graphmail        ctx 45% ▴        │ │
│ │ E:\wt\CA-be                            │ │
│ │ updated 2026-12-04                     │ │
│ │ agent adba238dda4236fd6                │ │
│ │ NOW   Waiting for the time to rotate.  │ │
│ │ NEXT  Rotate the ClientSecret          │ │
│ │ ASK   1. Rotate now or on Friday?      │ │
│ ╰────────────────────────────────────────╯ │
│ ╭────────────────────────────────────────╮ │
│ │ ● IUW-2011-secrets    ctx 12% ▾  ✓  ↑  │ │
│ ╰────────────────────────────────────────╯ │
│ ╭────────────────────────────────────────╮ │
│ │ ● hand-off-repos      ctx 37% ▾  ✓  ↑  │ │
│ ╰────────────────────────────────────────╯ │
└────────────────────────────────────────────┘
```
(hand-off-repos' `ctx 37%` is dim: the number its executor had when it reported. The drawing is a guess at the terminal's look.)

## Commands

| Command | What it does |
|---|---|
| `/dispatch` | Lists the tasks; in the manager session, opens the pane |
| `/dispatch setup` | Shows the choice of manager folder in the pane |
| `/dispatch setup <folder>` | Assigns that folder and lays out its files |
| `/dispatch show <id>` | Opens that task's card in the pane |

## Works well with

[claude-code-hand-off](https://github.com/newlife70723/claude-code-hand-off): `/handoff` in the manager session keeps the manager's own notes; an executor's notes can go in its task folder.

## What it needs

Claude Code with mods (function-hooks plugins), in a terminal. The pane is drawn beside the conversation from 144 columns, or when you run `/dispatch`.

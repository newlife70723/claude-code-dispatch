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

**A second manager folder, for trying a version out:** set `DISPATCH_FOLDER` to a folder and start Claude there with this copy of the mod, for example in PowerShell:

```
cd C:\path\to\other-manager; $env:DISPATCH_FOLDER = 'C:\path\to\other-manager'; claude --plugin-dir C:\path\to\this\mod
```

That session takes the folder as its manager folder; `~/.claude/dispatch.json` is neither read nor written, and the settings (task root) are kept in `<folder>\.dispatch\config.json`. Executor sessions it starts get the same `--plugin-dir`, and `DISPATCH_FOLDER` through `.dispatch\executor-settings.json`. Without the variable, nothing changes, and a `DISPATCH_FOLDER` left in `executor-settings.json` from such a run is taken out (the file's other keys stay).

## In the manager session

Only a session started in the manager folder is changed; every other session is left as it was.

The pane's top keys are **≡ FOLDER**, **+ NEW TASK** and **≡ RESTORE** (the last in session mode). They are one width with their labels centred and unfilled, and they wrap whole onto a second row only when the pane is too narrow. Under them a muted line shows the task root, its end kept with `…` where long. **≡ FOLDER** opens a small FOLDER box with two lines. **manager ✎** chooses the manager folder; when `DISPATCH_FOLDER` sets it for the session, it says so instead and changes nothing. **tasks ✎** chooses where task folders go. Pressing **≡ FOLDER** again closes the box.

- The manager's way of working: one brief and one executor per task, relay questions, keep `tasks.md` current, report only what matters. When it starts an executor it records the executor's agent id in the brief, as `- Executor: <agentId>` under the Branch line (earlier ids kept after it: `- Executor: <new id> (earlier: <old ids>)`). When an executor is gone (after a restart), the manager first resumes it with SendMessage to that id, and starts a new one on the task folder only if that fails, recording the new id. The template brief the mod lays out has the line; a template already in the folder is never overwritten, so add the line there yourself. The mod keeps it in `<manager folder>/.dispatch/manager.md` (rewritten when the mod changes) and adds one line, `@.dispatch/manager.md`, to the folder's `CLAUDE.md`, so Claude Code reads it as the session starts. Your own `CLAUDE.md` keeps everything else it says.
- Admin work and task work: executors do **task work**, anything that needs the task's repo or context (reading or changing code, running checks). **Admin work** needs neither (creating or editing a ticket, looking up a sprint or a status, reporting progress from `tasks.md` and `progress.md`, explaining a concept, drafting a message, a small lookup such as a task's git status): the manager does it itself, so a small job does not wake an executor with a large context. A longer admin job may go to a fresh agent with no task context, never to a task's executor. Admin work about a task is noted in that task's `progress.md`; outward-facing or hard-to-undo actions still need your yes; commit, push and hand-off stay with the executor; when unsure, the manager asks. A `[<id>]` message that is admin work is answered by the manager; only task work goes to the executor. In a reply, each part about a task starts with a tag line `── [<id>] #<n> ──` (see Reference numbers).
- The agent type `dispatch:executor` is defined. It reads the task's brief, progress and references, works in the repo the brief names until the task is done, keeps `progress.md` current, and stops with `STATUS: DONE`, `NEEDS_INPUT` or `BLOCKED` when it needs you (`HANDED_OFF` after a hand-off).
- Executors run on **Opus** by default, whatever model the manager session runs on. `/dispatch model opus|sonnet|haiku|fable|inherit` changes it (`inherit`: the manager's own model) and `/dispatch model` says which; the choice is kept in the mod's store. The executor type is registered with that model, and the manager's rules tell it to pass the same `model` to the Agent tool when it starts an executor, so the choice holds even where the registered default is not used. A change holds for executors started after it; a running executor keeps the model it started on. Whether a resumed executor (SendMessage to its id) keeps its first model or takes the new default is not stated by the mod API.
- The **DISPATCH** pane (beside the conversation in a wide terminal) lists the tasks as cards, each in a frame of its status color. Closed, a card is one line: a status light (● amber: needs you, green: running, red: blocked, grey: done), a small square (■) in the task's edge colour (the colour its parts get in the conversation with app-look), and the task's name, and every closed card is the same size. The chevron (▾) at a card's end opens it to show where the task works, when it was updated, its executor's agent id (`agent <id>`, whole, the first id on the brief's `- Executor:` line; no line, nothing shown), and its Now / Next / Questions; ▴ closes it. One card is open at a time. Only the chevron opens and closes a card.
  In the manager session the light and name are a key of their own: pressed, they put `[<id>] ` in front of the prompt (in place of another task's prefix; what you had typed is kept), the cursor at the end, so you write a message for that task. The manager answers admin work itself; task work it sends to that task's executor (resuming it by its recorded id, or starting one on the task folder), and it updates the row.
  Before the chevron, in the manager session, a card shows how full its executor's context is (`ctx 45%`): the task's executor while it is live (pending, running, waiting or idle). The executor is found by its name (the task id the manager gives it where the Agent tool takes a name), or else by its agent id (the id kept from the Agent result that started it, then the brief's "- Executor:" line), so one started with no name is found too. The number comes from the executor's last model response, which the mod watches without changing it (input tokens, cached or not, over the context window of the executor's own model: the model its last request named. On the session's model, that is the session's window; on another model, the mod's own table of windows, since the mod API gives the session's window alone: a million for Fable, Mythos, Opus 4.6 and later, Sonnet 4.6 and later, Haiku 5 and later, and any `[1m]` id; 200,000 for older ones; the session's for a model it does not know). The auto hand-off fill uses the same number. When an executor reports (its turn ends: DONE, NEEDS_INPUT or BLOCKED), its last number is kept in `tasks/<id>/ctx.json` (`{ "ctx": 45, "at": "<time>" }`, the only file the pane writes in a task folder) and the card shows that number dim (`ctx 45%` in the colour of the dim keys) until the executor answers again; after a restart too. Blank only when no executor of the task has reported and none live has answered since the mod loaded.
  After the chevron, a task whose brief.md names a repo (its "Repo / worktree:" line) has two git keys: **✓** commit and **↑** push. They are dim (and do nothing) on a task that is not done, and while git has nothing for them: ✓ lights up when the repo has files not committed, ↑ when it has commits not on the remote (a branch never pushed counts). The pane reads that with one read-only `git status --porcelain=v2 --branch` per done task's repo: at once when the task files change (an executor reporting a commit) or on `/dispatch`, else at most every 30 seconds. Pressed, a key reads git again first: if there is nothing to do after all, a toast says so and nothing is sent; else it puts `Commit <id>` or `Push <id>` in the prompt for you to send. The manager hands it to the task's executor, which never commits or pushes itself: it writes a plan into its task folder (`commit-plan.json`: repo, branch, HEAD, files, message, author; `push-plan.json`: repo, branch, remote) and tells you to press the key again. Pressed with a plan there, the key shows the plan in a question (files as `git status` shows them, the whole message, author and committer; for a push the remote, its owner, the account git config names for it, and the commits) with **Commit** / **Push** and **Not now**. On your yes the mod itself runs `git add -- <files>` and `git -c user.name=… -c user.email=… commit --only -F - -- <files>` (or `git push <remote> <branch>`, never forced): no model stands between your yes and git, so no permission review can turn it down. A plan may name any repo on the brief's "Repo / worktree:" line (several full paths, separated by `, `, the first the task's main repo), and git then runs in that repo; a waiting plan lights its key even when the first repo has nothing to commit or push. Refused without asking: a plan whose repo is not on that line, a branch or HEAD that moved since the plan, a full path, a path out of the repo, or a `.env` file. Then the plan is marked done, and the prompt holds `[<id>] committed <sha> "<subject>"` (or `[<id>] pushed …`) for you to send on to the executor. A wrong account, the executor stops and asks and writes no push plan; nothing ever switches accounts. The two glyphs are constants (`COMMIT_GLYPH`, `PUSH_GLYPH`) in `hooks/register.tsx`.
  With the [hand-off](https://github.com/newlife70723/claude-code-hand-off) mod, a third key comes first, before them (🤝 ✓ ↑): **🤝** hand off (`HANDOFF_GLYPH`). It is shown and pressable on every task that has an executor (one recorded in its brief, or one live), done tasks included; on a task with no executor its slot is blank (an emoji cannot be drawn dim), four cells on every card so the cards line up. Pressed, it first looks whether the hand-off mod has settings for the task's repo (the brief's "Repo / worktree:" line; read only, from `~/.claude/hand-off-places.json`). None yet: hand-off's own setup opens for that repo (`/handoff setup <repo>`), and once you save, 🤝 works. Set up (or a task with no repo): it puts `Hand off <id>` in the prompt for you to send. The manager hands it to the task's executor, which stops and writes a note as the hand-off mod would, following the repo's settings: in its notes folder (e.g. `<repo>\hand-off\<date>-<time>-<title>.md`), from as many of its last steps and with as many commits as set there. With no repo or no settings, the note goes to `tasks/<id>/hand-off/` with hand-off's defaults. It returns `STATUS: HANDED_OFF` with the note's path, and the manager starts a new executor told to continue from that note, and records its id. To see and change the repo's settings, an open card starts with a framed **HAND-OFF** box (while hand-off is on and the brief names a repo): the notes folder, how many steps and commits, and the auto fill, with a **≡ CHANGE** key; with no settings yet it says *not set up yet* and has **≡ SET UP**. Either key opens the same setup for that repo, showing what is set now. When you save a change, the pane notices (it watches that repo's entry in hand-off's settings file, at the next 5-second read or when the popup closes) and puts `[<id>] hand-off settings changed: notes <folder> · last 10 steps · 5 commits` in the prompt for you to send; the manager passes it to the task's executor, which uses the new settings from then on. Cancelled or unchanged: nothing is put in the prompt (the watch ends when the popup closes, or after 10 minutes).
  A task in the task root (see below) has hand-off settings of its own instead of its repo's: the executor's session runs in the task folder, so 🤝 and the HAND-OFF box look at the task folder's entry, and the setup opens for `<root>\<id>`, never for the repo. At its first start the mod makes that entry from the repo's settings, with the notes in the task folder, so a hand-off works at once; it is marked `"madeBy": "dispatch"` and counts as *not set up yet* until you save the task's settings in hand-off's setup (which writes the entry without the mark).
- Auto hand-off: where the repo's hand-off settings have an auto fill (`auto 50%` in the HAND-OFF box), the task's executor hands off by itself. An executor cannot see its own context, so the pane, which measures it (the `ctx` number), tells it: when the fill is reached, the executor reads one note after its next tool result ("[dispatch] Your context is 55% full, and this task's repo has auto hand-off at 50%. Hand off now ..."), writes the hand-off note the usual way and returns `STATUS: HANDED_OFF`; the manager starts the next executor from the note. One note per crossing (again only after the context fell under the fill and rose back). Only an executor the manager started for a task is ever told: never the manager, never another agent. No settings, auto off, or hand-off off in the pane: nothing happens.
- Hand-off found: the first time the pane sees the hand-off mod (its `/handoff` is listed), a card above the keys asks **Use it from DISPATCH?** with **YES** and **NOT NOW**. The answer is kept (the mod's own store) and not asked again; `/dispatch handoff on|off` changes it. Without the hand-off mod nothing is asked or shown.
  It reads the files every 5 seconds, and a toast says when a task starts waiting for you.

```
┌ DISPATCH ──────────────────────────────────┐
│ ╭────────────────────────────────────────╮ │
│ │ ● ■ CA-graphmail   ctx 45% ▴ 🤝        │ │
│ │ ╭────────────────────────────────────╮ │ │
│ │ │ HAND-OFF                           │ │ │
│ │ │ notes E:\wt\CA-be\hand-off         │ │ │
│ │ │ 10 steps · 5 commits · auto 50%    │ │ │
│ │ │ ╭──────────╮                       │ │ │
│ │ │ │ ≡ CHANGE │                       │ │ │
│ │ │ ╰──────────╯                       │ │ │
│ │ ╰────────────────────────────────────╯ │ │
│ │ E:\wt\CA-be                            │ │
│ │ updated 2026-12-04                     │ │
│ │ agent adba238dda4236fd6                │ │
│ │ NOW   Waiting for the time to rotate.  │ │
│ │ NEXT  Rotate the ClientSecret          │ │
│ │ ASK   1. Rotate now or on Friday?      │ │
│ ╰────────────────────────────────────────╯ │
│ ╭────────────────────────────────────────╮ │
│ │ ● ■ IUW-2011-secr… ctx 12% ▾ 🤝  ✓  ↑  │ │
│ ╰────────────────────────────────────────╯ │
│ ╭────────────────────────────────────────╮ │
│ │ ● ■ hand-off-repos ctx 37% ▾ 🤝  ✓  ↑  │ │
│ ╰────────────────────────────────────────╯ │
└────────────────────────────────────────────┘
```
(With hand-off on. A long name is cut to keep the columns in line. CA-graphmail names no repo, so it has no ✓ ↑ but has 🤝; hand-off-repos is done and still has 🤝 (its executor is recorded); its `ctx 37%` is dim: the number its executor had when it reported. 🤝 takes two cells, which a plain-text drawing cannot show evenly. The drawing is a guess at the terminal's look.)

## Executors as Claude sessions of their own

By default (`/dispatch executors session`) an executor is not a subagent of the manager but a background Claude session of its own (`claude --bg`), so it keeps running when the manager clears its conversation, restarts or closes, and you can open it yourself. `/dispatch executors subagent` goes back to subagents (the Agent tool, as described above); the choice is kept in the mod's store and the manager's rules follow it.

- The manager has four tools of this mod: `mcp__dispatch__start_executor` (task, message), `send_executor` (task, message), `stop_executor` (task) and `open_trust_window` (task). Its rules say when to use which.
- **Start:** `claude --bg --name dispatch-<id> --permission-mode <mode> --settings <manager>\.dispatch\executor-settings.json --append-system-prompt-file <manager>\.dispatch\executor.md --model <the dispatch model>`, in the repo the brief's "Repo / worktree:" line names (no repo: not started). The mod then gives it the message (with the task folder's path) by its name, and records it on the brief as `- Session: <id>; conversations: <newest> (earlier: …)`: the first id is the one it is woken by, the conversations its /clear-separated parts, newest first.
- **Messages** go by the session's name (`$.session.send`), which a /clear does not change (a /clear does change the session id, and a message to the old id is lost). A stopped session (a reboot, `stop_executor`) is woken first with `claude --bg --resume <that first id>` and no other flag: that continues the same session, its newest conversation, with the options it was started with (a short id or any extra flag starts a copy instead).
- **Reports:** in the executor's session this mod knows it is the executor of `<id>` (its name in `claude agents --json`), tells its model so with every prompt (task folder; nobody is there, never wait for a person), and appends each final message of a turn to `tasks/<id>/reports.jsonl`, its fill to `tasks/<id>/ctx.json`. In the manager the mod reads those files every 5 seconds (and on `/dispatch`) and passes each new report in as a prompt of its own, `[dispatch] Report from <id> (its executor session): …` (it waits while a turn runs), with the "from" line in `refs.md`; one written while the manager was closed comes in at its next start. How many of a task's reports were passed in is kept twice: in the mod's store and beside reports.jsonl in `reports-given.json` (a new install of the mod starts with an empty store, the task folder keeps its count). A count above the lines reports.jsonl holds is not trusted; of the trusted ones the larger wins and is written back to both. With none trusted but some kept, the file was replaced, so its present lines count as passed in; with none kept at all, every report is passed in.
- **Hand-off in place:** when an executor reports `STATUS: HANDED_OFF` with a note's path, its session clears its conversation and goes on from that note by itself, like the manager does; the hand-off mod's own auto hand-off (at the repo's auto fill) works in its session too. Each new conversation goes first on the brief's Session line.
- **Trust:** a background session cannot ask whether to trust a folder, and `claude --bg` refuses one that is not trusted. The start then says so; the manager asks you, and on your yes `open_trust_window` opens a PowerShell window in that folder running `claude`, so you answer Claude's own trust question there (then `/exit`) and the manager starts the executor again. The mod never writes the trust flag itself.
- **Permissions:** the executor runs with `<manager>\.dispatch\executor-settings.json` (written once, then yours to change): reading and editing files, git status/diff/log/show/branch, plugin tests, tsc and npm test are allowed; `git commit` and `git push` stay asked (the executor does neither: see ✓ and ↑). Its mode is that file's `permissions.defaultMode` (`auto`, `default`, `acceptEdits`, `plan` or `dontAsk`), passed as `--permission-mode` to each executor started from then on; none set, or `bypassPermissions`, starts it in `auto`. A question in a background session waits until you open it: `claude attach <the first 8 characters of the Session id>` (the card says *waiting in its session*).
- **Task folders outside the manager:** `/dispatch taskroot <folder>` (or **≡ FOLDER** in the pane, then **tasks ✎**, which opens the folder window; **+ NEW TASK** opens it first while none is chosen) sets where new task folders go: `<root>\<id>`, holding brief.md, progress.md, hand-off notes, reports.jsonl and ctx.json. `tasks.md`, `refs.md` and the brief template stay in the manager folder. A task keeps its folder when the setting changes: the mod looks for a task's brief in the manager's `tasks\<id>`, the root, and the roots used before (kept in `~/.claude/dispatch.json`).
- **Snapshots:** **📸** on each task card's key row (after 🤝, before ✓ ↑) puts `Snapshot <id>` in the prompt. The manager has the executor hand off, packs the task with its `snapshot_task` tool, and stops the executor so the repo stays as the snapshot has it. The task stays in tasks.md. A snapshot is one readable file, `<root>\_snapshots\<id>-<yyyy-mm-dd>-<hhmm>.md`, holding: the task's brief.md (its "Repo / worktree:" line made the repo's exact path, and its "Branch:" line the branch; what they said before is kept on a line after each), progress.md, the hand-off note, the repo, branch and HEAD, its tasks.md row, and its open questions. Anything that looks like a key, token or password (private keys, AWS/GitHub/Slack tokens, `sk-` keys, JWTs, passwords in connection strings, a value given to a name such as `ApiKey` or `ClientSecret`) stops the packing; it says the file, line and kind, never the value. For a task folder from before (no 📸 there), use `/dispatch snapshot <task folder | id> [hand-off note] [--repo <full path>]`. The note can be named within the folder; left out, the newest in its hand-off folder is used. `--repo` is needed when the brief's repo line is not one exact path, because a path in prose may be another task's.
  - **A task with no repo of its own:** a brief whose Repo line starts with `none` (or `n/a`), or `--no-repo`. The snapshot records repo, branch and HEAD as `none`, and the old Repo line is kept as its notes line, so the folders it reads are not lost. Restore skips the repo checks, and the executor starts in the task folder alone, with no `--add-dir`.
  - **The task folder's other files** (drafts and the like, six folders deep) go into the snapshot as they are, and restore writes them back into `<root>\<id>`. The secret check covers them too. Left out, and listed in the snapshot's head and in the answer: `ctx.json`, `reports.jsonl`, `reports-given.json`, `commit-plan.json`, `push-plan.json` (a plan holds for one HEAD only) and `CLAUDE.md` (the mod's own; restore also clears the task's count of passed-in reports in the store, so the restoring side counts from its own reports.jsonl), the hand-off folder (only the chosen note goes), hidden entries, files over 256 KB, and binary files.
- **Restore:** **≡ RESTORE** at the top of the pane lists the snapshots (newest first), and `/dispatch restore <file>` takes a full path. Choosing one first checks three things. If the id is taken (in tasks.md, or `<root>\<id>` exists) or the repo is gone, it stops. If the repo's branch or HEAD differs from the snapshot, it stops too and says what changed; `/dispatch restore "<file>" anyway` then goes on all the same. Otherwise it writes `<root>\<id>` back: the brief without the old Session and Executor lines but with `- Restored from: <file>`, plus progress.md and the note. It adds the task's row to tasks.md (status running, updated today), and puts `[<id>] Restored from the snapshot …: start its executor and continue from the hand-off note …` in the prompt for you to send.
  - The executor session then starts **in the task folder**, each repo on the brief's "Repo / worktree:" line added with its own `--add-dir` right after `--bg` (the option takes several values, so nothing else may follow it). An older task whose folder is inside the manager folder still starts in its repo: a session there would read the manager's CLAUDE.md.
  - Each start writes the task folder's own `CLAUDE.md`: which task it is and "read brief.md and progress.md first" (and the newest hand-off note), with no imports. It is read again after every /clear.
  - Your own rules: where `<manager>\my-rules.md` exists, the manager's CLAUDE.md imports it and the mod keeps `<root>\CLAUDE.md` a copy of it, which every task session reads as its parent folder's. (A background session does not load an `@import` of a file outside its own folder: nobody is there to allow it. So a copy, not an import.)
  - The repos' own CLAUDE.md come in through `--add-dir` with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`, which the mod keeps in executor-settings.json's `env`; `/dispatch repomd off` takes it out (the task's CLAUDE.md then says to read them).
  - With the hand-off mod, the task folder gets its own entry in hand-off's settings, made once from the repo's (else the manager folder's), with the notes in `<task folder>\hand-off`, so the hand-off mod in the executor's session (its project is the task folder) hands off at that fill.
  - Trust: trusting the root once covers every task folder in it, so the trust window opens at the root.
- **Cards:** the open card shows `session <first 8> · working | idle | waiting in its session | stopped` (from `claude agents --json`, read every 5 seconds); the `ctx` number comes from the session's own ctx.json, bright while it works.

## Reference numbers

In the manager session the mod numbers each message you send and each message the manager sends an executor, from one count kept in the mod's own store (it goes on across sessions). The manager counts nothing: it reads the number in a line beside your message that you do not see ("Reference number of this exchange: #41"), and writes it in its tag lines, `── [<id>] #41 ──` (`── #41 ──` for text about no task). The manager writes the numbers for its own messages to executors: the line beside your message also says which numbers this turn's messages to executors take (#42 for the first, then one more each), and after each such message the tool result names the next one. The mod never changes a tool call: a changed call would be sent back by auto mode's review and cost a second round. It only reads the `[#42] ` at the start of the Agent prompt or SendMessage, keeps which number went to which task, and tells the manager when a message to an executor carried none. The executor ends its STATUS line with that number (`STATUS: DONE #42`), and that line is where the number comes back: the mod adds nothing beside a report, since in this build a hand-back or a background task's notification reaches the manager as a queued delivery that no hook can attach a line to. So a report names the message it answers, even when the conversation has gone past that number: the numbers name messages, they are not an order. You can refer to a part by `[<id>][41]` (or `[41]`); with [claude-code-app-look](https://github.com/newlife70723/claude-code-app-look) a click on a tag line puts that in front of your prompt. Each number gets one line in the manager folder's `refs.md` (number, date and time, who, the first 40 characters), and each executor report one more when the executor's turn ends (`from <id> · report DONE`, with the number on its STATUS line, else the number last sent to that task), so the manager can still find a number after the conversation was compacted or restarted. Other sessions number nothing.

## Commands

| Command | What it does |
|---|---|
| `/dispatch` | Lists the tasks; in the manager session, opens the pane |
| `/dispatch setup` | Shows the choice of manager folder in the pane |
| `/dispatch setup <folder>` | Assigns that folder and lays out its files |
| `/dispatch show <id>` | Opens that task's card in the pane |
| `/dispatch handoff on\|off` | Shows or hides the 🤝 hand-off key (only with the hand-off mod) |
| `/dispatch model` | Says which model executors run on (default `opus`) |
| `/dispatch model opus\|sonnet\|haiku\|fable\|inherit` | Changes it for executors started from then on |
| `/dispatch executors` | Says how executors run (default `session`: Claude sessions of their own) |
| `/dispatch executors session\|subagent` | Changes it for executors started from then on |
| `/dispatch taskroot [folder]` | Says or sets where new task folders go (`<folder>\<id>`); older tasks keep theirs |
| `/dispatch snapshot <task folder \| id> [note] [--repo <path> \| --no-repo]` | Packs a task into `<root>\_snapshots\<id>-<date>-<time>.md` (refused on anything secret-like) |
| `/dispatch restore [<file> [anyway]]` | Lists the snapshots in the pane, or restores one as `<root>\<id>` (stops on a taken id, a missing repo, or a moved branch or HEAD unless `anyway`) |
| `/dispatch repomd on\|off` | Whether executor sessions read their repos' CLAUDE.md (default on) |

## Works well with

[claude-code-hand-off](https://github.com/newlife70723/claude-code-hand-off): `/handoff` in the manager session keeps the manager's own notes. In the pane, its 🤝 key lets a task's executor hand off: the note goes in the task folder, and the next executor goes on from it.

[claude-code-app-look](https://github.com/newlife70723/claude-code-app-look): colours the manager's conversation by task. In the manager session dispatch keeps, in `$.state` (`dispatch.marks`), each task's edge colour (fixed, from its id) and its status light (the card's colours), and which task each executor's agent id belongs to (the brief's "- Executor:" line, the earlier ids too, and live executors by name). app-look draws the edges: the parts of a reply after each tag line `── [<id>] #<n> ──` (the manager's rules ask for one per task part), a message that starts with `[<id>]`, an executor's report; and makes each numbered tag line a link that puts `[<id>][<n>] ` in front of your prompt. dispatch draws nothing in the conversation itself; without app-look there is no colour. The marks are written only when they change (at most every 5 seconds).

## What it needs

Claude Code with mods (function-hooks plugins), in a terminal. The pane is drawn beside the conversation from 144 columns, or when you run `/dispatch`.

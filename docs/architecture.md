# Architecture: one person, several managers, many executors

This page explains the idea behind dispatch: who does what, how work moves, how machines are linked, and which rules keep the person in control. It is a concept guide, not a setup manual; the [README](../README.md) has the keys, commands and files.

## The roles

| Role | What it is | What it may do |
|---|---|---|
| **Person** | The human who owns the work. | Decides. Approves every commit and push, every outward step, every change of roles. |
| **Manager** | A Claude session started in a *manager folder*, with the DISPATCH pane beside it. One per machine, local to that machine. | Talks with the person, writes briefs, starts and wakes executors, relays their questions and reports. Never commits, pushes or approves. |
| **Executor** | A background Claude session per task, in its own task folder, working in the task's repos. | Does the task within its permission preset; writes progress, reports and plans. Never commits or pushes: it prepares a plan and stops. |
| **Secretary** | One more background session per manager, run in a mode where anything not allowed is refused. | Runs only the exact commands the person approved for one request (an upload, a ticket comment, a mail draft), and reports. |

The machines have roles too:

- **HEAD**: the machine whose manager is over the others. It holds the one roles file and copies it to the rest.
- **NODE**: every other machine. Each runs its own manager for the work that lives there; a node can be marked **company**, which changes what may ever leave it.

```mermaid
flowchart TB
    P([Person])
    subgraph H["Laptop (head)"]
        MH[Manager]
        EH1[Executor]
        EH2[Executor]
        SH[Secretary]
    end
    subgraph N1["Home desktop (node)"]
        MN1[Manager]
        EN1[Executor]
        SVC[(Local model server)]
    end
    subgraph N2["Work PC (node, company)"]
        MN2[Manager]
        EN2[Executor]
        SN2[Secretary]
    end
    P -- "talks to, presses ✓ ↑ ●" --> MH
    MH --> EH1 & EH2
    MH -. "approved requests only" .-> SH
    MN1 --> EN1
    EN1 -. uses .-> SVC
    MN2 --> EN2
    MN2 -. "approved requests only" .-> SN2
    MH == "SSH over a private mesh VPN" ==> N1
    MH == "SSH over a private mesh VPN" ==> N2
    MH <-. "signed relay messages (add-on)" .-> MN2
    P -. "⇄ SWITCH: attach and press keys there" .-> MN2
```

Each manager is local: it reads and writes only its own machine's folders and starts only its own executors. Nothing reaches into another machine's work except the person, through ⇄ SWITCH, and the relay, which carries information, never approval.

## How work flows

1. **A task folder.** The manager makes one folder per task with a **brief** (the goal, the repos, the branch, what is allowed, when it is done, the permission preset) and a **progress** file the executor keeps current (Now, Done, Next, Questions). Anyone, a new executor included, can pick the task up from those two files.
2. **An executor** starts in the background, in the task folder, with the repos added. It works until the task is done, it needs a decision, or the next step is outward-facing; then its final message is a **report**: a short head (status, warnings, who acts next) and a detail file.
3. **Held reports.** A report does not flood the manager's conversation: the card shows a **✉** with the count (red with **!** when a warning is among them), and the manager gets one line. The person presses **●** to release the held reports to the manager, who relays only the head.
4. **Plans, not commits.** When the person asks for a commit or a push, the executor writes a **commit plan** (the repo, branch, HEAD, the exact files, a hash of each, the message, the author) or a **push plan** (repo, branch, remote) and stops. The person presses **✓** (commit) or **↑** (push) on the card: the mod shows the plan in a question, re-checks it (the HEAD and branch have not moved, every file still has the hash the plan pinned, the brief's checks pass; a push is tried with `--dry-run` first), and only on the person's yes runs git itself.
5. **Archive.** A done task can be archived: its folder moves aside and a row with its outcome is kept.

```mermaid
sequenceDiagram
    actor P as Person
    participant M as Manager
    participant E as Executor
    participant D as Dispatch mod
    P->>M: what is needed
    M->>E: brief + first message (background session)
    E->>E: works within its preset, keeps progress
    E-->>D: report (held on the card ✉)
    P->>D: ● release
    D-->>M: the report's head
    M-->>P: short relay, a question if any
    P->>M: "Commit"
    M->>E: Commit <task>
    E-->>D: commit plan (files + hashes)
    P->>D: ✓
    D->>D: re-check HEAD, branch, hashes, checks
    D-->>P: the plan, in a question
    P->>D: yes
    D->>D: git commit
```

### Proxy mode

Pressing ✓ and ↑ for every plan gets slow. **Proxy mode** lets the mod run them by itself for a limited time, under fixed rules the person chose when starting it: which tasks (the ones now, or new ones too), the level (commit only, or commit and push), whether done tasks are archived, and a time limit (hours). Only the START key's own press turns it on; nothing written to a file, sent in a message or typed as a command does. While on, every plan still goes through the same checks, plus extra rules: no deleted files, a cap on the number of files, nothing under `.git*`, CI folders or secret-looking paths, and **never a push for a company repo or from a company machine**. Anything refused is left for the person and not tried again. It turns itself off at its time limit, at OFF, and when the mod reloads.

## How machines connect

- **SSH over a private mesh VPN.** The machines reach each other only inside a private network, each with its own key and a pinned host key (no first-use trust).
- **network.json, the one place for roles.** The head's manager folder holds one file listing the machines: which is the head, which are company, which repos are company wherever they are, how they are linked, how each is reached by SSH, and the name of each machine's manager session. Each machine finds its own entry by its host name. A change that would *take away* a company mark (or move the head) waits until the person presses **ACCEPT** in the map; a change that only adds a mark counts at once.
- **SYNC.** From the head, SYNC copies the roles file to every other machine over SSH, with fixed options (no prompts, known hosts only, the entry's key alone), the file on standard input to a fixed script. A node reads that copy.
- **Signed relay messages (an add-on, not in this repo).** Managers on different machines can pass messages to each other through a relay. Each message is signed by the sender, and the receiving side verifies the signature before it acts. A verified message is still only information: it is never the person's approval of anything. The relay and its signing are a separate add-on outside this repository: dispatch itself has no relay or signing code, and works without them.
- **⇄ SWITCH.** The network map shows ⇄ SWITCH under each other machine that has a manager session. Pressed, it opens a terminal window here that connects by SSH and *attaches* to that machine's manager session. The person is then in front of that manager and presses its keys there, as if sitting at that machine. Nothing is pressed or sent for them; there is no remote approval channel, only a window.

```mermaid
flowchart LR
    subgraph Head["Laptop (head)"]
        NJ[["network.json<br/>roles · links · ssh · manager names"]]
        MAP["NETWORK view<br/>ACCEPT · SYNC · ⇄ SWITCH"]
    end
    subgraph Node["Work PC (node, company)"]
        COPY[["copy of the roles"]]
        MGR["manager session<br/>(background, attachable)"]
    end
    NJ --> MAP
    MAP -- "SYNC: ssh, fixed options, file on stdin" --> COPY
    MAP -- "⇄ SWITCH: new terminal window,<br/>ssh -t … claude attach" --> MGR
    COPY --> MGR
```

## Safety principles

1. **Only the person approves.** Commits, pushes, outward steps (uploads, tickets, mail), deletes and role changes happen on the person's own press or yes, in their own session. A key's press counts only for that key.
2. **Relayed or peer messages are never approval.** A message from another session, another manager or the relay (where that add-on is installed; it is not part of this repository), signed or not, can inform or ask; it cannot approve, and the executors and the manager are told so.
3. **Plans are pinned.** A commit runs only what the plan names, with the hashes it pinned, on the HEAD it was written for; anything that moved since is refused and a new plan is needed.
4. **Company stays in.** A company machine or a company repo is never pushed by proxy mode, and a change that would loosen a company mark waits for the person's ACCEPT.
5. **Least privilege for sessions.** Executors run with a permission preset per task: *read-only* (write only the task folder) or *code* (also edit the task's repos, run tests and builds). In both, git commit/push/reset and the like, deletes, network tools, package installs and the tools that write to trackers or send mail are denied, and so is any change to the manager's own settings. From version 0.1.13 the preset is *enforced*: it is the settings file the executor is started with, and a start whose preset cannot be written does not happen (before that, it was only an instruction). The secretary runs where everything not allowed is refused, with only the capabilities the person switched on.
6. **Loud, not silent.** When a safeguard cannot be applied (a preset not written, a plan that does not match, a window that does not open), the mod says so on the card and in the answer, and does not go ahead quietly.

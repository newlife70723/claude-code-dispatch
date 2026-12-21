// ---- the Hand-off module's constants -------------------------------------------------
//
// Its glyphs and keys, its store key, the mark on a places entry the mod made,
// the snapshots' folder and the Snapshot type: the module's own (the core
// names none of them).

/**
 * The hand-off key on a task card, first of its keys (» ✓ ↑), where the hand-off mod is
 * installed and the person said yes to it: the task's executor writes a
 * hand-off note in its task folder and stops; the next executor goes on from
 * it. One cell (it was the emoji », which Windows Terminal draws at a width of
 * its own): its slot is ' » ', three cells, as every key on the row.
 */
export const HANDOFF_GLYPH = '»'

/** The $.store key of the person's answer to "Use hand-off from DISPATCH?": 'on' or 'off'; unset, the pane asks. */
export const HANDOFF_CHOICE = 'handoff'

/** The mark on a task folder's hand-off entry that the mod made by itself at the executor's start: not set by the person yet. */
export const MADE_BY_DISPATCH = 'dispatch'

// ---- snapshots ----------------------------------------------------------------
//
// A task packed into one readable file, <task root>\_snapshots\<id>-<date>-<time>.md:
// its brief.md (with an exact "Repo / worktree:" line), progress.md and hand-off
// note, the repo, branch and HEAD, its tasks.md row and its open questions.
// /dispatch restore (or ≡ RESTORE) brings it back as <task root>\<id>.

export const SNAPSHOTS = '_snapshots'

export const HANDOFF_YES = ' YES '

export const HANDOFF_NO = ' NOT NOW '

/** The key in the open card's HAND-OFF tab: does what » does ("Hand off <id>" in the prompt). */
export const HANDOFF_KEY = ' HAND-OFF '

/** The open card's action row of a snapshot ("Snapshot <id>" in the prompt), first, before ARCHIVE and DELETE. */
export const SNAPSHOT_KEY = ' SNAPSHOT '

/** The glyph at the right end of the SNAPSHOT row: one cell, a text glyph. */
export const SNAPSHOT_GLYPH = '◎'

export const RESTORE_KEY = ' ≡ RESTORE '

/** What » and HAND-OFF put in the prompt. */
export const handoffText = (id: string): string => `Hand off ${id}`

/** A task packed into one snapshot file, as read back. */
export type Snapshot = {
  id: string
  taken: string
  from: string
  repo: string
  branch: string
  head: string
  note: string
  row: string
  questions: string[]
  /** brief.md, progress.md, hand-off/<note> and the task folder's other files, as they are written back. */
  files: { name: string; text: string }[]
  /** The task folder's files left out, each with why (said in the head; nothing to restore). */
  skipped?: string[]
}

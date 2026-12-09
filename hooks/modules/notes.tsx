import type { EngineInterface } from 'claude-code'
import type { Note } from '../core/types'
import { readText } from '../core/config'
import { NOTES_DELETED_FILE, NOTES_FILE, PIN_GLYPH, here } from '../core/constants'
import { stampOf } from '../core/refs'
import { join } from '../core/util'

const NOTES_HEAD = '# Notes\n\nOne note per line: `- yyyy-MM-dd [task] 📌 text` (the task and 📌, pinned, optional). The DISPATCH pane shows them; ✕ there moves a note to notes-deleted.md.\n\n'

/** The notes in a notes.md, in file order; any other line is left out. */
export function notesOf(text: string): Note[] {
  return text.split(/\r?\n/).flatMap(line => {
    const match = /^- (\d{4}-\d\d-\d\d)(?: \[([^\]]+)\])?( 📌)? (.+)$/u.exec(line.trimEnd())
    if (match === null) return []
    const task = match[2]?.trim()

    return [{ date: match[1] as string, ...(task === undefined || task === '' ? {} : { task }), text: (match[4] as string).trim(), isPinned: match[3] !== undefined, line: line.trimEnd() }]
  })
}

/** A note as its notes.md line. */
export const noteLineOf = (note: Omit<Note, 'line'>): string => `- ${note.date}${note.task === undefined ? '' : ` [${note.task}]`}${note.isPinned ? ` ${PIN_GLYPH}` : ''} ${note.text.replace(/\s*\r?\n\s*/g, ' ').trim()}`

/** `/dispatch note` text: an optional leading `[<id>]`, then the note. */
export function noteInputOf(input: string): { task?: string; text: string } {
  const match = /^\s*\[([^\]]+)\]\s*(.*)$/s.exec(input)
  const task = match?.[1]?.trim()

  return match === null || task === undefined || task === '' ? { text: input.trim() } : { task, text: (match[2] ?? '').trim() }
}

/** Reads notes.md into the pane's state; redraws where it changed. */
export async function readNotes($: EngineInterface): Promise<void> {
  if (here.folder === undefined) return
  const notes = notesOf((await readText($, join(here.folder, NOTES_FILE))) ?? '')
  if (JSON.stringify(notes) === JSON.stringify(here.notes)) return
  here.notes = notes
  $.ui.invalidate('ui.render')
}

/** Adds a note at the end of notes.md (made with its head where there is none). */
export async function addNote($: EngineInterface, input: string, at: Date): Promise<string> {
  if (here.folder === undefined) return 'No manager folder yet.'
  const { task, text } = noteInputOf(input)
  if (text === '') return 'Nothing to note: /dispatch note [<id>] <text>'
  const path = join(here.folder, NOTES_FILE)
  const before = (await readText($, path)) ?? NOTES_HEAD
  const line = noteLineOf({ date: stampOf(at).slice(0, 10), ...(task === undefined ? {} : { task }), text, isPinned: false })
  await $.fs.write(path, `${before}${before.endsWith('\n') ? '' : '\n'}${line}\n`)
  await readNotes($)

  return `Noted in ${path}: ${line.slice(2)}`
}

/** 📌 or ✕ on a note: re-reads notes.md and changes that line (the first line equal to it); ✕ moves it to notes-deleted.md with the time. */
export async function changeNote($: EngineInterface, note: Note, change: 'pin' | 'delete', at: Date): Promise<void> {
  if (here.folder === undefined) return
  const path = join(here.folder, NOTES_FILE)
  const lines = ((await readText($, path)) ?? '').split('\n')
  const index = lines.findIndex(line => line.trimEnd() === note.line)
  if (index < 0) return
  if (change === 'pin') lines[index] = noteLineOf({ ...note, isPinned: !note.isPinned })
  else {
    lines.splice(index, 1)
    const deletedPath = join(here.folder, NOTES_DELETED_FILE)
    const deleted = (await readText($, deletedPath)) ?? '# Deleted notes\n\nOne per line: `- <deleted at> | <the note as it was in notes.md>`. The manager puts one back on request.\n\n'
    await $.fs.write(deletedPath, `${deleted}${deleted.endsWith('\n') ? '' : '\n'}- ${stampOf(at)} | ${note.line.slice(2)}\n`)
  }
  await $.fs.write(path, lines.join('\n'))
  await readNotes($)
}

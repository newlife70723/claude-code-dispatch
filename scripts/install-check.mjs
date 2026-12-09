// Lists where the installed copy of this mod differs from this repo.
//
//   node scripts/install-check.mjs [installed folder]
//
// The installed folder defaults to ~/.claude/skills/dispatch. Compared: the
// files the mod loads and its tests (.claude-plugin/plugin.json, hooks/,
// tests/, types/, README.md), line endings ignored. Said: each file that
// differs, is missing there, or is there but not here (in hooks/, tests/,
// types/). Exit code 0 when they match, 1 when anything differs, 2 when a
// folder cannot be read. It only reads; copying stays a step of its own.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const installed = process.argv[2] ?? join(homedir(), '.claude', 'skills', 'dispatch')
const FILES = [join('.claude-plugin', 'plugin.json'), 'README.md']
const FOLDERS = ['hooks', 'tests', 'types']

/** Every file under `folder` of `root`, as paths relative to `root`. */
function filesUnder(root, folder) {
  const start = join(root, folder)
  if (!existsSync(start)) return []
  const found = []
  const walk = path => {
    for (const name of readdirSync(path)) {
      const full = join(path, name)
      if (statSync(full).isDirectory()) walk(full)
      else found.push(relative(root, full))
    }
  }
  walk(start)

  return found
}

/** A file's text with its line endings made one kind; undefined where there is none. */
const textOf = path => (existsSync(path) ? readFileSync(path, 'utf8').replace(/\r\n/g, '\n') : undefined)

if (!existsSync(installed)) {
  console.log(`No installed copy at ${installed}.`)
  process.exit(2)
}
const here = [...FILES, ...FOLDERS.flatMap(folder => filesUnder(repo, folder))]
const there = FOLDERS.flatMap(folder => filesUnder(installed, folder))
const differs = []
for (const file of here) {
  const [mine, theirs] = [textOf(join(repo, file)), textOf(join(installed, file))]
  if (mine === undefined) continue
  if (theirs === undefined) differs.push(`missing there: ${file}`)
  else if (mine !== theirs) differs.push(`differs:       ${file}`)
}
const known = new Set(here.map(file => file.toLowerCase()))
for (const file of there) if (!known.has(file.toLowerCase())) differs.push(`only there:    ${file}`)

const name = path => path.split(sep).join('/')
if (differs.length === 0) {
  console.log(`The installed copy ${installed} matches this repo (${here.length} files).`)
  process.exit(0)
}
console.log(`The installed copy ${installed} differs from this repo in ${differs.length} file(s):`)
for (const line of differs) console.log(`  ${name(line)}`)
process.exit(1)

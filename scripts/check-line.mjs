#!/usr/bin/env node
// Checks the line between the shell and the Manager in hooks/ (read only).
//
//   node scripts/check-line.mjs
//
// The shell (hooks/shell/) reaches the Manager only through managerViewOf
// (shell/pane.tsx) and managerModule (shell/registry.tsx), and imports none of
// the Manager's logic (hooks/core/board, delete, plans, reports, …). The
// Manager's view (hooks/manager/view.tsx) uses the shell only through the
// design kit's type and the manifest type. A module's rules stay in the
// module: the Manager's rules text (hooks/core/rules.tsx) names none of the
// Secretary's section or tools, and the core's tool code (hooks/core/reports.tsx)
// holds no module's tool spec. (The plugin tests cannot read sources: a test
// may import only the mod's own files and "claude-code".)
// Exit 0: the line holds; 1: it is crossed (each crossing listed).

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const hooks = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks')
const MANAGER_LOGIC = ['board', 'delete', 'git', 'handoff', 'manager', 'marks', 'plans', 'refresh', 'reports', 'sessions', 'snapshots', 'rules', 'secretary', 'context', 'permissions'].map(one => `../core/${one}`)
const FROM_MANAGER = { 'shell/pane.tsx': ['managerViewOf'], 'shell/registry.tsx': ['managerModule'], 'shell/kit.tsx': [] }
const VIEW_FROM_SHELL = ['DesignKit', 'PaneModule']
/** Text that belongs to a module's own rules, never to the Manager's (step B4). */
const MODULE_RULES = { 'core/rules.tsx': ['## The secretary', 'request_secretary', 'propose_capability'] }
/** Tool specs belong to the module that declares them in its manifest (step B1): the core's tool code names none. */
const MODULE_TOOLS = { 'core/reports.tsx': ['start_executor', 'send_executor', 'stop_executor', 'open_trust_window', 'snapshot_task', 'request_secretary', 'propose_capability'].map(name => `name: '${name}'`) }

/** The names each import line takes, by the path it takes them from. */
function importsOf(file) {
  const text = readFileSync(join(hooks, file), 'utf-8')
  const found = {}
  for (const match of text.matchAll(/^import (?:type )?\{([^}]*)\} from '([^']+)'/gm)) {
    const names = match[1].split(',').map(one => one.trim()).filter(one => one !== '')
    found[match[2]] = [...(found[match[2]] ?? []), ...names]
  }

  return found
}

const crossings = []
for (const [file, allowed] of Object.entries(FROM_MANAGER)) {
  for (const [from, names] of Object.entries(importsOf(file))) {
    if (MANAGER_LOGIC.includes(from)) crossings.push(`${file} imports the Manager's logic from ${from} (${names.join(', ')})`)
    if (from.startsWith('../manager/')) for (const name of names.filter(one => !allowed.includes(one))) crossings.push(`${file} imports ${name} from ${from}; the shell may take only ${allowed.join(', ') || 'nothing'} from the Manager`)
  }
}
for (const [from, names] of Object.entries(importsOf('manager/view.tsx'))) {
  if (!from.startsWith('../shell/')) continue
  for (const name of names.filter(one => !VIEW_FROM_SHELL.includes(one))) crossings.push(`manager/view.tsx imports ${name} from ${from}; the Manager may take only ${VIEW_FROM_SHELL.join(', ')} from the shell`)
}

for (const [file, words] of Object.entries(MODULE_RULES)) {
  const text = readFileSync(join(hooks, file), 'utf-8')
  for (const word of words.filter(one => text.includes(one))) crossings.push(`${file} holds "${word}": that rule belongs to its module's ruleSections`)
}

for (const [file, words] of Object.entries(MODULE_TOOLS)) {
  const text = readFileSync(join(hooks, file), 'utf-8')
  for (const word of words.filter(one => text.includes(one))) crossings.push(`${file} holds the tool spec ${word}: it belongs to its module's manifest (tools)`)
}

if (crossings.length === 0) {
  console.log('The shell and the Manager keep their line.')
  process.exit(0)
}
console.log(`The line between the shell and the Manager is crossed ${crossings.length} time(s):`)
for (const one of crossings) console.log(`- ${one}`)
process.exit(1)

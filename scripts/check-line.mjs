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
// holds no module's tool spec. State per module (step B2): the shell's files
// take nothing from the Manager's `here`, `here` holds none of the shell's or
// the Secretary's fields, and every $.store key the hooks use is declared once,
// in a manifest's `state` (the Manager's MANAGER_STORE_KEYS) or the shell's
// SHELL_STORE_KEYS. Tests per module (step B5): the Secretary's and the
// shell's tests stay in their own files (tests/secretary.test.ts,
// tests/shell.test.ts), not in the Manager's (tests/dispatch.test.ts), and a
// test file takes shared parts only from tests/helpers.ts. (The plugin tests cannot read sources: a test
// may import only the mod's own files and "claude-code".)
// Exit 0: the line holds; 1: it is crossed (each crossing listed).

import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const hooks = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks')
const MANAGER_LOGIC = ['board', 'delete', 'git', 'handoff', 'manager', 'marks', 'plans', 'refresh', 'reports', 'sessions', 'snapshots', 'rules', 'secretary', 'context', 'permissions'].map(one => `../core/${one}`)
const FROM_MANAGER = { 'shell/pane.tsx': ['managerViewOf'], 'shell/registry.tsx': ['managerModule'], 'shell/kit.tsx': [] }
const VIEW_FROM_SHELL = ['DesignKit', 'PaneModule', 'CardKey', 'CardTab', 'MANAGER_ID', 'cardKeysOf', 'cardTabsOf', 'drawCardKey', 'drawCardTab']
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

// State per module (B2).
for (const file of ['shell/pane.tsx', 'shell/registry.tsx', 'shell/kit.tsx', 'shell/state.tsx']) {
  for (const [from, names] of Object.entries(importsOf(file))) if (from === '../core/constants' && names.includes('here')) crossings.push(`${file} takes the Manager's here; the shell keeps its own state (shell/state.tsx)`)
}
const constants = readFileSync(join(hooks, 'core/constants.tsx'), 'utf-8')
const hereBody = /export const here = \{([\s\S]*?)\n\}/.exec(constants)?.[1] ?? ''
for (const field of ['tab', 'isTabRead', 'moduleSettings', 'secretaryRequest', 'secretaryTriedAt']) if (new RegExp(`^\\s*${field}:`, 'm').test(hereBody)) crossings.push(`core/constants.tsx: here holds ${field}, which is the shell's or the Secretary's`)

/** Every .tsx file under hooks/, relative. */
function sourcesIn(folder) {
  return readdirSync(join(hooks, folder), { withFileTypes: true }).flatMap(one => (one.isDirectory() ? sourcesIn(join(folder, one.name)) : one.name.endsWith('.tsx') ? [join(folder, one.name)] : []))
}
const sources = sourcesIn('')
const texts = Object.fromEntries(sources.map(file => [file, readFileSync(join(hooks, file), 'utf-8')]))
// The store keys used: each constant named in a $.store.get / set call (a parameter, as in delete.tsx's forgetIn, is not a key).
const used = new Set(sources.flatMap(file => [...texts[file].matchAll(/\$\.store\.(?:get|set|delete)\(([A-Z][A-Z0-9_]*)\b/g)].map(match => match[1])))
// The keys declared: the shell's list and every manifest's state list.
const lists = sources.flatMap(file => [...texts[file].matchAll(/(?:SHELL_STORE_KEYS|MANAGER_STORE_KEYS|state)\s*(?::\s*readonly string\[\])?\s*[:=]\s*\[([^\]]*)\]/g)].map(match => ({ file, names: match[1].split(',').map(one => one.trim()).filter(one => /^[A-Z][A-Z0-9_]*$/.test(one)) })))
const declared = lists.flatMap(one => one.names)
for (const name of used) if (!declared.includes(name)) crossings.push(`the store key ${name} is used but declared in no manifest's state (nor SHELL_STORE_KEYS)`)
for (const name of new Set(declared)) if (declared.filter(one => one === name).length > 1) crossings.push(`the store key ${name} is declared more than once (${lists.filter(one => one.names.includes(name)).map(one => one.file).join(', ')})`)
if (used.size === 0 || declared.length === 0) crossings.push('no store key found: the check cannot read the sources')

// Tests per module (B5): a test is in its module's file.
const tests = join(hooks, '..', 'tests')
const OWN_TESTS = {
  'secretary.test.ts': [/^secretary\b/, /^the secretary\b/, /^a renamed secretary\b/],
  'shell.test.ts': [/^tabs:/, /^modules:/, /^tools per module\b/, /^rules per module\b/, /^state and settings per module\b/, /^card extension points\b/],
}
const testFiles = readdirSync(tests).filter(name => name.endsWith('.test.ts'))
for (const name of Object.keys(OWN_TESTS)) if (!testFiles.includes(name)) crossings.push(`tests/${name} is missing: its module's tests belong there`)
for (const file of testFiles) {
  const text = readFileSync(join(tests, file), 'utf-8')
  for (const match of text.matchAll(/^test\((['"])(.*?)\1, /gm)) {
    const owner = Object.entries(OWN_TESTS).find(([, patterns]) => patterns.some(pattern => pattern.test(match[2])))?.[0]
    if (owner !== undefined && owner !== file) crossings.push(`tests/${file} holds "${match[2].slice(0, 60)}…": it belongs in tests/${owner}`)
  }
  for (const match of text.matchAll(/^import [^\n]* from '(\.\/[^']+)'/gm)) if (match[1] !== './helpers') crossings.push(`tests/${file} imports ${match[1]}: a test file takes shared parts only from ./helpers`)
}

if (crossings.length === 0) {
  console.log('The shell and the Manager keep their line.')
  process.exit(0)
}
console.log(`The line between the shell and the Manager is crossed ${crossings.length} time(s):`)
for (const one of crossings) console.log(`- ${one}`)
process.exit(1)

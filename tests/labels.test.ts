// Label + value rows (0.1.56): one label column per block, as wide as its widest label, so no label wraps; one value
// column, so every band ends at the same place; a long value wraps at the value column (hanging indent), its label's
// ground running down beside it; widths by terminal cells (CJK two). Made-up task names and paths only.

import { expect } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { Files } from './helpers'
import { test, RUN, PANE, engine, edgeColourOf } from './helpers'
import { LABEL_LEAST, VALUE_LEAST, labelColumnOf, labelTextOf } from '../hooks/core/draw'
import { infoLookOf } from '../hooks/manager/cardrow'
import { cellsOf } from '../hooks/core/util'

const FACTS = ['waiting', 'where', 'updated', 'session', 'permissions']

test('0.1.56 (pure): the label column is the widest label and its padding, never less than the block\'s usual width; on a narrow pane the labels give way so the values keep 16 cells', () => {
  // " permissions " : 11 and a cell each side.
  expect(labelColumnOf(FACTS, 60, 9)).toBe(13)
  // All short: the usual 9.
  expect(labelColumnOf(['where', 'updated'], 60, 9)).toBe(9)
  // CJK counts two: 資料夾位置 is 10 cells.
  expect(labelColumnOf(['資料夾位置'], 60, 9)).toBe(12)
  // Narrow: 28 cells leave 12 for the labels; 20 leave 4, so the labels keep their least (6) and the values take the rest.
  expect(labelColumnOf(FACTS, 28, 9)).toBe(28 - VALUE_LEAST)
  expect(labelColumnOf(FACTS, 20, 9)).toBe(LABEL_LEAST)
  // The rows' own pad (no leading cell): a name and one cell.
  expect(labelColumnOf(['commit', 'archive'], 60, 9, 1)).toBe(9)
  expect(labelColumnOf(['a-much-longer-label'], 60, 9, 1)).toBe(20)
})

test('0.1.56 (pure): a label in its column: a lead cell, padded by cells; cut with … where the column is narrower than the name', () => {
  expect(labelTextOf('permissions', 13)).toBe(' permissions ')
  expect(labelTextOf('where', 13)).toBe(' where       ')
  expect(labelTextOf('permissions', 8)).toBe(' permi… ')
  expect(cellsOf(labelTextOf('資料夾位置', 8))).toBe(8)
  expect(labelTextOf('資料夾位置', 8)).toBe(' 資料…  ')
  expect(labelTextOf('stop', 9, 0)).toBe('stop     ')
})

/** A made-up task whose TASK tab has every fact: a long waiting text, a CJK path, a session and a permissions row. */
function world(on: Parameters<TestBody>[1]): Files {
  const files: Files = new Map([
    ['C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr' })],
    [
      'C:\\Mgr\\tasks.md',
      [
        '# Tasks',
        '',
        '| Id | Status | Where | Waiting on | Updated |',
        '|---|---|---|---|---|',
        '| sample-task | needs you | D:\\work\\個人\\sample-app | person: the commit plan waits for a look at the new layout of the open card before it goes on | 2026-12-29 |',
      ].join('\n'),
    ],
    ['C:\\Mgr\\tasks\\sample-task\\brief.md', '# sample-task\n\n- Branch: main\n- Executor: a1b2c3d4e5f6a7b8c\n'],
    ['C:\\Mgr\\tasks\\sample-task\\.dispatch-permissions.json', JSON.stringify({ preset: 'code', isApplied: true, bash: 'sandboxed' })],
  ])
  engine(on, files, 'C:\\Mgr')

  return files
}

type Cell = { text?: string; props: Record<string, unknown> }

/** The info table's lines: each label cell (on a label ground) and the value cell after it. */
async function tableOf($: Parameters<TestBody>[0], bodyColumns: number) {
  await $.command.run({ command: 'dispatch', args: 'show sample-task', ...RUN })
  const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns } } as never)
  const cells = (await pane.findAll({ type: 'Text' })) as unknown as Cell[]
  await pane.unmount()
  const look = infoLookOf(edgeColourOf('sample-task'))

  // The table's cells, in order, two a line: the label cell, then its value cell.
  const grounded = cells.filter(one => look.labels.includes(String(one.props.backgroundColor)) || look.bands.includes(String(one.props.backgroundColor)))

  return grounded.flatMap((one, at) => (at % 2 === 0 && grounded[at + 1] !== undefined ? [{ label: one, value: grounded[at + 1] as Cell }] : []))
}

test('0.1.56: the TASK tab with a long label: every label cell one width (the widest, " permissions "), every value cell one width, so the bands end together; no label wraps', async ($, on) => {
  world(on)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const lines = await tableOf($, 53)
  const named = lines.filter(one => (one.label.text ?? '').trim() !== '')
  expect(named.map(one => (one.label.text ?? '').trim())).toEqual(['waiting', 'where', 'updated', 'agent', 'permissions'])
  expect([...new Set(lines.map(one => cellsOf(one.label.text ?? '')))]).toEqual([13])
  expect(named.at(-1)?.label.text).toBe(' permissions ')
  // One value width: every band ends at the same column.
  expect(new Set(lines.map(one => cellsOf(one.value.text ?? ''))).size).toBe(1)
})

test('0.1.56: a long value wraps at the value column: the next line\'s label cell is blank and on the row\'s label ground, its value on the row\'s band; one ground pair per row', async ($, on) => {
  world(on)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const lines = await tableOf($, 53)
  const first = lines.findIndex(one => (one.label.text ?? '').trim() === 'waiting')
  const wrapped = lines.slice(first + 1).filter((one, at, all) => all.slice(0, at + 1).every(each => (each.label.text ?? '').trim() === ''))
  expect(wrapped.length).toBeGreaterThan(0)
  for (const one of wrapped) {
    expect(one.label.text).toBe(' '.repeat(13))
    expect(one.label.props.backgroundColor).toBe(lines[first]?.label.props.backgroundColor)
    expect(one.value.props.backgroundColor).toBe(lines[first]?.value.props.backgroundColor)
    // Hanging indent: the value goes on one cell into its column, as its first line does.
    expect((one.value.text ?? '').startsWith(' ')).toBe(true)
    expect((one.value.text ?? '').startsWith('  ')).toBe(false)
  }
  const text = [lines[first], ...wrapped].map(one => (one?.value.text ?? '').trim()).join(' ')
  expect(text).toBe('person: the commit plan waits for a look at the new layout of the open card before it goes on')
  // The rows alternate their grounds; the next row (where) takes the other pair.
  const where = lines.find(one => (one.label.text ?? '').trim() === 'where')
  expect(where?.label.props.backgroundColor).not.toBe(lines[first]?.label.props.backgroundColor)
})

test('0.1.56: a CJK path: cut from the left to its cells, padded by cells, its band as wide as the others', async ($, on) => {
  world(on)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const lines = await tableOf($, 53)
  const where = lines.find(one => (one.label.text ?? '').trim() === 'where')
  expect(where?.value.text).toContain('個人')
  expect(cellsOf(where?.value.text ?? '')).toBe(cellsOf(lines[0]?.value.text ?? ''))
})

test('0.1.56: a narrow pane: the labels give way (cut with …) so the values keep their 16 cells; still one label width and one value width', async ($, on) => {
  world(on)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  const lines = await tableOf($, 32)
  expect(lines.length).toBeGreaterThan(4)
  const labelWidths = new Set(lines.map(one => cellsOf(one.label.text ?? '')))
  expect(labelWidths.size).toBe(1)
  const labelCells = [...labelWidths][0] ?? 0
  expect(labelCells).toBeLessThan(13)
  expect(labelCells).toBeGreaterThanOrEqual(LABEL_LEAST)
  expect(lines.some(one => (one.label.text ?? '').includes('…'))).toBe(true)
  expect(new Set(lines.map(one => cellsOf(one.value.text ?? ''))).size).toBe(1)
  expect(cellsOf(lines[0]?.value.text ?? '')).toBeGreaterThanOrEqual(VALUE_LEAST)
})

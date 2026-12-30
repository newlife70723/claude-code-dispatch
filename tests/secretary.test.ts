// The Secretary's tests: requests, its tab and icon, its own session (shared parts in helpers.ts).

import { expect } from 'claude-code/testing'
import { test, RUN, PANE, git, settled, shapeOf, CA_SESSION, sessionEngine, sessionFiles, pressFigure } from './helpers'
import { figurePartsOf, figuresOf } from './helpers'
import { ADDED_GROUP, CATALOG, groupOf, groupsOf } from '../hooks/modules/secretary/logic'
import { TABLE_RULE } from '../hooks/core/constants'
import { logbookOf } from '../hooks/modules/secretary/logbook'
import type { LogbookLine, PageRun } from '../hooks/modules/secretary/logbook'
import { cellsOf } from '../hooks/core/util'

test('secretary: request_secretary checks the capability and the commands; off, it waits for the tab; on, the mod asks the person with the exact commands, and on Approve starts the secretary in dontAsk with the capability allowed and sends the request; its report ends the request', async ($, on) => {
  const files = sessionFiles()
  const listed: Record<string, unknown>[] = []
  const { runs, sends, prompts } = sessionEngine(on, 'C:\\Mgr', files, { listed })
  const asked: string[] = []
  let answer = 'Approve'
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    asked.push(question)

    return { result: { answers: { [question]: answer } } } as never
  })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const call = async (input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: 'mcp__dispatch__request_secretary', ...input } as never)).result ?? '')
  const dir = 'C:\\Mgr\\secretary'
  const requests = (): { id: string; status: string; how?: string }[] => (files.get(`${dir}\\requests.jsonl`) ?? '').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))

  // An unknown capability, or a command that does not fit it: refused before anything is asked.
  expect(await call({ task: 'CA-graphmail', ref: '#5', what: 'x', commands: ['az storage blob upload -f a'], capability: 'nope' })).toContain('No capability "nope"')
  expect(await call({ task: 'CA-graphmail', ref: '#5', what: 'x', commands: ['az group delete -n x'], capability: 'az-upload' })).toContain('do not fit Azure upload')
  expect(asked).toEqual([])

  // A tool command fits by its full name (either connector) or its short name, alone or with JSON arguments; another tool does not.
  const edit = (command: string): Promise<string> => call({ task: 'T', ref: '#1', what: 'Edit the issue', commands: [command], capability: 'jira-edit' })
  expect(await edit('mcp__claude_ai_Atlassian_Rovo__editJiraIssue {"issueIdOrKey":"ABC-1","fields":{"description":"file:C:\\\\tmp\\\\body.json"}}')).toContain('Waiting for the person')
  expect(await edit('mcp__claude_ai_Atlassian_Rovo_2__transitionJiraIssue({"issueIdOrKey":"ABC-1"})')).toContain('Waiting for the person')
  expect(await edit('mcp__claude_ai_Atlassian_Rovo__editJiraIssue')).toContain('Waiting for the person')
  expect(await edit('editJiraIssue {"issueIdOrKey":"ABC-1"}')).toContain('Waiting for the person')
  expect(await edit('mcp__claude_ai_Atlassian_Rovo__getJiraIssue {"issueIdOrKey":"ABC-1"}')).toContain('do not fit Jira edit')
  expect(await edit('mcp__claude_ai_Atlassian_Rovo__editJiraIssueAndMore {}')).toContain('do not fit Jira edit')
  expect(await edit('mcp__other__editJiraIssue {}')).toContain('do not fit Jira edit')
  expect(asked).toEqual([])

  // Off: it waits for the person in the secretary tab.
  const waiting = await call({ task: 'CA-graphmail', ref: '#5', what: 'Upload the build', commands: ['az storage blob upload -f dist\\app.zip -c builds'], capability: 'az-upload' })
  expect(waiting).toContain('Waiting for the person in the secretary tab: Needs: Azure upload')
  expect(requests().at(-1)?.status).toBe('waiting')
  expect(asked).toEqual([])

  // On (switched on in toggles.json): the mod's question names the exact commands; Approve starts the secretary and sends the request.
  files.set(`${dir}\\toggles.json`, JSON.stringify({ on: { 'az-upload': new Date().toISOString() }, once: [] }))
  const sent = await call({ task: 'CA-graphmail', ref: '#6', what: 'Upload the build', commands: ['az storage blob upload -f dist\\app.zip -c builds'], capability: 'az-upload' })
  expect(asked[0]).toContain('Secretary request from CA-graphmail #6 (Azure upload):')
  expect(asked[0]).toContain('  az storage blob upload -f dist\\app.zip -c builds')
  expect(sent).toContain('Sent to the secretary')
  const bg = runs.find(run => run.argv.includes('--bg'))
  expect(bg?.cwd).toBe(dir)
  // Its settings by --settings, from a file outside .claude (Claude Code refuses a plugin's write to its settings files); none written there.
  expect(bg?.argv).toEqual(expect.arrayContaining(['--name', 'dispatch-secretary', '--permission-mode', 'dontAsk', '--settings', `${dir}\\settings.json`, '--append-system-prompt-file', `${dir}\\rules.md`]))
  // 0.1.31: the person's user settings and its --settings file only; never its folder's own .claude settings (a stale settings.local.json there from before 0.1.13 denied approved capabilities).
  const sources = bg?.argv.indexOf('--setting-sources') ?? -1
  expect(bg?.argv.slice(sources, sources + 2)).toEqual(['--setting-sources', 'user'])
  expect(sources).toBeLessThan(bg?.argv.indexOf('--settings') ?? -1)
  expect(files.has(`${dir}\\.claude\\settings.local.json`)).toBe(false)
  // 0.1.30: its rules hold the writing rule (tables only for short cells; sentences in lists).
  expect(files.get(`${dir}\\rules.md`)).toContain(`- ${TABLE_RULE}`)
  const settings = JSON.parse(files.get(`${dir}\\settings.json`) ?? '{}') as { permissions: { allow: string[]; deny: string[] } }
  expect(settings.permissions.allow).toEqual(expect.arrayContaining(['Bash(az storage blob upload:*)', 'Write(//c/Mgr/secretary/**)']))
  expect(settings.permissions.deny).toEqual(expect.arrayContaining(['Bash(git push:*)', 'mcp__claude_ai_Gmail__send_message', 'Write(//c/Mgr/secretary/toggles.json)', 'Write(//c/Mgr/secretary/settings.json)', 'Edit(//c/Mgr/secretary/settings.json)']))
  // "az:*" (off) is not denied, as it would block the upload; in dontAsk mode it is refused anyway.
  expect(settings.permissions.deny).not.toContain('Bash(az:*)')
  // Sent to the session by its id (session.json), not by a name it may no longer carry.
  expect(sends.at(-1)?.to).toBe(CA_SESSION)
  const id = requests().at(-1)?.id ?? ''
  expect(sends.at(-1)?.text).toContain(`[secretary] request ${id} (from CA-graphmail #6, capability az-upload`)
  expect(requests().at(-1)).toMatchObject({ status: 'approved', how: 'question' })

  // Not now: refused, nothing sent.
  answer = 'Not now'
  const before = sends.length
  expect(await call({ task: 'CA-graphmail', ref: '#7', what: 'Again', commands: ['az storage blob upload -f b'], capability: 'az-upload' })).toContain('refused by the person')
  expect(sends.length).toBe(before)

  // The secretary's report reaches the manager and closes its request.
  files.set(`${dir}\\reports.jsonl`, `${JSON.stringify({ at: 'x', session: 's', answer: `STATUS: DONE request ${id}\nUploaded.` })}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  expect(prompts.some(one => one.text.startsWith('[dispatch] Report from secretary'))).toBe(true)
  expect(requests().filter(one => one.id === id).at(-1)?.status).toBe('done')
  const log = files.get(`${dir}\\log.jsonl`) ?? ''
  for (const event of ['"approved"', '"sent"', '"refused"', '"reported"']) expect(log).toContain(event)
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md')).toContain('## The secretary')
})

test('secretary tab: a waiting request shows Allow once / Keep on / Refuse (high: no Keep on); toggles switch low and mid capabilities (high has none), a mid one is off after 2 h; proposals Approve / Refuse; trash batches listed', async ($, on) => {
  const files = sessionFiles()
  const dir = 'C:\\Mgr\\secretary'
  const listed: Record<string, unknown>[] = []
  const { sends } = sessionEngine(on, 'C:\\Mgr', files, { listed })
  const ago = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString()
  const upload = { id: 'rup1', at: ago(0), task: 'CA-graphmail', ref: '#8', what: 'Upload the build', commands: ['az storage blob upload -f a.zip -c builds'], capability: 'az-upload', status: 'waiting' }
  const mail = { id: 'rmail1', at: ago(0), task: 'IUW-2011', ref: '#9', what: 'Mail the release note', commands: ['send to team'], capability: 'mail-send', status: 'waiting' }
  files.set(`${dir}\\requests.jsonl`, `${JSON.stringify(upload)}\n${JSON.stringify(mail)}\n`)
  // jira-comment (mid) was switched on 3 h ago: past 2 h, it is off; az-read (low) stays on.
  files.set(`${dir}\\toggles.json`, JSON.stringify({ on: { 'jira-comment': ago(3), 'az-read': ago(30) }, once: [] }))
  const proposal = { id: 'p1', at: ago(0), by: 'manager', name: 'Jenkins read', rules: ['Bash(jenkins-cli get-job:*)'], risk: 'low', why: 'read job state', status: 'waiting' }
  files.set(`${dir}\\proposals.jsonl`, `${JSON.stringify(proposal)}\n`)
  files.set('E:\\_trash\\secretary\\2026-12-09\\rdel1 #12\\manifest.json', JSON.stringify({ items: [{ path: 'a' }, { path: 'b' }] }))
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  expect(((await $.command.run({ command: 'dispatch', args: 'tab secretary', ...RUN })) as { text?: string }).text).toBe('Tab: secretary')
  await settled()
  const view = async (): Promise<{ texts: string[]; keys: string[] }> => {
    const pane = await $.ui.mount(PANE)
    const texts = ((await pane.findAll({ type: 'Text' })) as unknown as { text: string }[]).map(one => one.text)
    const keys = ((await pane.findAll({ type: 'Button' })) as unknown as { key?: string; props?: { key?: string } }[]).map(one => String(one.key ?? one.props?.key ?? ''))
    await pane.unmount()

    return { texts, keys }
  }
  const press = async (key: string): Promise<void> => {
    const pane = await $.ui.mount(PANE)
    await pane.press({ key })
    await pane.unmount()
    await settled()
  }
  const toggles = (): { on: Record<string, string>; once: { capability: string }[] } => JSON.parse(files.get(`${dir}\\toggles.json`) ?? '{}')
  const lastOf = (id: string): Record<string, unknown> | undefined =>
    (files.get(`${dir}\\requests.jsonl`) ?? '').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>).filter(one => one.id === id).at(-1)

  let { texts, keys } = await view()
  // The needs blocks: the mid request has all three keys, the high one no Keep on.
  expect(texts.some(one => one.startsWith('Needs: Azure upload  ← CA-graphmail #8'))).toBe(true)
  expect(texts.some(one => one.startsWith('Needs: Mail send  ← IUW-2011 #9'))).toBe(true)
  expect(keys).toEqual(expect.arrayContaining(['once-rup1', 'on-rup1', 'refuse-rup1', 'once-rmail1', 'refuse-rmail1']))
  expect(keys).not.toContain('on-rmail1')
  // 0.1.29: the capabilities in groups, one row each, in order, with how many are on; all closed but those a waiting request needs (Mail, Azure), which say so.
  expect(keys.filter(key => key.startsWith('group-'))).toEqual(['group-Jira', 'group-Confluence', 'group-Mail', 'group-Azure', 'group-Files', 'group-Packages'])
  expect(texts).toEqual(expect.arrayContaining(['▸ Jira', '0 of 5 on', '▾ Mail', '▾ Azure', '1 of 3 on', '1 needed  ']))
  expect(keys.filter(key => key.startsWith('toggle-jira'))).toEqual([])
  // Toggles: low and mid ones have a key, high ones none; the mid one past 2 h is off, the low one on.
  expect(keys).toEqual(expect.arrayContaining(['toggle-az-read', 'toggle-az-upload']))
  expect(keys.filter(key => ['toggle-mail-send', 'toggle-az-any', 'toggle-delete-e'].includes(key))).toEqual([])
  // A click on Jira's row opens it: its five, the comment one (mid, past 2 h) off; a click again closes it.
  await press('group-Jira')
  ;({ texts, keys } = await view())
  expect(texts).toContain('▾ Jira')
  expect(keys).toEqual(expect.arrayContaining(['toggle-jira-read', 'toggle-jira-comment', 'toggle-jira-edit', 'toggle-jira-create', 'toggle-jira-worklog']))
  await press('group-Jira')
  expect((await view()).keys.filter(key => key.startsWith('toggle-jira'))).toEqual([])
  // Closed by the person, Azure stays closed while its request still waits; opened again for the next.
  await press('group-Azure')
  expect((await view()).keys).not.toContain('toggle-az-upload')
  await press('group-Azure')
  await press('group-Jira')
  expect(keys).toEqual(expect.arrayContaining(['approve-p1', 'deny-p1']))
  expect(texts.some(one => one.startsWith('Proposal: Jenkins read (low, by manager)'))).toBe(true)
  expect(texts).toContain('2026-12-09 rdel1 #12 · 2 items')
  // Never started: the tab says when it starts.
  expect(texts).toContain('Secretary: not started yet; it starts with the first request you approve.')

  // A low capability switched on at once (no secretary running: applies when it starts).
  await press('toggle-jira-read')
  expect(Object.keys(toggles().on)).toContain('jira-read')
  // Keep on, on the mid request: on, with its time left shown; the request approved and sent to a started secretary.
  await press('on-rup1')
  expect(Object.keys(toggles().on)).toContain('az-upload')
  expect(lastOf('rup1')).toMatchObject({ status: 'approved', how: 'on' })
  // Sent to the session by its id (session.json), not by a name it may no longer carry.
  expect(sends.at(-1)?.to).toBe(CA_SESSION)
  expect(sends.at(-1)?.text).toContain('[secretary] request rup1 (from CA-graphmail #8, capability az-upload')
  ;({ texts, keys } = await view())
  expect(texts.some(one => /^Azure upload \((119|120) min left\)/.test(one))).toBe(true)
  // Started by that request: idle; at work: working; its session gone: stopped, woken by the next request.
  expect(texts).toContain('Secretary: idle, waiting for a request.')
  const secretarySession = listed.find(one => one.name === 'dispatch-secretary') ?? {}
  secretarySession.status = 'busy'
  // A look (/dispatch: the tick's refresh, awaited) reads the session again.
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect((await view()).texts).toContain('Secretary: working on a request.')
  // Its session id under its state, as the cards show theirs.
  expect((await view()).texts).toContain('session 1a2b3c4d · claude attach 1a2b3c4d')
  delete secretarySession.pid
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect((await view()).texts).toContain('Secretary: stopped; the next request you approve wakes it.')
  secretarySession.pid = 9
  secretarySession.status = 'idle'
  // Refuse on the high request: refused, nothing sent, nothing switched on.
  const sent = sends.length
  await press('refuse-rmail1')
  expect(lastOf('rmail1')).toMatchObject({ status: 'refused' })
  expect(sends.length).toBe(sent)
  expect(Object.keys(toggles().on)).not.toContain('mail-send')
  // Approve on the proposal: it joins the catalog (off), with a key of its own.
  await press('approve-p1')
  expect(JSON.parse(files.get(`${dir}\\capabilities.json`) ?? '{}').added).toEqual([expect.objectContaining({ id: 'x-p1', name: 'Jenkins read', risk: 'low' })])
  ;({ texts, keys } = await view())
  // An added one whose name names no group: in Added, last, closed; a click opens it.
  expect(keys.filter(key => key.startsWith('group-')).at(-1)).toBe('group-Added')
  expect(keys).not.toContain('toggle-x-p1')
  await press('group-Added')
  ;({ texts, keys } = await view())
  expect(keys).toContain('toggle-x-p1')
  expect(keys).not.toContain('approve-p1')
  expect(keys.filter(key => key.endsWith('rup1') || key.endsWith('rmail1'))).toEqual([])
  const log = files.get(`${dir}\\log.jsonl`) ?? ''
  for (const event of ['"switched on"', '"approved"', '"refused"', '"proposal approved"']) expect(log).toContain(event)
})

test('the secretary icon: a badge with the count of what waits for the person (requests and capability proposals) on its top-right corner (9+ past nine); while it works, a lit snake on its outline, bright even when the tab is not chosen; idle, none', async ($, on) => {
  const files = sessionFiles()
  const dir = 'C:\\Mgr\\secretary'
  const listed: Record<string, unknown>[] = []
  sessionEngine(on, 'C:\\Mgr', files, { listed })
  const waiting = (n: number): string => Array.from({ length: n }, (_, at) => JSON.stringify({ id: `rw${at}`, at: new Date().toISOString(), task: 'T', ref: `#${at}`, what: 'x', commands: ['az storage blob upload -f a'], capability: 'az-upload', status: 'waiting' })).join('\n')
  type Part = { props?: Record<string, unknown>; children?: unknown[] }
  const iconParts = async (): Promise<{ rows: string[]; badge: Part[]; colours: string[]; label: string }> => {
    const pane = await $.ui.mount(PANE)
    const parts = (await figurePartsOf(pane, 'secretary')) as (Part | string)[]
    const label = (await figuresOf(pane)).find(one => one.id === 'secretary')?.label ?? ''
    await pane.unmount()
    const rows = ['']
    const colours = new Set<string>()
    const badge: Part[] = []
    for (const one of parts) {
      if (one === '\n') rows.push('')
      else if (typeof one === 'string') rows[rows.length - 1] += one
      else {
        rows[rows.length - 1] += shapeOf(String(one.children?.[0] ?? ''), one.props)
        for (const colour of [one.props?.color, one.props?.backgroundColor]) if (typeof colour === 'string') colours.add(colour)
        if (one.props?.weight === 'bold') badge.push(one)
      }
    }

    return { rows, badge, colours: [...colours], label }
  }
  const look = async (): Promise<void> => {
    await $.command.run({ command: 'dispatch', args: '', ...RUN })
    await settled()
  }
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // None waiting: no badge; the icon's top row as drawn.
  let icon = await iconParts()
  expect(icon.badge).toEqual([])
  expect(icon.rows[0]).toBe('  ▄███▄  ')
  const idleRows = icon.rows
  // One waiting: "1" in amber, bold, in the top-right cell (the icon keeps its width); the key's label says it.
  files.set(`${dir}\\requests.jsonl`, `${waiting(1)}\n`)
  await look()
  icon = await iconParts()
  expect(icon.rows[0]).toBe('  ▄███▄ ' + '1')
  expect(icon.rows.map(row => row.length)).toEqual([9, 9, 9, 9, 9])
  expect(icon.badge.map(one => [one.children?.[0], one.props?.color])).toEqual([['1', '#e0af4f']])
  expect(icon.label).toBe('Show the secretary tab (1 waiting)')
  // Twelve: "9+", taking the icon's last cell too.
  files.set(`${dir}\\requests.jsonl`, `${waiting(12)}\n`)
  await look()
  icon = await iconParts()
  expect(icon.rows[0]).toBe('  ▄███▄' + '9+')
  // Not shown in the snake's colour while it is not working.
  expect(icon.colours).not.toContain('#c8f7dc')
  // A capability proposal waiting for Approve / Refuse counts too: alone "1", with a request "2"; a decided one does not.
  const proposal = (status: string): string => JSON.stringify({ id: 'p1', at: new Date().toISOString(), by: 'manager', name: 'Jenkins read', rules: ['Bash(jenkins-cli get-job:*)'], risk: 'low', why: 'read job state', status })
  files.set(`${dir}\\requests.jsonl`, '')
  files.set(`${dir}\\proposals.jsonl`, `${proposal('waiting')}\n`)
  await look()
  icon = await iconParts()
  expect(icon.badge.map(one => [one.children?.[0], one.props?.color])).toEqual([['1', '#e0af4f']])
  expect(icon.label).toBe('Show the secretary tab (1 waiting)')
  files.set(`${dir}\\requests.jsonl`, `${waiting(1)}\n`)
  await look()
  expect((await iconParts()).badge.map(one => one.children?.[0])).toEqual(['2'])
  files.set(`${dir}\\requests.jsonl`, '')
  files.set(`${dir}\\proposals.jsonl`, `${proposal('approved')}\n`)
  await look()
  expect((await iconParts()).badge).toEqual([])

  // At work (its listing busy): the snake's pale mint shows on the dimmed icon (the manager tab is chosen).
  files.set(`${dir}\\requests.jsonl`, '')
  files.set(`${dir}\\session.json`, JSON.stringify({ sessionId: 's1' }))
  listed.push({ id: 'sec1', name: 'dispatch-secretary', sessionId: 's1', pid: 5, status: 'busy', state: 'working', cwd: dir })
  await look()
  icon = await iconParts()
  expect(icon.colours).toContain('#c8f7dc')
  // Its shape stays the icon's: the lit pixels are outline pixels.
  const cellsOf = (rows: string[]): string[] => rows.map(row => row.replace(/[^ ]/g, '#'))
  expect(cellsOf(icon.rows)).toEqual(cellsOf(idleRows))
  // Idle again: no snake.
  ;(listed[0] as Record<string, unknown>).status = 'idle'
  await look()
  expect((await iconParts()).colours).not.toContain('#c8f7dc')
})

test('secretary requests are never lost or sent twice: two allowed 2 s apart before it ever ran are both sent, one at a time; one allowed in the tab while its question is open is not approved or sent again; one approved while it will not start (not trusted) is kept and sent once it runs', async ($, on) => {
  const files = sessionFiles()
  const dir = 'C:\\Mgr\\secretary'
  const toasts: string[] = []
  const options = { listed: [] as Record<string, unknown>[], isTrusted: true, toasts }
  const { sends, runs, listed } = sessionEngine(on, 'C:\\Mgr', files, options)
  let answer = 'Approve'
  // Set by a step: what the tab does while the question is open (the person pressed Allow once there first).
  let whileAsked: (() => void) | undefined
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''
    whileAsked?.()

    return { result: { answers: { [question]: answer } } } as never
  })
  const requestsPath = `${dir}\\requests.jsonl`
  const lines = (): Record<string, unknown>[] => (files.get(requestsPath) ?? '').trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>)
  const lastOf = (id: string): Record<string, unknown> | undefined => lines().filter(one => one.id === id).at(-1)
  const ago = (seconds: number): string => new Date(Date.now() - seconds * 1000).toISOString()
  const report = async (id: string): Promise<void> => {
    files.set(`${dir}\\reports.jsonl`, `${files.get(`${dir}\\reports.jsonl`) ?? ''}${JSON.stringify({ at: new Date().toISOString(), session: 's', answer: `STATUS: DONE request ${id}\nDone.` })}\n`)
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }
  const call = async (input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: 'mcp__dispatch__request_secretary', ...input } as never)).result ?? '')
  const edit = { id: 'redit1', at: ago(60), task: 'IUW-2011', ref: '#963', what: 'Edit the description', commands: ['mcp__claude_ai_Atlassian_Rovo__editJiraIssue {"issueIdOrKey":"IUW-2011"}'], capability: 'jira-edit', status: 'waiting' }
  const comment = { id: 'rcomment1', at: ago(58), task: 'IUW-2011', ref: '#963', what: 'Add the release comment', commands: ['mcp__claude_ai_Atlassian_Rovo__addCommentToJiraIssue {"issueIdOrKey":"IUW-2011"}'], capability: 'jira-comment', status: 'waiting' }
  files.set(requestsPath, `${JSON.stringify(edit)}\n${JSON.stringify(comment)}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'tab secretary', ...RUN })
  await settled()

  // As rmxfv479e and rmxfv498h: Allow once on both, the second pressed before the first is through, the secretary never started.
  const pane = await $.ui.mount(PANE)
  await Promise.all([pane.press({ key: 'once-redit1' }), pane.press({ key: 'once-rcomment1' })])
  await pane.unmount()
  for (let turn = 0; turn < 40 && sends.length === 0; turn++) await settled()
  await settled()
  // One start, nothing stopped, and the first one sent; the second waits for its report.
  const starts = (): number => runs.filter(run => run.argv.includes('--bg') && !run.argv.includes('--resume')).length
  expect(starts()).toBe(1)
  expect(runs.filter(run => run.argv[1] === 'stop')).toHaveLength(0)
  expect(sends).toHaveLength(1)
  expect(sends[0]?.text).toContain('[secretary] request redit1 ')
  expect(lastOf('redit1')).toMatchObject({ status: 'approved', how: 'once', sentAt: expect.any(String) })
  expect(lastOf('rcomment1')).toMatchObject({ status: 'approved', how: 'once' })
  expect(lastOf('rcomment1')?.sentAt).toBeUndefined()
  expect(toasts).toContain('Approved; it is sent to the secretary after request redit1, which it works on now (one at a time).')
  // Its report: the second goes now, with the comment grant in the settings.
  await report('redit1')
  expect(lastOf('redit1')?.status).toBe('done')
  expect(sends).toHaveLength(2)
  expect(sends[1]?.text).toContain('[secretary] request rcomment1 ')
  expect(lastOf('rcomment1')?.sentAt).toEqual(expect.any(String))
  const settings = JSON.parse(files.get(`${dir}\\settings.json`) ?? '{}') as { permissions: { allow: string[] } }
  expect(settings.permissions.allow).toContain('mcp__claude_ai_Atlassian_Rovo__addCommentToJiraIssue')
  await report('rcomment1')
  expect(sends).toHaveLength(2)

  // As rmxfvm2pk: jira-edit on, so the mod asks; while the question is open the person allows it in the tab (sent there).
  files.set(`${dir}\\toggles.json`, JSON.stringify({ on: { 'jira-edit': new Date().toISOString() }, once: [] }))
  whileAsked = () => {
    const asked = lines().at(-1) ?? {}
    files.set(requestsPath, `${files.get(requestsPath) ?? ''}${JSON.stringify({ ...asked, status: 'approved', approvedAt: new Date().toISOString(), how: 'once', sentAt: new Date().toISOString() })}\n`)
  }
  const again = await call({ task: 'IUW-2011', ref: '#975', what: 'Re-send the edit', commands: edit.commands, capability: 'jira-edit' })
  const id = String(lines().at(-1)?.id ?? '')
  expect(again).toMatch(new RegExp(`^Request ${id} is approved already \\(approved at .+, by Allow once\\); nothing done again\\.$`))
  expect(lines().filter(one => one.id === id && one.status === 'approved')).toHaveLength(1)
  expect(sends).toHaveLength(2)
  // "Not now" in a question the tab answered first refuses nothing either.
  answer = 'Not now'
  expect(await call({ task: 'IUW-2011', ref: '#976', what: 'Once more', commands: edit.commands, capability: 'jira-edit' })).toContain('is approved already')
  const onceMore = String(lines().at(-1)?.id ?? '')
  expect(lines().some(one => one.status === 'refused')).toBe(false)
  await report(id)
  await report(onceMore)
  whileAsked = undefined
  answer = 'Approve'

  // Not trusted: the secretary stopped and will not start; the approved request is kept, the answer says how to trust it.
  for (const one of listed) delete one.pid
  options.isTrusted = false
  // A new look reads the session list again (it is shared for up to 2 s).
  await $.command.run({ command: 'dispatch', args: 'tab secretary', ...RUN })
  await settled()
  const sentBefore = sends.length
  const kept = await call({ task: 'IUW-2011', ref: '#977', what: 'Edit after trust', commands: edit.commands, capability: 'jira-edit' })
  const keptId = String(lines().at(-1)?.id ?? '')
  expect(kept).toContain('Approved, but the secretary is not started: Claude does not trust C:\\Mgr\\secretary yet')
  expect(kept).toContain('call mcp__dispatch__open_trust_window with task "secretary"')
  expect(kept).toContain('The request is kept and sent once the secretary runs')
  expect(lastOf(keptId)).toMatchObject({ status: 'approved' })
  expect(lastOf(keptId)?.sentAt).toBeUndefined()
  expect(sends.length).toBe(sentBefore)
  expect(files.get(`${dir}\\log.jsonl`) ?? '').toContain('"not sent"')
  // Choosing the tab never starts or sends (it stays quick), the kept request waiting or not.
  const startsBefore = runs.filter(run => run.argv.includes('--bg')).length
  await $.command.run({ command: 'dispatch', args: 'tab secretary', ...RUN })
  await settled()
  expect(runs.filter(run => run.argv.includes('--bg')).length).toBe(startsBefore)
  // The trust window asked for: the next tick tries again (still not trusted: it does not start) and keeps it.
  expect(String((await $.tool.call({ tool: 'mcp__dispatch__open_trust_window', task: 'secretary' } as never)).result ?? '')).toContain('A window opened in C:\\Mgr\\secretary')
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(sends.length).toBe(sentBefore)
  expect(lastOf(keptId)?.sentAt).toBeUndefined()
  expect(lastOf(keptId)?.status).toBe('approved')
  // Trusted now (the person accepted in that window): the next tick starts the secretary and sends the kept request (the tick tries every 2 minutes).
  options.isTrusted = true
  await $.tool.call({ tool: 'mcp__dispatch__open_trust_window', task: 'secretary' } as never)
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  for (let turn = 0; turn < 40 && sends.length === sentBefore; turn++) await settled()
  expect(sends.length).toBe(sentBefore + 1)
  expect(sends.at(-1)?.text).toContain(`[secretary] request ${keptId} `)
  expect(lastOf(keptId)?.sentAt).toEqual(expect.any(String))
  // open_trust_window for the secretary opens its own folder.
  const opened = String((await $.tool.call({ tool: 'mcp__dispatch__open_trust_window', task: 'secretary' } as never)).result ?? '')
  expect(opened).toContain('A window opened in C:\\Mgr\\secretary running Claude')
  expect(opened).toContain('the mod starts the secretary and sends the waiting request by itself')
})

test('a renamed secretary (as on 2026-12-10, listed as "secretary-jira-comment-approval") is still found, by its session id and folder; never --resume: stopped and started fresh for new settings, session.json keeps only an id with a conversation file (not e3177ebe); a failed start is one try and names the reason Claude gives', async ($, on) => {
  const files = sessionFiles()
  const dir = 'C:\\Mgr\\secretary'
  const session = 'abcd0000-0000-0000-0000-000000000001'
  const listed: Record<string, unknown>[] = [{ id: 'abcd0000', name: 'secretary-jira-comment-approval', sessionId: session, pid: 3, status: 'idle', cwd: dir }]
  files.set(`${dir}\\session.json`, JSON.stringify({ sessionId: session }))
  files.set(`${dir}\\toggles.json`, JSON.stringify({ on: { 'jira-read': new Date().toISOString() }, once: [] }))
  // Set by a step: a start claude answers but whose session never shows up in the list.
  let isLost = false
  const { runs, sends } = sessionEngine(on, 'C:\\Mgr', files, { listed, lostStarts: () => isLost })
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''

    return { result: { answers: { [question]: 'Approve' } } } as never
  })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  const call = async (ref: string): Promise<string> => String((await $.tool.call({ tool: 'mcp__dispatch__request_secretary', task: 'T', ref, what: 'Read the issue', commands: ['mcp__claude_ai_Atlassian_Rovo__getJiraIssue {"issueIdOrKey":"IUW-2011"}'], capability: 'jira-read' } as never)).result ?? '')
  const starts = (): string[][] => runs.filter(run => run.argv.includes('--bg')).map(run => [...run.argv])
  const lastOf = (id: string): Record<string, unknown> | undefined => (files.get(`${dir}\\requests.jsonl`) ?? '').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>).filter(one => one.id === id).at(-1)

  // Found by session.json's id though renamed: stopped for the new settings (never a second one), a fresh one started with its full options (never --resume), and the request goes to that one by its id.
  const said = await call('#1')
  expect(said).toContain('Sent to the secretary (started fresh with the permissions now in force)')
  expect(starts()).toEqual([['claude', '--bg', '--name', 'dispatch-secretary', '--permission-mode', 'dontAsk', '--setting-sources', 'user', '--settings', `${dir}\\settings.json`, '--append-system-prompt-file', `${dir}\\rules.md`]])
  expect(runs.filter(run => run.argv[1] === 'stop').map(run => run.argv[2])).toEqual(['abcd0000'])
  expect(sends).toHaveLength(1)
  expect(sends[0]?.to).toBe(CA_SESSION)
  // The fresh one has no conversation file yet: session.json keeps no id for it (as e3177ebe should not have been kept).
  expect(JSON.parse(files.get(`${dir}\\session.json`) ?? '{}').sessionId).toBeUndefined()
  for (const each of listed) delete each.pid

  // session.json names a session that is gone, and the one running in the folder is another copy: that one is used (and kept in session.json), none started.
  const one = String(JSON.parse(files.get(`${dir}\\requests.jsonl`)?.trim().split('\n').at(-1) ?? '{}').id ?? '')
  files.set(`${dir}\\reports.jsonl`, `${JSON.stringify({ at: 'x', session: 's', answer: `STATUS: DONE request ${one}\nRead.` })}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  listed.push({ id: 'c0bb0000', name: 'secretary-jira-comment-approval', sessionId: 'c0bb0000-0000-0000-0000-000000000002', pid: 4, status: 'idle', cwd: dir })
  // It has a conversation file (it ran a request): session.json may keep it.
  files.set('C:\\Home\\.claude\\projects\\C--Mgr-secretary\\c0bb0000-0000-0000-0000-000000000002.jsonl', '{}\n')
  const settingsNow = `--setting-sources user --settings ${dir}\\settings.json\n${files.get(`${dir}\\settings.json`) ?? ''}`
  files.set(`${dir}\\session.json`, JSON.stringify({ sessionId: session, settings: settingsNow }))
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const startsBefore = starts().length
  expect(await call('#2')).toContain('Sent to the secretary (running)')
  expect(starts().length).toBe(startsBefore)
  expect(sends.at(-1)?.to).toBe('c0bb0000-0000-0000-0000-000000000002')
  expect(JSON.parse(files.get(`${dir}\\session.json`) ?? '{}').sessionId).toBe('c0bb0000-0000-0000-0000-000000000002')
  const two = String(JSON.parse(files.get(`${dir}\\requests.jsonl`)?.trim().split('\n').at(-1) ?? '{}').id ?? '')
  files.set(`${dir}\\reports.jsonl`, `${files.get(`${dir}\\reports.jsonl`) ?? ''}${JSON.stringify({ at: 'y', session: 's', answer: `STATUS: DONE request ${two}\nRead.` })}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // As on 2026-12-10: session.json names e3177ebe, an idle copy that never got a prompt (no conversation file), not running. Nothing resumes it: a fresh start.
  for (const each of listed) delete each.pid
  const e3177ebe = 'e3177ebe-1ca6-4e92-b399-50f06737424f'
  files.set(`${dir}\\session.json`, JSON.stringify({ sessionId: e3177ebe }))
  const startsAt = starts().length
  expect(await call('#e3')).toContain('Sent to the secretary (started')
  expect(starts().slice(startsAt).map(argv => argv.includes('--resume'))).toEqual([false])
  expect(JSON.parse(files.get(`${dir}\\session.json`) ?? '{}').sessionId).toBeUndefined()
  const e3 = String(JSON.parse(files.get(`${dir}\\requests.jsonl`)?.trim().split('\n').at(-1) ?? '{}').id ?? '')
  files.set(`${dir}\\reports.jsonl`, `${files.get(`${dir}\\reports.jsonl`) ?? ''}${JSON.stringify({ at: 'z', session: 's', answer: `STATUS: DONE request ${e3}\nRead.` })}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()

  // None running, and the one started fails (its job says why, as 244a5128's did): one try, the request failed with Claude's reason, and the tick does not start again.
  for (const each of listed) delete each.pid
  files.set(`${dir}\\session.json`, JSON.stringify({}))
  files.set('C:\\Home\\.claude\\jobs\\99990000\\state.json', JSON.stringify({ state: 'failed', detail: `source session ${e3177ebe} not found` }))
  isLost = true
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  const before = starts().length
  const failed = await call('#3')
  const three = String(JSON.parse(files.get(`${dir}\\requests.jsonl`)?.trim().split('\n').at(-1) ?? '{}').id ?? '')
  expect(failed).toContain('Approved, but the secretary did not come up')
  expect(failed).toContain('the request is not tried again')
  expect(failed).toContain(`not started: claude's job 99990000 failed: source session ${e3177ebe} not found`)
  expect(starts().length).toBe(before + 1)
  expect(lastOf(three)?.status).toBe('failed')
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  await settled()
  expect(starts().length).toBe(before + 1)
})

test('the secretary session knows itself by its folder when renamed: its own tools are registered', async ($, on) => {
  const files = sessionFiles()
  const session = 'abcd0000-0000-0000-0000-000000000001'
  const listed: Record<string, unknown>[] = [{ id: 'abcd0000', name: 'secretary-jira-comment-approval', sessionId: session, pid: 3, status: 'busy', cwd: 'C:\\Mgr\\secretary' }]
  const { tools } = sessionEngine(on, 'C:\\Mgr\\secretary', files, { listed, sessionId: session })
  await $.session.start({ cwd: 'C:\\Mgr\\secretary', surface: 'terminal', isInteractive: true })
  await settled()
  expect(tools).toContain('secretary_delete')
})

test('secretary session: secretary_delete moves only paths under E:\\ listed in an approved delete request to E:\\_trash\\secretary\\<date>\\<request>, keeping the path, with a manifest; every tool call goes into its log', async ($, on) => {
  const files = sessionFiles()
  const session = 'abcd0000-0000-0000-0000-000000000001'
  const listed: Record<string, unknown>[] = [{ id: '5ec00001', name: 'dispatch-secretary', sessionId: session, pid: 3, status: 'busy' }]
  files.set('E:\\wt\\old-test\\a.txt', 'aaa')
  files.set('E:\\wt\\old-test\\sub\\b.txt', 'bb')
  files.set('E:\\keep\\c.txt', 'c')
  const request = { id: 'rdel1', at: 'x', task: 'IUW-2011', ref: '#12', what: 'Remove the old test folder', commands: ['E:\\wt\\old-test'], capability: 'delete-e', status: 'approved', approvedAt: '2026-12-09T10:00:00.000Z', how: 'question' }
  files.set('C:\\Mgr\\secretary\\requests.jsonl', `${JSON.stringify(request)}\n`)
  sessionEngine(on, 'C:\\Mgr\\secretary', files, { listed, sessionId: session })
  await $.session.start({ cwd: 'C:\\Mgr\\secretary', surface: 'terminal', isInteractive: true })
  await settled()
  await $.prompt.submit({ text: '[secretary] request rdel1 (from IUW-2011 #12): remove', origin: { kind: 'composer' }, wait: false } as never)
  const del = async (input: Record<string, unknown>): Promise<string> => String((await $.tool.call({ tool: 'mcp__dispatch__secretary_delete', ...input } as never)).result ?? '')

  // Not listed in the request, or not approved: refused, nothing moved.
  expect(await del({ request: 'rdel1', paths: ['E:\\keep\\c.txt'] })).toContain('not listed in the request: E:\\keep\\c.txt')
  expect(await del({ request: 'nope', paths: ['E:\\wt\\old-test'] })).toContain('is not approved')
  expect(files.has('E:\\keep\\c.txt')).toBe(true)

  // Listed: moved with its path kept, a manifest beside it.
  const done = await del({ request: 'rdel1', paths: ['E:\\wt\\old-test'] })
  expect(done).toMatch(/^Moved 1 item\(s\) to E:\\_trash\\secretary\\\d{4}-\d\d-\d\d\\rdel1 #12/)
  expect(files.has('E:\\wt\\old-test\\a.txt')).toBe(false)
  const moved = [...files.keys()].filter(path => /^E:\\_trash\\secretary\\\d{4}-\d\d-\d\d\\rdel1 #12\\E\\wt\\old-test\\/.test(path)).map(path => path.replace(/^.*old-test\\/, '')).sort()
  expect(moved).toEqual(['a.txt', 'sub\\b.txt'])
  const manifestPath = [...files.keys()].find(path => path.endsWith('rdel1 #12\\manifest.json')) ?? ''
  const manifest = JSON.parse(files.get(manifestPath) ?? '{}') as { request: string; ref: string; approvedAt: string; items: { path: string; kind: string }[] }
  expect(manifest).toMatchObject({ request: 'rdel1', ref: '#12', approvedAt: '2026-12-09T10:00:00.000Z' })
  expect(manifest.items).toEqual([expect.objectContaining({ path: 'E:\\wt\\old-test', kind: 'dir' })])
  // Each call logged by the mod, with the request it was for.
  const log = (files.get('C:\\Mgr\\secretary\\log.jsonl') ?? '').trim().split('\n').map(line => JSON.parse(line) as { event: string; request?: string; tool?: string })
  expect(log.filter(one => one.event === 'tool').map(one => [one.request, one.tool])).toEqual([
    ['rdel1', 'mcp__dispatch__secretary_delete'],
    ['rdel1', 'mcp__dispatch__secretary_delete'],
    ['rdel1', 'mcp__dispatch__secretary_delete'],
  ])
  expect(log.some(one => one.event === 'moved to trash')).toBe(true)
})

test('secretary off: nothing of it in the rules; its session\'s reports wait (none given, none counted) and come whole once it is on again, routed by owner to it (its log says "reported"); a task\'s reports go on as before', async ($, on) => {
  const files = sessionFiles()
  const config = (isOn: boolean): void => {
    files.set('C:\\Home\\.claude\\dispatch.json', JSON.stringify({ folder: 'C:\\Mgr', modules: { secretary: isOn } }))
  }
  config(false)
  const toasts: string[] = []
  const { prompts } = sessionEngine(on, 'C:\\Mgr', files, { store: new Map(), toasts })
  const look = async (): Promise<void> => {
    await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }
  const row = (answer: string): string => `${JSON.stringify({ at: 'x', session: 's', answer })}\n`
  files.set('C:\\Mgr\\secretary\\reports.jsonl', row('STATUS: DONE request r1\nRead.'))
  files.set('C:\\Mgr\\tasks\\CA-graphmail\\reports.jsonl', row('STATUS: DONE #4\nNEXT: none\nDone.'))
  await look()
  const fromSecretary = (): string[] => prompts.filter(one => one.text.startsWith('[dispatch] Report from secretary')).map(one => one.text)
  expect(fromSecretary()).toEqual([])
  expect(files.has('C:\\Mgr\\secretary\\reports-given.json')).toBe(false)
  expect(files.get('C:\\Mgr\\secretary\\log.jsonl') ?? '').not.toContain('"reported"')
  // A task's report: held behind its ✉, as always (0.1.58: a toast, no prompt).
  expect(toasts.filter(one => one.startsWith('CA-graphmail #4 DONE: report held')).length).toBe(1)
  expect(prompts.filter(one => one.text.startsWith('[dispatch] CA-graphmail #4 DONE')).length).toBe(0)
  const rules = (files.get('C:\\Mgr\\.dispatch\\manager.md') ?? '').toLowerCase()
  expect(rules).not.toContain('secretary')
  expect(rules).not.toContain('propose_capability')
  // On again: the waiting report comes whole, its module told (the request is closed in its log), counted once.
  config(true)
  await look()
  expect(fromSecretary()).toEqual(['[dispatch] Report from secretary (its executor session):\n\nSTATUS: DONE request r1\nRead.'])
  expect(files.get('C:\\Mgr\\secretary\\log.jsonl') ?? '').toContain('"event":"reported","request":"r1","status":"DONE"')
  expect(JSON.parse(files.get('C:\\Mgr\\secretary\\reports-given.json') ?? '{}')).toEqual({ count: 1 })
  expect(files.get('C:\\Mgr\\.dispatch\\manager.md') ?? '').toContain('and every report of the secretary, comes to you whole at once.')
  await look()
  expect(fromSecretary().length).toBe(1)
})

test('the secretary session\'s own report is written in its folder (found by its folder when renamed), never in a task folder, with no brief made', async ($, on) => {
  const files = sessionFiles()
  const session = 'abcd0000-0000-0000-0000-000000000001'
  const listed: Record<string, unknown>[] = [{ id: 'abcd0000', name: 'secretary-jira-comment-approval', sessionId: session, pid: 3, status: 'busy', cwd: 'C:\\Mgr\\secretary' }]
  sessionEngine(on, 'C:\\Mgr\\secretary', files, { listed, sessionId: session })
  await $.session.start({ cwd: 'C:\\Mgr\\secretary', surface: 'terminal', isInteractive: true })
  await settled()
  await $.turn.complete({ answer: 'STATUS: DONE request r1\nRead.', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never)
  await settled()
  expect(files.get('C:\\Mgr\\secretary\\reports.jsonl') ?? '').toContain('STATUS: DONE request r1')
  expect([...files.keys()].filter(path => /\\tasks\\secretary\\/i.test(path))).toEqual([])
})

test('secretary: an approved request whose start throws (the mod cannot write the secretary\'s settings, as on 2026-12-16 and 12-18) is never dropped unseen: "not sent" with the reason in its log, the request failed, the answer and the tab\'s toast say why', async ($, on) => {
  // The mod's write of the secretary's settings is refused (the fake disk throws for that one file).
  class Refusing extends Map<string, string> {
    override set(path: string, text: string): this {
      if (path.toLowerCase() === 'c:\\mgr\\secretary\\settings.json') throw new Error('EACCES: a settings file')

      return super.set(path, text)
    }
  }
  const files = new Refusing(sessionFiles())
  const dir = 'C:\\Mgr\\secretary'
  const toasts: string[] = []
  const { runs } = sessionEngine(on, 'C:\\Mgr', files, { listed: [], isTrusted: true, toasts })
  const request = { id: 'rread1', at: new Date().toISOString(), task: 'claude-tools', ref: '#2456', what: 'Read IUW-1941', commands: ['mcp__claude_ai_Atlassian_Rovo__getJiraIssue {"issueIdOrKey":"IUW-1941"}'], capability: 'jira-read', status: 'waiting' }
  files.set(`${dir}\\requests.jsonl`, `${JSON.stringify(request)}\n`)
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'tab secretary', ...RUN })
  await settled()
  // Allow once in the tab, as Eric pressed it.
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'once-rread1' })
  await settled()
  await pane.unmount()
  const log = (files.get(`${dir}\\log.jsonl`) ?? '').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)
  expect(log.map(one => one.event)).toEqual(['granted once', 'approved', 'not sent'])
  expect(String(log[2]?.why)).toMatch(/^not started: the mod could not ready it \(.+\)$/)
  const last = (files.get(`${dir}\\requests.jsonl`) ?? '').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>).at(-1)
  expect(last?.status).toBe('failed')
  expect(toasts.some(one => one.includes('did not come up (not started: the mod could not ready it'))).toBe(true)
  // No claude was started with settings it could not write.
  expect(runs.filter(one => one.argv.includes('--bg'))).toEqual([])
})

test('0.1.29: the capability groups (pure): by the first word of the id, else of the name (an added one\'s id is made up), else Added; in order, empty ones left out, Added last', () => {
  expect(CATALOG.map(one => `${one.id}:${groupOf(one)}`)).toEqual([
    'jira-read:Jira', 'jira-comment:Jira', 'jira-edit:Jira', 'jira-create:Jira', 'jira-worklog:Jira',
    'confluence-edit:Confluence', 'mail-draft:Mail', 'mail-send:Mail',
    'az-read:Azure', 'az-upload:Azure', 'az-any:Azure', 'delete-e:Files', 'pkg-install:Packages',
  ])
  expect(groupOf({ id: 'x-pabc', name: 'Jira transition' })).toBe('Jira')
  expect(groupOf({ id: 'x-pabc', name: 'Azure queue read' })).toBe('Azure')
  expect(groupOf({ id: 'jira-bulk', name: 'Bulk edit' })).toBe('Jira')
  expect(groupOf({ id: 'x-pabc', name: 'Jenkins read' })).toBe(ADDED_GROUP)
  expect(groupOf({ id: 'x-pabc', name: 'Mailbox rules' })).toBe(ADDED_GROUP)
  const added = { id: 'x-p1', name: 'Jenkins read', risk: 'low' as const, rules: [] }
  expect(groupsOf([...CATALOG, added]).map(one => `${one.name} ${one.capabilities.length}`)).toEqual(['Jira 5', 'Confluence 1', 'Mail 2', 'Azure 3', 'Files 1', 'Packages 1', 'Added 1'])
  expect(groupsOf(CATALOG.filter(one => one.id.startsWith('mail'))).map(one => one.name)).toEqual(['Mail'])
})

test('0.1.31: an approved capability reaches the secretary: it loads only the person\'s user settings and its --settings file, never its folder\'s own .claude settings, where a stale settings.local.json from before 0.1.13 denied every capability off then (npm install, 2026-12-23); one running from 0.1.30 (started without that) is started fresh for it', async ($, on) => {
  const files = sessionFiles()
  const dir = 'C:\\Mgr\\secretary'
  const session = 'abcd0000-0000-0000-0000-000000000031'
  const listed: Record<string, unknown>[] = [{ id: 'abcd0000', name: 'dispatch-secretary', sessionId: session, pid: 3, status: 'idle', cwd: dir }]
  // The stale file the mod wrote before 0.1.13: deny for every capability that was off then. The mod never touches it.
  const stale = JSON.stringify({ permissions: { allow: [], deny: ['Bash(npm install:*)', 'Bash(npm ci:*)', 'Bash(dotnet restore:*)'] } })
  files.set(`${dir}\\.claude\\settings.local.json`, stale)
  files.set(`${dir}\\toggles.json`, JSON.stringify({ on: { 'pkg-install': new Date().toISOString() }, once: [] }))
  files.set('C:\\Home\\.claude\\projects\\C--Mgr-secretary\\abcd0000-0000-0000-0000-000000000031.jsonl', '{}\n')
  const { runs, sends } = sessionEngine(on, 'C:\\Mgr', files, { listed })
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; questions?: { question: string }[] }
    if (input.tool !== 'AskUserQuestion') return undefined as never
    const question = input.questions?.[0]?.question ?? ''

    return { result: { answers: { [question]: 'Approve' } } } as never
  })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await settled()
  await $.command.run({ command: 'dispatch', args: 'tab secretary', ...RUN })
  await settled()
  // Running since 0.1.30: session.json keeps what it was started with then, the same permissions without the sources.
  const permissions = files.get(`${dir}\\settings.json`) ?? ''
  expect(JSON.parse(permissions || '{}').permissions?.allow).toEqual(expect.arrayContaining(['Bash(npm install:*)']))
  files.set(`${dir}\\session.json`, JSON.stringify({ sessionId: session, settings: `--settings ${dir}\\settings.json\n${permissions}` }))
  const starts = (): string[][] => runs.filter(run => run.argv.includes('--bg')).map(run => [...run.argv])
  const said = String((await $.tool.call({ tool: 'mcp__dispatch__request_secretary', task: 'sengoku', ref: '#949', what: 'Install a font package', commands: ['npm install --prefix "/Users/wei/Projects/sengoku-survivors/.claude/worktrees/lantern" @fontsource/noto-serif-tc'], capability: 'pkg-install' } as never)).result ?? '')
  expect(said).toContain('Sent to the secretary (started fresh with the permissions now in force)')
  expect(runs.filter(run => run.argv[1] === 'stop').map(run => run.argv[2])).toEqual(['abcd0000'])
  expect(starts()).toEqual([['claude', '--bg', '--name', 'dispatch-secretary', '--permission-mode', 'dontAsk', '--setting-sources', 'user', '--settings', `${dir}\\settings.json`, '--append-system-prompt-file', `${dir}\\rules.md`]])
  expect(sends).toHaveLength(1)
  // What it runs with: kept with the sources, so it is not started again; its --settings file is the only place of the capability's rule, nothing wider.
  expect(JSON.parse(files.get(`${dir}\\session.json`) ?? '{}').settings).toBe(`--setting-sources user --settings ${dir}\\settings.json\n${files.get(`${dir}\\settings.json`) ?? ''}`)
  const allow: string[] = JSON.parse(files.get(`${dir}\\settings.json`) ?? '{}').permissions.allow
  expect(allow.filter(rule => rule.startsWith('Bash(npm') || rule.startsWith('Bash(dotnet'))).toEqual(['Bash(npm install:*)', 'Bash(npm ci:*)', 'Bash(dotnet restore:*)'])
  expect(allow).not.toContain('Bash(npm:*)')
  // The stale file is left as it was (the mod cannot write a .claude settings file).
  expect(files.get(`${dir}\\.claude\\settings.local.json`)).toBe(stale)
})

// The Log as a book page (0.1.37) in the tab; the page itself: tests/logbook.test.ts.
const BOOK_LOG: LogbookLine[] = ([
  ['request', 'r7k2', '', 'jira-comment'], ['approved', 'r7k2', '', ''], ['started', 'r7k2', '', ''], ['tool', 'r7k2', 'mcp__claude_ai_Atlassian_Rovo__addCommentToJiraIssue', ''],
  ['report', 'r7k2', '', ''], ['request', 'r7k3', '', 'pkg-install'], ['approved', 'r7k3', '', ''], ['tool', 'r7k3', 'Bash', ''], ['report', 'r7k3', '', ''],
  ['request', 'r7k4', '', 'az-upload'], ['waiting', 'r7k4', '', 'az-upload'], ['approved', 'r7k4', '', ''], ['tool', 'r7k4', 'Bash', ''], ['report', 'r7k4', '', ''],
] as const).map((e, i) => ({ at: `2026-12-23T09:${String(10 + i * 3).padStart(2, '0')}:00.000Z`, event: e[0], request: e[1], ...(e[2] ? { tool: e[2] } : {}), ...(e[3] ? { capability: e[3] } : {}) }))
const bookTextOf = (row: readonly PageRun[]): string => row.map(run => run.text).join('')
const bookWidthOf = (row: readonly PageRun[]): number => cellsOf(bookTextOf(row))

type Finds = { findAll: (query: never) => Promise<unknown> }
type BookNode = { type?: string; props?: Record<string, unknown>; children?: unknown[] }

/** The Log's rows as drawn in the secretary tab: per row its Text runs. */
async function drawnRows(pane: Finds): Promise<PageRun[][]> {
  const book = ((await pane.findAll({ type: 'Box', key: 'log-book' } as never)) as BookNode[])[0]
  if (book === undefined) return []

  return ((book.children ?? []) as BookNode[])
    .filter(one => String(one.props?.key ?? '').startsWith('log-book-row-'))
    .map(row =>
      ((row.children ?? []) as BookNode[]).map(t => ({
        text: ((t.children ?? []) as unknown[]).filter(c => typeof c === 'string').join(''),
        ...(t.props?.color === undefined ? {} : { colour: t.props.color as string }),
        ...(t.props?.backgroundColor === undefined ? {} : { background: t.props.backgroundColor as string }),
        ...(t.props?.weight === 'bold' ? { isBold: true } : {}),
      })),
    )
}

test('secretary: the tab draws the Log as the book page, half the tab high, at 53 and 80 columns and a narrow pane; "older ›" turns to the next page and "‹ newer" back (clicks only, each dim where there is nothing that way); all on one page: no turn row; the tab keeps the last 100 lines', async ($, on) => {
  const files = sessionFiles()
  const LOG = BOOK_LOG
  const many = [...Array.from({ length: 110 - LOG.length }, (_, i) => ({ at: `2026-12-22T08:${String(i % 60).padStart(2, '0')}:00.000Z`, event: 'old', request: `r${i}` })), ...LOG]
  files.set('C:\\Mgr\\secretary\\log.jsonl', `${LOG.map(one => JSON.stringify(one)).join('\n')}\n`)
  sessionEngine(on, 'C:\\Mgr', files, { store: new Map() })
  await $.session.start({ cwd: 'C:\\Mgr', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  const mountOf = (columns: number, rows: number) => ({ ...PANE, viewport: { columns: 160, rows: 60 }, props: { ...PANE.props, bodyColumns: columns, scroll: { offset: 0, bodyRows: rows } } })
  let pane = await $.ui.mount(mountOf(53, 20))
  await pressFigure(pane, 'secretary')
  for (let turn = 0; turn < 20; turn++) await settled()
  await pane.unmount()
  const look = async (columns: number, rows: number): Promise<{ drawn: PageRun[][]; keys: string[]; texts: string[] }> => {
    const one = await $.ui.mount(mountOf(columns, rows))
    const drawn = await drawnRows(one)
    const keys = ((await one.findAll({ type: 'Button' } as never)) as { key?: string }[]).map(b => String(b.key ?? ''))
    const texts = ((await one.findAll({ type: 'Text' } as never)) as { text?: string }[]).map(t => t.text ?? '')
    await one.unmount()

    return { drawn, keys, texts }
  }
  // 53 columns, 20 rows: a page of 10 rows (half the tab), exactly the pure page, as wide as the tab's room (49).
  const first = await look(53, 20)
  expect(first.drawn).toEqual(logbookOf(LOG, 49, 10, 0).rows)
  expect(first.drawn.map(bookWidthOf).every(cells => cells === 49)).toBe(true)
  expect(first.keys).toContain('log-older')
  expect(first.keys).not.toContain('log-newer')
  expect(first.texts).toContain('‹ newer')
  // older ›: page 2; ‹ newer now a key; back again.
  pane = await $.ui.mount(mountOf(53, 20))
  await pane.press({ key: 'log-older' })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  const second = await look(53, 20)
  expect(second.drawn).toEqual(logbookOf(LOG, 49, 10, 6).rows)
  expect(second.keys).toEqual(expect.arrayContaining(['log-newer', 'log-older']))
  pane = await $.ui.mount(mountOf(53, 20))
  await pane.press({ key: 'log-newer' })
  for (let turn = 0; turn < 10; turn++) await settled()
  await pane.unmount()
  expect((await look(53, 20)).drawn).toEqual(logbookOf(LOG, 49, 10, 0).rows)
  // 80 columns, 36 rows: 18 rows hold all 14 entries: no page number, no turn row.
  const tall = await look(80, 36)
  expect(tall.drawn).toEqual(logbookOf(LOG, 76, 18, 0).rows)
  expect(tall.keys.filter(key => key.startsWith('log-'))).toEqual([])
  expect(tall.texts).not.toContain('‹ newer')
  // A narrow pane (30 columns): the page as wide as its room (26), every row exact.
  const narrow = await look(30, 20)
  expect(narrow.drawn.length).toBe(10)
  expect(narrow.drawn.every(row => bookWidthOf(row) === 26)).toBe(true)
  // 110 lines in the file: the tab keeps the last 100 (6 before 0.1.37).
  files.set('C:\\Mgr\\secretary\\log.jsonl', `${many.map(one => JSON.stringify(one)).join('\n')}\n`)
  await $.command.run({ command: 'dispatch', args: '', ...RUN })
  for (let turn = 0; turn < 20; turn++) await settled()
  const kept = await look(80, 36)
  expect(bookTextOf(kept.drawn[1] ?? [])).toContain('p. 1/8')
})

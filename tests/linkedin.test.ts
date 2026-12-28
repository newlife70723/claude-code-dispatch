// LINKEDIN (0.1.52, reader and storage; the tab's look waits for the person): the person's own LinkedIn export, dropped
// by them in <manager>/modules/linkedin/export/, read for Profile.csv, Connections.csv and Shares.csv only, and kept
// as linkedin.json (only what the tab shows). Nothing on the company PC; nothing goes to linkedin.com.
// The sample files follow the format assumptions A1–A5 in hooks/modules/linkedin/logic.tsx; all names are made up.

import { expect } from 'claude-code/testing'
import { EXPORT_FILES, MAX_POSTS, POST_TEXT, connectionsOf, csvRowsOf, exportDateOf, exportFileOf, isExportName, keptFromText, keptOf, linkOf, postsOf, profileOf, shareTimeOf, twoLinesOf } from '../hooks/modules/linkedin/logic'
import { exportDirOf, forgetKept, importExport, keptPathOf, readKept } from '../hooks/modules/linkedin/reader'
import type { TestBody } from 'claude-code/testing'
import type { Files } from './helpers'
import { test, PANE as SMALL_PANE, engine, settled, pressFigureOn, showFigure } from './helpers'

type Run = { argv: string[]; exitCode?: number; stdout?: string; isStdoutTruncated?: boolean }

const PROFILE = '\uFEFFFirst Name,Last Name,Maiden Name,Address,Birth Date,Headline,Summary,Industry,Zip Code,Geo Location,Twitter Handles,Websites,Instant Messengers\r\nAlex,Lin,,"12 Secret Rd, Taipei",Jan 1,"Engineer, games",A long summary,Computer Games,100,"Taipei, Taiwan",,,\r\n'
const CONNECTIONS = 'Notes:\n"When exporting your connection data, you may notice that some of the email addresses are missing."\n\nFirst Name,Last Name,URL,Email Address,Company,Position,Connected On\nMei,Chen,https://www.linkedin.com/in/x,mei@example.com,Studio,Lead,20 Dec 2026\nPo,Huang,https://www.linkedin.com/in/y,,Co,Dev,01 Nov 2026\nKao,Yu,https://www.linkedin.com/in/z,,Co,QA,02 Oct 2026\n'
const SHARES = 'Date,ShareLink,ShareCommentary,SharedUrl,MediaUrl,Visibility\n'
  + '2026-12-01 08:00:00,https://www.linkedin.com/feed/update/urn%3Ali%3Ashare%3A1,"Older post",,,MEMBER_NETWORK\n'
  + '2026-12-20 09:14:03,https://www.linkedin.com/feed/update/urn%3Ali%3Aactivity%3A2,"Shipped the devlog site.\nThanks to ""everyone"", truly.",https://example.com,https://media.licdn.com/a.jpg,MEMBER_NETWORK\n'
  + 'not a date,https://www.linkedin.com/feed/update/3,"skipped",,,ANYONE\n'
  + '2026-12-10 12:00:00,javascript:alert(1),"A link that is not LinkedIn\'s",,,ANYONE\n'

test('0.1.52 (pure): CSV with quotes, commas, new lines, "" and a byte-order mark; headers found below Notes lines', () => {
  expect(csvRowsOf('\uFEFFa,"b, c","d\r\ne",""""\r\nx,,y\n')).toEqual([['a', 'b, c', 'd\r\ne', '"'], ['x', '', 'y']])
  expect(csvRowsOf('a,b\n\n\nc,d')).toEqual([['a', 'b'], ['c', 'd']])
  expect(connectionsOf(CONNECTIONS)).toBe(3)
  expect(connectionsOf('First Name,Last Name,Connected On\n')).toBe(0)
  expect(connectionsOf('Name,Email\nx,y\n')).toBeUndefined()
})

test('0.1.52 (pure): the profile keeps the name, headline, industry and place only; nothing else of the file', () => {
  const profile = profileOf(PROFILE)
  expect(profile).toEqual({ name: 'Alex Lin', headline: 'Engineer, games', industry: 'Computer Games', location: 'Taipei, Taiwan' })
  expect(JSON.stringify(profile)).not.toContain('Secret')
  expect(JSON.stringify(profile)).not.toContain('Jan 1')
  expect(profileOf('Name\nx\n')).toBeUndefined()
})

test('0.1.52 (pure): own posts newest first, UTC times, text kept with its new lines and cut at the limit; only LinkedIn https links; bad dates skipped', () => {
  const posts = postsOf(SHARES) ?? []
  expect(posts.map(one => one.text)).toEqual(['Shipped the devlog site.\nThanks to "everyone", truly.', 'A link that is not LinkedIn\'s', 'Older post'])
  expect(posts[0]?.at).toBe(Date.UTC(2026, 11, 20, 9, 14, 3))
  expect(posts[0]?.hasMedia).toBe(true)
  expect(posts[0]?.link).toBe('https://www.linkedin.com/feed/update/urn%3Ali%3Aactivity%3A2')
  expect(posts[1]?.link).toBe('')
  expect(linkOf('http://www.linkedin.com/x')).toBe('')
  expect(linkOf('https://linkedin.com.evil.example/x')).toBe('')
  expect(linkOf(' https://linkedin.com/in/x ')).toBe('https://linkedin.com/in/x')
  expect(shareTimeOf('2026-12-20T09:14')).toBe(Date.UTC(2026, 11, 20, 9, 14, 0))
  const long = postsOf(`Date,ShareLink,ShareCommentary\n2026-12-20 09:00:00,,"${'x'.repeat(POST_TEXT + 50)}"\n`) ?? []
  expect(long[0]?.text.length).toBe(POST_TEXT)
  expect(long[0]?.text.endsWith('…')).toBe(true)
  const many = `Date,ShareLink,ShareCommentary\n${Array.from({ length: MAX_POSTS + 5 }, (_, i) => `2026-01-01 00:${String(i % 60).padStart(2, '0')}:00,,p${i}`).join('\n')}\n`
  expect(postsOf(many)?.length).toBe(MAX_POSTS)
  expect(postsOf('Date,Text\n')).toBeUndefined()
})

test('0.1.52 (pure, mock-up A): a post in two lines, broken at a space, the second cut with …', () => {
  expect(twoLinesOf('short', 20)).toEqual(['short', ''])
  expect(twoLinesOf('one two three four five six', 12)).toEqual(['one two', 'three four…'])
  expect(twoLinesOf('a\n\nb   c', 20)).toEqual(['a b c', ''])
  expect(twoLinesOf('x'.repeat(30), 10)).toEqual(['x'.repeat(10), `${'x'.repeat(9)}…`])
})

test('0.1.52 (pure): the export\'s date from its name; what counts as an export; only the three files are ever taken', () => {
  expect(exportDateOf('Basic_LinkedInDataExport_12-26-2026.zip')).toBe(new Date(2026, 11, 26).getTime())
  expect(exportDateOf('Complete_LinkedInDataExport_02-30-2026.zip')).toBeUndefined()
  expect(exportDateOf('my export.zip')).toBeUndefined()
  expect([isExportName('a.zip', false), isExportName('A.ZIP', false), isExportName('folder', true), isExportName('notes.txt', false), isExportName('.DS_Store', false)]).toEqual([true, true, true, false, false])
  expect(exportFileOf('Shares.csv')).toBe('Shares.csv')
  expect(exportFileOf('Basic/connections.csv')).toBe('Connections.csv')
  expect(['messages.csv', 'Invitations.csv', 'Email Addresses.csv', 'Profile.csv.bak'].map(exportFileOf)).toEqual([undefined, undefined, undefined, undefined])
  expect(EXPORT_FILES).toEqual(['Profile.csv', 'Connections.csv', 'Shares.csv'])
})

test('0.1.52 (pure): what is kept says which files were read and which could not be; linkedin.json read back strictly', () => {
  const kept = keptOf({ name: 'x.zip', madeAt: 1 }, 2, { 'Shares.csv': SHARES, 'Profile.csv': 'Name\nx\n' })
  expect(kept.read).toEqual(['Profile.csv', 'Shares.csv'])
  expect(kept.profile).toBeUndefined()
  expect(kept.connections).toBeUndefined()
  expect(kept.problems).toEqual(['Profile.csv: no "First Name, Last Name, Headline" header'])
  expect(kept.posts.length).toBe(3)
  const back = keptFromText(JSON.stringify(kept))
  expect(back).toEqual(kept)
  expect(keptFromText(JSON.stringify({ ...kept, posts: [{ at: 1, text: 'x', link: 'javascript:x', hasMedia: false, visibility: '' }] }))?.posts[0]?.link).toBe('')
  expect([keptFromText(undefined), keptFromText('{'), keptFromText('{"version":2}')]).toEqual([undefined, undefined, undefined])
})

/** The reader's `$`: a file system in memory (macOS paths), unzip answered from `zips`; every read and run is kept. */
type Fake = { $: never; files: Map<string, string>; runs: Run[]; reads: string[] }
function fake(files: Map<string, string>, zips: Record<string, Record<string, string>> = {}): Fake {
  const runs: Run[] = []
  const reads: string[] = []
  const dirOf = (path: string): string => `${path.replace(/\/+$/, '')}/`
  const $ = {
    fs: {
      read: async (path: string) => {
        reads.push(path)
        if (!files.has(path)) throw new Error('no such file')

        return files.get(path) ?? ''
      },
      exists: async (path: string) => files.has(path) || [...files.keys()].some(one => one.startsWith(dirOf(path))),
      write: async (path: string, text: string) => {
        files.set(path, text)
      },
      remove: async (path: string) => {
        files.delete(path)
      },
      list: async (path: string) => {
        const inside = [...files.keys()].filter(one => one.startsWith(dirOf(path))).map(one => one.slice(dirOf(path).length))
        if (inside.length === 0) throw new Error('no such folder')
        const names = [...new Set(inside.map(rest => rest.split('/')[0] ?? ''))]

        return names.map(name => ({ name, kind: inside.includes(name) ? 'file' : 'dir', size: 0, mtimeMs: 0, isLink: false }))
      },
    },
    process: {
      run: async (argv: string[]) => {
        runs.push({ argv })
        const zip = zips[argv[2] ?? '']
        const answer = (exitCode: number, stdout: string) => ({ exitCode, stdout, stderr: exitCode === 0 ? '' : 'cannot open', isStdoutTruncated: false, isStderrTruncated: false })
        if (zip === undefined) return answer(9, '')
        if (argv[1] === '-Z1') return answer(0, `${Object.keys(zip).join('\n')}\n`)
        if (argv[1] === '-p') return answer(0, zip[argv[3] ?? ''] ?? '')

        return answer(2, '')
      },
    },
  }

  return { $: $ as never, files, runs, reads }
}

const MGR = '/Mgr'
const DROP = '/Mgr/modules/linkedin/export'
const ZIP = `${DROP}/Basic_LinkedInDataExport_12-26-2026.zip`
const NOW = new Date(2026, 11, 26, 9, 0).getTime()
const ZIP_MEMBERS = { 'Profile.csv': PROFILE, 'Connections.csv': CONNECTIONS, 'Shares.csv': SHARES, 'messages.csv': 'FROM,TO,CONTENT\nsecret,x,private words\n', 'Invitations.csv': 'From,To\nx,y\n' }

test('0.1.52: IMPORT takes only Profile, Connections and Shares out of the newest ZIP, straight to memory, and keeps what the tab shows', async () => {
  const files = new Map<string, string>([[`${DROP}/Basic_LinkedInDataExport_11-02-2026.zip`, 'zip'], [ZIP, 'zip'], [`${DROP}/notes.txt`, 'x']])
  const { $, runs } = fake(files, { [ZIP]: ZIP_MEMBERS, [`${DROP}/Basic_LinkedInDataExport_11-02-2026.zip`]: {} })
  const result = await importExport($, MGR, NOW, false)
  expect(result.said).toBe('Imported Basic_LinkedInDataExport_12-26-2026.zip: 3 posts; 3 connections.')
  // The listing, then the three files: messages.csv and Invitations.csv are never taken out.
  expect(runs.map(one => one.argv.join(' '))).toEqual([`/usr/bin/unzip -Z1 ${ZIP}`, `/usr/bin/unzip -p ${ZIP} Profile.csv`, `/usr/bin/unzip -p ${ZIP} Connections.csv`, `/usr/bin/unzip -p ${ZIP} Shares.csv`])
  const text = files.get(keptPathOf(MGR)) ?? ''
  expect(text).not.toContain('private words')
  expect(text).not.toContain('mei@example.com')
  expect(text).not.toContain('Secret')
  const kept = await readKept($, MGR)
  expect(kept?.source).toEqual({ name: 'Basic_LinkedInDataExport_12-26-2026.zip', madeAt: new Date(2026, 11, 26).getTime() })
  expect(kept?.importedAt).toBe(NOW)
  expect(kept?.profile?.name).toBe('Alex Lin')
  expect(kept?.connections).toBe(3)
  expect(kept?.posts[0]?.text.startsWith('Shipped the devlog site.')).toBe(true)
  // Nothing written anywhere but linkedin.json; the person's export stays as it was.
  expect([...files.keys()].filter(path => !path.startsWith(DROP))).toEqual([keptPathOf(MGR)])
})

test('0.1.52: an unzipped export folder is read the same way; a file one folder down is found; the rest is never opened', async () => {
  const dir = `${DROP}/Complete_LinkedInDataExport_12-20-2026`
  const files = new Map<string, string>([[`${dir}/Profile.csv`, PROFILE], [`${dir}/Posts/Shares.csv`, SHARES], [`${dir}/messages.csv`, 'never'], [`${dir}/Connections.csv`, CONNECTIONS]])
  const { $, reads } = fake(files)
  const result = await importExport($, MGR, NOW, false)
  expect(result.said).toBe('Imported Complete_LinkedInDataExport_12-20-2026: 3 posts; 3 connections.')
  expect(reads.filter(path => path.startsWith(DROP)).sort()).toEqual([`${dir}/Connections.csv`, `${dir}/Posts/Shares.csv`, `${dir}/Profile.csv`])
})

test('0.1.52: no export, an export without the files, a ZIP that cannot be read, and an export missing a file are each said; the company PC reads nothing', async () => {
  const files = new Map<string, string>()
  const { $, runs } = fake(files, { [ZIP]: { 'Shares.csv': SHARES } })
  expect((await importExport($, MGR, NOW, false)).said).toBe(`No export found. Put your LinkedIn export (the ZIP, or its folder) in ${exportDirOf(MGR)}, then IMPORT.`)
  files.set(ZIP, 'zip')
  expect((await importExport($, MGR, NOW, true)).said).toBe('LINKEDIN is not used on the company PC: nothing read.')
  expect(runs).toEqual([])
  expect((await importExport($, MGR, NOW, false)).said).toBe('Imported Basic_LinkedInDataExport_12-26-2026.zip: 3 posts; not in it: Profile.csv, Connections.csv.')
  files.delete(ZIP)
  const broken = `${DROP}/Basic_LinkedInDataExport_12-27-2026.zip`
  files.set(broken, 'zip')
  expect((await importExport($, MGR, NOW, false)).said).toBe(`Basic_LinkedInDataExport_12-27-2026.zip: could not list ${broken}: cannot open; nothing kept.`)
})

test('0.1.52: FORGET deletes linkedin.json only and says the export is the person\'s to delete', async () => {
  const files = new Map<string, string>([[ZIP, 'zip']])
  const { $ } = fake(files, { [ZIP]: ZIP_MEMBERS })
  expect(await forgetKept($, MGR)).toBe('Nothing kept.')
  await importExport($, MGR, NOW, false)
  expect(files.has(keptPathOf(MGR))).toBe(true)
  expect(await forgetKept($, MGR)).toBe(`Forgotten: ${keptPathOf(MGR)} deleted. Your export in ${DROP} is yours and stays; delete it there if you want it gone.`)
  expect(files.has(keptPathOf(MGR))).toBe(false)
  expect(files.has(ZIP)).toBe(true)
  expect(await readKept($, MGR)).toBeUndefined()
})

// ---- the tab in the pane (what both layouts share) ---------------------------------

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]
const PANE = { ...SMALL_PANE, viewport: { columns: 160, rows: 200 }, props: { ...SMALL_PANE.props, scroll: { offset: 0, bodyRows: 200 } } }

/** A Mac manager folder (or the company PC's, by its setting) with the export dropped; unzip answered from it. */
function paneWorld($: Engine, on: On, settings?: Record<string, unknown>) {
  const files: Files = new Map([
    ['/Users/me/.claude/dispatch.json', JSON.stringify({ folder: '/Mgr', ...(settings === undefined ? {} : { settings }) })],
    ['/Mgr/tasks.md', ['# Tasks', '', '| Id | Status | Where | Waiting on | Updated |', '|---|---|---|---|---|'].join('\n')],
    [ZIP, 'zip'],
  ])
  const toasts: string[] = []
  const runs: string[][] = []
  engine(on, files, '/Mgr', [], new Map(), [], toasts)
  on('fs.remove', (_, e) => {
    files.delete(e.path)

    return { value: undefined }
  })
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    runs.push(argv)
    const answer = (exitCode: number, stdout: string) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (argv[0] !== '/usr/bin/unzip' || argv[2] !== ZIP) return answer(1, '')

    return argv[1] === '-Z1' ? answer(0, Object.keys(ZIP_MEMBERS).join('\n')) : answer(0, (ZIP_MEMBERS as Record<string, string>)[argv[3] ?? ''] ?? '')
  })
  const start = async (): Promise<void> => {
    await $.session.start({ cwd: '/Mgr', surface: 'terminal', isInteractive: true })
    await settled()
  }
  const press = async (...keys: string[]): Promise<void> => {
    for (const key of keys) {
      const pane = await $.ui.mount(PANE)
      await pane.press({ key })
      for (let turn = 0; turn < 40; turn++) await settled()
      await pane.unmount()
    }
  }
  const view = async (): Promise<{ text: string; keys: string[]; links: string[] }> => {
    const pane = await $.ui.mount(PANE)
    const text = ((await pane.findAll({ type: 'Text' })) as { text?: string }[]).map(one => one.text ?? '').join('\n')
    const keys = ((await pane.findAll({ type: 'Button' })) as { key?: string }[]).map(one => one.key ?? '')
    const links = ((await pane.findAll({ type: 'Link' })) as { props?: { href?: string } }[]).map(one => one.props?.href ?? '')
    await pane.unmount()

    return { text, keys, links }
  }

  return { files, toasts, runs, start, press, view }
}

test('0.1.52/0.1.55: the LINKEDIN tab\'s extra part: no export says it is not needed; IMPORT reads the export and shows the status, the source date and the posts with their links; REFRESH reads it again', async ($, on) => {
  const w = paneWorld($, on)
  await w.start()
  await pressFigureOn($, 'linkedin', PANE)
  let seen = await w.view()
  expect(seen.text).toContain(`Not needed: a LinkedIn data export (Download your data) put in ${DROP} adds your profile`)
  expect(seen.text).toContain('the export is read for Profile, Connections and Shares only')
  expect(seen.keys).toContain('linkedin-import')
  expect(seen.keys).not.toContain('linkedin-forget')
  // Opening the tab reads nothing of the export.
  expect(w.runs).toEqual([])
  await w.press('linkedin-import')
  expect(w.files.has(keptPathOf(MGR))).toBe(true)
  seen = await w.view()
  // Mock-up A: the profile, three tiles, the posts in two lines each.
  expect(seen.text).toContain('Alex Lin')
  expect(seen.text).toContain('  ·  Engineer, games')
  expect(seen.text).toContain('Computer Games · Taipei, Taiwan')
  expect(seen.text).toContain('your export of 12-26-2026')
  expect(seen.text).toContain(' 3  connections')
  expect(seen.text).toContain(' 3  posts')
  expect(seen.text).toContain(' 12-20  last post')
  expect(seen.text).toContain('to "everyone", truly.  ▣')
  expect(seen.text).toContain('▣')
  expect(seen.text).toContain('Shipped the devlog site.')
  expect(seen.text).not.toContain('private words')
  expect(seen.links).toEqual(['https://www.linkedin.com/feed/update/urn%3Ali%3Aactivity%3A2', 'https://www.linkedin.com/feed/update/urn%3Ali%3Ashare%3A1'])
  expect(w.toasts.some(one => one.startsWith('linkedin: Imported Basic_LinkedInDataExport_12-26-2026.zip'))).toBe(true)
  expect(seen.keys).toContain('linkedin-forget')
  // Only the listing and the three files were ever taken out of the ZIP.
  expect(w.runs.map(one => one[3] ?? one[1])).toEqual(['-Z1', 'Profile.csv', 'Connections.csv', 'Shares.csv'])
  await w.press('linkedin-import')
  expect(w.runs.length).toBe(8)
})

test('0.1.52: FORGET asks once; KEEP keeps; FORGET deletes linkedin.json only, the export stays; after a reload the tab shows what was kept', async ($, on) => {
  const w = paneWorld($, on)
  w.files.set(keptPathOf(MGR), JSON.stringify(keptOf({ name: 'Basic_LinkedInDataExport_12-26-2026.zip', madeAt: new Date(2026, 11, 26).getTime() }, NOW, { 'Shares.csv': SHARES })))
  await w.start()
  await pressFigureOn($, 'linkedin', PANE)
  expect((await w.view()).text).toContain(' 12-20  last post')
  // No Connections.csv in this export: its tile says –.
  expect((await w.view()).text).toContain(' –  connections')
  expect(w.runs).toEqual([])
  await w.press('linkedin-forget')
  expect((await w.view()).text).toContain('Forget what was imported from the export? Your export file stays.')
  await w.press('linkedin-forget-no')
  expect(w.files.has(keptPathOf(MGR))).toBe(true)
  await w.press('linkedin-forget', 'linkedin-forget-yes')
  expect(w.files.has(keptPathOf(MGR))).toBe(false)
  expect(w.files.has(ZIP)).toBe(true)
  expect((await w.view()).text).toContain('Not needed: a LinkedIn data export')
})

test('0.1.52: on the company PC there is no LINKEDIN tab and nothing is read', async ($, on) => {
  const w = paneWorld($, on, { manager: { companyMachine: true } })
  await w.start()
  expect(await showFigure($, 'linkedin', PANE)).toBe(false)
  expect(w.runs).toEqual([])
})

test('0.1.55: the export\'s posts are drawn in light text on the pane, not INK (0.1.52 drew them dark on dark)', async ($, on) => {
  const w = paneWorld($, on)
  await w.start()
  await pressFigureOn($, 'linkedin', PANE)
  await w.press('linkedin-import')
  const pane = await $.ui.mount(PANE)
  const nodes = (await pane.findAll({ type: 'Text' })) as { text?: string; props?: { color?: string; backgroundColor?: string } }[]
  await pane.unmount()
  expect(nodes.find(one => (one.text ?? '').startsWith('Shipped the devlog site.') && one.props?.color !== undefined)?.props?.color).toBe('#E6E1D6')
  expect(nodes.filter(one => one.props?.color === '#1b1f27' && one.props.backgroundColor === undefined).map(one => one.text)).toEqual([])
})

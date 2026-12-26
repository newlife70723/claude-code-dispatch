// LINKEDIN (0.1.52, reader and storage only; the tab's look waits for the person's choice): the person's own LinkedIn
// export ("Download your data"), downloaded by them and dropped in <manager>/modules/linkedin/export/. Pure parts:
// the CSV reader, what is kept of the three files read, and nothing else. Nothing here touches linkedin.com.
//
// FORMAT ASSUMPTIONS (marked until a real export is checked against them):
// A1. The export is a ZIP named like "Basic_LinkedInDataExport_12-26-2026.zip" or "Complete_LinkedInDataExport_…", or
//     that ZIP unzipped into a folder; the CSV files sit at its top level (a file in a sub-folder is found by its name too).
// A2. Profile.csv: a header row, then one row; columns "First Name", "Last Name", "Headline", "Industry", "Geo Location".
// A3. Connections.csv: may start with a few "Notes:" lines before its header ("First Name,Last Name,URL,…"); one row per
//     connection. Only the rows are counted: no name, address or e-mail in it is kept or shown.
// A4. Shares.csv: columns "Date" ("2026-12-20 09:14:03", taken as UTC), "ShareLink" (the post's URL), "ShareCommentary"
//     (the text, quoted, may hold new lines and "" for a quote), "SharedUrl", "MediaUrl", "Visibility".
// A5. The files are UTF-8, maybe with a byte-order mark; lines end in \n or \r\n.

/** The only files the tab reads from an export; every other file (messages, invitations, …) is never opened. */
export const EXPORT_FILES = ['Profile.csv', 'Connections.csv', 'Shares.csv'] as const
export type ExportFile = (typeof EXPORT_FILES)[number]

/** At most this many posts are kept, newest first; each post's text at most POST_TEXT characters. */
export const MAX_POSTS = 500
export const POST_TEXT = 600

/** What the tab keeps (modules/linkedin/linkedin.json): only what it shows. */
export type Kept = {
  version: 1
  /** The export read: its file or folder name, and the date LinkedIn made it (from the name, else the file's time). */
  source: { name: string; madeAt: number }
  importedAt: number
  profile?: { name: string; headline: string; industry: string; location: string }
  /** The number of rows in Connections.csv; undefined where the export has no such file. */
  connections?: number
  posts: Post[]
  /** The files the export had of the three, and of those, the ones that could not be read (A1–A5 not met). */
  read: ExportFile[]
  problems: string[]
}
export type Post = { at: number; link: string; text: string; hasMedia: boolean; visibility: string }

/** RFC 4180 CSV: quoted fields with commas, new lines and "" inside; a byte-order mark dropped; \r\n or \n. */
export function csvRowsOf(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let isQuoted = false
  const s = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string
    if (isQuoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"'
          i++
        } else isQuoted = false
      } else field += c
      continue
    }
    if (c === '"' && field === '') isQuoted = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += c
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  return rows.filter(one => !(one.length === 1 && one[0] === ''))
}

/** The rows as records by the header row: the first row that holds every name in `needs` (A3: lines before it are skipped). */
export function recordsOf(text: string, needs: readonly string[]): Record<string, string>[] | undefined {
  const rows = csvRowsOf(text)
  const at = rows.findIndex(one => needs.every(name => one.map(cell => cell.trim()).includes(name)))
  if (at < 0) return undefined
  const header = (rows[at] ?? []).map(cell => cell.trim())

  return rows.slice(at + 1).map(one => Object.fromEntries(header.map((name, i) => [name, (one[i] ?? '').trim()])))
}

/** Profile.csv: the name, headline, industry and place; nothing else of the file (no address, birth date, …). */
export function profileOf(text: string): Kept['profile'] | undefined {
  const one = recordsOf(text, ['First Name', 'Last Name', 'Headline'])?.[0]
  if (one === undefined) return undefined

  return { name: `${one['First Name'] ?? ''} ${one['Last Name'] ?? ''}`.trim(), headline: one.Headline ?? '', industry: one.Industry ?? '', location: one['Geo Location'] ?? '' }
}

/** Connections.csv: how many rows, and nothing else. */
export function connectionsOf(text: string): number | undefined {
  return recordsOf(text, ['First Name', 'Last Name', 'Connected On'])?.filter(one => Object.values(one).some(cell => cell !== '')).length
}

/** "2026-12-20 09:14:03" (A4: UTC) as a time; undefined where it is not that. */
export function shareTimeOf(text: string): number | undefined {
  const m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)(?::(\d\d))?/.exec(text.trim())
  if (m === null) return undefined
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0))

  return Number.isFinite(at) ? at : undefined
}

/** A post's link only where it is LinkedIn's own https address (the tab opens it in the browser; anything else is dropped). */
export const linkOf = (url: string): string => (/^https:\/\/(www\.)?linkedin\.com\//i.test(url.trim()) ? url.trim() : '')

/** Shares.csv: the person's own posts, newest first, at most MAX_POSTS, the text cut at POST_TEXT characters. */
export function postsOf(text: string): Post[] | undefined {
  const records = recordsOf(text, ['Date', 'ShareLink', 'ShareCommentary'])
  if (records === undefined) return undefined
  const posts = records.flatMap(one => {
    const at = shareTimeOf(one.Date ?? '')
    if (at === undefined) return []
    const whole = (one.ShareCommentary ?? '').replace(/\r\n?/g, '\n').trim()
    const text = whole.length > POST_TEXT ? `${whole.slice(0, POST_TEXT - 1)}…` : whole

    return [{ at, link: linkOf(one.ShareLink ?? ''), text, hasMedia: (one.MediaUrl ?? '') !== '', visibility: one.Visibility ?? '' }]
  })

  return posts.sort((a, b) => b.at - a.at).slice(0, MAX_POSTS)
}

/** The date LinkedIn made the export, from its name ("…_12-26-2026.zip", A1); undefined where the name has none. */
export function exportDateOf(name: string): number | undefined {
  const m = /(\d{1,2})-(\d{1,2})-(\d{4})(?:\.zip)?$/i.exec(name)
  if (m === null) return undefined
  const at = new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2])).getTime()

  return Number.isFinite(at) && new Date(at).getDate() === Number(m[2]) ? at : undefined
}

/** Whether a name in the drop folder is an export: a .zip, or a folder (dot names and our own files left out). */
export const isExportName = (name: string, isDir: boolean): boolean => !name.startsWith('.') && (isDir || /\.zip$/i.test(name))

/** The export file a member of the ZIP is, by its last path part, or undefined (only the three are ever taken). */
export function exportFileOf(member: string): ExportFile | undefined {
  const last = member.split(/[\\/]/).at(-1) ?? ''

  return EXPORT_FILES.find(one => one.toLowerCase() === last.toLowerCase())
}

/** What is kept of an export's three files (any may be missing): what the tab shows, and why a file could not be read. */
export function keptOf(source: Kept['source'], importedAt: number, texts: Partial<Record<ExportFile, string>>): Kept {
  const problems: string[] = []
  const read = EXPORT_FILES.filter(one => texts[one] !== undefined)
  const profile = texts['Profile.csv'] === undefined ? undefined : profileOf(texts['Profile.csv'])
  if (texts['Profile.csv'] !== undefined && profile === undefined) problems.push('Profile.csv: no "First Name, Last Name, Headline" header')
  const connections = texts['Connections.csv'] === undefined ? undefined : connectionsOf(texts['Connections.csv'])
  if (texts['Connections.csv'] !== undefined && connections === undefined) problems.push('Connections.csv: no "First Name, Last Name, Connected On" header')
  const posts = texts['Shares.csv'] === undefined ? undefined : postsOf(texts['Shares.csv'])
  if (texts['Shares.csv'] !== undefined && posts === undefined) problems.push('Shares.csv: no "Date, ShareLink, ShareCommentary" header')

  return { version: 1, source, importedAt, ...(profile === undefined ? {} : { profile }), ...(connections === undefined ? {} : { connections }), posts: posts ?? [], read, problems }
}

/** linkedin.json read back: only the shape keptOf writes; anything else is nothing kept. */
export function keptFromText(text: string | undefined): Kept | undefined {
  if (text === undefined) return undefined
  try {
    const raw = JSON.parse(text) as Partial<Kept>
    if (raw.version !== 1 || typeof raw.source?.name !== 'string' || typeof raw.source.madeAt !== 'number' || !Array.isArray(raw.posts)) return undefined
    const posts = raw.posts.filter((one): one is Post => typeof one?.at === 'number' && typeof one.text === 'string' && typeof one.link === 'string').map(one => ({ ...one, link: linkOf(one.link) }))

    return { version: 1, source: raw.source, importedAt: typeof raw.importedAt === 'number' ? raw.importedAt : 0, ...(raw.profile === undefined ? {} : { profile: raw.profile }), ...(typeof raw.connections === 'number' ? { connections: raw.connections } : {}), posts: posts.slice(0, MAX_POSTS), read: Array.isArray(raw.read) ? raw.read : [], problems: Array.isArray(raw.problems) ? raw.problems : [] }
  } catch {
    return undefined
  }
}

/** Mock-up A: a post's text as two lines of at most `width` characters, broken at a space where one is near; "…" where cut. */
export function twoLinesOf(text: string, width: number): [string, string] {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= width) return [flat, '']
  const space = flat.lastIndexOf(' ', width)
  const cut = space > width / 2 ? space : width
  const first = flat.slice(0, cut).trimEnd()
  const rest = flat.slice(cut).trim()

  return [first, rest.length <= width ? rest : `${rest.slice(0, width - 1).trimEnd()}…`]
}

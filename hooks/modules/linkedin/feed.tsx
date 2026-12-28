// LINKEDIN from Gmail (0.1.55): feed.json, which the manager writes from LinkedIn's e-mails in the person's Gmail
// (read only, with its own Gmail connector; the mod cannot call a connector), and the tab reads. Pure parts: the
// file's format, its strict reading (a broken or odd file is said, never drawn as if it were fine), the Gmail line's
// words by the age of what was read, the weekly bars, and the person's seen marks.
//
// <manager>/modules/linkedin/feed.json, format 1 (every time an ISO 8601 text with its zone, e.g. 2026-12-28T09:15:00+08:00):
// {
//   "version": 1,
//   "gmail": {                                   required
//     "state": "connected" | "not-connected" | "unknown",   required
//     "account": "someone@example.com",          the connector's account, where known
//     "checkedAt": "<time>",                     required: when the manager read (or tried to)
//     "mails": 23,                               LinkedIn mails seen in that read
//     "error": "<the connector's error, ≤ 200>"  where the read failed
//   },
//   "posts": [ {                                 activity on the person's own posts, newest first
//     "id": "<stable: the mail's message id>",   required, unique
//     "kind": "comment" | "reaction" | "mention" | "repost" | "other",   required
//     "at": "<time>",                            required: the mail's time
//     "title": "<the post's title or first words, ≤ 120>",   required
//     "who": "<the person who commented or reacted, ≤ 80>",
//     "count": 3,                                how many (reactions, comments), where the mail says
//     "text": "<at most 120 characters: the comment's start>",
//     "link": "https://www.linkedin.com/…"       the mail's link to the post; only https on linkedin.com or lnkd.in is kept
//   } ],
//   "weeks": [ { "from": "2026-12-15", "to": "2026-12-21", "impressions": 28 } ],   the weekly recap mails, oldest first
//   "counts": { "profileViews": { "count": 5, "at": "<time>" }, "invitations": { "count": 6, "at": "<time>" } }
// }
// Unknown keys are said (a newer writer, or a mistake), never used. An item that does not fit is left out and said.

export const FEED_VERSION = 1
/** Older than this, what was read is not taken as the state now (the Gmail line says how old, never "connected"). */
export const STALE_MS = 24 * 3600_000
export const TEXT_MAX = 120
export const TITLE_MAX = 120
export const WHO_MAX = 80
export const ERROR_MAX = 200
/** At most this many post items and weeks are kept from the file. */
export const POSTS_MAX = 100
export const WEEKS_MAX = 26

export const GMAIL_STATES = ['connected', 'not-connected', 'unknown'] as const
export type GmailState = (typeof GMAIL_STATES)[number]
export const POST_KINDS = ['comment', 'reaction', 'mention', 'repost', 'other'] as const
export type PostKind = (typeof POST_KINDS)[number]

export type Gmail = { state: GmailState; account?: string; checkedAt: number; mails?: number; error?: string }
export type PostItem = { id: string; kind: PostKind; at: number; title: string; who?: string; count?: number; text?: string; link?: string }
export type Week = { from: string; to: string; impressions: number }
export type Count = { count: number; at?: number }
export type Feed = { gmail: Gmail; posts: PostItem[]; weeks: Week[]; counts: { profileViews?: Count; invitations?: Count } }
/** A read of feed.json: what could be taken, and what was left out or odd (said in the tab). */
export type FeedRead = { feed: Feed; notes: string[] } | { problem: string }

const TOP_KEYS = ['version', 'gmail', 'posts', 'weeks', 'counts']
const GMAIL_KEYS = ['state', 'account', 'checkedAt', 'mails', 'error']
const POST_KEYS = ['id', 'kind', 'at', 'title', 'who', 'count', 'text', 'link']
const WEEK_KEYS = ['from', 'to', 'impressions']
const COUNT_KEYS = ['profileViews', 'invitations']

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
/** A time as feed.json writes it: ISO 8601 with a date; undefined where it is not one. */
export function timeOf(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/.test(value.trim())) return undefined
  const at = Date.parse(value.trim())

  return Number.isFinite(at) ? at : undefined
}
const dateOf = (value: unknown): string | undefined => (typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && timeOf(value) !== undefined ? value : undefined)
const countOf = (value: unknown): number | undefined => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1e9 ? value : undefined)
/** A text cut at `max` characters (… where cut), white space folded; undefined where empty or not text. */
export function cutOf(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const flat = value.replace(/\s+/g, ' ').trim()
  if (flat === '') return undefined

  return [...flat].length <= max ? flat : `${[...flat].slice(0, max - 1).join('')}…`
}
/** A link the tab may show: https on linkedin.com (or a subdomain) or lnkd.in; anything else is dropped. */
export function feedLinkOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const url = value.trim()

  return /^https:\/\/([a-z0-9-]+\.)*linkedin\.com(\/|$)/i.test(url) || /^https:\/\/lnkd\.in\//i.test(url) ? url : undefined
}
const strangeKeysOf = (raw: Record<string, unknown>, known: readonly string[], where: string): string[] => {
  const strange = Object.keys(raw).filter(key => !known.includes(key))

  return strange.length === 0 ? [] : [`${where}: unknown ${strange.length === 1 ? 'key' : 'keys'} ${strange.map(key => `"${key}"`).join(', ')} not used`]
}

/** feed.json read strictly: the file whole or a problem; items that do not fit left out, each said. */
export function feedOf(text: string): FeedRead {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { problem: 'not valid JSON' }
  }
  if (!isObject(raw)) return { problem: 'not a JSON object' }
  if (raw.version !== FEED_VERSION) return { problem: `"version" is ${JSON.stringify(raw.version) ?? 'missing'}, not ${FEED_VERSION}` }
  if (!isObject(raw.gmail)) return { problem: 'no "gmail" object' }
  const notes = strangeKeysOf(raw, TOP_KEYS, 'the file')
  const g = raw.gmail
  const state = GMAIL_STATES.find(one => one === g.state)
  if (state === undefined) return { problem: `"gmail.state" is ${JSON.stringify(g.state) ?? 'missing'}, not one of ${GMAIL_STATES.join(', ')}` }
  const checkedAt = timeOf(g.checkedAt)
  if (checkedAt === undefined) return { problem: '"gmail.checkedAt" is not a time' }
  notes.push(...strangeKeysOf(g, GMAIL_KEYS, 'gmail'))
  const account = typeof g.account === 'string' && /^[^\s@]+@[^\s@]+$/.test(g.account.trim()) ? g.account.trim() : undefined
  if (g.account !== undefined && account === undefined) notes.push('gmail.account is not an address: not shown')
  const mails = countOf(g.mails)
  const error = cutOf(g.error, ERROR_MAX)
  const gmail: Gmail = { state, checkedAt, ...(account === undefined ? {} : { account }), ...(mails === undefined ? {} : { mails }), ...(error === undefined ? {} : { error }) }

  const posts: PostItem[] = []
  const seenIds = new Set<string>()
  const rawPosts = raw.posts === undefined ? [] : raw.posts
  if (!Array.isArray(rawPosts)) notes.push('"posts" is not a list: none shown')
  let leftPosts = 0
  for (const one of Array.isArray(rawPosts) ? rawPosts : []) {
    if (!isObject(one)) {
      leftPosts++
      continue
    }
    const id = cutOf(one.id, 200)
    const kind = POST_KINDS.find(each => each === one.kind)
    const at = timeOf(one.at)
    const title = cutOf(one.title, TITLE_MAX)
    if (id === undefined || kind === undefined || at === undefined || title === undefined || seenIds.has(id)) {
      leftPosts++
      continue
    }
    seenIds.add(id)
    const [who, count, itemText, link] = [cutOf(one.who, WHO_MAX), countOf(one.count), cutOf(one.text, TEXT_MAX), feedLinkOf(one.link)]
    if (one.link !== undefined && link === undefined) notes.push(`post ${id}: its link is not LinkedIn's https address: not shown`)
    if (strangeKeysOf(one, POST_KEYS, '').length > 0) notes.push(`post ${id}${strangeKeysOf(one, POST_KEYS, '')[0] ?? ''}`)
    posts.push({ id, kind, at, title, ...(who === undefined ? {} : { who }), ...(count === undefined ? {} : { count }), ...(itemText === undefined ? {} : { text: itemText }), ...(link === undefined ? {} : { link }) })
  }
  if (leftPosts > 0) notes.push(`${leftPosts} post ${leftPosts === 1 ? 'item' : 'items'} left out (needs id, kind, at, title; ids unique)`)

  const weeks: Week[] = []
  const rawWeeks = raw.weeks === undefined ? [] : raw.weeks
  if (!Array.isArray(rawWeeks)) notes.push('"weeks" is not a list: none shown')
  let leftWeeks = 0
  for (const one of Array.isArray(rawWeeks) ? rawWeeks : []) {
    const from = isObject(one) ? dateOf(one.from) : undefined
    const to = isObject(one) ? dateOf(one.to) : undefined
    const impressions = isObject(one) ? countOf(one.impressions) : undefined
    if (from === undefined || to === undefined || impressions === undefined || to < from) {
      leftWeeks++
      continue
    }
    if (isObject(one)) notes.push(...strangeKeysOf(one, WEEK_KEYS, `week ${from}`))
    weeks.push({ from, to, impressions })
  }
  if (leftWeeks > 0) notes.push(`${leftWeeks} ${leftWeeks === 1 ? 'week' : 'weeks'} left out (needs from, to as YYYY-MM-DD and impressions)`)

  const counts: Feed['counts'] = {}
  if (raw.counts !== undefined && !isObject(raw.counts)) notes.push('"counts" is not an object: none shown')
  if (isObject(raw.counts)) {
    notes.push(...strangeKeysOf(raw.counts, COUNT_KEYS, 'counts'))
    for (const key of COUNT_KEYS as readonly ('profileViews' | 'invitations')[]) {
      const one = raw.counts[key]
      if (one === undefined) continue
      const count = isObject(one) ? countOf(one.count) : undefined
      if (count === undefined) {
        notes.push(`counts.${key} left out (needs a whole "count")`)
        continue
      }
      const at = isObject(one) ? timeOf(one.at) : undefined
      counts[key] = { count, ...(at === undefined ? {} : { at }) }
    }
  }

  return {
    feed: { gmail, posts: posts.sort((a, b) => b.at - a.at).slice(0, POSTS_MAX), weeks: weeks.sort((a, b) => a.from.localeCompare(b.from)).slice(-WEEKS_MAX), counts },
    notes,
  }
}

/** How long ago, in a few characters: "just now", "12 min", "3 h", "2 d". */
export function ageOf(ms: number): string {
  if (ms < 60_000) return 'just now'
  if (ms < 3600_000) return `${Math.floor(ms / 60_000)} min ago`
  if (ms < 24 * 3600_000) return `${Math.floor(ms / 3600_000)} h ago`

  return `${Math.floor(ms / (24 * 3600_000))} d ago`
}

/**
 * The Gmail line's words and tone. The mod cannot see the connector: it says what the manager wrote and how old that is.
 * Older than STALE_MS it is never "connected": it says when it was last checked, in amber.
 */
export type GmailLine = { word: string; tone: 'ok' | 'bad' | 'old' | 'none'; parts: string[]; hint?: string }
export function gmailLineOf(gmail: Gmail | undefined, now: number): GmailLine {
  const reconnect = 'type /mcp, or reconnect Gmail in Claude\'s connector settings, then REFRESH'
  if (gmail === undefined) return { word: 'unknown', tone: 'none', parts: ['nothing read yet'], hint: 'REFRESH asks the manager to read LinkedIn\'s e-mails with its Gmail connector.' }
  const age = now - gmail.checkedAt
  const parts = [...(gmail.account === undefined ? [] : [gmail.account]), `checked ${ageOf(Math.max(0, age))}`, ...(gmail.mails === undefined ? [] : [`${gmail.mails} LinkedIn ${gmail.mails === 1 ? 'mail' : 'mails'}`])]
  if (age > STALE_MS) return { word: 'unknown', tone: 'old', parts, hint: `Last known ${gmail.state.replace('-', ' ')}; this is older than a day. REFRESH to check again.` }
  if (gmail.state === 'connected') return { word: 'connected', tone: 'ok', parts }
  if (gmail.state === 'not-connected') return { word: 'not connected', tone: 'bad', parts, hint: `The manager could not reach Gmail: ${reconnect}.` }

  return { word: 'unknown', tone: 'none', parts, hint: `The manager did not know whether Gmail is connected: ${reconnect}.` }
}

/** The weekly impressions as a row of bars (▁ to █, scaled to the largest week), oldest first; '' with none. */
export function barsOf(weeks: readonly Week[]): string {
  const top = Math.max(0, ...weeks.map(one => one.impressions))
  const steps = '▁▂▃▄▅▆▇█'

  return weeks.map(one => (top === 0 ? steps[0] : steps[Math.min(7, Math.round((one.impressions / top) * 7))])).join('')
}

/** The person's seen marks (modules/linkedin/seen.json): item id → when marked; read tolerantly. */
export type Seen = Record<string, number>
export function seenOf(text: string | undefined): Seen {
  if (text === undefined) return {}
  try {
    const raw: unknown = JSON.parse(text)
    if (!isObject(raw) || !isObject(raw.seen)) return {}

    return Object.fromEntries(Object.entries(raw.seen).filter((one): one is [string, number] => typeof one[1] === 'number'))
  } catch {
    return {}
  }
}
/** Seen marks for items no longer in the feed are dropped (the file stays small). */
export const seenKeptOf = (seen: Seen, feed: Feed | undefined): Seen => (feed === undefined ? seen : Object.fromEntries(Object.entries(seen).filter(([id]) => feed.posts.some(one => one.id === id))))

/** My posts, the not-seen ones first, each group newest first. */
export const postsInOrderOf = (posts: readonly PostItem[], seen: Seen): PostItem[] => [...posts.filter(one => seen[one.id] === undefined), ...posts.filter(one => seen[one.id] !== undefined)]

/** The words for an item's kind. */
export const kindWordOf = (item: PostItem): string =>
  item.kind === 'comment' ? (item.count !== undefined && item.count > 1 ? `${item.count} comments` : 'commented') : item.kind === 'reaction' ? (item.count !== undefined ? `${item.count} ${item.count === 1 ? 'reaction' : 'reactions'}` : 'reacted') : item.kind === 'mention' ? 'mentioned you' : item.kind === 'repost' ? 'reposted' : 'activity'

/** The line the tab's REFRESH puts into the manager's prompt. */
export const refreshLineOf = (ref: number, path: string): string =>
  `[dispatch] linkedin refresh #${ref}: read LinkedIn's e-mails in Gmail (read only, from:linkedin.com) and write ${path} as your rules for the LINKEDIN tab say.`

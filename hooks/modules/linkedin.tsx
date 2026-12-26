import type { EngineInterface, RenderChildren, RenderElement, RenderInput } from 'claude-code'
import type { PixelIcon } from '../core/draw'
import type { ModuleContract } from '../shell/registry'
import type { Kept, Post } from './linkedin/logic'
import { AMBER, CALM, GREEN, MUTED, TRACK, INK, here } from '../core/constants'
import { isCompanyMachine, isOldCompanyMachine } from '../core/proxy'
import { isSelfCompany } from '../core/roles'
import { shell } from '../shell/state'
import { twoLinesOf } from './linkedin/logic'
import { exportDirOf, forgetKept, importExport, readKept } from './linkedin/reader'

// ---- the LINKEDIN tab (0.1.52) -----------------------------------------------------
//
// The person's own posts and basic information, from the LinkedIn export they
// download themselves ("Download your data") and drop in
// <manager>/modules/linkedin/export/. IMPORT reads Profile.csv,
// Connections.csv and Shares.csv only and keeps what the tab shows in
// linkedin.json (./linkedin/reader.tsx); FORGET deletes that file. Read only:
// nothing here goes to linkedin.com; a post's link is a plain link the
// person's terminal opens. No tab, no reading on the company PC.
//
// The layout is mock-up A (the person's choice, 2026-12-26): the profile, three
// tiles (connections, posts, last post), then the posts in two lines each.

export const LINKEDIN_ID = 'linkedin'

/** A generic contact card (not LinkedIn's mark): a head and shoulders beside two lines, 10 × 10 pixels like the others. */
export const LINKEDIN_ICON: PixelIcon = {
  rows: ['..........', 'cccccccccc', 'c........c', 'c.hh.llll.', 'c.hh.....c', 'c.bb.lll.c', 'cbbbb....c', 'c........c', 'cccccccccc', '..........'],
  palette: { c: '#9aa3b5', h: '#5b8fd6', b: '#5b8fd6', l: '#8b93a5' },
}

const DIM = '#5d6270'
const LI = '#5b8fd6'

/** What the tab holds between draws: the kept file as last read, the last thing said, whether FORGET is being asked. */
const state = {
  kept: undefined as Kept | undefined,
  isRead: false,
  said: '',
  isForgetting: false,
  isBusy: false,
}

const isCompany = (): boolean => shell.settings.manager?.companyMachine === true || (isSelfCompany() ?? isOldCompanyMachine())
const isHere = (): boolean => here.isManager && here.folder !== undefined && !isCompanyMachine()

/** Reads linkedin.json (only that; the export is read on IMPORT alone). */
export async function refreshLinkedin($: EngineInterface): Promise<void> {
  if (!isHere() || here.folder === undefined) return
  state.kept = await readKept($, here.folder)
  state.isRead = true
  $.ui.invalidate('ui.render')
}

/** IMPORT / REFRESH: the newest export in the drop folder, read again. */
export async function importLinkedin($: EngineInterface): Promise<void> {
  if (!isHere() || here.folder === undefined || state.isBusy) return
  state.isBusy = true
  state.isForgetting = false
  $.ui.invalidate('ui.render')
  try {
    const now = await $.clock.now().catch(() => Date.now())
    const result = await importExport($, here.folder, typeof now === 'number' ? now : Date.now(), isCompanyMachine())
    if (result.kept !== undefined) state.kept = result.kept
    state.said = result.said
    $.ui.toast(`linkedin: ${result.said}`)
  } catch (error) {
    state.said = `IMPORT failed: ${error instanceof Error ? error.message : String(error)}`
  } finally {
    state.isBusy = false
    $.ui.invalidate('ui.render')
  }
}

/** FORGET (asked once): deletes linkedin.json; the export stays the person's. */
export async function forgetLinkedin($: EngineInterface): Promise<void> {
  if (here.folder === undefined) return
  state.isForgetting = false
  state.said = await forgetKept($, here.folder).catch(error => `FORGET failed: ${error instanceof Error ? error.message : String(error)}`)
  state.kept = undefined
  $.ui.toast(`linkedin: ${state.said}`)
  $.ui.invalidate('ui.render')
}

const dayOf = (at: number): string => {
  const d = new Date(at)

  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${d.getFullYear()}`
}
const shortDayOf = (at: number): string => dayOf(at).slice(0, 5)
const stampOf = (at: number): string => `${shortDayOf(at)} ${new Date(at).toTimeString().slice(0, 5)}`

/** Mock-up A (chosen 2026-12-26): each post in two lines, newest first: the date and the text's start, open ↗ at the right; under it the text going on, ▣ where it had media. */
function drawPosts($: EngineInterface, e: RenderInput<'Pane'>, posts: Post[], room: number): RenderChildren[] {
  const { Box, Text, Link } = $.ui.resolve(e)
  const width = Math.max(20, room - 16)

  return posts.slice(0, 50).map((post, i) => {
    const [first, second] = twoLinesOf(post.text, width)

    return (
      <Box key={`linkedin-post-${i}`} flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between">
          <Text>
            <Text color={DIM}>{`${shortDayOf(post.at)}  `}</Text>
            <Text color={INK}>{first === '' ? '(no text)' : first}</Text>
          </Text>
          {post.link === '' ? <Text color={DIM}>{' '}</Text> : <Link href={post.link}><Text color={LI}>{'open ↗'}</Text></Link>}
        </Box>
        {second === '' && !post.hasMedia ? null : (
          <Text>
            <Text color={MUTED}>{`       ${second}`}</Text>
            {post.hasMedia ? <Text color={DIM}>{`${second === '' ? '' : '  '}▣`}</Text> : null}
          </Text>
        )}
      </Box>
    )
  })
}

/** Mock-up A's three tiles: connections, posts, the last post's day; a tile the export lacks says "–". */
function drawTiles($: EngineInterface, e: RenderInput<'Pane'>, kept: Kept): RenderElement {
  const { Box, Text } = $.ui.resolve(e)
  const tile = (k: string, value: string, label: string, tint: string): RenderElement => (
    <Text key={k}>
      <Text color="#1b1f27" backgroundColor={tint} weight="bold">{` ${value} `}</Text>
      <Text color={MUTED}>{` ${label}`}</Text>
    </Text>
  )

  return (
    <Box key="tiles" flexDirection="row" columnGap={4}>
      {tile('tile-connections', kept.connections === undefined ? '–' : String(kept.connections), 'connections', LI)}
      {tile('tile-posts', String(kept.posts.length), kept.posts.length === 1 ? 'post' : 'posts', GREEN)}
      {tile('tile-last', kept.posts[0] === undefined ? '–' : shortDayOf(kept.posts[0].at), 'last post', AMBER)}
    </Box>
  )
}

export function drawLinkedin($: EngineInterface, e: RenderInput<'Pane'>, room: number): RenderElement {
  const { Box, Text, Button } = $.ui.resolve(e)
  if (!isHere()) return <Text color={MUTED}>{'LINKEDIN runs only in the manager session, and not on the company PC.'}</Text>
  const redraw = (): void => $.ui.invalidate('ui.render')
  const key = (k: string, label: string, name: string, onPress: () => void, tint = TRACK): RenderElement => (
    <Button key={k} plain label={name} onPress={onPress}>
      <Text color={INK} backgroundColor={tint} weight="bold">{` ${label} `}</Text>
    </Button>
  )
  const rule = (k: string): RenderElement => <Text key={k} color="#4A4840">{'─'.repeat(Math.max(10, room))}</Text>
  const kept = state.kept
  const drop = exportDirOf(here.folder ?? '')
  const rows: RenderChildren[] = [
    <Box key="head" flexDirection="row" justifyContent="space-between">
      <Text color={MUTED}>
        <Text color="#E6E1D6" weight="bold">{'LINKEDIN'}</Text>
        {'  read only'}
      </Text>
      <Box flexDirection="row" columnGap={1}>
        {key('linkedin-import', state.isBusy ? 'READING…' : kept === undefined ? 'IMPORT' : 'REFRESH', 'Read your newest LinkedIn export', () => void importLinkedin($), AMBER)}
        {kept === undefined ? null : key('linkedin-forget', 'FORGET', 'Forget what was imported', () => { state.isForgetting = true; redraw() })}
      </Box>
    </Box>,
  ]
  if (state.isForgetting) {
    rows.push(
      <Box key="forget-ask" flexDirection="row" columnGap={1}>
        <Text color={AMBER} weight="bold">{'Forget what was imported? Your export file stays.'}</Text>
        {key('linkedin-forget-yes', 'FORGET', 'Forget it', () => void forgetLinkedin($), '#E5534B')}
        {key('linkedin-forget-no', 'KEEP', 'Keep it', () => { state.isForgetting = false; redraw() })}
      </Box>,
    )
  }
  if (kept === undefined) {
    rows.push(
      rule('rule-empty'),
      <Text key="how-1" color={MUTED} wrap="wrap">{'Nothing imported yet. On LinkedIn (a computer): Me → Settings & Privacy → Data Privacy → Download your data; choose the larger download, then Request archive. LinkedIn e-mails a link (up to a day; it works for 72 hours). Your posts (Shares) come only with it.'}</Text>,
      <Text key="how-2" color={MUTED} wrap="wrap">{`Put the ZIP (or its folder) in ${drop}, then IMPORT.`}</Text>,
    )
  } else {
    rows.push(
      <Text key="source" color={DIM}>{`from your export of ${dayOf(kept.source.madeAt)} · imported ${stampOf(kept.importedAt)}`}</Text>,
      rule('rule-head'),
      ...(kept.profile === undefined
        ? []
        : [
            <Text key="profile-name">
              <Text color="#E6E1D6" weight="bold">{kept.profile.name}</Text>
              {kept.profile.headline === '' ? null : <Text color={MUTED}>{`  ·  ${kept.profile.headline}`}</Text>}
            </Text>,
            ...(kept.profile.industry === '' && kept.profile.location === '' ? [] : [<Text key="profile" color={DIM}>{[kept.profile.industry, kept.profile.location].filter(one => one !== '').join(' · ')}</Text>]),
            <Text key="profile-gap">{' '}</Text>,
          ]),
      drawTiles($, e, kept),
      ...kept.problems.map((one, i) => <Text key={`problem-${i}`} color={AMBER} wrap="wrap">{one}</Text>),
      rule('rule-posts'),
      <Text key="posts-head" color={MUTED} weight="bold">{'YOUR POSTS'}<Text color={DIM} weight={undefined}>{'  newest first'}</Text></Text>,
      ...(kept.posts.length === 0 ? [<Text key="no-posts" color={MUTED}>{'No posts in this export (Shares.csv comes with the larger archive).'}</Text>] : drawPosts($, e, kept.posts, room)),
    )
  }
  if (state.said !== '') rows.push(<Text key="said" color={state.said.startsWith('Imported') || state.said.startsWith('Forgotten') ? GREEN : CALM} wrap="wrap">{state.said}</Text>)
  rows.push(rule('rule-foot'), <Text key="note" color={DIM} wrap="wrap">{'Reads Profile, Connections and Shares only; messages and the rest of the export stay unread. Read only, this machine only: nothing goes to LinkedIn.'}</Text>)

  return (
    <Box key="linkedin-tab" flexDirection="column">
      {rows}
    </Box>
  )
}

export function linkedinModule(): ModuleContract {
  return {
    id: LINKEDIN_ID,
    icon: 'L',
    title: 'linkedin',
    label: 'LinkedIn',
    pixels: LINKEDIN_ICON,
    order: 6,
    // No LINKEDIN on the company PC: no tab, no reading there (as SCHEDULE).
    hasTab: !isCompany(),
    isDefaultOn: true,
    requires: ['manager'],
    hooks: ['refresh', 'draw'],
    words: ['linkedin tab', 'linkedin.json'],
  }
}

// Navigation model for the app shell: which level a URL is on, and the menu for
// each level. Levels follow docs/redesign/GUIDELINES.md §2:
//
//   account  — "/" and anything not inside a shop or feed (the shop list)
//   shop     — /project/[projectId]
//   feed     — /feed/[feedId]/...
//
// Only pages that exist are listed. Postponed areas (CSS, agency sub-pages,
// shop tools and account pages) are added when they are built.

import type { IconName } from './icons'
import { describeUnpublished, type Unpublished, type UnpublishedArea } from '@/lib/unpublishedChanges'

export type Level =
  | { kind: 'account' }
  | { kind: 'shop'; projectId: string }
  | { kind: 'feed'; feedId: string }

export function levelFromPath(pathname: string): Level {
  const feed = pathname.match(/^\/feed\/([^/]+)/)
  if (feed) return { kind: 'feed', feedId: feed[1] }
  const project = pathname.match(/^\/project\/([^/]+)/)
  if (project) return { kind: 'shop', projectId: project[1] }
  return { kind: 'account' }
}

export type NavLink = {
  kind: 'link'
  label: string
  href: string
  icon: IconName
  // Match the URL exactly instead of as a prefix. Needed when the href is a
  // prefix of a sibling (feed Overview, Performance).
  exact?: boolean
  /** What needs a decision on this page, shown beside the menu item. */
  flags?: NavFlag[]
}

// A mark beside a menu item: what is wrong, missing or waiting on that page,
// so the menu says where to go. The app has no notification bell (removed
// 30 Nov. 2026): the menu is the one place to look.
//   error  red: broken or missing (errors in the feed, a failing sync, a
//          required field without a mapping, critical problems in Monitoring)
//   todo   blue: waits for you (saved changes not in the feed yet, requests
//          and changes to approve)
// With a count the number is shown, otherwise the icon.
export type NavFlag = {
  tone: 'error' | 'todo'
  count?: number
  icon?: IconName
  /** Says what it is: the tooltip and the screen-reader text. */
  title: string
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// Several flags as one, for a collapsed group: counts of a tone add up, icon
// flags of a tone show once.
export function mergeFlags(flags: NavFlag[]): NavFlag[] {
  const out: NavFlag[] = []
  for (const tone of ['error', 'todo'] as const) {
    const mine = flags.filter((f) => f.tone === tone)
    if (!mine.length) continue
    const counted = mine.filter((f) => f.count != null)
    if (counted.length) {
      out.push({ tone, count: counted.reduce((n, f) => n + (f.count ?? 0), 0), title: counted.map((f) => f.title).join(' ') })
    }
    const icons = mine.filter((f) => f.count == null)
    for (const icon of [...new Set(icons.map((f) => f.icon))]) {
      out.push({ tone, icon, title: icons.filter((f) => f.icon === icon).map((f) => f.title).join(' ') })
    }
  }
  return out
}

export type NavGroup = {
  kind: 'group'
  label: string
  icon: IconName
  items: NavLink[]
}

export type NavEntry = NavLink | NavGroup

export function isActive(pathname: string, link: NavLink): boolean {
  if (link.exact) return pathname === link.href
  return pathname === link.href || pathname.startsWith(link.href + '/')
}

export function groupIsActive(pathname: string, group: NavGroup): boolean {
  return group.items.some((i) => isActive(pathname, i))
}

// Feed pages by sub-path, in menu order. `label` is also the breadcrumb.
const FEED_PAGES = {
  overview: { path: '', label: 'Overview', icon: 'overview' },
  alerts: { path: 'alerts', label: 'Product alerts', icon: 'pulse' },
  products: { path: 'products', label: 'Products', icon: 'box' },
  mapping: { path: 'mapping', label: 'Mapping', icon: 'mapping' },
  filters: { path: 'filters', label: 'Include / exclude', icon: 'filter' },
  titles: { path: 'optimize', label: 'AI Titles', icon: 'titles' },
  labels: { path: 'google-ads/labels', label: 'Labels', icon: 'tag' },
  preview: { path: 'preview', label: 'Preview & export', icon: 'eye' },
  performance: { path: 'google-ads', label: 'Performance', icon: 'chart' },
  campaigns: { path: 'google-ads/campaigns', label: 'Campaigns', icon: 'megaphone' },
  settings: { path: 'settings', label: 'Settings', icon: 'settings' },
} as const satisfies Record<string, { path: string; label: string; icon: IconName }>

type FeedPageKey = keyof typeof FEED_PAGES

/** The feed's state as the menu needs it (from /api/shell). */
export type FeedNavState = {
  status: 'running' | 'errors' | 'not_generated' | 'stale'
  errors: number
  staleDays: number | null
  syncFailed?: boolean
  missingRequired: number
  unpublished: Unpublished
  /** Product alerts: Gone plus Running out within 7 days, as last worked out. */
  alerts?: number
}

// Which menu item a saved-but-not-generated change belongs to.
const UNPUBLISHED_PAGE: Record<UnpublishedArea, FeedPageKey> = {
  Mapping: 'mapping',
  'Include / exclude': 'filters',
  'AI Titles': 'titles',
  Labels: 'labels',
  Settings: 'settings',
}

type FeedFlags = Partial<Record<FeedPageKey, NavFlag[]>>

function feedFlags(state: FeedNavState | undefined): FeedFlags {
  if (!state) return {}
  const out: FeedFlags = {}
  const add = (key: FeedPageKey, flag: NavFlag) => (out[key] ??= []).push(flag)

  // Overview: errors in the feed, and whether channels get the latest saves.
  if (state.errors > 0) add('overview', { tone: 'error', count: state.errors, title: `${plural(state.errors, 'error', 'errors')} in the feed.` })
  if (state.status === 'not_generated') {
    add('overview', { tone: 'todo', icon: 'refresh', title: 'The feed has not been generated yet.' })
  } else if (state.unpublished.length) {
    add('overview', {
      tone: 'todo',
      icon: 'refresh',
      title: `Saved changes are not in the feed yet: ${describeUnpublished(state.unpublished)}. Generate the feed to include them.`,
    })
    // Each page with saved changes the feed doesn't have yet.
    for (const u of state.unpublished) {
      add(UNPUBLISHED_PAGE[u.area], {
        tone: 'todo',
        icon: 'refresh',
        title: `${plural(u.count, 'saved change is', 'saved changes are')} not in the feed yet. Generate the feed on Overview to include ${u.count === 1 ? 'it' : 'them'}.`,
      })
    }
  }

  // Product alerts: the items to look at first.
  if (state.alerts) {
    add('alerts', {
      tone: 'error',
      count: state.alerts,
      title: `${plural(state.alerts, 'item needs', 'items need')} a look now: gone from Google, or running out within 7 days.`,
    })
  }

  // Mapping: required fields nobody has mapped.
  if (state.missingRequired > 0) {
    add('mapping', { tone: 'error', count: state.missingRequired, title: `${plural(state.missingRequired, 'required field is', 'required fields are')} not mapped.` })
  }

  // Settings holds the product sync and its error.
  if (state.staleDays !== null) {
    add('settings', { tone: 'error', icon: 'alert', title: `Products not synced for ${state.staleDays} days. The sync is failing.` })
  } else if (state.syncFailed) {
    add('settings', { tone: 'error', icon: 'alert', title: 'The last automatic product sync failed.' })
  }
  return out
}

function feedLink(feedId: string, key: FeedPageKey, flags: FeedFlags = {}): NavLink {
  const p = FEED_PAGES[key]
  return {
    kind: 'link',
    label: p.label,
    href: p.path ? `/feed/${feedId}/${p.path}` : `/feed/${feedId}`,
    icon: p.icon,
    // Overview and Performance are prefixes of their siblings.
    exact: key === 'overview' || key === 'performance',
    flags: flags[key],
  }
}

// Without a state the menu has no flags (search and breadcrumbs use it that way).
export function feedNav(feedId: string, state?: FeedNavState): NavEntry[] {
  const flags = feedFlags(state)
  const link = (key: FeedPageKey) => feedLink(feedId, key, flags)
  return [
    link('overview'),
    link('alerts'),
    link('products'),
    {
      kind: 'group',
      label: 'Setup',
      icon: 'setup',
      items: [
        link('mapping'),
        link('filters'),
        link('titles'),
        link('labels'),
        link('preview'),
      ],
    },
    {
      kind: 'group',
      label: 'Ads',
      icon: 'chart',
      items: [
        link('performance'),
        link('campaigns'),
      ],
    },
    link('settings'),
  ]
}

// In the prototype's order. CSS is left out on purpose (GUIDELINES §1).
//
// The prototype's Account group (Company settings, Billing, Manage access,
// Notifications) is hidden from the menu until its pages are built: today they
// are placeholders (app/components/PlaceholderPage.tsx). The routes still
// exist; SHOP_PLACEHOLDER_PAGES gives them their breadcrumb. To bring the group
// back, add it to shopNav again (decided 30 Nov. 2026).
export const SHOP_PLACEHOLDER_PAGES: { path: string; label: string }[] = [
  { path: 'company', label: 'Company settings' },
  { path: 'billing', label: 'Billing' },
  { path: 'access', label: 'Manage access' },
  { path: 'notifications', label: 'Notifications' },
]
/** The shop's state as the menu needs it (from /api/shell). */
export type ShopNavState = {
  /** The shop's feeds with errors, a failing sync or stale products. */
  feedsWithProblems: number
  /** The shop's feeds with saved changes that aren't generated yet. */
  feedsUnpublished: number
  connectionError?: boolean
  /** Changes from Claude waiting for approval. */
  pendingChanges: number
}

function shopFlags(state: ShopNavState | undefined) {
  const out: { feeds: NavFlag[]; connections: NavFlag[]; api: NavFlag[] } = { feeds: [], connections: [], api: [] }
  if (!state) return out
  if (state.feedsWithProblems > 0) {
    out.feeds.push({ tone: 'error', count: state.feedsWithProblems, title: `${plural(state.feedsWithProblems, 'feed needs', 'feeds need')} attention.` })
  }
  if (state.feedsUnpublished > 0) {
    out.feeds.push({ tone: 'todo', icon: 'refresh', title: `${plural(state.feedsUnpublished, 'feed has', 'feeds have')} saved changes that are not in the feed yet.` })
  }
  if (state.connectionError) out.connections.push({ tone: 'error', icon: 'alert', title: 'The shop connection is failing.' })
  if (state.pendingChanges > 0) {
    out.api.push({ tone: 'todo', count: state.pendingChanges, title: `${plural(state.pendingChanges, 'change from Claude waits', 'changes from Claude wait')} for approval.` })
  }
  return out
}

// Without a state the menu has no flags (search and breadcrumbs use it that way).
export function shopNav(projectId: string, state?: ShopNavState): NavEntry[] {
  const p = (path: string) => `/project/${projectId}/${path}`
  const f = shopFlags(state)
  return [
    { kind: 'link', label: 'Feeds', href: `/project/${projectId}`, icon: 'feeds', exact: true, flags: f.feeds },
    { kind: 'link', label: 'Master fields', href: p('master-fields'), icon: 'mapping' },
    { kind: 'link', label: 'General performance', href: p('performance'), icon: 'chart' },
    {
      kind: 'group',
      label: 'Tools',
      icon: 'tools',
      items: [
        { kind: 'link', label: 'Connections', href: p('connections'), icon: 'link', flags: f.connections },
        { kind: 'link', label: 'Activity log', href: p('activity'), icon: 'text' },
        { kind: 'link', label: 'API / MCP', href: p('api'), icon: 'key', flags: f.api },
      ],
    },
  ]
}

export type AccountNavOptions = {
  /** Critical problems across customers, shown beside Monitoring. */
  monitoring?: number
  /** Member of an agency (MCC): Connected companies, Partner levels. */
  isMcc?: boolean
  /** Member of a customer (User) account: Agency access. */
  hasUserAccount?: boolean
  /** Agency access requests waiting for approval, shown beside Agency access. */
  pendingAccess?: number
  /** Gamoba staff: Admin. */
  isPlatformAdmin?: boolean
  /** The account the user is working in is a customer: its own words ("Dashboard", "Users"). */
  customer?: boolean
}

// Without options every entry is listed (used to look up page labels).
export function accountNav(opts?: AccountNavOptions): NavEntry[] {
  const all = !opts
  const o = opts ?? {}
  const entries: (NavLink | false)[] = [
    { kind: 'link', label: o.customer ? 'Dashboard' : 'Agency dashboard', href: '/', icon: 'overview', exact: true },
    {
      kind: 'link', label: 'Monitoring', href: '/agency/monitoring', icon: 'pulse',
      flags: o.monitoring ? [{ tone: 'error', count: o.monitoring, title: `${plural(o.monitoring, 'critical problem', 'critical problems')} in Monitoring.` }] : undefined,
    },
    { kind: 'link', label: o.customer ? 'Users' : 'Agency users', href: '/agency/users', icon: 'users' },
    { kind: 'link', label: 'Billing', href: '/billing', icon: 'card' },
    (all || !!o.hasUserAccount) && {
      kind: 'link', label: 'Agency access', href: '/agency/access', icon: 'key',
      flags: o.pendingAccess ? [{ tone: 'todo', count: o.pendingAccess, title: `${plural(o.pendingAccess, 'access request waits', 'access requests wait')} for approval.` }] : undefined,
    },
    (all || !!o.isMcc) && { kind: 'link', label: 'Connected companies', href: '/agency/companies', icon: 'building' },
    (all || !!o.isMcc) && { kind: 'link', label: 'Partner levels', href: '/agency/partner-levels', icon: 'award' },
    (all || !!o.isPlatformAdmin) && { kind: 'link', label: 'Admin', href: '/admin', icon: 'settings' },
  ]
  return entries.filter((e): e is NavLink => !!e)
}

// Breadcrumb label for the current feed page. Longest matching path wins, so
// /google-ads/labels is "Labels", not "Performance".
export function feedPageLabel(pathname: string, feedId: string): string {
  const rest = pathname.slice(`/feed/${feedId}`.length).replace(/^\//, '')
  let best: { len: number; label: string } = { len: -1, label: FEED_PAGES.overview.label }
  for (const p of Object.values(FEED_PAGES)) {
    if (!p.path) continue
    if ((rest === p.path || rest.startsWith(p.path + '/')) && p.path.length > best.len) {
      best = { len: p.path.length, label: p.label }
    }
  }
  return best.label
}

// The same page on another feed, for the feed switcher.
export function samePageOnFeed(pathname: string, fromFeedId: string, toFeedId: string): string {
  const rest = pathname.slice(`/feed/${fromFeedId}`.length)
  // Sub-pages with their own ids (an AI Titles bucket) don't exist on the other
  // feed; land on the section instead.
  const section = rest.match(/^\/optimize\//) ? '/optimize' : rest
  return `/feed/${toFeedId}${section}`
}

// Country code → flag emoji ("DE" → 🇩🇪). Empty string when unknown.
export function flagEmoji(country: string | null | undefined): string {
  if (!country || !/^[A-Za-z]{2}$/.test(country)) return ''
  return String.fromCodePoint(
    ...country.toUpperCase().split('').map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)
  )
}

export function initials(name: string): string {
  const words = name.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean)
  const letters = words.length >= 2 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)
  return letters.toUpperCase()
}

export const ROLE_LABEL: Record<'owner' | 'admin' | 'member', string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
}

'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ShellData } from '@/app/api/shell/route'
import type { Unpublished, UnpublishedArea } from '@/lib/unpublishedChanges'
import { levelFromPath, type Level } from './nav'

export type Shell = {
  data: ShellData | null
  level: Level
  account: ShellData['accounts'][number] | null
  project: ShellData['projects'][number] | null
  feed: ShellData['feeds'][number] | null
  projectFeeds: ShellData['feeds']
}

// Loads /api/shell and resolves the current level's account, shop and feed.
//
// Fetched once and kept: refetching it on every click cost ~0.5 s of server
// work per navigation. It is refreshed when
//   - it is older than SHELL_MAX_AGE_MS (on navigation or when the tab regains
//     focus), so statuses and the "Needs attention" list stay current;
//   - the page is for a shop or feed it doesn't know yet (just created);
//   - something calls refreshShell() after changing what it shows (renaming or
//     deleting a shop or feed, a feed's market, a decided Claude change).
// The previous data stays on screen while a request runs, so nothing flickers.
const SHELL_MAX_AGE_MS = 60_000
const SHELL_REFRESH_EVENT = 'feedflow:shell-refresh'

/** Ask the shell (sidebar, top bar) to reload its data now. */
export function refreshShell(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SHELL_REFRESH_EVENT))
}

// The last data loaded, for noteFeedChange (called from pages, outside the hook).
let latestData: ShellData | null = null

// "Saved, not in the feed yet" from the moment a save returns. The server's
// own figure (lib/unpublishedChanges) comes from the Activity log line the save
// writes just after it answers, so a reload right away can miss it. The mark
// remembers which generation it belongs to and lapses once the feed has been
// generated again. sessionStorage: it never leaves the tab.
const UNPUBLISHED_KEY = (feedId: string) => `ff:unpublished:${feedId}`
type LocalMarks = { base: string; areas: UnpublishedArea[] }

function readMarks(feedId: string): LocalMarks | null {
  try {
    const raw = sessionStorage.getItem(UNPUBLISHED_KEY(feedId))
    return raw ? (JSON.parse(raw) as LocalMarks) : null
  } catch {
    return null
  }
}

/** A save changed what the feed will contain: flag the menu now, then reload the shell. */
export function noteFeedChange(feedId: string, area: UnpublishedArea): void {
  const base = latestData?.feeds.find((f) => f.id === feedId)?.generatedAt ?? null
  if (base) {
    const prev = readMarks(feedId)
    const areas = prev?.base === base ? prev.areas : []
    try {
      sessionStorage.setItem(UNPUBLISHED_KEY(feedId), JSON.stringify({ base, areas: [...new Set([...areas, area])] }))
    } catch {
      // Storage blocked: the menu shows it once the shell has reloaded.
    }
  }
  refreshShell()
}

/** The server's unpublished changes plus this tab's fresh saves. Client-only (sessionStorage). */
export function withLocalMarks(feedId: string, generatedAt: string | null, unpublished: Unpublished): Unpublished {
  const marks = generatedAt ? readMarks(feedId) : null
  if (!marks || marks.base !== generatedAt) return unpublished
  const missing = marks.areas.filter((a) => !unpublished.some((u) => u.area === a))
  return [...unpublished, ...missing.map((area) => ({ area, count: 1 }))]
}

/** The feed's unpublished changes: the server's count plus this tab's fresh saves. */
export function feedUnpublished(feed: ShellData['feeds'][number]): Unpublished {
  return withLocalMarks(feed.id, feed.generatedAt, feed.unpublished)
}

export function useShell(pathname: string): Shell {
  const [data, setData] = useState<ShellData | null>(null)
  const seq = useRef(0)
  const loadedAt = useRef(0)

  // The page's shop or feed goes along: when it belongs to another of the
  // user's accounts, the server switches to that account (lib/currentAccount).
  const pathRef = useRef(pathname)
  useEffect(() => {
    pathRef.current = pathname
  }, [pathname])
  const load = useCallback(() => {
    const mine = ++seq.current
    loadedAt.current = Date.now()
    const lvl = levelFromPath(pathRef.current)
    const hint = lvl.kind === 'feed' ? `?feed=${lvl.feedId}` : lvl.kind === 'shop' ? `?project=${lvl.projectId}` : ''
    fetch(`/api/shell${hint}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: ShellData | null) => {
        if (d && mine === seq.current) {
          latestData = d
          setData(d)
        }
      })
      .catch(() => {
        loadedAt.current = 0
      })
  }, [])

  useEffect(() => {
    const stale = Date.now() - loadedAt.current > SHELL_MAX_AGE_MS
    const lvl = levelFromPath(pathname)
    const unknown =
      !!data &&
      ((lvl.kind === 'feed' && !data.feeds.some((f) => f.id === lvl.feedId)) ||
        (lvl.kind === 'shop' && !data.projects.some((p) => p.id === lvl.projectId)))
    if (stale || unknown) load()
  }, [pathname, load, data])

  useEffect(() => {
    const onRefresh = () => load()
    const onFocus = () => {
      if (Date.now() - loadedAt.current > SHELL_MAX_AGE_MS) load()
    }
    window.addEventListener(SHELL_REFRESH_EVENT, onRefresh)
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener(SHELL_REFRESH_EVENT, onRefresh)
      window.removeEventListener('focus', onFocus)
    }
  }, [load])

  const level = levelFromPath(pathname)
  const feed =
    level.kind === 'feed' ? (data?.feeds.find((f) => f.id === level.feedId) ?? null) : null
  const projectId =
    level.kind === 'shop' ? level.projectId : level.kind === 'feed' ? feed?.projectId : undefined
  const project = projectId ? (data?.projects.find((p) => p.id === projectId) ?? null) : null
  // The account the user is working in (the switcher), not the shop's owner:
  // an agency in a client's shop is still working as the agency.
  const account = data?.accounts.find((a) => a.id === data.currentAccountId) ?? null
  const projectFeeds = project ? (data?.feeds.filter((f) => f.projectId === project.id) ?? []) : []

  return { data, level, account, project, feed, projectFeeds }
}

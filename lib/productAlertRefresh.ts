// Refreshes the red number beside Product alerts on a schedule (see
// lib/productAlertCounts.ts for what it counts and when). Called by
// /api/cron/google-ads after its fetches.

import type { SupabaseClient } from '@supabase/supabase-js'
import { lockedAccountIds } from '@/lib/entitlements'
import { getProductAlerts } from '@/lib/productAlerts'
import { ALERT_COUNTS_TABLE as TABLE, isMissingTable, saveAlertCounts } from '@/lib/productAlertCounts'

const DAY = 86_400_000

type Due = { feedId: string; computedAt: string | null }

/**
 * Connected feeds whose number is out of date, oldest first: no number yet,
 * Ads data fetched or products synced since it was worked out, or a day old.
 * A feed whose product sync is running waits for the next tick.
 */
async function dueFeeds(db: SupabaseClient, now: Date): Promise<Due[]> {
  const { data: settings, error } = await db
    .from('google_ads_feed_settings')
    .select('feed_id, last_synced_at')
    .not('customer_id', 'is', null)
    .not('connection_id', 'is', null)
  if (error) throw new Error(`google_ads_feed_settings: ${error.message}`)
  const connected = (settings ?? []) as { feed_id: string; last_synced_at: string | null }[]
  if (!connected.length) return []
  const ids = connected.map((s) => s.feed_id)

  const [feedsRes, countsRes] = await Promise.all([
    db.from('feeds').select('id, last_auto_sync_at, last_auto_sync_status, projects(account_id)').in('id', ids),
    db.from(TABLE).select('feed_id, computed_at').in('feed_id', ids),
  ])
  if (feedsRes.error) throw new Error(`feeds: ${feedsRes.error.message}`)
  if (countsRes.error) {
    if (isMissingTable(countsRes.error)) return [] // before migration 070
    throw new Error(`${TABLE}: ${countsRes.error.message}`)
  }

  const feeds = new Map(
    ((feedsRes.data ?? []) as unknown as {
      id: string
      last_auto_sync_at: string | null
      last_auto_sync_status: string | null
      projects: { account_id: string } | null
    }[]).map((f) => [f.id, f])
  )
  const computed = new Map(((countsRes.data ?? []) as { feed_id: string; computed_at: string }[]).map((c) => [c.feed_id, c.computed_at]))

  const after = (a: string | null | undefined, b: string) => !!a && a > b
  const stale: (Due & { account: string })[] = []
  for (const s of connected) {
    const f = feeds.get(s.feed_id)
    const account = f?.projects?.account_id
    if (!f || !account || f.last_auto_sync_status === 'running') continue
    const at = computed.get(s.feed_id) ?? null
    if (
      !at ||
      now.getTime() - new Date(at).getTime() > DAY ||
      after(s.last_synced_at, at) ||
      after(f.last_auto_sync_at, at)
    ) {
      stale.push({ feedId: s.feed_id, computedAt: at, account })
    }
  }
  // Most ticks find nothing out of date and stop here.
  if (!stale.length) return []

  // Feeds of an account without a usable plan aren't worked out (lib/entitlements).
  const locked = await lockedAccountIds(db, [...new Set(stale.map((s) => s.account))])
  return stale
    .filter((s) => !locked.has(s.account))
    .map(({ feedId, computedAt }) => ({ feedId, computedAt }))
    .sort((a, b) => (a.computedAt ?? '').localeCompare(b.computedAt ?? ''))
}

/**
 * Work out and store the numbers that are out of date, until `deadline`
 * (ms since epoch). Feeds left over are taken by the next tick.
 */
export async function refreshAlertCounts(
  db: SupabaseClient,
  deadline: number,
  now = new Date()
): Promise<{ due: number; refreshed: number; failed: number }> {
  let due: Due[]
  try {
    due = await dueFeeds(db, now)
  } catch (err) {
    console.error('[alertCounts] could not list feeds:', err)
    return { due: 0, refreshed: 0, failed: 0 }
  }

  let refreshed = 0
  let failed = 0
  for (const d of due) {
    if (Date.now() > deadline) break
    try {
      const result = await getProductAlerts(db, d.feedId, now)
      if (!(await saveAlertCounts(db, d.feedId, result))) break // table missing or the database is down
      refreshed++
    } catch (err) {
      console.error(`[alertCounts] feed ${d.feedId}:`, err)
      failed++
    }
  }
  return { due: due.length, refreshed, failed }
}

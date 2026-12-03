// The red number beside Feed › Product alerts in the menu (decided 3 Dec. 2026).
//
// It counts the items that need a look first: Gone on Lost visibility plus
// Running out within 7 days. Working the lists out takes 1 to 4 seconds per
// feed, too slow for /api/shell, which runs on every page load. So the number
// is stored per feed (feed_alert_counts, migration 070) and refreshed:
//
//   - by the scheduled Google Ads job, after its fetches, for each connected
//     feed whose Ads data or products changed since the last count, or whose
//     count is a day old (the periods move with the date);
//   - when Product alerts is opened, so the menu matches the page just seen.
//
// Reading and saving live here, light enough for /api/shell; working the
// numbers out on a schedule is lib/productAlertRefresh.ts.
//
// Before migration 070 has run, every write and read here fails quietly: the
// menu shows no number and the page works as before.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AlertsResult } from '@/lib/productAlerts'

export const ALERT_COUNTS_TABLE = 'feed_alert_counts'
const TABLE = ALERT_COUNTS_TABLE

/** Before migration 070 the table isn't there: not worth a log line on every page load. */
export function isMissingTable(error: { code?: string } | null): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205'
}

export type AlertCounts = { flagged: number; gone: number; runningSoon: number }

/** The menu's number from worked-out lists. Null when the feed isn't connected to Google Ads. */
export function alertCounts(result: AlertsResult): AlertCounts | null {
  if (!result.connected) return null
  const urgent = (v: (typeof result.views)[keyof typeof result.views]) => ('blocked' in v ? 0 : (v.urgent ?? 0))
  const gone = urgent(result.views.lost)
  const runningSoon = urgent(result.views.running)
  return { flagged: gone + runningSoon, gone, runningSoon }
}

/** Store the number for one feed. Best effort: never throws. */
export async function saveAlertCounts(db: SupabaseClient, feedId: string, result: AlertsResult): Promise<boolean> {
  const counts = alertCounts(result) ?? { flagged: 0, gone: 0, runningSoon: 0 }
  const { error } = await db.from(TABLE).upsert(
    {
      feed_id: feedId,
      flagged: counts.flagged,
      gone: counts.gone,
      running_soon: counts.runningSoon,
      computed_at: new Date().toISOString(),
    },
    { onConflict: 'feed_id' }
  )
  if (error) {
    if (!isMissingTable(error)) console.error(`[alertCounts] could not save feed ${feedId}:`, error.message)
    return false
  }
  return true
}

/** The stored numbers for the menu; feeds without one are left out. */
export async function loadAlertCounts(db: SupabaseClient, feedIds: string[]): Promise<Map<string, number>> {
  if (!feedIds.length) return new Map()
  const { data, error } = await db.from(TABLE).select('feed_id, flagged').in('feed_id', feedIds)
  if (error) {
    if (!isMissingTable(error)) console.error('[alertCounts] could not read:', error.message)
    return new Map()
  }
  return new Map(((data ?? []) as { feed_id: string; flagged: number }[]).map((r) => [r.feed_id, r.flagged]))
}

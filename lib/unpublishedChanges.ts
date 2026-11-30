// Saved changes that aren't in the generated feed yet.
//
// Saving Mapping, Include / exclude, Labels, an AI title or the feed's level
// or market stores the change and re-validates the feed (lib/ops/feedConfig
// refreshFeedCache), but it doesn't rebuild the XML that channels fetch. That
// happens on "Generate feed" (Overview), on the scheduled sync, or when the
// stored XML expires (lib/feedCache). Until then the change is saved but not in
// the feed, and the menu and the Overview say so.
//
// Read from the Activity log (migration 056), which each of those saves
// writes: a line newer than the feed's generated_at is a change the feed
// doesn't have yet. That way it needs no column of its own, and changes made
// through Claude (lib/ops, logged the same way) count too.

import type { SupabaseClient } from '@supabase/supabase-js'

/** Menu areas whose saved changes alter the generated XML. */
export type UnpublishedArea = 'Mapping' | 'Include / exclude' | 'AI Titles' | 'Labels' | 'Settings'

export type Unpublished = { area: UnpublishedArea; count: number }[]

const AREAS: UnpublishedArea[] = ['Mapping', 'Include / exclude', 'AI Titles', 'Labels', 'Settings']

// Within an area, the actions that change what the feed contains. AI Titles
// also logs buckets, scope and instructions, and Settings also logs schedules
// and the Google Ads account: none of those change the XML.
export function changesFeedOutput(area: string, action: string): area is UnpublishedArea {
  switch (area) {
    case 'Mapping':
    case 'Include / exclude':
    case 'Labels':
      return true
    case 'AI Titles':
      return /^(Title written|Title approved|AI titles generated|Custom label changed)/.test(action)
    case 'Settings':
      return action === 'Level changed' || action === 'Market and language changed'
    default:
      return false
  }
}

/** "Mapping (2 changes), Include / exclude (1 change)". */
export function describeUnpublished(u: Unpublished): string {
  return u.map((x) => `${x.area} (${x.count} ${x.count === 1 ? 'change' : 'changes'})`).join(', ')
}

export const unpublishedTotal = (u: Unpublished): number => u.reduce((n, x) => n + x.count, 0)

// Best effort: an older database without the Activity log, or a failed read,
// gives "nothing unpublished" rather than failing the page.
export async function loadUnpublished(
  db: SupabaseClient,
  feeds: { id: string; projectId: string; generatedAt: string | null }[]
): Promise<Map<string, Unpublished>> {
  const out = new Map<string, Unpublished>()
  // A feed that was never generated says so itself ("Not generated yet").
  const generated = feeds.filter((f): f is typeof f & { generatedAt: string } => !!f.generatedAt)
  if (!generated.length) return out
  const oldest = generated.reduce((min, f) => (f.generatedAt < min ? f.generatedAt : min), generated[0].generatedAt)

  // project_id + created_at is indexed (idx_activity_log_project). The scheduled
  // sync rebuilds the XML at least every few hours, so this reads few rows.
  const { data, error } = await db
    .from('activity_log')
    .select('feed_id, area, action, created_at')
    .in('project_id', [...new Set(generated.map((f) => f.projectId))])
    .in('feed_id', generated.map((f) => f.id))
    .in('area', AREAS)
    .gt('created_at', oldest)
    .limit(2000)
  if (error) {
    console.error('[unpublished] could not read the activity log:', error.message)
    return out
  }

  const since = new Map(generated.map((f) => [f.id, new Date(f.generatedAt).getTime()]))
  const counts = new Map<string, Map<UnpublishedArea, number>>()
  for (const r of (data ?? []) as { feed_id: string; area: string; action: string; created_at: string }[]) {
    const at = since.get(r.feed_id)
    if (at === undefined || new Date(r.created_at).getTime() <= at) continue
    if (!changesFeedOutput(r.area, r.action)) continue
    const per = counts.get(r.feed_id) ?? new Map<UnpublishedArea, number>()
    per.set(r.area, (per.get(r.area) ?? 0) + 1)
    counts.set(r.feed_id, per)
  }
  for (const [feedId, per] of counts) {
    out.set(
      feedId,
      AREAS.filter((a) => per.has(a)).map((area) => ({ area, count: per.get(area) ?? 0 }))
    )
  }
  return out
}

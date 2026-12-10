// The shop's case word list (lib/caseWords), shared by the mapping page
// (server action) and the MCP tool set_case_words. Callers check access to the
// shop first (getOwnedProject). Saving re-validates every feed of the shop
// whose mappings use Change case, after the response.
//
// Nothing here talks to Shopify: the list is Kompara's own configuration.

import type { SupabaseClient } from '@supabase/supabase-js'
import { logActivity } from '@/lib/activity'
import { cleanCaseWords, loadCaseWords } from '@/lib/caseWords'
import { afterResponse, refreshFeedCache, type OpContext, type OpResult } from './feedConfig'

const listText = (w: string[]) => (w.length ? w.join(', ') : null)

export async function saveCaseWords(
  db: SupabaseClient,
  ctx: OpContext,
  projectId: string,
  words: string[]
): Promise<OpResult> {
  const next = cleanCaseWords(words)
  const prev = await loadCaseWords(db, projectId)
  if (JSON.stringify(prev) === JSON.stringify(next)) return { changed: 0 }

  const { error } = await db.from('projects').update({ case_words: next }).eq('id', projectId)
  if (error) return { error: error.message }

  await afterResponse(() => logActivity(db, {
    user: ctx.user,
    via: ctx.via,
    projectId,
    area: 'Mapping',
    action: 'Case word list changed',
    before: listText(prev),
    after: listText(next),
  }))

  // Feeds whose mappings use Change case get re-validated, as after a mapping save.
  const { data: feeds } = await db.from('feeds').select('id').eq('project_id', projectId)
  const ids = (feeds ?? []).map((f) => f.id as string)
  if (ids.length) {
    const { data } = await db.from('feed_mappings').select('feed_id, config').in('feed_id', ids)
    const users = [...new Set(((data ?? []) as { feed_id: string; config: unknown }[])
      .filter((m) => JSON.stringify(m.config ?? {}).includes('"CHANGE_CASE"'))
      .map((m) => m.feed_id))]
    if (users.length) await afterResponse(async () => {
      for (const feedId of users) await refreshFeedCache(db, feedId)
    })
  }
  return { changed: 1 }
}

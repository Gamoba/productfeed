// The shop's case word list: words and phrases the Change case transform
// writes exactly as given (lib/mappingCase). Stored on projects.case_words
// (migration 072).

import type { SupabaseClient } from '@supabase/supabase-js'

export const CASE_WORDS_MAX = 500
export const CASE_WORD_MAX_LENGTH = 60

/** Trimmed, without blanks or duplicates (ignoring case; the first spelling wins). */
export function cleanCaseWords(list: unknown): string[] {
  if (!Array.isArray(list)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    if (typeof raw !== 'string') continue
    const w = raw.replace(/\s+/g, ' ').trim().slice(0, CASE_WORD_MAX_LENGTH)
    if (!w || seen.has(w.toLowerCase())) continue
    seen.add(w.toLowerCase())
    out.push(w)
    if (out.length >= CASE_WORDS_MAX) break
  }
  return out
}

// Best effort: before migration 072 the column doesn't exist, and feeds must
// still generate (with an empty list).
export async function loadCaseWords(db: SupabaseClient, projectId: string): Promise<string[]> {
  const { data, error } = await db.from('projects').select('case_words').eq('id', projectId).maybeSingle()
  if (error) return []
  return cleanCaseWords((data as { case_words?: unknown } | null)?.case_words)
}

export async function loadCaseWordsForFeed(db: SupabaseClient, feedId: string): Promise<string[]> {
  const { data: feed } = await db.from('feeds').select('project_id').eq('id', feedId).maybeSingle()
  return feed?.project_id ? loadCaseWords(db, feed.project_id as string) : []
}

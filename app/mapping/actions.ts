'use server'

import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase-server'
import { redirect } from 'next/navigation'
import { adminDb, getOwnedFeed, getOwnedProject } from '@/lib/feeds'
import { cleanCaseWords } from '@/lib/caseWords'
import { saveCaseWords } from '@/lib/ops/caseWords'
import { applyMappings, type MappingEntry as OpsMappingEntry } from '@/lib/ops/feedConfig'

// Plain type alias, not `export type { … }`: a re-export in a 'use server'
// file is compiled as a value export and fails at runtime.
export type MappingEntry = OpsMappingEntry

// Checks the session and access; the change itself is shared with the MCP
// tools (lib/ops/feedConfig).
export async function saveMappings(
  feedId: string,
  entries: MappingEntry[]
): Promise<{ error?: string; warnings?: string[]; changed?: number }> {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await getSessionUser(supabase)
  if (!user) redirect('/login')

  const owned = await getOwnedFeed(user.id, feedId)
  if (!owned) return { error: 'Feed not found' }

  return applyMappings(adminDb(), { user }, feedId, entries)
}

// The shop's case word list (lib/caseWords), used by the Change case
// transform. Shared with the MCP tool set_case_words (lib/ops/caseWords).
export async function saveCaseWordsAction(
  projectId: string,
  words: string[]
): Promise<{ error?: string; words?: string[] }> {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await getSessionUser(supabase)
  if (!user) redirect('/login')
  if (!projectId || !(await getOwnedProject(user.id, projectId))) return { error: 'Not allowed' }

  const next = cleanCaseWords(words)
  const r = await saveCaseWords(adminDb(), { user }, projectId, next)
  return r.error ? { error: r.error } : { words: next }
}

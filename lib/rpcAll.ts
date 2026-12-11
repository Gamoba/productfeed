// Every row of a set-returning database function, in one request.
//
// Supabase's API returns at most 1000 rows per request, so a plain
// db.rpc(fn) silently stops there. Migration 074 adds `<fn>_json` wrappers
// that return all rows as one JSON array; this calls the wrapper. Until the
// migration has run (the function is unknown: PGRST202), it falls back to the
// capped call, so deploying the code first changes nothing.

import type { SupabaseClient } from '@supabase/supabase-js'

type RpcError = { code?: string; message: string; details?: string | null; hint?: string | null }

export async function rpcAll<Row>(
  db: SupabaseClient,
  fn: string,
  args: Record<string, unknown>
): Promise<{ data: Row[] | null; error: RpcError | null }> {
  const wrapped = await db.rpc(`${fn}_json`, args)
  if (!wrapped.error) return { data: (wrapped.data as Row[] | null) ?? [], error: null }
  if (wrapped.error.code !== 'PGRST202') return { data: null, error: wrapped.error }
  const plain = await db.rpc(fn, args)
  return { data: (plain.data as Row[] | null) ?? null, error: plain.error }
}

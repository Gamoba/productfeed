import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { step, timedFetch } from '@/lib/timing'
import { getAccountRole } from '@/lib/accounts'
import { lockedAccountIds } from '@/lib/entitlements'
import { mccReachesAccount, mccReachesFeed } from '@/lib/mccAccess'

// A shop's account must be in good standing for its shops and feeds to be
// reached at all (lib/entitlements.ts): an account with no plan, or whose plan
// ended, is locked out of everything except Billing. Free accounts skip the
// subscription lookup.
async function accountUsable(db: SupabaseClient, accountId: string, billingExempt?: boolean): Promise<boolean> {
  if (billingExempt === true) return true
  return !(await lockedAccountIds(db, [accountId])).has(accountId)
}

export function adminDb(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { global: { fetch: timedFetch } }
  )
}

export type FeedRow = {
  id: string
  // Who created the feed. Not an access check any more — see getOwnedFeed.
  user_id: string | null
  name: string
  description: string | null
  project_id: string | null
  // Which channel the feed is for (migration 053, lib/channels.ts).
  channel: string
  created_at: string
  updated_at: string
  // When the last product sync succeeded (migration 051). getOwnedFeed selects
  // every column, so it is there; optional for callers that build a FeedRow.
  last_synced_at?: string | null
}

// connection_status of a project's Shopify connection.
export type ProjectConnectionStatus = 'unverified' | 'connected' | 'error'

// A project row WITHOUT the encrypted token columns. Ownership checks and
// listings must never pull the secret material around — decryption happens
// only in lib/projectShopify.getProjectCredentials at call time.
export type ProjectRow = {
  id: string
  // Who created the project. Access goes through account_id (migration 052).
  user_id: string | null
  account_id: string
  name: string
  description: string | null
  shop_url: string | null
  // Where the project's products come from (migration 046).
  source_type: ProjectSourceType
  feed_url: string | null
  connection_status: ProjectConnectionStatus
  last_verified_at: string | null
  created_at: string
  updated_at: string
}

export type ProjectSourceType = 'shopify' | 'feed_url'

const PROJECT_PUBLIC_COLUMNS =
  'id, user_id, account_id, name, description, shop_url, source_type, feed_url, connection_status, last_verified_at, created_at, updated_at'

// A feed the user may work on, with the account it belongs to.
export type OwnedFeed = FeedRow & { account_id: string }

// Returns the feed if the user is a member of the account that owns the feed's
// project, otherwise null. Use this at every API route / server action entry
// that takes a feedId from the client.
//
// ("Owned" is kept in the name for continuity: since migration 052 a feed is
// owned by an account, and the user reaches it through membership.)
export function getOwnedFeed(userId: string, feedId: string): Promise<OwnedFeed | null> {
  return step('getOwnedFeed', () => ownedFeed(userId, feedId))
}

async function ownedFeed(
  userId: string,
  feedId: string
): Promise<OwnedFeed | null> {
  const db = adminDb()
  // One round trip: the feed, its project's account and the user's membership
  // (inner joins, so a non-member gets no row). The database is far enough
  // away that each sequential query costs noticeably on every page.
  const joined = await db
    .from('feeds')
    .select('*, projects!inner(account_id, accounts!inner(billing_exempt, account_members!inner(role)))')
    .eq('id', feedId)
    .eq('projects.accounts.account_members.user_id', userId)
    .maybeSingle()
  if (!joined.error) {
    if (!joined.data) return viaAgencyFeed(db, userId, feedId)
    const { projects, ...row } = joined.data as FeedRow & {
      projects: { account_id: string; accounts: { billing_exempt: boolean } }
    }
    if (!row.project_id) return null
    if (!(await accountUsable(db, projects.account_id, projects.accounts?.billing_exempt))) return null
    return { ...(row as FeedRow), account_id: projects.account_id }
  }

  // Fallback (the embed failed, e.g. a schema change): the step-by-step check.
  const { data } = await db.from('feeds').select('*').eq('id', feedId).maybeSingle()
  const feed = (data as FeedRow | null) ?? null
  // feeds.project_id is NOT NULL; a feed without one has no owner to check.
  if (!feed?.project_id) return null

  const { data: project } = await db
    .from('projects')
    .select('account_id')
    .eq('id', feed.project_id)
    .maybeSingle<{ account_id: string }>()
  if (!project) return null

  if (!(await getAccountRole(db, userId, project.account_id))) return viaAgencyFeed(db, userId, feedId)
  if (!(await accountUsable(db, project.account_id))) return null
  return { ...feed, account_id: project.account_id }
}

// A non-member may still reach a feed through an agency (MCC) the client has
// granted access: the whole account, or this one feed (lib/mccAccess.ts).
async function viaAgencyFeed(db: SupabaseClient, userId: string, feedId: string): Promise<OwnedFeed | null> {
  const { data } = await db
    .from('feeds')
    .select('*, projects!inner(account_id, accounts!inner(billing_exempt, type))')
    .eq('id', feedId)
    .maybeSingle()
  if (!data) return null
  const { projects, ...row } = data as FeedRow & {
    projects: { account_id: string; accounts: { billing_exempt: boolean; type: string } }
  }
  if (!row.project_id || projects.accounts?.type !== 'user') return null
  if (!(await mccReachesFeed(db, userId, projects.account_id, feedId))) return null
  if (!(await accountUsable(db, projects.account_id, projects.accounts.billing_exempt))) return null
  return { ...(row as FeedRow), account_id: projects.account_id }
}

// The project-level equivalent: only a grant for the whole account reaches a
// shop (a feed-only grant shows just that feed).
async function viaAgencyProject(db: SupabaseClient, userId: string, projectId: string): Promise<ProjectRow | null> {
  const { data } = await db
    .from('projects')
    .select(`${PROJECT_PUBLIC_COLUMNS}, accounts!inner(billing_exempt, type)`)
    .eq('id', projectId)
    .maybeSingle()
  if (!data) return null
  const { accounts, ...row } = data as unknown as ProjectRow & { accounts: { billing_exempt: boolean; type: string } }
  if (accounts?.type !== 'user') return null
  if (!(await mccReachesAccount(db, userId, row.account_id))) return null
  if (!(await accountUsable(db, row.account_id, accounts.billing_exempt))) return null
  return row as ProjectRow
}

// Returns the project if the user is a member of its account, otherwise null.
// Mirrors getOwnedFeed. Never selects the encrypted token columns.
export function getOwnedProject(userId: string, projectId: string): Promise<ProjectRow | null> {
  return step('getOwnedProject', () => ownedProject(userId, projectId))
}

async function ownedProject(
  userId: string,
  projectId: string
): Promise<ProjectRow | null> {
  const db = adminDb()
  // One round trip, as in getOwnedFeed.
  const joined = await db
    .from('projects')
    .select(`${PROJECT_PUBLIC_COLUMNS}, accounts!inner(billing_exempt, account_members!inner(role))`)
    .eq('id', projectId)
    .eq('accounts.account_members.user_id', userId)
    .maybeSingle()
  if (!joined.error) {
    if (!joined.data) return viaAgencyProject(db, userId, projectId)
    const { accounts, ...row } = joined.data as unknown as ProjectRow & { accounts: { billing_exempt: boolean } }
    if (!(await accountUsable(db, row.account_id, accounts?.billing_exempt))) return null
    return row as ProjectRow
  }

  const { data } = await db
    .from('projects')
    .select(PROJECT_PUBLIC_COLUMNS)
    .eq('id', projectId)
    .maybeSingle()
  const project = (data as ProjectRow | null) ?? null
  if (!project) return null
  if (!(await getAccountRole(db, userId, project.account_id))) return viaAgencyProject(db, userId, projectId)
  if (!(await accountUsable(db, project.account_id))) return null
  return project
}

// Whether the user may delete a shop or feed, or replace a shop's connection
// (Shopify or feed URL): an owner or admin of the shop's account, or of an
// agency (MCC) whose active grant reaches it (the whole account, or `feedId`
// for a feed-only grant). Plain members work in shops and feeds but can't
// remove them or swap their credentials (security review, 3 Dec 2026).
// Call after getOwnedProject/getOwnedFeed, which check that it is reachable
// at all and that the account's plan is usable.
export async function canManageShop(userId: string, accountId: string, feedId?: string): Promise<boolean> {
  const db = adminDb()
  const role = await getAccountRole(db, userId, accountId)
  if (role) return role === 'owner' || role === 'admin'

  const { data: mccs, error } = await db
    .from('account_members')
    .select('account_id, accounts!inner(type)')
    .eq('user_id', userId)
    .eq('accounts.type', 'mcc')
    .in('role', ['owner', 'admin'])
  if (error) {
    console.error('[canManageShop] memberships:', error.message)
    return false
  }
  const mccIds = ((mccs ?? []) as { account_id: string }[]).map((m) => m.account_id)
  if (mccIds.length === 0) return false
  const { data: grants, error: gErr } = await db
    .from('access_grants')
    .select('scope, feed_id')
    .in('mcc_account_id', mccIds)
    .eq('user_account_id', accountId)
    .eq('status', 'active')
  if (gErr) {
    console.error('[canManageShop] grants:', gErr.message)
    return false
  }
  return ((grants ?? []) as { scope: string; feed_id: string | null }[]).some(
    (g) => g.scope === 'account' || (feedId !== undefined && g.feed_id === feedId)
  )
}

export const NOT_SHOP_MANAGER = 'Only owners and admins can do this'

// Picks the user's first (oldest) feed. Used for backwards-compat at
// /api/feed/[userId] which still needs to resolve to one feed.
export async function getFirstFeed(userId: string): Promise<FeedRow | null> {
  const db = adminDb()
  const { data } = await db
    .from('feeds')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  return (data as FeedRow | null) ?? null
}

// Deletes a feed's products (and their metafields) in small batches.
//
// Deleting a feed or project relies on ON DELETE CASCADE, which removes every
// product row in ONE statement. For a large catalog — a feed-URL project with
// ~28k products and ~110k metafields — that statement hits Supabase's statement
// timeout and the delete fails. Clearing the big tables first in batches leaves
// the cascade only the small per-feed tables (mappings, filters, cache, …).
export async function purgeFeedProducts(db: SupabaseClient, feedId: string): Promise<void> {
  for (;;) {
    const { data, error } = await db.from('products').select('id').eq('feed_id', feedId).limit(500)
    if (error) throw new Error(`purgeFeedProducts select: ${error.message}`)
    const ids = (data ?? []).map((r) => (r as { id: string }).id)
    if (ids.length === 0) return
    const mf = await db.from('product_metafields').delete().in('product_id', ids)
    if (mf.error) throw new Error(`purgeFeedProducts metafields: ${mf.error.message}`)
    const pr = await db.from('products').delete().in('id', ids)
    if (pr.error) throw new Error(`purgeFeedProducts products: ${pr.error.message}`)
  }
}

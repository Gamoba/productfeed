import { redirect } from 'next/navigation'
import { timed } from '@/lib/timing'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase-server'
import { adminDb, canManageShop } from '@/lib/feeds'
import { getAgencyOverview } from '@/lib/agencyOverview'
import { completeSignup, hasPendingSignup } from '@/lib/signup'
import { getCurrentAccount } from '@/lib/currentAccount'
import { blocksApp, getEntitlements } from '@/lib/entitlements'
import { AgencyDashboardClient } from './agency/AgencyDashboardClient'

// Dashboard: every shop the account the user is working in can reach
// (lib/currentAccount.ts) — its own, and for an agency its clients' — in one
// table. Clicking a row opens the shop with its feeds.
async function HomePage() {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await getSessionUser(supabase)

  if (!user) redirect('/login')

  // A signup whose last step failed (lib/signup.ts): finish it now.
  if (hasPendingSignup(user)) {
    const next = await completeSignup(adminDb(), user.id)
    if (next) redirect(next)
  }

  // The account has no usable plan (none yet, or it ended): Billing is the
  // only page. Another account can still be chosen in the switcher.
  const { current } = await getCurrentAccount(adminDb(), user.id)
  if (current) {
    const ent = await getEntitlements(adminDb(), current.id)
    if (ent && blocksApp(ent)) redirect('/billing')
  }

  const overview = current ? await getAgencyOverview(adminDb(), user.id, current.id) : { multipleAccounts: false, shops: [] }

  // Deleting a shop is for owners and admins of its account (the API refuses
  // everyone else), so plain members don't get the menu item. One check per
  // account, not per shop.
  const shopIds = overview.shops.filter((s) => !s.grantedFeedIds).map((s) => s.id)
  if (shopIds.length) {
    const { data: rows } = await adminDb().from('projects').select('id, account_id').in('id', shopIds)
    const accountOf = new Map(((rows ?? []) as { id: string; account_id: string }[]).map((r) => [r.id, r.account_id]))
    const manages = new Map<string, boolean>()
    for (const acc of new Set(accountOf.values())) manages.set(acc, await canManageShop(user.id, acc))
    for (const s of overview.shops) s.canManage = !s.grantedFeedIds && manages.get(accountOf.get(s.id) ?? '') === true
  }
  return <AgencyDashboardClient initial={overview} account={current ? { name: current.name, type: current.type } : null} />
}

export default timed('page /', HomePage)

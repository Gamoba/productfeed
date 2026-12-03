import Link from 'next/link'
import { after } from 'next/server'
import { redirect, notFound } from 'next/navigation'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase-server'
import { adminDb, getOwnedFeed } from '@/lib/feeds'
import { ALERT_TABS, getProductAlerts, isAlertTab } from '@/lib/productAlerts'
import { saveAlertCounts } from '@/lib/productAlertCounts'
import { AlertsView } from './AlertsView'
import './alerts.css'

// Feed › Product alerts: items that need a look before they cost sales. Six
// lists, each with its own rule (lib/productAlerts.ts). Every list is worked
// out on the server in one go, so switching tabs is instant; ?tab= picks the
// first one shown. Approved on the design canvas "Kompara: Product alerts".
export default async function ProductAlertsPage({
  params,
  searchParams,
}: {
  params: Promise<{ feedId: string }>
  searchParams: Promise<{ tab?: string }>
}) {
  const { feedId } = await params
  const { tab } = await searchParams

  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await getSessionUser(supabase)
  if (!user) redirect('/login')

  const feed = await getOwnedFeed(user.id, feedId)
  if (!feed) notFound()

  const db = adminDb()
  const result = await getProductAlerts(db, feedId)
  // The menu's red number, from the lists just worked out, so the two agree.
  // After the response: the page doesn't wait for it.
  after(async () => {
    await saveAlertCounts(db, feedId, result)
  })

  return (
    <div className="pa">
      <div className="pa-head">
        <h1>Product alerts</h1>
        <p className="pa-lede">
          Items that need a look before they cost you sales. Each list has its own rule, shown above the list.
        </p>
      </div>

      {result.connected ? (
        <AlertsView
          tabs={ALERT_TABS}
          views={result.views}
          initialTab={isAlertTab(tab) ? tab : 'lost'}
          feedId={feedId}
        />
      ) : (
        <section className="card pa-empty">
          <h3>This feed is not connected to Google Ads</h3>
          <p>
            The lists read impressions, clicks and spend per item from Google Ads, so the feed needs a connection and at
            least one sync first.
          </p>
          <Link href={`/feed/${feedId}/google-ads`} className="wl-btn-primary">
            Go to Performance
          </Link>
        </section>
      )}
    </div>
  )
}

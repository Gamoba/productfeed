// Read-only check of the Product alerts rules (lib/productAlerts.ts) against
// real feeds: per Ads-connected feed, the size of each list, its key figures and
// the first rows. Use it to calibrate the thresholds before the page goes live.
// Reads only; writes nothing to the database, Shopify or Google.
//
// Run with:
//   npx tsx --env-file=.env scripts/check-product-alerts.ts            (every feed)
//   npx tsx --env-file=.env scripts/check-product-alerts.ts <feedId>   (one feed)
//   add --running to list every Running out item with its clicks, spend and
//   conversions against the whole feed (to set a minimum for the list)

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getProductAlerts, RUNNING_RULE } from '../lib/productAlerts'
import { resolveActions, windowRange } from '../lib/googleAdsAnalytics'
import { getFeedSettings } from '../lib/feedGoogleAds'



/** Clicks, spend and conversions per catalogue unit (variant or product) over the Running out window. */
async function runningTotals(db: SupabaseClient, feedId: string) {
  const settings = await getFeedSettings(db, feedId)
  const actions = resolveActions({}, settings!)
  const range = windowRange(RUNNING_RULE.spendDays)
  const byKey = new Map<string, { clicks: number; cost: number; conv: number }>()
  const feed = { clicks: 0, cost: 0, conv: 0, items: 0 }
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .rpc('google_ads_variant_summary', {
        p_feed_id: feedId, p_from: range.from, p_to: range.to, p_product_ref: null,
        p_roas_actions: actions.roas, p_poas_actions: actions.poas,
      })
      .order('item_id', { ascending: true })
      .range(from, from + 999)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as Record<string, unknown>[]
    for (const r of rows) {
      const clicks = Number(r.clicks ?? 0), cost = Number(r.cost ?? 0), conv = Number(r.roas_conversions ?? 0)
      feed.clicks += clicks; feed.cost += cost; feed.conv += conv
      if (cost > 0) feed.items++
      for (const key of [r.variant_ref, r.product_ref].filter(Boolean) as string[]) {
        const t = byKey.get(key) ?? { clicks: 0, cost: 0, conv: 0 }
        t.clicks += clicks; t.cost += cost; t.conv += conv
        byKey.set(key, t)
      }
    }
    if (rows.length < 1000) break
  }
  return { byKey, feed }
}

async function main() {
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })
  const only = process.argv.slice(2).find((a) => !a.startsWith('--'))
  const running = process.argv.includes('--running')

  const { data: settings, error } = await db
    .from('google_ads_feed_settings')
    .select('feed_id, last_synced_at')
    .not('customer_id', 'is', null)
  if (error) throw new Error(error.message)

  const targets = (settings ?? []).filter((s) => !only || s.feed_id === only)
  const { data: feeds } = await db
    .from('feeds')
    .select('id, name')
    .in('id', targets.map((s) => s.feed_id as string))
  const name = new Map((feeds ?? []).map((f) => [f.id as string, f.name as string]))

  for (const s of targets) {
    const started = Date.now()
    const res = await getProductAlerts(db, s.feed_id as string)
    const ms = Date.now() - started
    console.log(`\n=== ${name.get(s.feed_id as string) ?? '?'} (${s.feed_id}), Ads synced ${s.last_synced_at}, ${ms} ms`)
    if (!res.connected) {
      console.log('  not connected')
      continue
    }
    for (const [key, v] of Object.entries(res.views)) {
      if ('blocked' in v) {
        console.log(`  ${key}: blocked. ${v.blocked}`)
        continue
      }
      console.log(`  ${key}: ${v.count} | ${v.stats.map((x) => `${x.label} = ${x.value}`).join(' | ')}`)
      for (const r of v.rows.slice(0, 3)) {
        console.log(`    - ${r.title}${r.variant ? ` (${r.variant})` : ''}: ${r.cells.map((c) => c.text).join(' | ')}`)
      }
      if (v.foot) console.log(`    ${v.foot}`)
    }
    console.log(`  page data about ${Math.round(JSON.stringify(res.views).length / 1024)} KB`)

    const rv = res.views.running
    if (running && !('blocked' in rv)) {
      const { byKey, feed } = await runningTotals(db, s.feed_id as string)
      console.log(`  RUNNING OUT, every item. Feed, ${RUNNING_RULE.spendDays} days: spend ${feed.cost.toFixed(0)}, clicks ${feed.clicks}, conversions ${feed.conv.toFixed(1)}, ${feed.items} items with spend (avg spend ${(feed.cost / Math.max(1, feed.items)).toFixed(1)})`)
      console.log('    spend | share of feed | clicks | conv | stock | per day | status | title')
      for (const r of rv.rows) {
        const t = byKey.get(r.key) ?? { clicks: 0, cost: 0, conv: 0 }
        const share = feed.cost > 0 ? (t.cost / feed.cost) * 100 : 0
        console.log(`    ${t.cost.toFixed(1)} | ${share.toFixed(2)}% | ${t.clicks} | ${t.conv.toFixed(1)} | ${r.cells[1].text} | ${r.cells[2].text} | ${r.cells[0].text} | ${r.title}`)
      }
    }
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})

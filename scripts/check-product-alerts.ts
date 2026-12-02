// Read-only check of the Product alerts rules (lib/productAlerts.ts) against
// real feeds: per Ads-connected feed, the size of each list, its key figures and
// the first rows. Use it to calibrate the thresholds before the page goes live.
// Reads only; writes nothing to the database, Shopify or Google.
//
// Run with:
//   npx tsx --env-file=.env scripts/check-product-alerts.ts            (every feed)
//   npx tsx --env-file=.env scripts/check-product-alerts.ts <feedId>   (one feed)

import { createClient } from '@supabase/supabase-js'
import { getProductAlerts } from '../lib/productAlerts'

async function main() {
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })
  const only = process.argv[2]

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
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})

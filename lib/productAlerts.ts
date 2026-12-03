// Feed › Product alerts: items that need a look before they cost sales.
//
// Five lists are worked out here, each with its own rule (the thresholds are
// the constants just below), plus the counts the sixth tab, Wasted spend,
// needs. Drawn and approved on the design canvas "Kompara: Product alerts"
// (https://claude.ai/artifact/VrMzHCRN4qMCoySD1v3ocX, 2 Dec. 2026).
//
// ── ONE ROW PER ITEM, AS THE FEED SENDS IT ─────────────────────────────────
// The Ads tabs list what Google reports per item id. The two tabs that start
// from the catalogue (Never shown, New, slow start) follow the feed's Level
// setting: one row per variant, or one per product.
//
// ── WHAT IS NOT HERE YET ───────────────────────────────────────────────────
// Merchant Center. Disapproved, limited and pending items need a Merchant
// Center connection, which the app doesn't have; the tabs wait for it
// (decided 2 Dec. 2026). Until then, a drop nothing in the feed explains is
// sent to Merchant Center by name.
//
// The thresholds are first estimates and have not been checked against real
// accounts yet.

import type { SupabaseClient } from '@supabase/supabase-js'
import { dbError } from '@/lib/errors'
import { getFeedSettings, type GoogleAdsFeedSettings } from '@/lib/feedGoogleAds'
import {
  breakEvenRoas,
  formatInt,
  formatMoney,
  getSyncedRange,
  previousRange,
  resolveActions,
  vatUplift,
  windowRange,
  type ActionChoice,
  type DateRange,
} from '@/lib/googleAdsAnalytics'
import { getStockForFeed, MIN_VELOCITY_UNITS, type StockResult, type StockRow } from '@/lib/inventoryAnalytics'
import { includedProducts } from '@/lib/feedGenerator'
import { vatBasis } from '@/lib/variantCosts'
import { formatWhen } from '@/lib/formatDa'

// ── The rules ────────────────────────────────────────────────────────────────

export const LOST_RULE = {
  /** Each period is this many days; the latest ends yesterday. */
  days: 14,
  /** Impressions the item needs in the earlier period to be judged at all. */
  minBefore: 100,
  /** Gone: less than this share of the earlier impressions is left. */
  goneShare: 0.05,
  /** Dropping: the item fell at least this much (percent)… */
  dropPct: -50,
  /** …and at least this many percentage points more than the whole feed. */
  beyondFeedPts: 25,
} as const

export const RUNNING_RULE = {
  /** Ad spend in this many days puts an item in scope. */
  spendDays: 14,
  /** Stock lasting this many days or less at the current pace. */
  maxDays: 14,
  /** Within this many days is red. */
  urgentDays: 7,
  /** With too few sales to set a pace: listed at this many units or fewer… */
  fewLeft: 3,
  /**
   * …and with at least this many clicks in the spend period. On a shop of
   * single bottles nearly every item has 1 to 3 left; 77 of 78 on the list had
   * 1 or 2 clicks and 0.1 to 88 kr. of spend (BWH, 3 Dec. 2026).
   */
  minClicksWithoutPace: 5,
} as const

export const NEVER_RULE = {
  /** Published at least this many days ago… */
  minAgeDays: 30,
  /** …with no impressions in this many days. */
  windowDays: 30,
} as const

export const NEW_RULE = {
  minAgeDays: 7,
  maxAgeDays: 30,
  /** Slow: fewer impressions than this share of the typical (median) new item in the feed… */
  shareOfTypical: 0.5,
  /** …and never more than this. Also the limit when there are too few new items to compare with. */
  maxImpressions: 50,
  minItemsToCompare: 5,
} as const

/**
 * The impressions under which a new item counts as slow. A fixed number didn't
 * fit every shop: on a shop of single bottles the typical new item has 7
 * impressions, and a limit of 50 listed 140 of 157 (BWH, 2 Dec. 2026).
 */
export function newItemLimit(median: number | null, newItems: number): number {
  if (median === null || newItems < NEW_RULE.minItemsToCompare) return NEW_RULE.maxImpressions
  return Math.min(NEW_RULE.maxImpressions, Math.max(1, Math.ceil(median * NEW_RULE.shareOfTypical)))
}

export const MARGIN_RULE = {
  /** Items with ad spend in this many days… */
  windowDays: 30,
  /** …and a margin under this. */
  low: 0.3,
  /** Under this is red. */
  veryLow: 0.2,
} as const

/** Rows a list shows at most, so a large catalogue doesn't make a page of megabytes. */
export const MAX_ROWS = 500

// ── What a tab is made of (serialisable, so the client can filter it) ────────

export type AlertTabKey = 'lost' | 'running' | 'never' | 'new' | 'margin' | 'waste'

export const ALERT_TABS: { key: AlertTabKey; label: string }[] = [
  { key: 'lost', label: 'Lost visibility' },
  { key: 'running', label: 'Running out' },
  { key: 'never', label: 'Never shown' },
  { key: 'new', label: 'New, slow start' },
  { key: 'margin', label: 'Low margin' },
  { key: 'waste', label: 'Wasted spend' },
]

export function isAlertTab(v: string | undefined): v is AlertTabKey {
  return ALERT_TABS.some((t) => t.key === v)
}

export type CellTone = 'red' | 'green' | 'muted' | 'strong'
export type AlertCell = { text: string; tone?: CellTone; pill?: 'red' | 'blue' }
export type AlertColumn = {
  label: string
  /** The label on a phone, where space is short. Empty: the cell is shown without one. */
  short: string
  align: 'left' | 'right'
  kind: 'num' | 'text' | 'pill' | 'note'
}
export type AlertRow = {
  key: string
  title: string
  variant: string | null
  /** The small line under the title: the item id, or the SKU. */
  sub: string | null
  image: string | null
  /** The chip it belongs to. */
  group: string
  cells: AlertCell[]
}
export type AlertStat = { label: string; value: string; small: string; red?: boolean }
export type AlertChip = { key: string; label: string }

export type AlertView = {
  key: AlertTabKey
  count: number
  rule: string
  stats: AlertStat[]
  chips: AlertChip[]
  columns: AlertColumn[]
  rows: AlertRow[]
  title: string
  note: string
  foot: string | null
  /** Shown instead of the table when the rule finds nothing. */
  none: string
  /** Items on this list that count towards the red number in the menu (lib/productAlertCounts). */
  urgent?: number
}

/** A tab that can't be worked out yet, and why. */
export type AlertBlocked = { key: AlertTabKey; blocked: string; action?: { path: string; label: string } }

export type AlertsResult =
  | { connected: false }
  | {
      connected: true
      currency: string
      views: Record<AlertTabKey, AlertView | AlertBlocked>
    }

// ── Small pure helpers (exported for the rules' own checks) ──────────────────

export type LostStatus = 'gone' | 'dropping' | null

/** Change in percent, rounded the way it is shown. */
export function changePct(before: number, now: number): number {
  return before > 0 ? Math.round((now / before - 1) * 100) : 0
}

export function classifyLost(before: number, now: number, feedChangePct: number): LostStatus {
  if (before < LOST_RULE.minBefore) return null
  if (now / before < LOST_RULE.goneShare) return 'gone'
  const change = changePct(before, now)
  if (change <= LOST_RULE.dropPct && change - feedChangePct <= -LOST_RULE.beyondFeedPts) return 'dropping'
  return null
}

/** GS1 check digit for GTIN-8, -12, -13 and -14. */
export function gtinValid(code: string): boolean {
  const digits = code.trim()
  if (!/^\d+$/.test(digits) || ![8, 12, 13, 14].includes(digits.length)) return false
  const body = digits.slice(0, -1).split('').reverse()
  const sum = body.reduce((n, d, i) => n + Number(d) * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1])
}

const DAY = 86_400_000

function daysAgo(iso: string, now: Date): number {
  return Math.floor((now.getTime() - new Date(iso).getTime()) / DAY)
}

function shortDate(iso: string): string {
  return new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
}

const pct = (v: number) => `${Math.round(v * 100)}%`
const plural = (n: number, one: string, many: string) => `${formatInt(n)} ${n === 1 ? one : many}`

function money2(v: number | null, currency: string): string {
  if (v === null || !Number.isFinite(v)) return '—'
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)
}

// ── Reading the data ─────────────────────────────────────────────────────────

const PAGE = 1000

async function allPages<T>(
  context: string,
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string; code?: string; hint?: string | null } | null }>
): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) dbError(context, error)
    const rows = (data ?? []) as T[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

const num = (v: unknown): number => {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

/** One item's Ads totals in one period. */
type ItemTotals = {
  itemId: string
  productRef: string | null
  variantRef: string | null
  productTitle: string | null
  impressions: number
  clicks: number
  cost: number
  roasConversions: number
  roasValue: number
  poasValue: number
}

// Paged: the summary is one row per item, and PostgREST stops a set-returning
// function at 1000 rows, which a variant-level feed passes easily.
async function itemTotals(db: SupabaseClient, feedId: string, range: DateRange, actions: ActionChoice): Promise<ItemTotals[]> {
  const rows = await allPages<Record<string, unknown>>('productAlerts itemTotals', (from, to) =>
    db
      .rpc('google_ads_variant_summary', {
        p_feed_id: feedId,
        p_from: range.from,
        p_to: range.to,
        p_product_ref: null,
        p_roas_actions: actions.roas,
        p_poas_actions: actions.poas,
      })
      .order('item_id', { ascending: true })
      .range(from, to)
  )
  return rows.map((r) => ({
    itemId: String(r.item_id ?? ''),
    productRef: (r.product_ref as string | null) ?? null,
    variantRef: (r.variant_ref as string | null) ?? null,
    productTitle: (r.product_title as string | null) ?? null,
    impressions: num(r.impressions),
    clicks: num(r.clicks),
    cost: num(r.cost),
    roasConversions: num(r.roas_conversions),
    roasValue: num(r.roas_value),
    poasValue: num(r.poas_value),
  }))
}

type StoredImage = { src?: string; width?: number; height?: number; variant_ids?: (number | string)[] }
type StoredVariantRow = {
  id?: number | string
  title?: string | null
  sku?: string | null
  price?: string | null
  barcode?: string | null
  option1?: string | null
  option2?: string | null
  option3?: string | null
}
type CatalogueProduct = {
  shopify_id: string
  title: string | null
  status: string | null
  published_at: string | null
  images: StoredImage[] | null
  variants: StoredVariantRow[] | null
}

async function catalogue(db: SupabaseClient, feedId: string): Promise<CatalogueProduct[]> {
  return allPages<CatalogueProduct>('productAlerts catalogue', (from, to) =>
    db
      .from('products')
      .select('shopify_id, title, status, published_at, images, variants')
      .eq('feed_id', feedId)
      .order('shopify_id', { ascending: true })
      .range(from, to)
  )
}

async function unitCosts(db: SupabaseClient, feedId: string): Promise<Map<string, number>> {
  const rows = await allPages<{ variant_ref: string; unit_cost: number | null }>('productAlerts unitCosts', (from, to) =>
    db
      .from('variant_costs')
      .select('variant_ref, unit_cost')
      .eq('feed_id', feedId)
      .not('unit_cost', 'is', null)
      .order('variant_ref', { ascending: true })
      .range(from, to)
  )
  return new Map(rows.map((r) => [String(r.variant_ref), Number(r.unit_cost)]))
}

/** When each product's accepted AI title last changed, since `since`. */
async function titleChanges(db: SupabaseClient, feedId: string, since: string): Promise<Map<string, string>> {
  const rows = await allPages<{ product_ref: string; updated_at: string }>('productAlerts titleChanges', (from, to) =>
    db
      .from('product_title_optimizations')
      .select('product_ref, updated_at')
      .eq('feed_id', feedId)
      .not('optimized_title', 'is', null)
      .gte('updated_at', `${since}T00:00:00Z`)
      .order('product_ref', { ascending: true })
      .range(from, to)
  )
  return new Map(rows.map((r) => [String(r.product_ref), r.updated_at]))
}

// ── When it changed ──────────────────────────────────────────────────────────
// Stock has a history: each product sync records a variant's stock when it
// changes (variant_stock_snapshots, migration 045). Shopify status and feed
// membership have none, so those notes say what is true now.

// Lookups of the stock history for one page. The Lost list holds few
// out-of-stock items; past this many variants the rest say "Out of stock now".
const MAX_HISTORY_VARIANTS = 300
const HISTORY_CONCURRENCY = 8

type OutSince = { at: string } | { at: null; why: 'never-sellable' | 'unknown' }

/**
 * When one variant went out of stock: the first sync after the last one that
 * saw it sellable. That moment is when a sync SAW it, so the real change lies
 * between the sync before and this one (hours apart on a scheduled sync).
 */
async function variantOutSince(db: SupabaseClient, feedId: string, variantRef: string): Promise<OutSince> {
  // Sellable as readVariantStock counts it: untracked, oversold, or above 0.
  const { data: lastSellable, error } = await db
    .from('variant_stock_snapshots')
    .select('observed_at')
    .eq('feed_id', feedId)
    .eq('variant_ref', variantRef)
    .or('tracked.eq.false,policy.eq.continue,quantity.gt.0')
    .order('observed_at', { ascending: false })
    .limit(1)
    .maybeSingle<{ observed_at: string }>()
  if (error) dbError('productAlerts lastSellable', error)
  if (!lastSellable) return { at: null, why: 'never-sellable' }

  const { data: firstOut, error: outErr } = await db
    .from('variant_stock_snapshots')
    .select('observed_at')
    .eq('feed_id', feedId)
    .eq('variant_ref', variantRef)
    .gt('observed_at', lastSellable.observed_at)
    .order('observed_at', { ascending: true })
    .limit(1)
    .maybeSingle<{ observed_at: string }>()
  if (outErr) dbError('productAlerts firstOut', outErr)
  // The history's latest word is "sellable" while the catalogue says it isn't:
  // the last sync didn't record its stock. No date rather than a wrong one.
  return firstOut ? { at: firstOut.observed_at } : { at: null, why: 'unknown' }
}

/**
 * When each unit went out of stock, keyed like the units. A product is out of
 * stock once its last variant is, so it takes the latest of its variants'
 * dates; a variant that was never sellable in the history doesn't move that.
 * Units without a trustworthy date are left out.
 */
async function outOfStockSince(db: SupabaseClient, feedId: string, units: Map<string, string[]>): Promise<Map<string, string>> {
  const variants = [...new Set([...units.values()].flat())].slice(0, MAX_HISTORY_VARIANTS)
  const found = new Map<string, OutSince>()
  for (let i = 0; i < variants.length; i += HISTORY_CONCURRENCY) {
    const batch = variants.slice(i, i + HISTORY_CONCURRENCY)
    const res = await Promise.all(batch.map((v) => variantOutSince(db, feedId, v)))
    batch.forEach((v, j) => found.set(v, res[j]))
  }

  const out = new Map<string, string>()
  for (const [key, refs] of units) {
    const dates = refs.map((v) => found.get(v))
    if (dates.some((d) => !d || (d.at === null && d.why === 'unknown'))) continue
    const known = dates.map((d) => d?.at).filter((at): at is string => !!at)
    if (known.length) out.set(key, known.reduce((a, b) => (a > b ? a : b)))
  }
  return out
}

/** The latest change to the feed's Include / exclude rules since `since`, if any. */
async function lastRuleChange(db: SupabaseClient, feedId: string, since: string): Promise<string | null> {
  const { data, error } = await db
    .from('activity_log')
    .select('created_at')
    .eq('feed_id', feedId)
    .eq('area', 'Include / exclude')
    .gte('created_at', `${since}T00:00:00Z`)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<{ created_at: string }>()
  if (error) dbError('productAlerts lastRuleChange', error)
  return data?.created_at ?? null
}

// ── Describing an item ───────────────────────────────────────────────────────

type Catalogue = {
  byProduct: Map<string, CatalogueProduct>
  variantOf: Map<string, { product: CatalogueProduct; variant: StoredVariantRow }>
}

function indexCatalogue(products: CatalogueProduct[]): Catalogue {
  const byProduct = new Map<string, CatalogueProduct>()
  const variantOf = new Map<string, { product: CatalogueProduct; variant: StoredVariantRow }>()
  for (const p of products) {
    byProduct.set(String(p.shopify_id), p)
    for (const v of p.variants ?? []) {
      if (v.id !== undefined && v.id !== null) variantOf.set(String(v.id), { product: p, variant: v })
    }
  }
  return { byProduct, variantOf }
}

function variantLabel(v: StoredVariantRow | undefined): string | null {
  if (!v) return null
  const parts = [v.option1, v.option2, v.option3].map((o) => (o ?? '').trim()).filter((o) => o && o !== 'Default Title')
  return parts.length ? parts.join(' / ') : null
}

function imageFor(p: CatalogueProduct | undefined, variantRef: string | null): StoredImage | null {
  const images = (p?.images ?? []).filter((i) => i?.src)
  if (!images.length) return null
  const own = variantRef ? images.find((i) => (i.variant_ids ?? []).map(String).includes(variantRef)) : undefined
  return own ?? images[0]
}

// A thumbnail, not the full image: Shopify's CDN resizes on request.
function thumb(src: string | undefined): string | null {
  if (!src) return null
  if (!/cdn\.shopify\.com|\/cdn\/shop\//.test(src)) return src
  return `${src}${src.includes('?') ? '&' : '?'}width=120`
}

type ItemFace = { title: string; variant: string | null; image: string | null; sku: string | null }

function face(cat: Catalogue, productRef: string | null, variantRef: string | null, fallbackTitle: string | null): ItemFace {
  const hit = variantRef ? cat.variantOf.get(variantRef) : undefined
  const product = hit?.product ?? (productRef ? cat.byProduct.get(productRef) : undefined)
  return {
    title: product?.title ?? fallbackTitle ?? 'Unknown item',
    variant: variantLabel(hit?.variant),
    image: thumb(imageFor(product, variantRef)?.src),
    sku: hit?.variant.sku || null,
  }
}

/** What the feed's own data says is missing for an item Google doesn't show. */
function dataGaps(product: CatalogueProduct, variant: StoredVariantRow | undefined, variantRef: string | null): string | null {
  const barcode = (variant ?? product.variants?.[0])?.barcode?.trim() ?? ''
  if (!barcode) return 'No barcode on the item. The feed sends no GTIN unless Mapping takes one from another field.'
  if (!gtinValid(barcode)) return 'The barcode fails the GTIN check digit.'
  const img = imageFor(product, variantRef)
  if (!img) return 'No image on the item.'
  const w = num(img.width)
  const h = num(img.height)
  if (w > 0 && h > 0 && (w < 100 || h < 100)) return `The image is ${w} × ${h} px, below Google's minimum of 100 × 100 px.`
  return null
}

// ── The lists ────────────────────────────────────────────────────────────────

type Context = {
  now: Date
  currency: string
  variantMode: boolean
  cat: Catalogue
  stock: StockResult
  /** Product ids in the feed, or null when every active product is. */
  included: Set<string> | null
  synced: { first: string | null; last: string | null }
}

const inFeed = (ctx: Context, productRef: string) => ctx.included === null || ctx.included.has(productRef)

function dayBefore(iso: string): string {
  return new Date(new Date(`${iso}T00:00:00Z`).getTime() - DAY).toISOString().slice(0, 10)
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((new Date(`${toIso}T00:00:00Z`).getTime() - new Date(`${fromIso}T00:00:00Z`).getTime()) / DAY)
}

/**
 * The catalogue unit an Ads row is about, as the feed's Level setting counts
 * it. A product-level feed is judged per product even when its item ids carry
 * a variant id; a variant-level feed per variant, or per product when the id
 * has no variant in it. Null when the item doesn't match a product in the shop.
 */
type AdsUnit = { key: string; productRef: string; variantRef: string | null }

function adsUnit(ctx: Context, r: ItemTotals): AdsUnit | null {
  if (!r.productRef || !ctx.cat.byProduct.has(r.productRef)) return null
  const variantRef = ctx.variantMode ? r.variantRef : null
  return { key: variantRef ?? r.productRef, productRef: r.productRef, variantRef }
}

function adsStock(ctx: Context, u: AdsUnit): StockRow | undefined {
  return u.variantRef ? ctx.stock.byVariant.get(u.variantRef) : ctx.stock.byProduct.get(u.productRef)
}

function adsFace(ctx: Context, u: AdsUnit, fallbackTitle: string | null): ItemFace {
  return face(ctx.cat, u.productRef, u.variantRef, fallbackTitle)
}

/** "item id" or "item id and 2 more", when a unit is sent under several ids (one per country). */
function idLine(ids: string[]): string {
  return ids.length > 1 ? `${ids[0]} and ${ids.length - 1} more` : (ids[0] ?? '')
}

type Merged = { u: AdsUnit; t: ItemTotals; ids: string[] }

/** Ads totals summed per catalogue unit; spend on items that match no product is counted apart. */
function mergeByUnit(ctx: Context, rows: ItemTotals[], keep: (r: ItemTotals) => boolean): { merged: Map<string, Merged>; unmatchedCost: number } {
  const merged = new Map<string, Merged>()
  let unmatchedCost = 0
  for (const r of rows) {
    if (!keep(r)) continue
    const u = adsUnit(ctx, r)
    if (!u) {
      unmatchedCost += r.cost
      continue
    }
    const cur = merged.get(u.key)
    if (!cur) {
      merged.set(u.key, { u, t: { ...r }, ids: [r.itemId] })
      continue
    }
    const t = cur.t
    t.impressions += r.impressions
    t.clicks += r.clicks
    t.cost += r.cost
    t.roasConversions += r.roasConversions
    t.roasValue += r.roasValue
    t.poasValue += r.poasValue
    cur.ids.push(r.itemId)
  }
  return { merged, unmatchedCost }
}

/** The variants a unit's stock is read from: its own, or all of its product's. */
function unitVariantRefs(ctx: Context, u: AdsUnit): string[] {
  if (u.variantRef) return [u.variantRef]
  const product = ctx.cat.byProduct.get(u.productRef)
  return (product?.variants ?? []).map((v) => (v.id === undefined || v.id === null ? '' : String(v.id))).filter(Boolean)
}

async function lostView(
  ctx: Context,
  db: SupabaseClient,
  feedId: string,
  before: ItemTotals[],
  now: ItemTotals[],
  prev: DateRange,
  cur: DateRange,
  titles: Map<string, string>
): Promise<AlertView | AlertBlocked> {
  if (!ctx.synced.first || ctx.synced.first > prev.from) {
    return {
      key: 'lost',
      blocked: `This list compares two periods of ${LOST_RULE.days} days, so it needs Google Ads data from ${shortDate(prev.from)}. ${ctx.synced.first ? `The data starts on ${shortDate(ctx.synced.first)}.` : 'There is no data yet.'}`,
    }
  }

  const beforeBy = new Map<string, ItemTotals>()
  for (const r of before) beforeBy.set(r.itemId, r)
  const nowBy = new Map<string, number>()
  for (const r of now) nowBy.set(r.itemId, (nowBy.get(r.itemId) ?? 0) + r.impressions)

  const feedBefore = before.reduce((n, r) => n + r.impressions, 0)
  const feedNow = now.reduce((n, r) => n + r.impressions, 0)
  const feedChange = changePct(feedBefore, feedNow)

  // The whole feed counts every item; the list only the shop's own. An item
  // ID that matches no product (deleted, or another shop's) has nothing in
  // the shop to fix, and on a real account it can fill the list (2 Dec. 2026).
  let tooSmall = 0
  let notInShop = 0
  const found: { r: ItemTotals; nowImpr: number; status: 'gone' | 'dropping' }[] = []
  for (const r of beforeBy.values()) {
    if (r.impressions > 0 && r.impressions < LOST_RULE.minBefore) tooSmall++
    const nowImpr = nowBy.get(r.itemId) ?? 0
    const status = classifyLost(r.impressions, nowImpr, feedChange)
    if (!status) continue
    if (!r.productRef || !ctx.cat.byProduct.has(r.productRef)) {
      notInShop++
      continue
    }
    found.push({ r, nowImpr, status })
  }
  const left = [
    tooSmall > 0 ? `${plural(tooSmall, 'item', 'items')} with fewer than ${LOST_RULE.minBefore} impressions in the earlier period` : '',
    notInShop > 0 ? `${plural(notInShop, 'item', 'items')} that lost impressions but whose ID doesn't match a product in the shop` : '',
  ].filter(Boolean)
  found.sort((a, b) => b.r.impressions - b.nowImpr - (a.r.impressions - a.nowImpr))

  // What we know about each item. Stock and the Include / exclude rules have a
  // history, so those two get a date (looked up below, for these items only).
  // Shopify status has none, so it says what is true now.
  type Fact = { kind: 'text'; cell: AlertCell } | { kind: 'outOfFeed' } | { kind: 'outOfStock'; unit: AdsUnit }
  const text = (t: string, tone?: CellTone): Fact => ({ kind: 'text', cell: tone ? { text: t, tone } : { text: t } })
  const fact = (r: ItemTotals): Fact => {
    if (!r.productRef) return text('The item ID doesn\'t match a product in this feed.')
    const product = ctx.cat.byProduct.get(r.productRef)
    if (!product) return text('Not among the shop\'s products any more.')
    if (product.status !== 'active') return text(`Set to ${product.status ?? 'inactive'} in Shopify.`)
    if (!inFeed(ctx, String(product.shopify_id))) return { kind: 'outOfFeed' }
    const u = adsUnit(ctx, r)
    const s = u ? adsStock(ctx, u) : undefined
    if (u && s && !s.sellable) return { kind: 'outOfStock', unit: u }
    const titled = titles.get(r.productRef)
    if (titled) return text(`New title from AI Titles on ${shortDate(titled)}.`)
    return text('In stock and in the feed. Check Merchant Center.', 'strong')
  }
  const facts = found.map(({ r }) => fact(r))

  const stockUnits = new Map<string, string[]>()
  for (const f of facts) if (f.kind === 'outOfStock') stockUnits.set(f.unit.key, unitVariantRefs(ctx, f.unit))
  let outSince = new Map<string, string>()
  let ruleChange: string | null = null
  try {
    ;[outSince, ruleChange] = await Promise.all([
      stockUnits.size ? outOfStockSince(db, feedId, stockUnits) : Promise.resolve(new Map<string, string>()),
      // Only a change inside the two periods can explain the drop.
      facts.some((f) => f.kind === 'outOfFeed') ? lastRuleChange(db, feedId, prev.from) : Promise.resolve(null),
    ])
  } catch (err) {
    // The dates are extra: without them the notes say what is true now.
    console.error('[productAlerts] dates for Lost visibility:', err)
  }

  const reason = (f: Fact): AlertCell => {
    if (f.kind === 'text') return f.cell
    if (f.kind === 'outOfFeed') {
      const when = ruleChange ? ` The rules changed on ${shortDate(ruleChange)}.` : ''
      return { text: `Not in the feed now: a rule on Include / exclude takes it out.${when}` }
    }
    const at = outSince.get(f.unit.key)
    return { text: at ? `Out of stock since ${shortDate(at)}.` : 'Out of stock now.' }
  }

  const rows: AlertRow[] = found.map(({ r, nowImpr, status }, i) => {
    const f = face(ctx.cat, r.productRef, ctx.variantMode ? r.variantRef : null, r.productTitle)
    const change = changePct(r.impressions, nowImpr)
    return {
      key: r.itemId,
      title: f.title,
      variant: f.variant,
      sub: r.itemId,
      image: f.image,
      group: status,
      cells: [
        status === 'gone' ? { text: 'Gone', pill: 'red' } : { text: 'Dropping', pill: 'blue' },
        { text: formatInt(r.impressions) },
        { text: formatInt(nowImpr), tone: 'strong' },
        { text: `${change}%`, tone: 'red' },
        { text: `${change - feedChange} pts`, tone: 'muted' },
        reason(facts[i]),
      ],
    }
  })

  const gone = rows.filter((r) => r.group === 'gone').length
  const dropping = rows.length - gone
  const lostTotal = found.reduce((n, f) => n + f.r.impressions - f.nowImpr, 0)
  const bar = Math.max(-LOST_RULE.dropPct, LOST_RULE.beyondFeedPts - feedChange)

  return {
    key: 'lost',
    count: rows.length,
    rule: `The last ${LOST_RULE.days} days against the ${LOST_RULE.days} days before, up to yesterday. Only items with ${LOST_RULE.minBefore} or more impressions before.`,
    stats: [
      { label: 'Gone', value: formatInt(gone), small: `${gone === 1 ? 'item' : 'items'} with less than ${pct(LOST_RULE.goneShare)} of the impressions left`, red: gone > 0 },
      { label: 'Dropping', value: formatInt(dropping), small: `down ${-LOST_RULE.dropPct}% or more, well beyond the feed` },
      { label: 'Whole feed', value: `${feedChange > 0 ? '+' : ''}${feedChange}%`, small: `impressions, same two periods. So an item must fall ${bar}% to count as dropping` },
    ],
    chips: [
      { key: 'all', label: `All ${formatInt(rows.length)}` },
      { key: 'gone', label: `Gone ${formatInt(gone)}` },
      { key: 'dropping', label: `Dropping ${formatInt(dropping)}` },
    ],
    columns: [
      { label: 'Status', short: '', align: 'left', kind: 'pill' },
      { label: `${shortDate(prev.from)} → ${shortDate(prev.to)}`, short: 'Before', align: 'right', kind: 'num' },
      { label: `${shortDate(cur.from)} → ${shortDate(cur.to)}`, short: 'Now', align: 'right', kind: 'num' },
      { label: 'Change', short: 'Change', align: 'right', kind: 'num' },
      { label: 'Vs. whole feed', short: 'Vs. feed', align: 'right', kind: 'num' },
      { label: 'What we know', short: '', align: 'left', kind: 'note' },
    ],
    rows: rows.slice(0, MAX_ROWS),
    title: 'Lost visibility',
    note: `${formatInt(lostTotal)} impressions lost, sorted by impressions lost`,
    foot: left.length ? `Not on the list: ${left.join(', and ')}.` : null,
    none: 'No item has lost its visibility. Every item with enough impressions is holding up against the feed.',
    urgent: gone,
  }
}

function runningView(ctx: Context, recent: ItemTotals[]): AlertView {
  const { merged } = mergeByUnit(ctx, recent, (r) => r.cost > 0)

  type Hit = Merged & { s: StockRow; days: number | null; urgent: boolean }
  const hits: Hit[] = []
  let fewClicks = 0
  for (const m of merged.values()) {
    const s = adsStock(ctx, m.u)
    // Untracked stock, or stock that can be oversold, never runs out; nor does
    // a product with one such variant.
    if (!s || s.quantity === null || s.quantity <= 0 || s.variantsConstrained < s.variantsTotal) continue
    // Whole days, so the status and the "Days left" column always agree.
    const days = s.daysOfStock === null ? null : Math.floor(s.daysOfStock)
    if (days !== null) {
      if (days > RUNNING_RULE.maxDays) continue
      hits.push({ ...m, s, days, urgent: days <= RUNNING_RULE.urgentDays })
    } else if (s.quantity <= RUNNING_RULE.fewLeft && s.sampleUnits > 0) {
      // Few left and selling, but too slowly to set a pace. One that hasn't
      // sold at all isn't running out: on a shop of single bottles that rule
      // listed 345 items (BWH, 2 Dec. 2026). Nor is one shoppers hardly click.
      if (m.t.clicks < RUNNING_RULE.minClicksWithoutPace) {
        fewClicks++
        continue
      }
      hits.push({ ...m, s, days, urgent: true })
    }
  }
  hits.sort((a, b) => (a.days ?? -1) - (b.days ?? -1))

  const others = (u: AdsUnit, s: StockRow): AlertCell => {
    if (!u.variantRef) {
      if (s.variantsTotal <= 1) return { text: 'No other variants.' }
      return { text: `${s.variantsSellable} of ${s.variantsTotal} variants in stock.` }
    }
    const product = ctx.cat.byProduct.get(u.productRef)
    const siblings = (product?.variants ?? []).map((v) => String(v.id)).filter((id) => id !== u.variantRef)
    if (!siblings.length) return { text: 'The only variant.' }
    const stocked = siblings.map((id) => ctx.stock.byVariant.get(id)).filter((x): x is StockRow => !!x && x.sellable)
    const units = stocked.reduce((n, x) => n + (x.quantity ?? 0), 0)
    if (!stocked.length) return { text: `The other ${plural(siblings.length, 'variant is', 'variants are')} out of stock.`, tone: 'strong' }
    return { text: `${plural(stocked.length, 'other variant has', 'other variants have')} ${formatInt(units)} in stock.` }
  }

  const rows: AlertRow[] = hits.map(({ u, t, ids, s, days, urgent }) => {
    const f = adsFace(ctx, u, t.productTitle)
    return {
      key: u.key,
      title: f.title,
      variant: f.variant,
      sub: idLine(ids),
      image: f.image,
      group: urgent ? 'soon' : 'later',
      cells: [
        days === null
          ? { text: `${RUNNING_RULE.fewLeft} or fewer left`, pill: 'red' }
          : urgent
            ? { text: `${RUNNING_RULE.urgentDays} days or less`, pill: 'red' }
            : { text: `${RUNNING_RULE.urgentDays + 1} to ${RUNNING_RULE.maxDays} days`, pill: 'blue' },
        { text: formatInt(s.quantity ?? 0) },
        s.unitsPerDay === null ? { text: 'Too few sales', tone: 'muted' } : { text: s.unitsPerDay.toFixed(1) },
        days === null ? { text: 'Unknown', tone: 'muted' } : { text: plural(days, 'day', 'days'), tone: urgent ? 'red' : 'strong' },
        { text: formatMoney(t.cost, ctx.currency) },
        others(u, s),
      ],
    }
  })

  const soon = rows.filter((r) => r.group === 'soon').length
  const spend = hits.reduce((n, h) => n + h.t.cost, 0)
  return {
    key: 'running',
    count: rows.length,
    rule: `Items with ad spend in the last ${RUNNING_RULE.spendDays} days whose stock lasts ${RUNNING_RULE.maxDays} days or less at the current sales pace.`,
    stats: [
      { label: `Within ${RUNNING_RULE.urgentDays} days`, value: formatInt(soon), small: `including items with ${RUNNING_RULE.fewLeft} or fewer left that sell, but too rarely to set a pace`, red: soon > 0 },
      { label: `${RUNNING_RULE.urgentDays + 1} to ${RUNNING_RULE.maxDays} days`, value: formatInt(rows.length - soon), small: 'at the current sales pace' },
      { label: 'Ad spend on these', value: formatMoney(spend, ctx.currency), small: `last ${RUNNING_RULE.spendDays} days` },
    ],
    chips: [
      { key: 'all', label: `All ${formatInt(rows.length)}` },
      { key: 'soon', label: `${RUNNING_RULE.urgentDays} days or less ${formatInt(soon)}` },
      { key: 'later', label: `${RUNNING_RULE.urgentDays + 1} to ${RUNNING_RULE.maxDays} days ${formatInt(rows.length - soon)}` },
    ],
    columns: [
      { label: 'Status', short: '', align: 'left', kind: 'pill' },
      { label: 'In stock', short: 'In stock', align: 'right', kind: 'num' },
      { label: 'Sold per day', short: 'Per day', align: 'right', kind: 'num' },
      { label: 'Days left', short: 'Days left', align: 'right', kind: 'num' },
      { label: `Ad spend, ${RUNNING_RULE.spendDays} days`, short: 'Ad spend', align: 'right', kind: 'num' },
      { label: ctx.variantMode ? 'Other variants' : 'Variants', short: '', align: 'left', kind: 'note' },
    ],
    rows: rows.slice(0, MAX_ROWS),
    title: 'Running out',
    note: 'Sorted by days left',
    foot: [
      `The sales pace is the last ${ctx.stock.velocityDays} days of Shopify orders, when at least ${MIN_VELOCITY_UNITS} units have sold.`,
      `With fewer sales, an item is listed when ${RUNNING_RULE.fewLeft} or fewer are left and it had at least ${RUNNING_RULE.minClicksWithoutPace} clicks in the ${RUNNING_RULE.spendDays} days.`,
      `Stock that isn't tracked, or can be oversold, is left out.`,
      fewClicks > 0
        ? `Not on the list: ${plural(fewClicks, 'item', 'items')} with ${RUNNING_RULE.fewLeft} or fewer left but fewer than ${RUNNING_RULE.minClicksWithoutPace} clicks.`
        : '',
    ]
      .filter(Boolean)
      .join(' '),
    none: `Nothing with ad spend runs out within ${RUNNING_RULE.maxDays} days at the current pace.`,
    urgent: soon,
  }
}

/** One unit of the catalogue as the feed's Level setting counts it. */
type Unit = { product: CatalogueProduct; variant: StoredVariantRow | undefined; ref: string; productRef: string }

function units(ctx: Context): Unit[] {
  const out: Unit[] = []
  for (const p of ctx.cat.byProduct.values()) {
    if (p.status !== 'active' || !inFeed(ctx, String(p.shopify_id))) continue
    if (ctx.variantMode) {
      for (const v of p.variants ?? []) {
        if (v.id === undefined || v.id === null) continue
        out.push({ product: p, variant: v, ref: String(v.id), productRef: String(p.shopify_id) })
      }
    } else {
      out.push({ product: p, variant: undefined, ref: String(p.shopify_id), productRef: String(p.shopify_id) })
    }
  }
  return out
}

function unitStock(ctx: Context, u: Unit): StockRow | undefined {
  return ctx.variantMode ? ctx.stock.byVariant.get(u.ref) : ctx.stock.byProduct.get(u.productRef)
}

type Shown = { impressions: number; clicks: number }

/**
 * Impressions and clicks per catalogue unit. In a variant-level feed, an item
 * id without a variant in it counts for every variant of its product: the
 * data can't say which one Google showed, and "shown" is the safer reading.
 */
function unitShown(ctx: Context, rows: ItemTotals[]): (u: Unit) => Shown {
  const byRef = new Map<string, Shown>()
  const productOnly = new Map<string, Shown>()
  const add = (map: Map<string, Shown>, ref: string, r: ItemTotals) => {
    const cur = map.get(ref) ?? { impressions: 0, clicks: 0 }
    map.set(ref, { impressions: cur.impressions + r.impressions, clicks: cur.clicks + r.clicks })
  }
  for (const r of rows) {
    if (!ctx.variantMode) {
      if (r.productRef) add(byRef, r.productRef, r)
    } else if (r.variantRef) add(byRef, r.variantRef, r)
    else if (r.productRef) add(productOnly, r.productRef, r)
  }
  return (u) => {
    const own = byRef.get(u.ref) ?? { impressions: 0, clicks: 0 }
    const shared = ctx.variantMode ? productOnly.get(u.productRef) : undefined
    return shared ? { impressions: own.impressions + shared.impressions, clicks: own.clicks + shared.clicks } : own
  }
}

function unitFace(ctx: Context, u: Unit): ItemFace {
  return face(ctx.cat, u.productRef, ctx.variantMode ? u.ref : null, u.product.title)
}

function priceOf(u: Unit): number | null {
  const raw = (u.variant ?? u.product.variants?.[0])?.price
  const n = Number(raw)
  return raw != null && Number.isFinite(n) ? n : null
}

/**
 * The last day before `window` each unit had an impression: a date, null for
 * never (in the synced data), or absent when it wasn't looked up. One summary
 * over the history finds which units were shown at all and under which item
 * ids; only those get a date, one small query each (newest row first, so ties
 * on a date don't matter).
 */
const MAX_DATE_LOOKUPS = 200
/** How far back "Last shown" looks: the summary re-aggregates its range on every page, so it is kept short. */
const LAST_SHOWN_LOOKBACK_DAYS = 180

/** The first day "Last shown" looks at: the lookback, or where the Ads data starts if that is later. */
function lastShownSince(ctx: Context, window: DateRange): string | null {
  const first = ctx.synced.first
  if (!first) return null
  const floor = new Date(new Date(`${window.from}T00:00:00Z`).getTime() - LAST_SHOWN_LOOKBACK_DAYS * DAY).toISOString().slice(0, 10)
  return first > floor ? first : floor
}

// A column, not the page: if the lookup fails or runs out of time, the dates
// show as "—" and the list itself still loads.
async function lastShown(db: SupabaseClient, feedId: string, ctx: Context, list: Unit[], window: DateRange): Promise<Map<string, string | null>> {
  try {
    return await readLastShown(db, feedId, ctx, list, window)
  } catch (e) {
    console.error('productAlerts lastShown', e)
    return new Map()
  }
}

async function readLastShown(db: SupabaseClient, feedId: string, ctx: Context, list: Unit[], window: DateRange): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  if (!list.length) return out
  const since = lastShownSince(ctx, window)
  if (!since || since >= window.from) {
    for (const u of list) out.set(u.ref, null)
    return out
  }

  const history = await itemTotals(db, feedId, { from: since, to: dayBefore(window.from) }, { roas: [], poas: [] })
  const idsBy = new Map<string, Set<string>>()
  const addId = (ref: string, id: string) => {
    const set = idsBy.get(ref) ?? new Set<string>()
    set.add(id)
    idsBy.set(ref, set)
  }
  for (const r of history) {
    if (r.impressions <= 0) continue
    if (!ctx.variantMode) {
      if (r.productRef) addId(r.productRef, r.itemId)
    } else if (r.variantRef) addId(r.variantRef, r.itemId)
    else if (r.productRef) {
      for (const v of ctx.cat.byProduct.get(r.productRef)?.variants ?? []) addId(String(v.id), r.itemId)
    }
  }

  const toLookUp = list.filter((u) => {
    if (idsBy.has(u.ref)) return true
    out.set(u.ref, null)
    return false
  })
  const capped = toLookUp.slice(0, MAX_DATE_LOOKUPS)
  for (let i = 0; i < capped.length; i += 10) {
    await Promise.all(
      capped.slice(i, i + 10).map(async (u) => {
        const ids = [...(idsBy.get(u.ref) ?? [])].slice(0, 100)
        const { data, error } = await db
          .from('google_ads_product_daily')
          .select('date')
          .eq('feed_id', feedId)
          .in('item_id', ids)
          .gt('impressions', 0)
          .gte('date', since)
          .lt('date', window.from)
          .order('date', { ascending: false })
          .limit(1)
        if (error) dbError('productAlerts lastShown', error)
        const date = (data?.[0] as { date?: string } | undefined)?.date
        if (date) out.set(u.ref, date)
      })
    )
  }
  return out
}

async function neverView(ctx: Context, db: SupabaseClient, feedId: string, last30: ItemTotals[]): Promise<AlertView | AlertBlocked> {
  const window = windowRange(NEVER_RULE.windowDays, ctx.now)
  if (!ctx.synced.first || ctx.synced.first > window.from) {
    return {
      key: 'never',
      blocked: `This list needs ${NEVER_RULE.windowDays} days of Google Ads data, from ${shortDate(window.from)}. ${ctx.synced.first ? `The data starts on ${shortDate(ctx.synced.first)}.` : 'There is no data yet.'}`,
    }
  }
  const shown = unitShown(ctx, last30)
  const hits: { u: Unit; s: StockRow | undefined; gap: string | null }[] = []
  let outOfStock = 0
  for (const u of units(ctx)) {
    if (!u.product.published_at || daysAgo(u.product.published_at, ctx.now) < NEVER_RULE.minAgeDays) continue
    if (shown(u).impressions > 0) continue
    const s = unitStock(ctx, u)
    if (!s || !s.sellable) {
      outOfStock++
      continue
    }
    hits.push({ u, s, gap: dataGaps(u.product, u.variant, ctx.variantMode ? u.ref : null) })
  }
  hits.sort((a, b) => String(a.u.product.published_at).localeCompare(String(b.u.product.published_at)))
  const listed = hits.slice(0, MAX_ROWS)
  const last = await lastShown(db, feedId, ctx, listed.map((h) => h.u), window)

  const rows: AlertRow[] = listed.map(({ u, s, gap }) => {
    const f = unitFace(ctx, u)
    const seen = last.get(u.ref)
    const price = priceOf(u)
    return {
      key: u.ref,
      title: f.title,
      variant: f.variant,
      sub: f.sku,
      image: f.image,
      group: gap ? 'fix' : 'ok',
      cells: [
        { text: shortDate(String(u.product.published_at)) },
        s?.quantity === null || s === undefined ? { text: 'Not tracked', tone: 'muted' } : { text: formatInt(s.quantity) },
        { text: price === null ? '—' : formatMoney(price, ctx.currency) },
        seen ? { text: shortDate(seen) } : seen === null ? { text: 'Never', tone: 'muted' } : { text: '—', tone: 'muted' },
        gap ? { text: gap } : { text: 'Barcode and image look fine. Check Merchant Center.', tone: 'strong' },
      ],
    }
  })

  const fix = hits.filter((h) => h.gap).length
  const products = new Set(hits.map((h) => h.u.productRef)).size
  // Per variant, how many products they come from; per product that would
  // repeat the first number, so it shows what stock leaves out instead.
  const second: AlertStat = ctx.variantMode
    ? { label: 'Products', value: formatInt(products), small: `the ${plural(hits.length, 'variant', 'variants')} come from ${plural(products, 'product', 'products')}` }
    : { label: 'Out of stock', value: formatInt(outOfStock), small: 'not shown either, but stock explains those' }
  return {
    key: 'never',
    count: hits.length,
    rule: `Items published ${NEVER_RULE.minAgeDays} days ago or more that are in the feed and in stock, with no impressions in the last ${NEVER_RULE.windowDays} days.`,
    stats: [
      { label: 'Items', value: formatInt(hits.length), small: `in stock, no impressions in ${NEVER_RULE.windowDays} days` },
      second,
      { label: 'Missing data in the feed', value: formatInt(fix), small: `barcode or image. The other ${formatInt(hits.length - fix)} look complete` },
    ],
    chips: [
      { key: 'all', label: `All ${formatInt(hits.length)}` },
      { key: 'fix', label: `Missing data ${formatInt(fix)}` },
      { key: 'ok', label: `Nothing missing ${formatInt(hits.length - fix)}` },
    ],
    columns: [
      { label: 'Published', short: 'Published', align: 'left', kind: 'text' },
      { label: 'In stock', short: 'In stock', align: 'right', kind: 'num' },
      { label: 'Price', short: 'Price', align: 'right', kind: 'num' },
      { label: 'Last shown', short: 'Last shown', align: 'right', kind: 'num' },
      { label: 'What we know', short: '', align: 'left', kind: 'note' },
    ],
    rows,
    title: 'Never shown',
    note: hits.length > MAX_ROWS ? `The first ${formatInt(MAX_ROWS)}, oldest first` : 'Sorted by publish date, oldest first',
    foot: [
      `Last shown looks back to ${shortDate(lastShownSince(ctx, window) ?? ctx.synced.first)}.`,
      outOfStock > 0 ? `Not on the list: ${plural(outOfStock, 'item', 'items')} out of stock right now. Stock explains those.` : '',
    ]
      .filter(Boolean)
      .join(' '),
    none: `Every item in stock has been shown in the last ${NEVER_RULE.windowDays} days.`,
  }
}

function newView(ctx: Context, last30: ItemTotals[]): AlertView | AlertBlocked {
  const first = ctx.synced.first
  if (!first) return { key: 'new', blocked: 'This list needs Google Ads data. There is no data yet.' }
  const shown = unitShown(ctx, last30)
  const all: { u: Unit; impressions: number; clicks: number; age: number }[] = []
  let beforeData = 0
  for (const u of units(ctx)) {
    if (!u.product.published_at) continue
    const age = daysAgo(u.product.published_at, ctx.now)
    if (age < NEW_RULE.minAgeDays || age > NEW_RULE.maxAgeDays) continue
    const s = unitStock(ctx, u)
    if (!s || !s.sellable) continue
    // "So far" must start at the launch: an item published before the Ads data
    // starts would look slower than it is.
    if (u.product.published_at.slice(0, 10) < first) {
      beforeData++
      continue
    }
    const m = shown(u)
    all.push({ u, impressions: m.impressions, clicks: m.clicks, age })
  }
  const sorted = all.map((a) => a.impressions).sort((a, b) => a - b)
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null
  const limit = newItemLimit(median, all.length)
  const compared = median !== null && all.length >= NEW_RULE.minItemsToCompare
  const slow = all
    .filter((a) => a.impressions < limit)
    .map((a) => ({ ...a, gap: dataGaps(a.u.product, a.u.variant, ctx.variantMode ? a.u.ref : null) }))
    .sort((a, b) => b.age - a.age)

  const rows: AlertRow[] = slow.slice(0, MAX_ROWS).map(({ u, impressions, clicks, age, gap }) => {
    const f = unitFace(ctx, u)
    return {
      key: u.ref,
      title: f.title,
      variant: f.variant,
      sub: f.sku,
      image: f.image,
      group: gap ? 'fix' : 'ok',
      cells: [
        { text: shortDate(String(u.product.published_at)) },
        { text: plural(age, 'day', 'days') },
        { text: formatInt(impressions), tone: 'strong' },
        { text: formatInt(clicks) },
        gap ? { text: gap } : { text: 'Barcode and image look fine. Google can take a few days to learn where to show a new item.' },
      ],
    }
  })

  const fix = slow.filter((a) => a.gap).length
  const foot = [
    all.length > slow.length ? `Not on the list: ${plural(all.length - slow.length, 'new item', 'new items')} that already have ${limit} or more impressions.` : '',
    beforeData > 0 ? `${plural(beforeData, 'new item was', 'new items were')} published before the Google Ads data starts on ${shortDate(first)}, so they can't be judged yet.` : '',
  ]
    .filter(Boolean)
    .join(' ')

  return {
    key: 'new',
    count: slow.length,
    rule: `Items published ${NEW_RULE.minAgeDays} to ${NEW_RULE.maxAgeDays} days ago that are in the feed and in stock, with fewer than ${plural(limit, 'impression', 'impressions')} so far${compared ? `: half of what a typical new item in this feed has, and at most ${NEW_RULE.maxImpressions}` : ''}.`,
    stats: [
      { label: 'Items', value: formatInt(slow.length), small: `under ${plural(limit, 'impression', 'impressions')} so far` },
      { label: 'New items in the period', value: formatInt(all.length), small: `published ${NEW_RULE.minAgeDays} to ${NEW_RULE.maxAgeDays} days ago, in stock` },
      { label: 'Typical new item', value: median === null ? '—' : formatInt(median), small: 'impressions so far (the median)' },
    ],
    chips: [
      { key: 'all', label: `All ${formatInt(slow.length)}` },
      { key: 'fix', label: `Missing data ${formatInt(fix)}` },
      { key: 'ok', label: `Nothing missing ${formatInt(slow.length - fix)}` },
    ],
    columns: [
      { label: 'Published', short: 'Published', align: 'left', kind: 'text' },
      { label: 'Days live', short: 'Days live', align: 'right', kind: 'num' },
      { label: 'Impressions so far', short: 'Impressions', align: 'right', kind: 'num' },
      { label: 'Clicks', short: 'Clicks', align: 'right', kind: 'num' },
      { label: 'What we know', short: '', align: 'left', kind: 'note' },
    ],
    rows,
    title: 'New, slow start',
    note: 'Sorted by days live',
    foot: foot || null,
    none: `Every new item has ${plural(limit, 'impression', 'impressions')} or more, or there are no new items in the period.`,
  }
}

function marginView(ctx: Context, last30: ItemTotals[], costs: Map<string, number>, settings: GoogleAdsFeedSettings, actions: ActionChoice): AlertView | AlertBlocked {
  if (!actions.roas.length) {
    return { key: 'margin', blocked: 'This list compares margin with ROAS, so it needs to know which conversion action counts as revenue. Choose it on Performance.', action: { path: 'google-ads', label: 'Open Performance' } }
  }
  // The same net-price basis as the margin column on Performance (getProductMargins).
  const basis = vatBasis(settings)
  const divisor = basis?.pricesIncludeVat && basis.rate > 0 ? 1 + basis.rate / 100 : 1
  const knownUplift = vatUplift(settings.conversion_value_includes_vat, settings.vat_rate)
  const uplift = knownUplift ?? 1

  // Net price and cost for a unit: the variant's own, or for a product the
  // average over its costed variants (so the row reads as one unit, and the
  // margin is the same as getProductMargins').
  const economics = (u: AdsUnit): { price: number; cost: number } | null => {
    const variants = u.variantRef
      ? [ctx.cat.variantOf.get(u.variantRef)?.variant].filter((v): v is StoredVariantRow => !!v)
      : (ctx.cat.byProduct.get(u.productRef)?.variants ?? [])
    let price = 0
    let cost = 0
    let n = 0
    for (const v of variants) {
      const c = costs.get(String(v.id))
      const p = Number(v.price)
      if (c === undefined || !Number.isFinite(p) || p <= 0) continue
      price += p / divisor
      cost += c
      n++
    }
    return n > 0 ? { price: price / n, cost: cost / n } : null
  }

  // The feed's average margin, over every costed variant.
  let feedPrice = 0
  let feedCost = 0
  for (const [variantRef, cost] of costs) {
    const p = Number(ctx.cat.variantOf.get(variantRef)?.variant.price)
    if (!Number.isFinite(p) || p <= 0) continue
    feedPrice += p / divisor
    feedCost += cost
  }
  const feedMargin = feedPrice > 0 ? (feedPrice - feedCost) / feedPrice : null

  const { merged } = mergeByUnit(ctx, last30, (r) => r.cost > 0)
  let noCost = 0
  const hits: (Merged & { price: number; cost: number; margin: number })[] = []
  for (const m of merged.values()) {
    const e = economics(m.u)
    if (!e) {
      noCost++
      continue
    }
    const margin = (e.price - e.cost) / e.price
    if (margin < MARGIN_RULE.low) hits.push({ ...m, ...e, margin })
  }
  hits.sort((a, b) => a.margin - b.margin)

  let result = 0
  const rows: AlertRow[] = hits.map(({ u, t, ids, price, cost, margin }) => {
    const f = adsFace(ctx, u, t.productTitle)
    // Revenue on the margin's basis (ex VAT), times the margin.
    const grossProfit = (t.roasValue / uplift) * margin
    const profit = grossProfit - t.cost
    result += profit
    const roas = t.cost > 0 ? t.roasValue / t.cost : null
    const breakEven = breakEvenRoas(margin, uplift)
    const veryLow = margin < MARGIN_RULE.veryLow
    return {
      key: u.key,
      title: f.title,
      variant: f.variant,
      sub: idLine(ids),
      image: f.image,
      group: veryLow ? 'under20' : 'under30',
      cells: [
        { text: formatMoney(price, ctx.currency) },
        { text: formatMoney(cost, ctx.currency) },
        { text: formatMoney(price - cost, ctx.currency) },
        { text: pct(margin), tone: veryLow ? 'red' : 'strong' },
        { text: breakEven === null ? 'None' : breakEven.toFixed(2), tone: breakEven === null ? 'red' : undefined },
        { text: roas === null ? '—' : roas.toFixed(2), tone: roas !== null && breakEven !== null && roas < breakEven ? 'red' : undefined },
        { text: money2(t.clicks > 0 ? t.cost / t.clicks : null, ctx.currency) },
        { text: money2(t.clicks > 0 ? grossProfit / t.clicks : null, ctx.currency), tone: 'muted' },
        { text: formatMoney(profit, ctx.currency), tone: profit < 0 ? 'red' : 'green' },
      ],
    }
  })

  const veryLow = rows.filter((r) => r.group === 'under20').length
  const foot = [
    !ctx.variantMode && rows.length > 0 ? 'Price and cost price are the average over the product\'s variants that have a cost price.' : '',
    noCost > 0 ? `Not on the list: ${plural(noCost, 'item', 'items')} with ad spend but no cost price in Shopify.` : '',
    basis ? '' : 'Prices are used as entered, because Settings doesn\'t say whether prices include VAT.',
    knownUplift === null ? 'ROAS is read as ex VAT, because Settings doesn\'t say whether conversion values include VAT.' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return {
    key: 'margin',
    count: rows.length,
    rule: `Items with ad spend in the last ${MARGIN_RULE.windowDays} days and a margin under ${pct(MARGIN_RULE.low)}, from the price ex VAT and the cost price in Shopify. Each row shows the ROAS the item needs to break even on ads (a POAS of 1).`,
    stats: [
      { label: `Margin under ${pct(MARGIN_RULE.veryLow)}`, value: formatInt(veryLow), small: 'the contribution is less than a fifth of the price', red: veryLow > 0 },
      { label: `Margin ${pct(MARGIN_RULE.veryLow).replace('%', '')} to ${pct(MARGIN_RULE.low)}`, value: formatInt(rows.length - veryLow), small: 'needs a high ROAS before the ads pay off' },
      { label: 'Feed average', value: feedMargin === null ? '—' : pct(feedMargin), small: 'margin on the items that have a cost price' },
      { label: 'Profit after ads', value: formatMoney(result, ctx.currency), small: `last ${MARGIN_RULE.windowDays} days, on these ${plural(rows.length, 'item', 'items')}`, red: result < 0 },
    ],
    chips: [
      { key: 'all', label: `All ${formatInt(rows.length)}` },
      { key: 'under20', label: `Under ${pct(MARGIN_RULE.veryLow)} ${formatInt(veryLow)}` },
      { key: 'under30', label: `${pct(MARGIN_RULE.veryLow).replace('%', '')} to ${pct(MARGIN_RULE.low)} ${formatInt(rows.length - veryLow)}` },
    ],
    columns: [
      { label: 'Price', short: 'Price', align: 'right', kind: 'num' },
      { label: 'Cost price', short: 'Cost price', align: 'right', kind: 'num' },
      { label: 'Contribution', short: 'Contribution', align: 'right', kind: 'num' },
      { label: 'Margin', short: 'Margin', align: 'right', kind: 'num' },
      { label: 'Break-even ROAS', short: 'Break-even ROAS', align: 'right', kind: 'num' },
      { label: 'ROAS', short: 'ROAS', align: 'right', kind: 'num' },
      { label: 'CPC', short: 'CPC', align: 'right', kind: 'num' },
      { label: 'Break-even CPC', short: 'Break-even CPC', align: 'right', kind: 'num' },
      { label: 'Profit after ads', short: 'Profit after ads', align: 'right', kind: 'num' },
    ],
    rows: rows.slice(0, MAX_ROWS),
    title: 'Low margin',
    note: 'Sorted by margin, lowest first',
    foot: foot || null,
    none: `No item with ad spend has a margin under ${pct(MARGIN_RULE.low)}.`,
  }
}

// ── Wasted spend: the three rules of the old Wasted spend page ───────────────

export const WASTE_RULE = { windowDays: 30 } as const

const WASTE_LABEL = { stock: 'Out of stock now', none: 'No revenue', loss: 'Selling at a loss' } as const
type WasteGroup = keyof typeof WASTE_LABEL

/**
 * Ad spend that gives nothing back: no revenue at all, sales that don't cover
 * the ad spend (needs a gross profit action), or an item that is out of stock
 * right now. The same three rules as the old Wasted spend page, now per item
 * like the other Ads tabs. An item that matches more than one is listed once,
 * under the first of: out of stock now, no revenue, selling at a loss.
 */
function wasteView(ctx: Context, last30: ItemTotals[], actions: ActionChoice): AlertView | AlertBlocked {
  if (!actions.roas.length) {
    return { key: 'waste', blocked: 'Wasted spend is ad spend without revenue, so this list needs to know which conversion action counts as revenue. Choose it on Performance.', action: { path: 'google-ads', label: 'Open Performance' } }
  }
  const poasTracked = actions.poas.length > 0
  const totalSpend = last30.reduce((n, r) => n + r.cost, 0)
  const { merged, unmatchedCost } = mergeByUnit(ctx, last30, (r) => r.cost > 0)

  const hits: (Merged & { group: WasteGroup })[] = []
  for (const m of merged.values()) {
    const s = adsStock(ctx, m.u)
    // FORWARD-LOOKING: stock is what it is NOW, the spend is the whole window.
    // The claim is "this spends on something that can't be bought today".
    if (s && !s.sellable) hits.push({ ...m, group: 'stock' })
    else if (m.t.roasConversions === 0) hits.push({ ...m, group: 'none' })
    else if (poasTracked && m.t.poasValue - m.t.cost < 0) hits.push({ ...m, group: 'loss' })
  }
  hits.sort((a, b) => b.t.cost - a.t.cost)

  const rows: AlertRow[] = hits.map(({ u, t, ids, group }) => {
    const f = adsFace(ctx, u, t.productTitle)
    const diff = t.poasValue - t.cost
    const tail: AlertCell[] = poasTracked
      ? [
          { text: formatMoney(t.poasValue, ctx.currency) },
          { text: `${diff < 0 ? '−' : '+'}${formatMoney(Math.abs(diff), ctx.currency)}`, tone: diff < 0 ? 'red' : 'green' },
        ]
      : [
          { text: formatMoney(t.roasValue, ctx.currency) },
          { text: t.cost > 0 ? (t.roasValue / t.cost).toFixed(2) : '—' },
        ]
    return {
      key: u.key,
      title: f.title,
      variant: f.variant,
      sub: idLine(ids),
      image: f.image,
      group,
      cells: [
        { text: WASTE_LABEL[group], pill: group === 'stock' ? 'red' : 'blue' },
        { text: formatInt(t.clicks) },
        { text: formatMoney(t.cost, ctx.currency), tone: 'strong' },
        ...tail,
      ],
    }
  })

  const count = (g: WasteGroup) => hits.filter((h) => h.group === g).length
  const spend = hits.reduce((n, h) => n + h.t.cost, 0)
  const [stock, none, loss] = [count('stock'), count('none'), count('loss')]
  const parts = [
    `${formatInt(none)} with no revenue`,
    poasTracked ? `${formatInt(loss)} selling at a loss` : '',
    `${formatInt(stock)} out of stock now`,
  ].filter(Boolean)
  const stockTime = ctx.stock.syncedAt ? formatWhen(ctx.stock.syncedAt, ctx.now) : ''
  const foot = [
    stockTime ? `Stock is from ${stockTime}. Spend covers the whole period, so some of the spend on an out-of-stock item was made while it was in stock.` : '',
    poasTracked ? '' : 'No gross profit action is selected, so items selling at a loss can\'t be found.',
    unmatchedCost > 0 ? `${formatMoney(unmatchedCost, ctx.currency)} went to item IDs that don't match a product in the shop and isn't counted.` : '',
  ]
    .filter(Boolean)
    .join(' ')

  const profitColumns: AlertColumn[] = poasTracked
    ? [
        { label: 'Gross profit', short: 'Gross profit', align: 'right', kind: 'num' },
        { label: 'Profit − spend', short: 'Profit − spend', align: 'right', kind: 'num' },
      ]
    : [
        { label: 'Revenue', short: 'Revenue', align: 'right', kind: 'num' },
        { label: 'ROAS', short: 'ROAS', align: 'right', kind: 'num' },
      ]

  return {
    key: 'waste',
    count: rows.length,
    rule: `Last ${WASTE_RULE.windowDays} days. Ad spend with no revenue${poasTracked ? ', sales that don\'t cover the ad spend' : ''}, and items that are out of stock right now.`,
    stats: [
      { label: 'Ad spend on these', value: formatMoney(spend, ctx.currency), small: `last ${WASTE_RULE.windowDays} days`, red: spend > 0 },
      { label: 'Items', value: formatInt(rows.length), small: parts.join(', ') },
      { label: 'Share of spend', value: totalSpend > 0 ? `${((spend / totalSpend) * 100).toFixed(1)}%` : '—', small: `of ${formatMoney(totalSpend, ctx.currency)} in total` },
    ],
    chips: [
      { key: 'all', label: `All ${formatInt(rows.length)}` },
      { key: 'none', label: `No revenue ${formatInt(none)}` },
      ...(poasTracked ? [{ key: 'loss', label: `Selling at a loss ${formatInt(loss)}` }] : []),
      { key: 'stock', label: `Out of stock now ${formatInt(stock)}` },
    ],
    columns: [
      { label: 'Status', short: '', align: 'left', kind: 'pill' },
      { label: 'Clicks', short: 'Clicks', align: 'right', kind: 'num' },
      { label: 'Ad spend', short: 'Ad spend', align: 'right', kind: 'num' },
      ...profitColumns,
    ],
    rows: rows.slice(0, MAX_ROWS),
    title: 'Wasted spend',
    note: 'Sorted by ad spend',
    foot: foot || null,
    none: `Every item with ad spend in the last ${WASTE_RULE.windowDays} days has made money back, and none is out of stock.`,
  }
}

// ── Loading everything ───────────────────────────────────────────────────────

/** Ads data that stops more than this many days before yesterday is too old for the impression lists. */
const STALE_AFTER_DAYS = 3

export async function getProductAlerts(db: SupabaseClient, feedId: string, now = new Date()): Promise<AlertsResult> {
  const settings = await getFeedSettings(db, feedId)
  if (!settings?.customer_id) return { connected: false }

  const actions = resolveActions({}, settings)
  const cur = windowRange(LOST_RULE.days, now)
  const prev = previousRange(LOST_RULE.days, now)
  const last30 = windowRange(Math.max(NEVER_RULE.windowDays, MARGIN_RULE.windowDays, WASTE_RULE.windowDays), now)
  const running = windowRange(RUNNING_RULE.spendDays, now)

  const [modeRow, synced, curRows, prevRows, rows30, runningRows, products, stock, included, costs, titles] = await Promise.all([
    db.from('feed_settings').select('feed_mode').eq('feed_id', feedId).maybeSingle(),
    getSyncedRange(db, feedId),
    itemTotals(db, feedId, cur, actions),
    itemTotals(db, feedId, prev, actions),
    itemTotals(db, feedId, last30, actions),
    RUNNING_RULE.spendDays === LOST_RULE.days ? Promise.resolve(null) : itemTotals(db, feedId, running, actions),
    catalogue(db, feedId),
    getStockForFeed(db, feedId),
    includedProducts(feedId),
    unitCosts(db, feedId),
    titleChanges(db, feedId, prev.from),
  ])
  if (modeRow.error) dbError('productAlerts feed_mode', modeRow.error)

  const ctx: Context = {
    now,
    currency: settings.currency_code ?? 'DKK',
    variantMode: (modeRow.data?.feed_mode as string | undefined) === 'variant',
    cat: indexCatalogue(products),
    stock,
    included: included.includedShopifyIds ? new Set(included.includedShopifyIds.map(String)) : null,
    synced: { first: synced.first, last: synced.last },
  }

  // A sync that has stopped would make every item look as if Google stopped
  // showing it, so the lists built on impressions wait for fresh data. The
  // spend lists still show what the data covers, and say where it stops.
  const lag = synced.last ? daysBetween(synced.last, cur.to) : null
  const stale = lag === null || lag > STALE_AFTER_DAYS
  const staleNote = synced.last ? `The Google Ads data stops on ${shortDate(synced.last)}.` : ''
  const waitForSync = (key: AlertTabKey): AlertBlocked => ({
    key,
    blocked: synced.last
      ? `The Google Ads data stops on ${shortDate(synced.last)}, so the days since would count as no impressions. The list comes back after the next sync.`
      : 'There is no Google Ads data yet. The list fills in after the first sync.',
    action: { path: 'google-ads', label: 'Open Performance' },
  })
  const noteIfStale = (v: AlertView | AlertBlocked): AlertView | AlertBlocked =>
    stale && staleNote && !('blocked' in v) ? { ...v, foot: [staleNote, v.foot].filter(Boolean).join(' ') } : v

  return {
    connected: true,
    currency: ctx.currency,
    views: {
      lost: stale ? waitForSync('lost') : await lostView(ctx, db, feedId, prevRows, curRows, prev, cur, titles),
      running: noteIfStale(runningView(ctx, runningRows ?? curRows)),
      never: stale ? waitForSync('never') : await neverView(ctx, db, feedId, rows30),
      new: stale ? waitForSync('new') : newView(ctx, rows30),
      margin: noteIfStale(marginView(ctx, rows30, costs, settings, actions)),
      waste: noteIfStale(wasteView(ctx, rows30, actions)),
    },
  }
}

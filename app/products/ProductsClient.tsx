'use client'

import Link from 'next/link'
import { Fragment, useEffect, useRef, useState } from 'react'
import type { ShopifyProduct } from '@/lib/shopify'
import type { SyncResult } from '@/lib/sync'
import type { FeedViewItem } from '@/lib/feedGenerator'
import { formatNumber, formatWhen } from '@/lib/formatDa'
import { COLLAPSIBLE_SECTIONS, REQUIRED_FIELDS } from '@/lib/mappingFields'
import { Icon } from '../components/shell/icons'
import { SyncProgressBar, useFeedSync } from '../components/SyncProgress'
import './products.css'

// Feed › Products. Every product the shop has, with what the feed makes of it:
// in or out (and why) and the title in the feed. A product opens as a product
// page: image, price, stock and description, the shop's metafields as
// specifications, and the feed's values next to the fields not mapped yet.

type ProductsResponse = {
  products: ShopifyProduct[]
  feed?: Record<string, FeedViewItem>
  error?: string
}
type MetaResponse = { total: number; totalPages: number; vendors: string[]; productTypes: string[] }

const PAGE_SIZES = [25, 50, 100, 200] as const

const SORTS = [
  { value: '', label: 'Sort: Oldest first' },
  { value: 'newest', label: 'Sort: Newest first' },
  { value: 'title_asc', label: 'Sort: Name A to Z' },
  { value: 'title_desc', label: 'Sort: Name Z to A' },
] as const

// Feed fields shown first in "Værdier i feedet"; the rest follow in mapping order.
const KEY_FIELDS = ['id', 'title', 'price', 'sale_price', 'availability', 'brand', 'gtin', 'mpn', 'product_type', 'google_product_category', 'custom_label_0']

export function ProductsClient({ feedId, lastSynced: initialLastSynced }: { feedId: string; lastSynced: string | null }) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<number>(25)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('')
  const [stock, setStock] = useState('')
  const [vendor, setVendor] = useState('')
  const [productType, setProductType] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  const [result, setResult] = useState<{ key: string; products: ShopifyProduct[]; feed: Record<string, FeedViewItem> } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [scopeCounts, setScopeCounts] = useState<{ included: number; excluded: number } | null>(null)
  const [metafieldNames, setMetafieldNames] = useState<Map<string, string>>(new Map())
  const [openId, setOpenId] = useState<string | null>(null)
  const [lastSynced, setLastSynced] = useState(initialLastSynced)
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null)

  const filterKey = JSON.stringify([search, stock, vendor, productType])
  const listKey = JSON.stringify([filterKey, sort, page, pageSize, reloadKey])
  const loading = result?.key !== listKey
  const hasFilter = !!(search || stock || vendor || productType)

  // Debounce typing into the committed search.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim())
      if (searchInput.trim() !== search) setPage(1)
    }, 300)
    return () => clearTimeout(t)
  }, [searchInput, search])

  // The page of products, with the feed's view of each.
  const req = useRef(0)
  useEffect(() => {
    const mine = ++req.current
    const params = new URLSearchParams({ feedId, page: String(page), pageSize: String(pageSize), skipCount: '1', feedView: '1' })
    if (search) params.set('search', search)
    if (sort) params.set('sort', sort)
    if (stock) params.set('in_stock', stock)
    if (vendor) params.set('vendor', vendor)
    if (productType) params.set('product_type', productType)
    fetch(`/api/products?${params}`)
      .then(async (r) => {
        const d = (await r.json()) as ProductsResponse
        if (!r.ok || d.error) throw new Error(d.error ?? `HTTP ${r.status}`)
        return d
      })
      .then((d) => {
        if (mine !== req.current) return
        setError(null)
        setResult({ key: listKey, products: d.products, feed: d.feed ?? {} })
      })
      .catch((e: unknown) => {
        if (mine !== req.current) return
        setError(e instanceof Error ? e.message : 'The products could not be fetched')
        setResult({ key: listKey, products: [], feed: {} })
      })
  }, [feedId, page, pageSize, search, sort, stock, vendor, productType, reloadKey, listKey])

  // Total and filter options, for the pager and selects.
  useEffect(() => {
    let cancelled = false
    const params = new URLSearchParams({ feedId, pageSize: String(pageSize) })
    if (search) params.set('search', search)
    if (stock) params.set('in_stock', stock)
    if (vendor) params.set('vendor', vendor)
    if (productType) params.set('product_type', productType)
    fetch(`/api/products/meta?${params}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: MetaResponse | null) => {
        if (!cancelled && d) setMeta(d)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [feedId, pageSize, search, stock, vendor, productType, reloadKey])

  // In feed / excluded across the whole shop, and readable metafield names.
  useEffect(() => {
    let cancelled = false
    fetch(`/api/feeds/${encodeURIComponent(feedId)}/counts`)
      .then((r) => r.json())
      .then((d: { included?: number; excluded?: number }) => {
        if (!cancelled) setScopeCounts({ included: d.included ?? 0, excluded: d.excluded ?? 0 })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [feedId, reloadKey])
  useEffect(() => {
    let cancelled = false
    fetch(`/api/metafield-names?feedId=${encodeURIComponent(feedId)}`)
      .then((r) => r.json())
      .then((d: { names?: Record<string, string> }) => {
        if (!cancelled) setMetafieldNames(new Map(Object.entries(d.names ?? {})))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [feedId])

  const sync = useFeedSync(feedId, {
    onFinished: (outcome) => {
      if (!outcome.ok) {
        setError(outcome.error)
        return
      }
      setSyncResult(outcome.result)
      setLastSynced(new Date().toISOString())
      setPage(1)
      setReloadKey((k) => k + 1)
    },
  })

  // Changing a filter starts over at page 1.
  function onFilter<T>(set: (v: T) => void) {
    return (v: T) => {
      set(v)
      setPage(1)
      setOpenId(null)
    }
  }

  const products = result?.products ?? []
  const total = meta?.total ?? null
  const firstShown = (page - 1) * pageSize + 1
  const lastShown = (page - 1) * pageSize + products.length
  const canNext = total == null ? products.length === pageSize : lastShown < total
  const neverSynced = !lastSynced && !sync.running && result && !loading && products.length === 0 && !hasFilter

  return (
    <div className="pr">
      <div className="pr-head">
        <div>
          <h1>Products</h1>
          <p className="pr-lede">
            Everything the feed knows about each product. Search and filter the list, and click a product to expand its
            fields below it.
          </p>
        </div>
        <div className="pr-actions">
          <span className="pr-synced">
            {sync.running ? 'Syncing…' : lastSynced ? `Synced ${formatWhen(lastSynced)}` : 'Never synced'}
          </span>
          <button type="button" className="wl-btn-primary" onClick={() => void sync.start()} disabled={sync.running}>
            Sync again
          </button>
        </div>
      </div>

      {sync.running && sync.status && <SyncProgressBar status={sync.status} />}
      {(syncResult?.warnings ?? []).map((w) => (
        <p key={w.code} className="note warn">
          {w.message}
        </p>
      ))}
      {error && <p className="note warn">{error}</p>}

      {neverSynced ? (
        <section className="card pr-empty">
          <p>The feed has no products yet. Fetch them from the shop to get started.</p>
          <button type="button" className="wl-btn-primary" onClick={() => void sync.start()}>
            Fetch products
          </button>
        </section>
      ) : (
        <section className="card flush pr-card">
          <div className="pr-tools">
            <label className="pr-search">
              <Icon name="search" size={14} />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search by title, vendor, handle or tags"
                aria-label="Search products"
              />
            </label>
            <select className="ff-select pr-sel" value={sort} onChange={(e) => onFilter(setSort)(e.target.value)} aria-label="Sort">
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
            <select className="ff-select pr-sel" value={stock} onChange={(e) => onFilter(setStock)(e.target.value)} aria-label="Stock">
              <option value="">Stock: All</option>
              <option value="true">Stock: In stock</option>
              <option value="false">Stock: Out of stock</option>
            </select>
            <select
              className="ff-select pr-sel"
              value={vendor}
              onChange={(e) => onFilter(setVendor)(e.target.value)}
              disabled={!meta?.vendors.length}
              aria-label="Vendor"
            >
              <option value="">Vendor: All</option>
              {(meta?.vendors ?? []).map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            <select
              className="ff-select pr-sel"
              value={productType}
              onChange={(e) => onFilter(setProductType)(e.target.value)}
              disabled={!meta?.productTypes.length}
              aria-label="Product type"
            >
              <option value="">Type: All</option>
              {(meta?.productTypes ?? []).map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          <p className="pr-summary">
            {scopeCounts ? (
              <>
                <span className="st">{formatNumber(scopeCounts.included)} in the feed</span>
                <span className={scopeCounts.excluded > 0 ? 'neg' : 'pr-muted'}>
                  {formatNumber(scopeCounts.excluded)} excluded
                </span>
                {scopeCounts.excluded > 0 && (
                  <Link href={`/feed/${feedId}/filters`} className="link">
                    See the rules
                  </Link>
                )}
              </>
            ) : (
              <span className="pr-muted">Counting products in the feed…</span>
            )}
          </p>

          <div className={`pr-tablewrap${loading ? ' is-loading' : ''}`} aria-busy={loading}>
            <table className="pr-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Status</th>
                  <th>Title in the feed</th>
                  <th className="r">Price</th>
                  <th className="r">Stock</th>
                  <th aria-label="Expand" />
                </tr>
              </thead>
              <tbody>
                {!result ? (
                  <tr>
                    <td colSpan={6} className="pr-none">
                      Fetching products…
                    </td>
                  </tr>
                ) : products.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="pr-none">
                      {hasFilter ? 'No products match. Clear the search and filters to see all.' : 'No products on this page.'}
                    </td>
                  </tr>
                ) : (
                  products.map((p) => {
                    const id = p.source_id ?? String(p.id)
                    return (
                      <ProductRow
                        key={id}
                        feedId={feedId}
                        product={p}
                        view={result.feed[id] ?? null}
                        open={openId === id}
                        onToggle={() => setOpenId(openId === id ? null : id)}
                        metafieldNames={metafieldNames}
                      />
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="pr-pager">
            <label className="pr-size">
              Show
              <select
                className="ff-select"
                value={pageSize}
                onChange={(e) => onFilter(setPageSize)(parseInt(e.target.value, 10))}
              >
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              per page
            </label>
            <span className="pr-muted">
              {products.length > 0
                ? `Showing ${formatNumber(firstShown)} to ${formatNumber(lastShown)}${total != null ? ` of ${formatNumber(total)}` : ''}`
                : ''}
            </span>
            <span className="pr-pagebtns">
              <button type="button" className="ff-btn-secondary" disabled={page <= 1 || loading} onClick={() => { setPage(page - 1); setOpenId(null) }}>
                Previous
              </button>
              <button type="button" className="ff-btn-secondary" disabled={!canNext || loading} onClick={() => { setPage(page + 1); setOpenId(null) }}>
                Next
              </button>
            </span>
          </div>
        </section>
      )}
    </div>
  )
}

// ── One product ─────────────────────────────────────────────────────────────

function formatPrice(price: string | undefined, currency: string | undefined): string {
  if (!price) return '—'
  const n = Number(price)
  const amount = Number.isFinite(n)
    ? n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : price
  return currency ? `${amount} ${currency}` : amount
}

function stockOf(p: ShopifyProduct): number | null {
  const qs = p.variants.map((v) => v.inventory_quantity).filter((q): q is number => typeof q === 'number')
  return qs.length ? qs.reduce((a, b) => a + b, 0) : null
}

function feedValue(v: string | undefined): string {
  if (v === undefined) return ''
  if (v === '__AI__') return 'Written by AI at generation'
  return v
}

function ProductRow({
  feedId,
  product,
  view,
  open,
  onToggle,
  metafieldNames,
}: {
  feedId: string
  product: ShopifyProduct
  view: FeedViewItem | null
  open: boolean
  onToggle: () => void
  metafieldNames: Map<string, string>
}) {
  const v0 = product.variants[0]
  const stock = stockOf(product)
  const feedTitle = view ? feedValue(view.fields.title) : ''
  const image = product.images[0]?.src

  return (
    <Fragment>
      <tr
        className={`pr-row${open ? ' open' : ''}`}
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onToggle()
          }
        }}
      >
        <td>
          <span className="pr-prod">
            {image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={image} alt="" className="pr-thumb" loading="lazy" />
            ) : (
              <span className="pr-thumb">
                <Icon name="box" size={14} />
              </span>
            )}
            <span>
              <b>{product.title || 'Untitled'}</b>
              <small>{[product.vendor, product.source_id ?? product.id].filter(Boolean).join(' · ')}</small>
            </span>
          </span>
        </td>
        <td>
          {!view ? (
            <span className="pr-muted">…</span>
          ) : view.inFeed ? (
            <span className="st">In feed</span>
          ) : (
            <span className="neg" title={view.reason ?? undefined}>
              Excluded
            </span>
          )}
        </td>
        <td className="pr-feedtitle">
          {!view ? '' : !view.inFeed ? <span className="pr-muted">—</span> : feedTitle || <span className="pr-muted">empty</span>}
        </td>
        <td className="r num">{formatPrice(v0?.price, v0?.currency)}</td>
        <td className={`r num${stock === 0 ? ' neg' : ''}`}>{stock == null ? '—' : formatNumber(stock)}</td>
        <td className="r">
          <Icon name="chevron-down" size={14} className="pr-chev" />
        </td>
      </tr>
      {open && (
        <tr className="pr-detail">
          <td colSpan={6}>
            <ProductDetail feedId={feedId} product={product} view={view} metafieldNames={metafieldNames} />
          </td>
        </tr>
      )}
    </Fragment>
  )
}

// ── The opened product: laid out as a product page ─────────────────────────

// Every Google field the mapping editor offers: required first, then the groups.
const ALL_FEED_FIELDS: string[] = [...REQUIRED_FIELDS, ...COLLAPSIBLE_SECTIONS.flatMap((s) => s.fields)]
const SPECS_SHOWN = 18
const VARIANTS_SHOWN = 10

// body_html as plain text for the description block.
function plainText(html: string): string {
  return html
    .replace(/<(br|\/p|\/div|\/li|\/h\d)\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

// A metafield value as one readable line: rich text becomes its text, a JSON
// list becomes a comma list, everything else is shown as stored.
function metafieldText(value: string): string {
  const v = value.trim()
  if (!v.startsWith('{') && !v.startsWith('[')) return v
  try {
    const parsed: unknown = JSON.parse(v)
    if (Array.isArray(parsed)) return parsed.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(', ')
    const texts: string[] = []
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return
      const n = node as { type?: string; value?: unknown; children?: unknown[] }
      if (n.type === 'text' && typeof n.value === 'string') texts.push(n.value)
      if (Array.isArray(n.children)) n.children.forEach(walk)
    }
    walk(parsed)
    return texts.length ? texts.join(' ').replace(/\s+/g, ' ').trim() : v
  } catch {
    return v
  }
}

function isUrl(v: string): boolean {
  return /^https?:\/\//i.test(v)
}

function ProductDetail({
  feedId,
  product,
  view,
  metafieldNames,
}: {
  feedId: string
  product: ShopifyProduct
  view: FeedViewItem | null
  metafieldNames: Map<string, string>
}) {
  const [imageIndex, setImageIndex] = useState(0)
  const [fullDescription, setFullDescription] = useState(false)
  const [allSpecs, setAllSpecs] = useState(false)

  const fields = view?.fields ?? {}
  const ordered = [
    ...KEY_FIELDS.filter((f) => f in fields),
    ...Object.keys(fields).filter((f) => !KEY_FIELDS.includes(f)),
  ]
  const mappedCount = ALL_FEED_FIELDS.filter((f) => f in fields).length
  const notMapped = ALL_FEED_FIELDS.filter((f) => !(f in fields))

  const v0 = product.variants[0]
  const stock = stockOf(product)
  const images = product.images
  const image = images.length ? images[Math.min(imageIndex, images.length - 1)] : null
  const compareAt = v0?.compare_at_price && Number(v0.compare_at_price) > Number(v0.price) ? v0.compare_at_price : null
  const feedTitle = view ? feedValue(fields.title) : ''
  const titleDiffers = !!view && !!feedTitle && feedTitle !== product.title
  const description = view && fields.description ? feedValue(fields.description) : plainText(product.body_html || '')
  const tags = (product.tags || '').split(',').map((t) => t.trim()).filter(Boolean)

  const facts = [
    v0?.sku ? { k: 'SKU', v: v0.sku } : null,
    v0?.barcode ? { k: 'Barcode', v: v0.barcode } : null,
    v0 && v0.weight > 0 ? { k: 'Weight', v: `${formatNumber(v0.weight)} ${v0.weight_unit}` } : null,
    { k: 'Status in the shop', v: product.status ? product.status[0].toUpperCase() + product.status.slice(1) : '—' },
    { k: 'Collections', v: formatNumber(product.collections?.length ?? 0) },
    product.variants.length > 1 ? { k: 'Variants', v: formatNumber(product.variants.length) } : null,
  ].filter((f): f is { k: string; v: string } => f !== null)

  const specs = product.metafields.map((mf) => {
    const key = `${mf.namespace}.${mf.key}`
    return { key, label: metafieldNames.get(key) ?? key, value: metafieldText(mf.value || '') }
  })
  const specsShown = allSpecs ? specs : specs.slice(0, SPECS_SHOWN)

  function feedCell(f: string) {
    const raw = feedValue(fields[f])
    if (!raw) return <span className="pr-muted">empty</span>
    if (f === 'title' && raw === product.title) return <span className="pr-muted">Same as in the shop</span>
    if (f === 'description' && raw === description) return <span className="pr-muted">Same as the description above</span>
    if (isUrl(raw)) {
      return (
        <a href={raw} target="_blank" rel="noopener noreferrer" className="pd-url" title={raw}>
          {raw.replace(/^https?:\/\//i, '')}
        </a>
      )
    }
    return <span title={raw}>{raw}</span>
  }

  return (
    <div className="pd">
      {view && !view.inFeed && view.reason && <p className="note warn">{view.reason}</p>}

      <section className="pd-hero">
        <div className="pd-gallery">
          <div className="pd-image">
            {image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={image.src} alt={image.alt || product.title} />
            ) : (
              <span className="pd-noimage">
                <Icon name="image" size={28} />
                No image in the shop
              </span>
            )}
          </div>
          {images.length > 1 ? (
            <div className="pd-thumbs" role="group" aria-label="Product images">
              {images.slice(0, 6).map((img, i) => (
                <button
                  key={img.id}
                  type="button"
                  className="pd-thumb"
                  aria-pressed={i === imageIndex}
                  aria-label={`Image ${i + 1} of ${images.length}`}
                  onClick={() => setImageIndex(i)}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={img.src} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          ) : (
            images.length === 1 && <span className="pd-small">1 image in the shop</span>
          )}
        </div>

        <div className="pd-info">
          <div className="pd-titles">
            {product.vendor && <span className="pd-vendor">{product.vendor}</span>}
            <h2>{product.title || 'Untitled'}</h2>
            {titleDiffers && (
              <p className="pd-feedtitle">
                <span>Title in the feed</span> {feedTitle}
              </p>
            )}
          </div>

          <div className="pd-buy">
            <span className="pd-price num">{formatPrice(v0?.price, v0?.currency)}</span>
            {compareAt && <s className="pd-compare num">{formatPrice(compareAt, v0?.currency)}</s>}
            {stock == null ? null : stock > 0 ? (
              <span className="pd-stock">In stock, {formatNumber(stock)}</span>
            ) : (
              <span className="neg">Out of stock</span>
            )}
            {view && (view.inFeed ? <span className="st">In the feed</span> : <span className="neg">Excluded from the feed</span>)}
          </div>

          {(product.product_type || tags.length > 0) && (
            <div className="pd-tags">
              {product.product_type && <span className="pd-type">{product.product_type}</span>}
              {tags.slice(0, 8).map((t) => (
                <span key={t} className="pd-tag">
                  {t}
                </span>
              ))}
              {tags.length > 8 && <span className="pr-muted">and {tags.length - 8} more</span>}
            </div>
          )}

          <div className="pd-desc">
            <span className="pd-label">Description</span>
            {description ? (
              <>
                <p className={fullDescription ? '' : 'pd-clamp'}>{description}</p>
                {description.length > 160 && (
                  <button type="button" className="pd-more" onClick={() => setFullDescription((x) => !x)}>
                    {fullDescription ? 'Show less' : 'Show all'}
                  </button>
                )}
              </>
            ) : (
              <p className="pr-muted">The product has no description.</p>
            )}
          </div>

          <dl className="pd-facts">
            {facts.map((f) => (
              <div key={f.k}>
                <dt>{f.k}</dt>
                <dd className="num">{f.v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <div className="pd-cols">
        <section className="pd-box">
          <header className="pd-box-h">
            <h3>Specifications</h3>
            <small>{specs.length === 1 ? '1 metafield' : `${formatNumber(specs.length)} metafields`} from the shop</small>
          </header>
          {specs.length === 0 ? (
            <p className="pd-empty">The product has no metafields.</p>
          ) : (
            <>
              <dl className="pd-specs">
                {specsShown.map((s, i) => (
                  <div key={`${s.key}-${i}`}>
                    <dt title={s.key}>{s.label}</dt>
                    <dd title={s.value}>{s.value || <span className="pr-muted">empty</span>}</dd>
                  </div>
                ))}
              </dl>
              {specs.length > SPECS_SHOWN && (
                <footer className="pd-box-f">
                  <span className="pr-muted">
                    {allSpecs ? `All ${formatNumber(specs.length)} shown` : `${SPECS_SHOWN} of ${formatNumber(specs.length)} shown`}
                  </span>
                  <button type="button" className="pd-more" onClick={() => setAllSpecs((x) => !x)}>
                    {allSpecs ? 'Show fewer' : `Show all ${formatNumber(specs.length)}`}
                  </button>
                </footer>
              )}
            </>
          )}
        </section>

        <section className="pd-box">
          <header className="pd-box-h">
            <h3>In the feed</h3>
            <small>
              {formatNumber(mappedCount)} of {formatNumber(ALL_FEED_FIELDS.length)} fields mapped
            </small>
          </header>
          {!view ? (
            <p className="pd-empty">…</p>
          ) : ordered.length === 0 ? (
            <p className="pd-empty">No fields are mapped yet.</p>
          ) : (
            <dl className="pd-feed">
              {ordered.map((f) => (
                <div key={f}>
                  <dt>{f}</dt>
                  <dd>{feedCell(f)}</dd>
                </div>
              ))}
            </dl>
          )}
          {view && notMapped.length > 0 && (
            <footer className="pd-missing">
              <span className="pd-label">Not mapped yet</span>
              <span className="pd-missing-list">
                {notMapped.slice(0, 5).map((f) => (
                  <span key={f}>{f}</span>
                ))}
                {notMapped.length > 5 && <em>and {formatNumber(notMapped.length - 5)} more</em>}
              </span>
            </footer>
          )}
        </section>
      </div>

      {product.variants.length > 1 && (
        <section className="pd-box">
          <header className="pd-box-h">
            <h3>Variants</h3>
            <small>{formatNumber(product.variants.length)} in the shop</small>
          </header>
          <div className="pd-variants">
            <div className="pd-vrow pd-vhead">
              <span>Variant</span>
              <span>SKU</span>
              <span className="r">Price</span>
              <span className="r">Stock</span>
            </div>
            {product.variants.slice(0, VARIANTS_SHOWN).map((v) => (
              <div key={v.id} className="pd-vrow">
                <span>{v.title || v.id}</span>
                <span className="pr-muted">{v.sku || '—'}</span>
                <span className="r num">{formatPrice(v.price, v.currency)}</span>
                <span className={`r num${v.inventory_quantity === 0 ? ' neg' : ''}`}>
                  {typeof v.inventory_quantity === 'number' ? formatNumber(v.inventory_quantity) : '—'}
                </span>
              </div>
            ))}
          </div>
          {product.variants.length > VARIANTS_SHOWN && (
            <footer className="pd-box-f">
              <span className="pr-muted">and {formatNumber(product.variants.length - VARIANTS_SHOWN)} more</span>
            </footer>
          )}
        </section>
      )}

      <div className="pr-d-actions">
        <Link href={`/feed/${feedId}/mapping`} className="wl-btn-primary">
          Open in mapping
        </Link>
        {view && !view.inFeed && (
          <Link href={`/feed/${feedId}/filters`} className="wl-btn-secondary">
            See the rules
          </Link>
        )}
        <Link href={`/feed/${feedId}/google-ads`} className="link pr-d-perf">
          See the product’s figures under Performance
        </Link>
      </div>
    </div>
  )
}

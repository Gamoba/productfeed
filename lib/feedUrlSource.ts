// Product source for projects with source_type = 'feed_url'.
//
// Some clients give us no backend access — only a public product feed URL,
// usually Google Shopping RSS 2.0 (or Atom) with g: fields. On sync we GET that
// URL, parse its <item>/<entry> elements and turn each one into the same product
// row shape the Shopify sync produces (lib/sync.ts → SourceProduct), so the
// generator, mappings, filters, AI titles and buckets work unchanged.
//
// Field placement mirrors Shopify's conventions so the default mappings
// (lib/defaultMappings.ts) produce a correct feed without edits:
//   g:price / g:sale_price → variants[0].price is what the customer pays now,
//     variants[0].compare_at_price the original price when on sale.
//   g:availability → variants[0].inventory_quantity 1 / 0 (raw value is kept
//     as metafield feed.availability for exact mapping).
// ProfitMetrics feeds (pm: namespace) are read too: pm:price_currency fills a
//   missing price currency, pm:num_stock gives the stock when there is no
//   g:availability, pm:sku the SKU when there is no g:mpn. pm:price_buy and
//   the rest stay feed.* metafields.
//   g:link → products.link (used verbatim for the `url` source field).
// Every other field is kept as a metafield in namespace "feed" (feed.gtin,
// feed.mpn, feed.condition, …), so it can be mapped and filtered by name.
//
// The fetch is a plain GET of a URL the user typed in, so it is guarded against
// server-side request forgery: http(s) only, no embedded credentials, and the
// host (and every redirect hop) must resolve to a public address. The address
// check runs twice: up front, for a readable error, and again on the very
// addresses the connection uses (guardedLookup), so a host whose DNS answer
// changes between the two (DNS rebinding) still can't reach inside.

import { lookup } from 'node:dns/promises'
import { lookup as lookupCb, type LookupAddress } from 'node:dns'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import http, { type IncomingMessage } from 'node:http'
import https from 'node:https'
import zlib from 'node:zlib'
import type { Readable } from 'node:stream'
import type { SourceProduct } from '@/lib/sync'
import { AppError } from '@/lib/errors'

const FETCH_TIMEOUT_MS = 120_000
const MAX_BYTES = 200 * 1024 * 1024 // 200 MB — the Umbraco feed we target is ~17 MB
const MAX_REDIRECTS = 5

// ── URL safety ──────────────────────────────────────────────────────────────

// Addresses a feed may never be fetched from. Node's BlockList parses every
// spelling of an address, and an IPv4 rule also matches the IPv4-mapped IPv6
// form (::ffff:169.254.169.254 and ::ffff:a9fe:a9fe alike), which the old
// hand-written prefix check missed (security review, 3 Dec 2026).
const BLOCKED = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // benchmarking
  ['224.0.0.0', 3], // multicast + reserved, up to 255.255.255.255
] as const) {
  BLOCKED.addSubnet(net, bits, 'ipv4')
}
for (const [net, bits] of [
  ['::', 96], // unspecified, loopback, IPv4-compatible (::a.b.c.d)
  ['64:ff9b::', 96], // NAT64: reaches an IPv4 address through a gateway
  ['64:ff9b:1::', 48], // local-use NAT64
  ['100::', 64], // discard
  ['2002::', 16], // 6to4: embeds an IPv4 address
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const) {
  BLOCKED.addSubnet(net, bits, 'ipv6')
}

export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip)
  if (family === 0) return true // not an address: refuse rather than guess
  return BLOCKED.check(ip, family === 4 ? 'ipv4' : 'ipv6')
}

class PrivateAddressError extends Error {}

// DNS lookup for the feed request itself: resolves as usual, then refuses when
// any answer is private. Used as the socket's lookup, so the check covers the
// address actually connected to. Handles both callback shapes (one address,
// or all of them when the socket races IPv4 and IPv6).
const guardedLookup = ((hostname: string, options: { all?: boolean; family?: number }, callback: (...args: unknown[]) => void) => {
  lookupCb(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err)
    const list = addresses as LookupAddress[]
    if (list.length === 0 || list.some((a) => isPrivateAddress(a.address))) {
      return callback(new PrivateAddressError(`${hostname} resolves to a non-public address`))
    }
    if (options.all) callback(null, list)
    else callback(null, list[0].address, list[0].family)
  })
}) as unknown as LookupFunction

// Parses and checks a user-supplied feed URL. Throws an AppError (400) with a
// readable message when it is not an acceptable public http(s) URL.
export async function assertPublicFeedUrl(raw: string): Promise<URL> {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new AppError('The feed URL is not a valid URL')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new AppError('The feed URL must start with https:// or http://')
  }
  if (url.username || url.password) {
    throw new AppError('The feed URL cannot contain a username or password')
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) {
    throw new AppError('The feed URL must point to a public address')
  }
  let addresses: string[]
  if (isIP(host)) {
    addresses = [host]
  } else {
    try {
      addresses = (await lookup(host, { all: true })).map((a) => a.address)
    } catch {
      throw new AppError(`Could not look up the host "${host}"`)
    }
  }
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new AppError('The feed URL must point to a public address')
  }
  return url
}

// HTTP Basic Auth login for a protected feed. Stored encrypted on the project
// (lib/feedAuth.ts); only ever held in plaintext server-side during a fetch.
export type FeedAuth = { username: string; password: string }

function basicAuthHeader(auth: FeedAuth): string {
  return `Basic ${Buffer.from(`${auth.username}:${auth.password}`, 'utf8').toString('base64')}`
}

// One GET with Node's http(s), so the socket uses guardedLookup (fetch has no
// such hook). Resolves with the response once headers arrive.
function getOnce(url: URL, headers: Record<string, string>, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http
    const req = mod.request(url, { method: 'GET', headers, lookup: guardedLookup, signal }, resolve)
    req.on('error', reject)
    req.end()
  })
}

// The response body, decompressed the way fetch did it for us before.
function decodedBody(res: IncomingMessage): Readable {
  const enc = String(res.headers['content-encoding'] ?? '').trim().toLowerCase()
  if (enc === 'gzip' || enc === 'x-gzip') return res.pipe(zlib.createGunzip())
  if (enc === 'deflate') return res.pipe(zlib.createInflate())
  if (enc === 'br') return res.pipe(zlib.createBrotliDecompress())
  return res
}

// GETs the feed and returns its body as text. Redirects are followed manually so
// every hop is re-checked; the body is streamed with a size cap. A Basic Auth
// login is sent only to the feed URL's own origin — a redirect to another origin
// is followed without it, so the login can't leak to a third party.
export async function fetchFeedText(rawUrl: string, auth?: FeedAuth | null): Promise<string> {
  let url = await assertPublicFeedUrl(rawUrl)
  const authOrigin = url.origin
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  const failed = (err: unknown) => {
    if (err instanceof AppError) return err
    if (err instanceof PrivateAddressError) return new AppError('The feed URL must point to a public address')
    const reason = controller.signal.aborted ? 'timeout' : err instanceof Error ? err.message : 'network error'
    return new AppError(`Could not fetch the feed (${reason})`)
  }
  try {
    for (let hop = 0; ; hop++) {
      const headers: Record<string, string> = {
        Accept: 'application/xml, text/xml, application/rss+xml, */*',
        'Accept-Encoding': 'gzip, deflate, br',
        'User-Agent': 'Kompara feed fetcher',
      }
      if (auth && url.origin === authOrigin) headers.Authorization = basicAuthHeader(auth)
      let res: IncomingMessage
      try {
        res = await getOnce(url, headers, controller.signal)
      } catch (err) {
        throw failed(err)
      }
      const status = res.statusCode ?? 0
      const location = res.headers.location

      if (status >= 300 && status < 400 && location) {
        res.resume() // discard the redirect's body
        if (hop >= MAX_REDIRECTS) throw new AppError('The feed URL redirects too many times')
        url = await assertPublicFeedUrl(new URL(location, url).toString())
        continue
      }
      if (status === 401 || status === 403) {
        res.resume()
        const wantsBasic = /^\s*basic\b/i.test(String(res.headers['www-authenticate'] ?? ''))
        throw new AppError(
          auth
            ? `The feed rejected the login (HTTP ${status}). Check the username and password`
            : wantsBasic
              ? 'The feed requires a login (HTTP Basic Auth). Enter a username and password'
              : `The feed responded with HTTP ${status} (access denied)`
        )
      }
      if (status < 200 || status >= 300) {
        res.resume()
        throw new AppError(`The feed responded with HTTP ${status}`)
      }

      const declared = Number(res.headers['content-length'] ?? '0')
      if (declared > MAX_BYTES) {
        res.destroy()
        throw new AppError('The feed is larger than 200 MB')
      }

      const body = decodedBody(res)
      const chunks: Buffer[] = []
      let total = 0
      try {
        for await (const chunk of body) {
          const buf = chunk as Buffer
          total += buf.byteLength
          if (total > MAX_BYTES) {
            res.destroy()
            body.destroy()
            throw new AppError('The feed is larger than 200 MB')
          }
          chunks.push(buf)
        }
      } catch (err) {
        throw failed(err)
      }
      // TextDecoder strips a UTF-8 BOM. Google feeds are UTF-8 by spec.
      return new TextDecoder('utf-8').decode(Buffer.concat(chunks, total))
    }
  } finally {
    clearTimeout(timer)
  }
}

// ── XML parsing ─────────────────────────────────────────────────────────────
//
// Product feeds are flat: <item> elements whose children are text fields, with
// the odd nested group (g:shipping, g:tax). A focused scanner handles that
// reliably without adding an XML dependency.

export type FeedItem = Record<string, string[]>

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
    const k = e.toLowerCase()
    if (k === 'amp') return '&'
    if (k === 'lt') return '<'
    if (k === 'gt') return '>'
    if (k === 'quot') return '"'
    if (k === 'apos') return "'"
    const code = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10)
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m
  })
}

// Text content of an element body: CDATA sections verbatim, everything else
// entity-decoded. Nested child elements are flattened to their texts joined
// with ":" — Google's own notation for grouped fields (e.g. "DK::Standard:49.00 DKK").
function textOf(body: string): string {
  // Only real child elements make a nested group — a "<" inside CDATA is text.
  if (!/</.test(body.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ''))) {
    return body
      .split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
      .map((part) => (part.startsWith('<![CDATA[') ? part.slice(9, -3) : decodeEntities(part)))
      .join('')
      .trim()
  }
  const children = parseFields(body)
  const parts = Object.values(children).flat()
  return parts.length ? parts.join(':') : decodeEntities(body.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
}

const FIELD_RE =
  /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<([A-Za-z_][\w.-]*:)?([A-Za-z_][\w.-]*)(?:\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/\1\2\s*>)/g

// Direct child fields of an element body. Namespace prefixes are dropped
// (g:price and price both become "price"); repeated fields keep every value.
function parseFields(body: string): FeedItem {
  const out: FeedItem = {}
  for (const m of body.matchAll(FIELD_RE)) {
    const name = m[2]
    if (!name) continue // CDATA / comment between fields
    const value = m[3] === undefined ? '' : textOf(m[3])
    ;(out[name] ??= []).push(value)
  }
  return out
}

// All <item> (RSS) or <entry> (Atom) elements of a product feed.
export function parseProductFeed(xml: string): FeedItem[] {
  const items: FeedItem[] = []
  for (const m of xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1\s*>/g)) {
    items.push(parseFields(m[2]))
  }
  return items
}

// ── Item → product row ──────────────────────────────────────────────────────

const first = (item: FeedItem, key: string): string => (item[key]?.find((v) => v !== '') ?? '').trim()

// "34.00 DKK", "DKK 34.00", "34,00 DKK", "1.234,50 DKK", "1,234.50 USD"
// → { amount: "34.00", currency: "DKK" }. With both separators present the last
// one is the decimal mark; a lone comma is decimal unless it groups thousands.
export function parsePrice(raw: string): { amount: string; currency: string } | null {
  const currency = raw.match(/\b[A-Z]{3}\b/)?.[0] ?? ''
  let num = raw.replace(/[^\d.,]/g, '')
  if (!num) return null
  const lastComma = num.lastIndexOf(',')
  const lastDot = num.lastIndexOf('.')
  if (lastComma !== -1 && lastDot !== -1) {
    num = lastComma > lastDot ? num.replace(/\./g, '').replace(',', '.') : num.replace(/,/g, '')
  } else if (lastComma !== -1) {
    num = /^\d{1,3}(,\d{3})+$/.test(num) ? num.replace(/,/g, '') : num.replace(',', '.')
  }
  const n = Number(num)
  if (!Number.isFinite(n)) return null
  return { amount: n.toFixed(2), currency }
}

// Fields consumed into product columns / the variant. Everything else becomes a
// feed.* metafield. availability, gtin and mpn are deliberately kept as
// metafields too, so their exact source value can be mapped by name.
const CORE_FIELDS = new Set([
  'id',
  'title',
  'description',
  'link',
  'image_link',
  'additional_image_link',
  'price',
  'sale_price',
  'brand',
  'product_type',
  // Atom/RSS channel-style fields that carry no product data
  'updated',
  'summary',
])

export type FeedConversion = {
  products: SourceProduct[]
  skippedNoId: number
  duplicateIds: number
}

export function feedItemsToProducts(items: FeedItem[]): FeedConversion {
  const products: SourceProduct[] = []
  const seen = new Set<string>()
  let skippedNoId = 0
  let duplicateIds = 0

  for (const item of items) {
    const id = first(item, 'id')
    if (!id) {
      skippedNoId++
      continue
    }
    if (seen.has(id)) {
      duplicateIds++
      continue
    }
    seen.add(id)

    const regular = parsePrice(first(item, 'price'))
    const sale = parsePrice(first(item, 'sale_price'))
    const onSale = !!(regular && sale && Number(sale.amount) < Number(regular.amount))
    // ProfitMetrics feeds (pm:) give a bare <g:price> and the currency in
    // pm:price_currency — used only when the price itself carries none.
    const fallbackCurrency = first(item, 'price_currency').toUpperCase()
    const currency =
      (onSale ? sale?.currency : regular?.currency) ||
      regular?.currency ||
      sale?.currency ||
      (/^[A-Z]{3}$/.test(fallbackCurrency) ? fallbackCurrency : null)

    // Stock: g:availability when present (unchanged behaviour: 1 / 0). Without
    // it, a ProfitMetrics pm:num_stock gives the real quantity. With neither,
    // the product counts as in stock, as before.
    const availability = first(item, 'availability').toLowerCase().replace(/\s+/g, '_')
    const numStock = first(item, 'num_stock')
    const stockQty = availability === '' && /^-?\d+(\.\d+)?$/.test(numStock) ? Math.max(0, Math.floor(Number(numStock))) : null
    const inStock =
      stockQty !== null
        ? stockQty > 0
        : availability === '' || availability === 'in_stock' || availability === 'preorder' || availability === 'backorder'

    const imageUrls = [...(item.image_link ?? []), ...(item.additional_image_link ?? [])]
      .map((s) => s.trim())
      .filter(Boolean)

    const metafields = Object.entries(item)
      .filter(([key]) => !CORE_FIELDS.has(key))
      .map(([key, values]) => ({
        namespace: 'feed',
        key,
        value: values.filter((v) => v !== '').join(', '),
        type: 'single_line_text_field',
      }))
      .filter((mf) => mf.value !== '')

    products.push({
      id,
      title: first(item, 'title') || null,
      body_html: first(item, 'description') || null,
      vendor: first(item, 'brand') || null,
      product_type: first(item, 'product_type') || null,
      status: 'active',
      handle: null,
      link: first(item, 'link') || null,
      published_at: null,
      tags: '',
      images: imageUrls.map((src, i) => ({
        id: i + 1,
        src,
        alt: null,
        position: i + 1,
        variant_ids: [],
      })),
      variants: [
        {
          id,
          title: 'Default Title',
          price: onSale ? sale!.amount : (regular?.amount ?? sale?.amount ?? null),
          compare_at_price: onSale ? regular!.amount : null,
          currency,
          sku: first(item, 'mpn') || first(item, 'sku') || null,
          barcode: first(item, 'gtin') || null,
          inventory_quantity: stockQty ?? (inStock ? 1 : 0),
          option1: null,
          option2: null,
          option3: null,
        },
      ],
      options: [],
      collections: [],
      metafields,
    })
  }

  return { products, skippedNoId, duplicateIds }
}

// Fetch + parse + convert. Throws an AppError when the URL yields no products,
// so a wrong URL (an HTML page, an empty response) never wipes a feed's
// existing products during sync.
export async function fetchFeedUrlProducts(
  feedUrl: string,
  auth?: FeedAuth | null
): Promise<FeedConversion & { itemCount: number }> {
  const xml = await fetchFeedText(feedUrl, auth)
  const items = parseProductFeed(xml)
  const conversion = feedItemsToProducts(items)
  if (conversion.products.length === 0) {
    throw new AppError(
      items.length === 0
        ? 'No products found in the feed. Expected a Google Shopping feed (RSS/XML with <item> elements)'
        : 'The feed contains items, but none of them has an id'
    )
  }
  return { ...conversion, itemCount: items.length }
}

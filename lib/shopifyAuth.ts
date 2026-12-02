// Shopify's OAuth token endpoint: getting access tokens from an app's client
// ID and secret. Server-side only.
//
// This is the ONE place that POSTs to Shopify outside /graphql.json, and it
// only ever POSTs to `/admin/oauth/access_token`. That endpoint hands out
// tokens; it changes nothing in the shop, so Shopify stays read-only (AGENTS.md).
// scripts/check-shopify-readonly.ts allows that one URL in this one file.
//
// Three grants, all against the same endpoint:
//   client credentials   app and shop in the same Shopify organization; ID +
//                        secret → a 24-hour token, no browser involved
//   authorization code   after the merchant approved the app in Shopify;
//                        code → a 1-hour token + a 90-day refresh token
//   refresh token        refresh token → a new pair (the old refresh token is
//                        retired once the new one is used)
//
// Nothing here touches our database; lib/projectShopify.ts stores and renews.

import { createHmac, timingSafeEqual } from 'crypto'

const SHOP_DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/

// "my-shop", "my-shop.myshopify.com" or "https://my-shop.myshopify.com/admin"
// → "my-shop.myshopify.com". Null when it isn't a *.myshopify.com address: the
// token endpoint only answers on that domain, never on the shop's own one.
export function toMyshopifyDomain(input: string): string | null {
  let s = input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '')
  if (s && !s.includes('.')) s = `${s}.myshopify.com`
  return SHOP_DOMAIN.test(s) ? s : null
}

export type TokenGrant = {
  accessToken: string
  // Seconds. Null when Shopify sent none (a token that doesn't expire).
  expiresIn: number | null
  refreshToken: string | null
  refreshTokenExpiresIn: number | null
  scope: string | null
}

// Shopify answered, and said no. `code` is the OAuth error field, e.g.
// `shop_not_permitted` (client credentials across organizations) or
// `invalid_client` (unknown ID or wrong secret). `status` tells a refused
// grant (4xx: needs a person) from a Shopify-side failure (5xx: retry later).
export class ShopifyTokenError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    readonly description: string | null
  ) {
    super(
      `Shopify token request failed (HTTP ${status}${code ? `, ${code}` : ''})${description ? `: ${description}` : ''}`
    )
    this.name = 'ShopifyTokenError'
  }

  get refused(): boolean {
    return this.status >= 400 && this.status < 500 && this.status !== 429
  }
}

type TokenResponse = {
  access_token?: string
  expires_in?: number
  refresh_token?: string
  refresh_token_expires_in?: number
  scope?: string
  error?: string
  error_description?: string
  errors?: string
}

async function requestToken(shop: string, params: Record<string, string>): Promise<TokenGrant> {
  const res = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(params).toString(),
    cache: 'no-store',
  })

  const text = await res.text().catch(() => '')
  let json: TokenResponse = {}
  try {
    json = JSON.parse(text) as TokenResponse
  } catch {
    // A 429 or an HTML error page carries no JSON; the status says enough.
  }

  if (!res.ok || !json.access_token) {
    // Shopify sometimes words the reason as "Oauth error shop_not_permitted: …"
    // in error_description, or as a bare `errors` string.
    const description = json.error_description ?? json.errors ?? null
    const code =
      json.error ?? description?.match(/\b(shop_not_permitted|invalid_client|invalid_request)\b/)?.[1] ?? null
    throw new ShopifyTokenError(res.status, code, description)
  }

  return {
    accessToken: json.access_token,
    expiresIn: typeof json.expires_in === 'number' ? json.expires_in : null,
    refreshToken: json.refresh_token ?? null,
    refreshTokenExpiresIn:
      typeof json.refresh_token_expires_in === 'number' ? json.refresh_token_expires_in : null,
    scope: json.scope ?? null,
  }
}

export function clientCredentialsGrant(shop: string, clientId: string, clientSecret: string) {
  return requestToken(shop, {
    grant_type: 'client_credentials',
    client_id: clientId,
    client_secret: clientSecret,
  })
}

export function authorizationCodeGrant(shop: string, clientId: string, clientSecret: string, code: string) {
  return requestToken(shop, {
    client_id: clientId,
    client_secret: clientSecret,
    code,
    // Required for apps created on or after 1 Dec 2026: a 1-hour token and a
    // refresh token, instead of a token that never expires.
    expiring: '1',
  })
}

export function refreshTokenGrant(shop: string, clientId: string, clientSecret: string, refreshToken: string) {
  return requestToken(shop, {
    grant_type: 'refresh_token',
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
  })
}

export function buildAuthorizeUrl(params: {
  shop: string
  clientId: string
  scopes: string[]
  redirectUri: string
  state: string
}): string {
  const q = new URLSearchParams({
    client_id: params.clientId,
    scope: params.scopes.join(','),
    redirect_uri: params.redirectUri,
    state: params.state,
  })
  return `https://${params.shop}/admin/oauth/authorize?${q.toString()}`
}

// Shopify signs the callback's query string with the app's client secret. Only
// the holder of the secret can produce the signature, so a match proves the
// request came from Shopify for this app.
export function callbackSignatureValid(query: URLSearchParams, clientSecret: string): boolean {
  const hmac = query.get('hmac')
  if (!hmac) return false
  const message = [...query.entries()]
    .filter(([k]) => k !== 'hmac' && k !== 'signature')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
  const digest = createHmac('sha256', clientSecret).update(message).digest('hex')
  const a = Buffer.from(digest, 'hex')
  const b = Buffer.from(hmac, 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}

// The OAuth round trip for a Shopify connection: what we remember between
// sending the user to Shopify's approval screen and Shopify sending them back.
//
// Nothing is written to the project until the callback has a working token, so
// a half-finished attempt never breaks a connection that works. The app's
// client ID and secret wait in an httpOnly cookie instead, encrypted with
// TOKEN_ENCRYPTION_KEY (AES-256-GCM, which also makes it tamper-proof). Only a
// random nonce travels through Shopify as `state`, and the cookie binds the
// callback to the browser that started it.

import { randomBytes } from 'crypto'
import { decryptToken, encryptToken } from '@/lib/crypto'

export const SHOPIFY_OAUTH_COOKIE = 'shopify_oauth_pending'
// Long enough to sign in to Shopify on the way; short enough that a stale
// attempt can't be finished much later.
export const SHOPIFY_OAUTH_MAX_AGE = 15 * 60

export type PendingShopifyOAuth = {
  nonce: string
  projectId: string
  userId: string
  shopUrl: string
  clientId: string
  clientSecret: string
  // ms since epoch, checked against SHOPIFY_OAUTH_MAX_AGE on the way back.
  startedAt: number
}

export function newNonce(): string {
  return randomBytes(24).toString('base64url')
}

export function sealPending(pending: PendingShopifyOAuth): string {
  const { ciphertext, iv, tag } = encryptToken(JSON.stringify(pending))
  return [ciphertext, iv, tag].join('.')
}

// Null for a missing, tampered or expired cookie.
export function openPending(sealed: string | undefined): PendingShopifyOAuth | null {
  if (!sealed) return null
  const [ciphertext, iv, tag] = sealed.split('.')
  if (!ciphertext || !iv || !tag) return null
  try {
    const pending = JSON.parse(decryptToken({ ciphertext, iv, tag })) as PendingShopifyOAuth
    if (Date.now() - pending.startedAt > SHOPIFY_OAUTH_MAX_AGE * 1000) return null
    return pending
  } catch {
    return null
  }
}

// Where Shopify sends the user back. It must be listed, exactly, under
// "Allowed redirection URL(s)" on the app's version in the Dev Dashboard; the
// connect dialog shows it. SHOPIFY_OAUTH_REDIRECT_URI pins it when the app is
// reached through more than one host.
export function shopifyRedirectUri(requestUrl: string): string {
  const configured = process.env.SHOPIFY_OAUTH_REDIRECT_URI
  if (configured) return configured
  return new URL('/api/shopify/oauth/callback', new URL(requestUrl).origin).toString()
}

export const SHOPIFY_OAUTH_COOKIE_OPTIONS = {
  httpOnly: true,
  // 'lax', not 'strict': the user comes back through a top-level redirect FROM
  // Shopify, and a strict cookie would not be sent on that navigation.
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/api/shopify/oauth',
  maxAge: SHOPIFY_OAUTH_MAX_AGE,
}

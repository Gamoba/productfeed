// Resolves a project's Shopify credentials and builds a client from them.
// Server-side only — decrypted tokens and secrets never leave this process.
//
// Every Shopify call resolves credentials from a project: there is no global
// env fallback. A project without a stored, usable connection surfaces a clear
// error instead of silently using shared credentials.
//
// How the access token is found depends on projects.shopify_auth_method
// (migration 069):
//   access_token        the pasted token, as is. Never expires.
//   client_credentials  the cached token while it has more than 5 minutes
//                       left; otherwise a new 24-hour one from the client ID
//                       and secret.
//   oauth               the cached token while it has more than 5 minutes
//                       left; otherwise the refresh token buys a new pair.
//                       One refresher per project at a time
//                       (token_refresh_locked_until), as Shopify asks.

import type { SupabaseClient } from '@supabase/supabase-js'
import {
  createShopifyClient,
  ShopifyAuthError,
  type ShopifyClient,
  type ShopifyCredentials,
} from '@/lib/shopify'
import { decryptToken, encryptToken } from '@/lib/crypto'
import { AppError, dbError } from '@/lib/errors'
import {
  clientCredentialsGrant,
  refreshTokenGrant,
  ShopifyTokenError,
  type TokenGrant,
} from '@/lib/shopifyAuth'

export type ShopifyAuthMethod = 'access_token' | 'client_credentials' | 'oauth'

// Renew a token this long before Shopify says it expires, so a request that
// starts now doesn't land on an expired token.
const EXPIRY_MARGIN_MS = 5 * 60 * 1000
// How long a refresher may hold the lock. A token request takes about a
// second; this only matters if the process holding it dies.
const LOCK_MS = 30 * 1000
const LOCK_WAIT_STEP_MS = 500
const LOCK_WAIT_TRIES = 40

const COLUMNS = [
  'shop_url',
  'shopify_auth_method',
  'shopify_client_id',
  'shopify_client_secret_ciphertext',
  'shopify_client_secret_iv',
  'shopify_client_secret_tag',
  'access_token_ciphertext',
  'access_token_iv',
  'access_token_tag',
  'access_token_expires_at',
  'refresh_token_ciphertext',
  'refresh_token_iv',
  'refresh_token_tag',
  'refresh_token_expires_at',
].join(', ')

type ProjectAuthRow = {
  shop_url: string | null
  shopify_auth_method: ShopifyAuthMethod
  shopify_client_id: string | null
  shopify_client_secret_ciphertext: string | null
  shopify_client_secret_iv: string | null
  shopify_client_secret_tag: string | null
  access_token_ciphertext: string | null
  access_token_iv: string | null
  access_token_tag: string | null
  access_token_expires_at: string | null
  refresh_token_ciphertext: string | null
  refresh_token_iv: string | null
  refresh_token_tag: string | null
  refresh_token_expires_at: string | null
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function decryptParts(
  ciphertext: string | null,
  iv: string | null,
  tag: string | null
): string | null {
  if (!ciphertext || !iv || !tag) return null
  return decryptToken({ ciphertext, iv, tag })
}

async function loadRow(db: SupabaseClient, projectId: string): Promise<ProjectAuthRow & { shop_url: string }> {
  const { data, error } = await db
    .from('projects')
    .select(COLUMNS)
    .eq('id', projectId)
    .maybeSingle<ProjectAuthRow>()

  if (error) dbError('getProjectCredentials', error)
  if (!data) throw new AppError('The project was not found', 404)
  if (!data.shop_url) throw new AppError('The shop has no Shopify connection set up yet')
  return data as ProjectAuthRow & { shop_url: string }
}

// The stored token, if there is one that won't expire in the next few minutes.
function freshStoredToken(row: ProjectAuthRow): string | null {
  const token = decryptParts(row.access_token_ciphertext, row.access_token_iv, row.access_token_tag)
  if (!token) return null
  if (row.access_token_expires_at === null) return token
  const left = new Date(row.access_token_expires_at).getTime() - Date.now()
  return left > EXPIRY_MARGIN_MS ? token : null
}

function appCredentials(row: ProjectAuthRow): { clientId: string; clientSecret: string } {
  const clientSecret = decryptParts(
    row.shopify_client_secret_ciphertext,
    row.shopify_client_secret_iv,
    row.shopify_client_secret_tag
  )
  if (!row.shopify_client_id || !clientSecret) {
    throw new ShopifyAuthError(
      'The shop’s Shopify app credentials are missing. Reconnect the shop via "Change source" on the shop page.'
    )
  }
  return { clientId: row.shopify_client_id, clientSecret }
}

function iso(secondsFromNow: number | null): string | null {
  return secondsFromNow === null ? null : new Date(Date.now() + secondsFromNow * 1000).toISOString()
}

// The token columns to write after a grant. Shared with the connect routes so
// a fresh connection and a renewal store tokens the same way.
export function tokenColumns(grant: TokenGrant) {
  const access = encryptToken(grant.accessToken)
  const refresh = grant.refreshToken ? encryptToken(grant.refreshToken) : null
  return {
    access_token_ciphertext: access.ciphertext,
    access_token_iv: access.iv,
    access_token_tag: access.tag,
    access_token_expires_at: iso(grant.expiresIn),
    refresh_token_ciphertext: refresh?.ciphertext ?? null,
    refresh_token_iv: refresh?.iv ?? null,
    refresh_token_tag: refresh?.tag ?? null,
    refresh_token_expires_at: refresh ? iso(grant.refreshTokenExpiresIn) : null,
  }
}

// What a refused grant means to the person who has to fix it.
function authErrorFor(err: ShopifyTokenError, method: ShopifyAuthMethod): ShopifyAuthError {
  const fix = 'Reconnect the shop via "Change source" on the shop page.'
  if (err.code === 'invalid_client') {
    return new ShopifyAuthError(
      `Shopify no longer accepts the app’s client ID and secret. The secret may have been rotated, or the app deleted. ${fix}`
    )
  }
  if (method === 'oauth') {
    return new ShopifyAuthError(
      `Shopify refused to renew the access token (${err.code ?? `HTTP ${err.status}`}). The app has probably been uninstalled from the shop. ${fix}`
    )
  }
  return new ShopifyAuthError(
    `Shopify refused a new access token (${err.code ?? `HTTP ${err.status}`}${err.description ? `: ${err.description}` : ''}). The app has probably been uninstalled from the shop. ${fix}`
  )
}

async function saveGrant(db: SupabaseClient, projectId: string, grant: TokenGrant, extra: Record<string, unknown> = {}) {
  const cols = tokenColumns(grant)
  // Client credentials returns no refresh token; don't blank a column that
  // method never uses anyway.
  const update = grant.refreshToken
    ? cols
    : {
        access_token_ciphertext: cols.access_token_ciphertext,
        access_token_iv: cols.access_token_iv,
        access_token_tag: cols.access_token_tag,
        access_token_expires_at: cols.access_token_expires_at,
      }
  const { error } = await db
    .from('projects')
    .update({ ...update, ...extra })
    .eq('id', projectId)
  if (error) dbError('saveShopifyToken', error)
}

async function renewClientCredentials(db: SupabaseClient, projectId: string, row: ProjectAuthRow & { shop_url: string }) {
  const { clientId, clientSecret } = appCredentials(row)
  let grant: TokenGrant
  try {
    grant = await clientCredentialsGrant(row.shop_url, clientId, clientSecret)
  } catch (err) {
    if (err instanceof ShopifyTokenError && err.refused) throw authErrorFor(err, 'client_credentials')
    throw err
  }
  // Parallel requests may each fetch one; every token stays valid for its own
  // 24 hours, so the last write simply wins.
  await saveGrant(db, projectId, grant)
  return grant.accessToken
}

// Takes the refresh lock if nobody holds it (or the holder's time ran out).
async function claimRefreshLock(db: SupabaseClient, projectId: string): Promise<boolean> {
  const now = new Date()
  const { data, error } = await db
    .from('projects')
    .update({ token_refresh_locked_until: new Date(now.getTime() + LOCK_MS).toISOString() })
    .eq('id', projectId)
    .or(`token_refresh_locked_until.is.null,token_refresh_locked_until.lt.${now.toISOString()}`)
    .select('id')
  if (error) dbError('claimRefreshLock', error)
  return (data?.length ?? 0) > 0
}

async function releaseRefreshLock(db: SupabaseClient, projectId: string) {
  const { error } = await db.from('projects').update({ token_refresh_locked_until: null }).eq('id', projectId)
  if (error) console.error(`[projectShopify] could not release refresh lock on ${projectId}:`, error)
}

async function renewOAuth(db: SupabaseClient, projectId: string, rejected: string | null): Promise<string> {
  for (let attempt = 0; attempt < LOCK_WAIT_TRIES; attempt++) {
    const row = await loadRow(db, projectId)

    // Someone else may have refreshed while we waited — or before we looked.
    const stored = freshStoredToken(row)
    if (stored && stored !== rejected) return stored

    if (await claimRefreshLock(db, projectId)) {
      try {
        // Re-read under the lock: the previous holder may have just finished.
        const locked = await loadRow(db, projectId)
        const nowStored = freshStoredToken(locked)
        if (nowStored && nowStored !== rejected) return nowStored

        const refreshToken = decryptParts(
          locked.refresh_token_ciphertext,
          locked.refresh_token_iv,
          locked.refresh_token_tag
        )
        const refreshExpired =
          locked.refresh_token_expires_at !== null &&
          new Date(locked.refresh_token_expires_at).getTime() <= Date.now()
        if (!refreshToken || refreshExpired) {
          throw new ShopifyAuthError(
            'The Shopify connection has run out: it wasn’t used for 90 days, so Shopify’s refresh token expired. Reconnect the shop via "Change source" on the shop page.'
          )
        }

        const { clientId, clientSecret } = appCredentials(locked)
        let grant: TokenGrant
        try {
          grant = await refreshTokenGrant(locked.shop_url, clientId, clientSecret, refreshToken)
        } catch (err) {
          // A timeout or 5xx is safe to retry later with the same refresh
          // token (Shopify returns the same rotated pair); only a refusal
          // needs a person.
          if (err instanceof ShopifyTokenError && err.refused) throw authErrorFor(err, 'oauth')
          throw err
        }
        // Store the new pair before anything else: the old refresh token
        // stops working once the new one has been used.
        await saveGrant(db, projectId, grant, { token_refresh_locked_until: null })
        return grant.accessToken
      } finally {
        await releaseRefreshLock(db, projectId)
      }
    }

    await sleep(LOCK_WAIT_STEP_MS)
  }
  throw new AppError('Timed out waiting for the Shopify access token to be renewed. Try again in a moment.', 503)
}

// A usable access token. `rejected` is a token Shopify just answered 401 to,
// which must not be handed back even if it looks fresh.
async function accessTokenFor(
  db: SupabaseClient,
  projectId: string,
  row: ProjectAuthRow & { shop_url: string },
  rejected: string | null
): Promise<string> {
  if (row.shopify_auth_method === 'access_token') {
    const token = decryptParts(row.access_token_ciphertext, row.access_token_iv, row.access_token_tag)
    if (!token) throw new AppError('The shop has no Shopify connection set up yet')
    if (rejected) throw new ShopifyAuthError()
    return token
  }

  if (!rejected) {
    const stored = freshStoredToken(row)
    if (stored) return stored
  }

  return row.shopify_auth_method === 'oauth'
    ? renewOAuth(db, projectId, rejected)
    : renewClientCredentials(db, projectId, row)
}

// The project's shop and a currently valid access token. Throws a clear error
// if the project is missing, has no connection yet, or Shopify won't issue a
// token any more (ShopifyAuthError).
export async function getProjectCredentials(
  db: SupabaseClient,
  projectId: string
): Promise<ShopifyCredentials> {
  const row = await loadRow(db, projectId)
  return { shopUrl: row.shop_url, accessToken: await accessTokenFor(db, projectId, row, null) }
}

export async function createShopifyClientForProject(
  db: SupabaseClient,
  projectId: string
): Promise<ShopifyClient> {
  const row = await loadRow(db, projectId)
  const accessToken = await accessTokenFor(db, projectId, row, null)
  return createShopifyClient(
    { shopUrl: row.shop_url, accessToken },
    {
      renewToken:
        row.shopify_auth_method === 'access_token'
          ? undefined
          : async (rejected) => accessTokenFor(db, projectId, await loadRow(db, projectId), rejected),
    }
  )
}

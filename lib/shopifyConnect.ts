// Finishing a Shopify connection: check the token works, then store it with
// whatever it takes to get the next one. Shared by the three ways a project
// connects (app/api/projects/[projectId]/connect for a pasted token and for
// client credentials, app/api/shopify/oauth/callback for OAuth), so they all
// check and store the same way. Server-side only.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { User } from '@supabase/supabase-js'
import { createShopifyClient } from '@/lib/shopify'
import { encryptToken } from '@/lib/crypto'
import { AppError } from '@/lib/errors'
import { logActivity } from '@/lib/activity'
import { missingScopes, type MissingScope } from '@/lib/shopifyScopes'
import { tokenColumns, type ShopifyAuthMethod } from '@/lib/projectShopify'
import type { ProjectRow } from '@/lib/feeds'
import type { TokenGrant } from '@/lib/shopifyAuth'

type ProbeBody = {
  data?: {
    shop?: {
      name?: string
      myshopifyDomain?: string
      primaryDomain?: { url?: string } | null
    } | null
    currentAppInstallation?: { accessScopes?: Array<{ handle: string }> }
  }
  errors?: Array<{ message?: string }>
}

export type ShopifyConnectResult = {
  ok: true
  connection_status: 'connected'
  last_verified_at: string
  shop: string
  auth_method: ShopifyAuthMethod
  // Non-blocking: the token authenticates, but some capabilities are degraded
  // without these. The UI surfaces them as warnings rather than refusing the
  // connection — a feed of plain product fields works fine without any of them.
  missingScopes: MissingScope[]
  grantedScopes: string[]
}

const METHOD_LABEL: Record<ShopifyAuthMethod, string> = {
  access_token: 'access token',
  client_credentials: 'app credentials',
  oauth: 'app approved in Shopify',
}

// Probes the token BEFORE persisting; stores nothing unless Shopify accepts it.
// Throws an AppError (400) with a message meant for the user otherwise.
export async function probeAndSaveShopifyConnection(
  db: SupabaseClient,
  input: {
    user: User
    owned: ProjectRow
    shopUrl: string
    method: ShopifyAuthMethod
    grant: TokenGrant
    // Required for client_credentials and oauth.
    app?: { clientId: string; clientSecret: string }
  }
): Promise<ShopifyConnectResult> {
  const { user, owned, shopUrl, method, grant, app } = input

  // ── Probe before persisting ────────────────────────────────────────────────
  let probe
  try {
    probe = await createShopifyClient({ shopUrl, accessToken: grant.accessToken }).probeShopifyAccess()
  } catch (err) {
    throw new AppError(
      `Could not reach Shopify. Check the shop URL. (${err instanceof Error ? err.message : 'network error'})`,
      400
    )
  }

  let parsed: ProbeBody = {}
  try {
    parsed = JSON.parse(probe.rawBody) as ProbeBody
  } catch {
    // fall through — handled by the success check below
  }

  const authenticated = probe.httpStatus === 200 && !!parsed.data?.shop && !parsed.errors?.length
  if (!authenticated && probe.httpStatus === 403) {
    throw new AppError(
      'Shopify gave a token but refused to answer with it (HTTP 403). The app’s IP allowlist in the Dev Dashboard most likely doesn’t include Kompara’s servers. Shopify requires one for apps installed on a shop outside the app’s own organization. Nothing was saved.',
      400
    )
  }
  if (!authenticated) {
    const detail =
      parsed.errors?.[0]?.message ??
      (probe.httpStatus === 401 || probe.httpStatus === 403 ? 'access token rejected' : `HTTP ${probe.httpStatus}`)
    throw new AppError(`The connection could not be verified: ${detail}. Nothing was saved.`, 400)
  }

  const scopes = parsed.data?.currentAppInstallation?.accessScopes?.map((s) => s.handle) ?? []

  // Customer-facing storefront root (e.g. "https://www.vinnu.dk"). Product links
  // fall back to this when the selected market has no Shopify Markets web
  // presence of its own — see migration 030. Trailing slash stripped so callers
  // can append paths without doubling up.
  const primaryDomain = parsed.data?.shop?.primaryDomain?.url?.trim().replace(/\/+$/, '') || null

  // ── Persist (encrypted) on success ──────────────────────────────────────────
  const now = new Date().toISOString()
  const secret = app ? encryptToken(app.clientSecret) : null

  const { error: updateErr } = await db
    .from('projects')
    .update({
      // Connecting Shopify (re)makes it the project's source; any feed URL from
      // a previous feed-URL setup is dropped.
      source_type: 'shopify',
      feed_url: null,
      feed_auth_ciphertext: null,
      feed_auth_iv: null,
      feed_auth_tag: null,
      shop_url: shopUrl,
      primary_domain: primaryDomain,
      shopify_auth_method: method,
      shopify_client_id: app?.clientId ?? null,
      shopify_client_secret_ciphertext: secret?.ciphertext ?? null,
      shopify_client_secret_iv: secret?.iv ?? null,
      shopify_client_secret_tag: secret?.tag ?? null,
      ...tokenColumns(grant),
      token_refresh_locked_until: null,
      connection_status: 'connected',
      last_verified_at: now,
      updated_at: now,
    })
    .eq('id', owned.id)

  if (updateErr) {
    console.error('[shopifyConnect] could not save the connection:', updateErr)
    throw new AppError('The connection worked, but could not be saved. Try again.', 500)
  }

  // The shop address and method only; tokens and secrets are never logged.
  const sameShop = owned.source_type !== 'feed_url' && owned.shop_url === shopUrl
  await logActivity(db, {
    user,
    projectId: owned.id,
    accountId: owned.account_id,
    area: 'Connections',
    action: sameShop
      ? `Shopify connection renewed (${METHOD_LABEL[method]})`
      : `Shopify connected (${METHOD_LABEL[method]})`,
    before: sameShop ? null : owned.source_type === 'feed_url' ? 'Feed URL' : owned.shop_url,
    after: shopUrl,
  })

  return {
    ok: true,
    connection_status: 'connected',
    last_verified_at: now,
    shop: parsed.data?.shop?.myshopifyDomain ?? parsed.data?.shop?.name ?? shopUrl,
    auth_method: method,
    missingScopes: missingScopes(scopes),
    grantedScopes: scopes,
  }
}

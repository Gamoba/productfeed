import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase-server'
import { adminDb, canManageShop, getOwnedProject, NOT_SHOP_MANAGER } from '@/lib/feeds'
import { createShopifyClientForProject } from '@/lib/projectShopify'
import { missingScopes, OAUTH_SCOPES } from '@/lib/shopifyScopes'
import { enforceRateLimit } from '@/lib/rateLimit'
import { AppError, errorResponse } from '@/lib/errors'
import { probeAndSaveShopifyConnection } from '@/lib/shopifyConnect'
import {
  buildAuthorizeUrl,
  clientCredentialsGrant,
  toMyshopifyDomain,
  ShopifyTokenError,
  type TokenGrant,
} from '@/lib/shopifyAuth'
import {
  newNonce,
  sealPending,
  shopifyRedirectUri,
  SHOPIFY_OAUTH_COOKIE,
  SHOPIFY_OAUTH_COOKIE_OPTIONS,
} from '@/lib/shopifyOAuth'

// POST — configure (or replace) a project's Shopify connection.
//
// Two bodies:
//   { shop_url, client_id, client_secret }   an app from Shopify's Dev Dashboard.
//       Tries client credentials first (app and shop in the same Shopify
//       organization). If Shopify refuses that with `shop_not_permitted`, the
//       app lives in another organization and the shop has to approve it:
//       answers { oauth_required, authorize_url } and parks the credentials in
//       an encrypted cookie for /api/shopify/oauth/callback. Nothing is stored
//       on the project until a token works.
//   { shop_url, access_token }   a token pasted from an app created in the
//       Shopify admin before Shopify stopped allowing those. Kept for shops
//       that still have one.
//
// Either way the token is probed before anything is persisted, and tokens and
// secrets never leave this server-side handler.
export async function POST(req: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params

  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await getSessionUser(supabase)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const owned = await getOwnedProject(user.id, projectId)
  if (!owned) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!(await canManageShop(user.id, owned.account_id))) return NextResponse.json({ error: NOT_SHOP_MANAGER }, { status: 403 })

  const body = (await req.json().catch(() => ({}))) as {
    shop_url?: string
    access_token?: string
    client_id?: string
    client_secret?: string
  }

  try {
    await enforceRateLimit(user.id, 'shopify_connect')

    const db = adminDb()
    const clientId = (body.client_id ?? '').trim()
    const clientSecret = (body.client_secret ?? '').trim()

    // ── Pasted access token (admin-created custom app) ───────────────────────
    if (!clientId && !clientSecret) {
      // Only a *.myshopify.com address, as for an app below. The server sends
      // the token to this host, so any other address would let it be pointed
      // at internal or third-party hosts (security review, 3 Dec 2026).
      const shopUrl = toMyshopifyDomain(body.shop_url ?? '')
      const accessToken = (body.access_token ?? '').trim()
      if (!shopUrl) {
        throw new AppError('Enter the shop’s myshopify.com address, e.g. your-shop.myshopify.com.', 400)
      }
      if (!accessToken) throw new AppError('access_token is required', 400)
      const grant: TokenGrant = {
        accessToken,
        expiresIn: null,
        refreshToken: null,
        refreshTokenExpiresIn: null,
        scope: null,
      }
      return NextResponse.json(
        await probeAndSaveShopifyConnection(db, { user, owned, shopUrl, method: 'access_token', grant })
      )
    }

    // ── Client ID + secret (Dev Dashboard app) ───────────────────────────────
    if (!clientId || !clientSecret) throw new AppError('Enter both the client ID and the client secret', 400)
    const shopUrl = toMyshopifyDomain(body.shop_url ?? '')
    if (!shopUrl) {
      throw new AppError(
        'Enter the shop’s myshopify.com address, e.g. your-shop.myshopify.com. Shopify only hands out tokens on that address, not on the shop’s own domain.',
        400
      )
    }
    const app = { clientId, clientSecret }

    let grant: TokenGrant
    try {
      grant = await clientCredentialsGrant(shopUrl, clientId, clientSecret)
    } catch (err) {
      if (!(err instanceof ShopifyTokenError)) {
        throw new AppError(
          `Could not reach Shopify. Check the shop URL. (${err instanceof Error ? err.message : 'network error'})`,
          400
        )
      }
      if (err.code === 'shop_not_permitted') {
        // The app isn't in the shop's organization: the shop has to approve it.
        const nonce = newNonce()
        const redirectUri = shopifyRedirectUri(req.url)
        const jar = await cookies()
        jar.set(
          SHOPIFY_OAUTH_COOKIE,
          sealPending({
            nonce,
            projectId,
            userId: user.id,
            shopUrl,
            clientId,
            clientSecret,
            startedAt: Date.now(),
          }),
          SHOPIFY_OAUTH_COOKIE_OPTIONS
        )
        return NextResponse.json({
          oauth_required: true,
          authorize_url: buildAuthorizeUrl({ shop: shopUrl, clientId, scopes: OAUTH_SCOPES, redirectUri, state: nonce }),
          redirect_uri: redirectUri,
        })
      }
      if (err.code === 'invalid_client' || err.status === 401) {
        throw new AppError(
          'Shopify doesn’t recognise this client ID and secret. Copy both again from the app’s Settings page in the Dev Dashboard. Nothing was saved.',
          400
        )
      }
      if (err.status === 404) {
        throw new AppError('No Shopify shop answered at that address. Check the myshopify.com address.', 400)
      }
      throw new AppError(
        `Shopify refused the connection${err.description ? `: ${err.description}` : ` (${err.code ?? `HTTP ${err.status}`})`}. Check that the app is installed on the shop. Nothing was saved.`,
        400
      )
    }

    return NextResponse.json(
      await probeAndSaveShopifyConnection(db, { user, owned, shopUrl, method: 'client_credentials', grant, app })
    )
  } catch (err) {
    return errorResponse(err, 'POST /api/projects/[projectId]/connect')
  }
}

// GET — re-read the granted scopes for an already-connected project.
//
// The scopes are NOT stored on the project row, so the only way to know them
// later is to ask Shopify again. That is deliberate: a stored copy goes stale
// the moment someone edits the app in Shopify Admin, and a stale "all good"
// is worse than no answer. One small query, on a single-project page.
export async function GET(_req: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params

  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await getSessionUser(supabase)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const owned = await getOwnedProject(user.id, projectId)
  if (!owned) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  try {
    // Reaches an external API, so it goes through the shared limiter like every
    // other Shopify-touching route.
    await enforceRateLimit(user.id, 'shopify_scope_check')
  } catch (err) {
    return errorResponse(err, 'GET /api/projects/[projectId]/connect')
  }

  try {
    const shopify = await createShopifyClientForProject(adminDb(), projectId)
    const granted = await shopify.fetchGrantedScopes()
    return NextResponse.json({ checked: true, missingScopes: missingScopes(granted) })
  } catch {
    // No connection yet, an undecryptable token, or Shopify being unreachable.
    // This is an advisory check — it must never turn into a page-level error.
    return NextResponse.json({ checked: false, missingScopes: [] })
  }
}

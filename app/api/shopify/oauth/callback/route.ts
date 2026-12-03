import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase-server'
import { adminDb, canManageShop, getOwnedProject, NOT_SHOP_MANAGER } from '@/lib/feeds'
import { AppError } from '@/lib/errors'
import { probeAndSaveShopifyConnection } from '@/lib/shopifyConnect'
import { authorizationCodeGrant, callbackSignatureValid, ShopifyTokenError } from '@/lib/shopifyAuth'
import { openPending, SHOPIFY_OAUTH_COOKIE, SHOPIFY_OAUTH_COOKIE_OPTIONS } from '@/lib/shopifyOAuth'

// GET /api/shopify/oauth/callback — Shopify sends the user here after they
// approved the app on the shop (started by POST /api/projects/[projectId]/connect).
//
// Always ends in a redirect back to the shop page, with the outcome in the
// query string: this URL is reached by a browser navigation, so a JSON error
// would be a dead end. Before the code is exchanged, all of these must hold:
//   • the pending cookie is ours, unexpired, and its nonce equals `state`
//     (CSRF: the callback belongs to the browser that started it)
//   • `shop` is the shop that was being connected
//   • Shopify's HMAC over the query verifies with the app's client secret
//   • the signed-in user is the one who started it, and still has the project
//
// The only request to Shopify here is the token exchange; nothing in the shop
// is changed (AGENTS.md: Shopify is read-only).
function back(origin: string, projectId: string | null, params: Record<string, string>) {
  const url = new URL(projectId ? `/project/${projectId}` : '/', origin)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  return NextResponse.redirect(url)
}

export async function GET(req: Request) {
  const url = new URL(req.url)
  const origin = url.origin
  const jar = await cookies()

  const pending = openPending(jar.get(SHOPIFY_OAUTH_COOKIE)?.value)
  // Single use: clear it whatever happens, so a replayed callback can't reuse it.
  jar.set(SHOPIFY_OAUTH_COOKIE, '', { ...SHOPIFY_OAUTH_COOKIE_OPTIONS, maxAge: 0 })

  const projectId = pending?.projectId ?? null
  const fail = (message: string) => back(origin, projectId, { shopify_error: message })

  const query = url.searchParams
  if (!pending) {
    return fail('The Shopify approval took too long or was started in another browser. Connect the shop again.')
  }
  if (query.get('state') !== pending.nonce) {
    return fail('The Shopify approval could not be verified. Connect the shop again.')
  }
  if (query.get('shop') !== pending.shopUrl) {
    return fail('Shopify sent back a different shop than the one being connected. Connect the shop again.')
  }
  if (!callbackSignatureValid(query, pending.clientSecret)) {
    return fail('Shopify’s signature did not match the app’s client secret. Check the secret and connect again.')
  }
  const code = query.get('code')
  if (!code) return fail('Shopify did not return an approval code. Connect the shop again.')

  try {
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
    } = await getSessionUser(supabase)
    if (!user || user.id !== pending.userId) {
      return fail('Your session changed during the Shopify approval. Sign in and connect the shop again.')
    }

    const owned = await getOwnedProject(user.id, pending.projectId)
    if (!owned) return back(origin, null, { shopify_error: 'The shop was not found.' })
    if (!(await canManageShop(user.id, owned.account_id))) return back(origin, owned.id, { shopify_error: `${NOT_SHOP_MANAGER}.` })

    let grant
    try {
      grant = await authorizationCodeGrant(pending.shopUrl, pending.clientId, pending.clientSecret, code)
    } catch (err) {
      if (err instanceof ShopifyTokenError) {
        console.error('[shopify/oauth/callback] code exchange refused:', err.status, err.code)
        return fail(
          `Shopify refused the approval code${err.code ? ` (${err.code})` : ''}. Check the client secret and connect again.`
        )
      }
      throw err
    }

    const result = await probeAndSaveShopifyConnection(adminDb(), {
      user,
      owned,
      shopUrl: pending.shopUrl,
      method: 'oauth',
      grant,
      app: { clientId: pending.clientId, clientSecret: pending.clientSecret },
    })

    const params: Record<string, string> = { shopify_connected: '1' }
    if (result.missingScopes.length > 0) {
      params.shopify_missing = result.missingScopes.map((s) => s.handle).join(',')
    }
    return back(origin, pending.projectId, params)
  } catch (err) {
    console.error('[shopify/oauth/callback]', err)
    // AppError messages are written for the user; anything else stays in the log.
    return fail(err instanceof AppError ? err.message : 'The connection failed. Try again.')
  }
}

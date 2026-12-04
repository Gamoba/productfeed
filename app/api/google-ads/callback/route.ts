import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase-server'
import { adminDb, canManageShop, getOwnedFeed } from '@/lib/feeds'
import { saveConnection, getFeedSettings, saveFeedSettings } from '@/lib/feedGoogleAds'
import {
  exchangeCode,
  GoogleConnectError,
  redirectUri,
  OAUTH_STATE_COOKIE,
  type GaConnectErrorCode,
  type OAuthState,
} from '@/lib/googleAdsOAuth'

// GET /api/google-ads/callback — Google redirects here after consent.
//
// Always ends in a redirect back to the feed's Performance page, with the
// outcome in the query string. Errors are NOT rendered here: this URL is
// registered with Google and reached by a browser navigation, so a JSON error
// body would be a dead end for the user. Only an error CODE goes in the URL
// (lib/googleAdsOAuth.ts GA_CONNECT_ERRORS); the page shows its fixed message.
function back(origin: string, feedId: string | null, params: Record<string, string>) {
  const path = feedId ? `/feed/${feedId}/google-ads` : '/'
  const url = new URL(path, origin)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  return NextResponse.redirect(url)
}

export async function GET(req: Request) {
  const origin = new URL(req.url).origin
  const jar = await cookies()

  let state: OAuthState | null = null
  try {
    const raw = jar.get(OAUTH_STATE_COOKIE)?.value
    state = raw ? (JSON.parse(raw) as OAuthState) : null
  } catch {
    state = null
  }
  // Single-use: clear it whatever happens, so a replayed callback can't reuse it.
  jar.delete(OAUTH_STATE_COOKIE)

  const url = new URL(req.url)
  const code = url.searchParams.get('code')
  const error = url.searchParams.get('error')
  const returnedState = url.searchParams.get('state')
  const feedId = state?.feedId ?? null
  const fail = (to: string | null, why: GaConnectErrorCode) => back(origin, to, { ga_error: why })

  // State first: a request that didn't come from our own redirect to Google
  // gets nothing but "could not be verified", whatever else it carries.
  if (!state || !returnedState || returnedState !== state.nonce) return fail(feedId, 'unverified')
  if (error) {
    // access_denied is the user clicking cancel — not worth an alarming message.
    if (error !== 'access_denied') console.warn('[google-ads/callback] Google error:', error.slice(0, 100))
    return fail(feedId, error === 'access_denied' ? 'cancelled' : 'google')
  }
  if (!code) return fail(feedId, 'no_code')

  try {
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
    } = await getSessionUser(supabase)
    if (!user) return fail(feedId, 'session')

    const feed = await getOwnedFeed(user.id, state.feedId)
    if (!feed) return fail(null, 'not_found')
    // Checked again here: the role may have changed since the connect started.
    if (!(await canManageShop(user.id, feed.account_id, state.feedId))) return fail(state.feedId, 'not_manager')

    const { refreshToken } = await exchangeCode(code, redirectUri(req.url))

    const db = adminDb()
    // The grant is shared by everyone in the feed's account.
    const connection = await saveConnection(db, feed.account_id, user.id, {
      refreshToken,
      accountLabel: user.email ?? null,
      // login_customer_id is unknown until an account is chosen — the picker
      // resolves which manager reaches it and stores it then.
      loginCustomerId: null,
    })

    // Attach the connection to the feed so the picker knows which grant to use.
    // Deliberately does NOT set customer_id: nothing is queried until a human
    // has chosen the account and the two conversion actions.
    const existing = await getFeedSettings(db, state.feedId)
    await saveFeedSettings(db, state.feedId, {
      connection_id: connection.id,
      customer_id: existing?.customer_id ?? null,
    })

    return back(origin, state.feedId, { ga_connected: '1' })
  } catch (err) {
    // Details go to the log, never into the URL.
    console.error('[google-ads/callback]', err)
    return fail(feedId, err instanceof GoogleConnectError ? err.code : 'failed')
  }
}

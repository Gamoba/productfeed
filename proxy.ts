import { NextResponse, type NextRequest } from 'next/server'

// Content-Security-Policy for every page (security review, 4 Dec 2026).
//
// Scripts run only when they carry this request's nonce (or are loaded by one
// that does: 'strict-dynamic'). Next.js reads the nonce from the request's CSP
// header and puts it on its own scripts, so the app works unchanged, while a
// script someone manages to inject into a page does not run. The root layout
// renders every page per request (connection() in app/layout.tsx): a page
// built ahead of time would have no nonce and its scripts would be blocked.
//
// - style-src keeps 'unsafe-inline': React style={{…}} attributes can't carry
//   a nonce. Styles can't run code.
// - img-src allows any https image: product photos come from Shopify's CDN and
//   from whatever host a feed URL points at.
// - connect-src 'self': the browser only talks to this app (Supabase, Shopify,
//   Google and Stripe are called from the server).
// - No form-action: the Claude-access consent form ends in a redirect to the
//   connecting app (claude.ai, or http://localhost for Claude Code), which
//   Chrome checks against form-action.
// - Development needs 'unsafe-eval' (React's error overlay) and ws: (hot reload).
//
// Other headers (X-Frame-Options and so on) are set for every response in
// next.config.ts.
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64')
  const dev = process.env.NODE_ENV === 'development'

  const csp = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? ` 'unsafe-eval'` : ''}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob: https:`,
    `font-src 'self' data:`,
    `connect-src 'self'${dev ? ' ws: wss:' : ''}`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `frame-src 'none'`,
    `frame-ancestors 'none'`,
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ')

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', csp)

  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set('Content-Security-Policy', csp)
  return response
}

export const config = {
  matcher: [
    // Pages only: not API routes (JSON and the feed XML), built assets, the
    // image optimizer or files in public/. Prefetches get the policy with the
    // page they belong to.
    {
      source: '/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|woff2?|txt|xml)$).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
}

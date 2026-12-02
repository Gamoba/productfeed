'use client'

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { OAUTH_SCOPES, type MissingScope } from '@/lib/shopifyScopes'
import './connect.css'

// How a Shopify shop is connected. 'app' (client ID + secret from an app made
// in Shopify's Dev Dashboard) is the way since Shopify stopped allowing custom
// apps in the Shopify admin. 'token' is for shops that still have a token from
// such an app.
type ShopifyMode = 'app' | 'token'

export type ProjectSource = 'shopify' | 'feed_url'

export type ConnectResult = {
  connection_status: string
  source_type: ProjectSource
  // Shopify: the shop domain. Feed URL: the feed URL.
  shop: string
  feedUrl: string | null
  productCount: number | null
  // Shopify scopes the token lacks; always empty for a feed URL.
  missingScopes: MissingScope[]
  last_verified_at: string
}

// Connect a project to its product source: a Shopify store (credentials) or a
// public product feed URL (e.g. a Google Shopping feed exported by Umbraco).
//
// Shopify: client ID + secret (or a legacy token) are write-only from the
// client's perspective — sent once, the server gets and probes a token and
// stores everything encrypted, and nothing is read back. When the app lives in
// another Shopify organization than the shop, the server answers
// `oauth_required` and the user approves the app in Shopify; Shopify then
// returns them to the shop page via /api/shopify/oauth/callback. Feed URL: the server downloads the feed once to check it contains
// products before saving.
export function ProjectConnectModal({
  projectId,
  mode,
  initialSource = 'shopify',
  initialShopUrl,
  initialFeedUrl,
  onClose,
  onConnected,
}: {
  projectId: string
  mode: 'connect' | 'rotate'
  initialSource?: ProjectSource
  initialShopUrl?: string | null
  initialFeedUrl?: string | null
  onClose: () => void
  onConnected: (result: ConnectResult) => void
}) {
  const [source, setSource] = useState<ProjectSource>(initialSource)
  const [shopUrl, setShopUrl] = useState(initialShopUrl ?? '')
  const [token, setToken] = useState('')
  const [shopifyMode, setShopifyMode] = useState<ShopifyMode>('app')
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  // Set when Shopify needs the shop to approve the app (OAuth).
  const [authorizeUrl, setAuthorizeUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const redirectUrl = typeof window === 'undefined' ? '' : `${window.location.origin}/api/shopify/oauth/callback`
  const [feedUrl, setFeedUrl] = useState(initialFeedUrl ?? '')
  // Optional HTTP Basic Auth login for a protected feed. Write-only, like the
  // Shopify token: sent once, stored encrypted, never read back.
  const [authUser, setAuthUser] = useState('')
  const [authPass, setAuthPass] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)

  // "rotate" only means "replace the token" for the source the project already
  // uses; switching source is always a fresh connect.
  const rotating = mode === 'rotate' && source === initialSource
  const switching = mode === 'rotate' && source !== initialSource

  const canSubmit =
    !submitting &&
    (source === 'shopify'
      ? shopUrl.trim() !== '' &&
        (shopifyMode === 'app' ? clientId.trim() !== '' && clientSecret.trim() !== '' : token.trim() !== '')
      : feedUrl.trim() !== '')

  async function copyRedirect() {
    try {
      await navigator.clipboard.writeText(redirectUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // Clipboard blocked: the URL is on screen to select by hand.
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    setWarning(null)
    setAuthorizeUrl(null)
    try {
      if (source === 'feed_url') {
        const res = await fetch(`/api/projects/${projectId}/connect-feed`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            feed_url: feedUrl.trim(),
            auth_username: authUser.trim(),
            auth_password: authPass,
            // Re-saving a feed-URL project without retyping the login keeps the
            // stored one (server-side, only for the same origin).
            keep_auth: rotating && authUser.trim() === '',
          }),
        })
        const data = (await res.json()) as {
          connection_status?: string
          last_verified_at?: string
          feed_url?: string
          productCount?: number
          error?: string
        }
        if (!res.ok || data.error) throw new Error(data.error ?? `HTTP ${res.status}`)
        onConnected({
          connection_status: data.connection_status ?? 'connected',
          source_type: 'feed_url',
          shop: data.feed_url ?? feedUrl.trim(),
          feedUrl: data.feed_url ?? feedUrl.trim(),
          productCount: data.productCount ?? null,
          missingScopes: [],
          last_verified_at: data.last_verified_at ?? new Date().toISOString(),
        })
        onClose()
        return
      }

      const res = await fetch(`/api/projects/${projectId}/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          shopifyMode === 'app'
            ? { shop_url: shopUrl.trim(), client_id: clientId.trim(), client_secret: clientSecret.trim() }
            : { shop_url: shopUrl.trim(), access_token: token.trim() }
        ),
      })
      const data = (await res.json()) as Partial<ConnectResult> & {
        error?: string
        oauth_required?: boolean
        authorize_url?: string
      }
      if (!res.ok || data.error) {
        throw new Error(data.error ?? `HTTP ${res.status}`)
      }
      if (data.oauth_required && data.authorize_url) {
        // Nothing is saved yet: the shop has to approve the app first.
        setAuthorizeUrl(data.authorize_url)
        return
      }

      const result: ConnectResult = {
        connection_status: data.connection_status ?? 'connected',
        source_type: 'shopify',
        shop: data.shop ?? shopUrl.trim(),
        feedUrl: null,
        productCount: null,
        missingScopes: data.missingScopes ?? [],
        last_verified_at: data.last_verified_at ?? new Date().toISOString(),
      }

      if (result.missingScopes.length > 0) {
        // The token authenticates, but something will be degraded. Hold the
        // modal open so the user reads it here, where they still have the
        // Shopify app settings in mind — not later, from a feed full of IDs.
        setWarning(
          'Connected, but the app is missing access: ' +
            result.missingScopes.map((s) => `${s.handle}: ${s.impact}`).join(' ')
        )
        onConnected(result)
      } else {
        onConnected(result)
        onClose()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect')
    } finally {
      setSubmitting(false)
    }
  }

  const title =
    mode === 'connect'
      ? 'Connect product source'
      : source === 'feed_url'
        ? rotating
          ? 'Change feed URL'
          : 'Switch to feed URL'
        : rotating
          ? 'Change Shopify connection'
          : 'Switch to Shopify'

  const submitLabel = submitting
    ? source === 'feed_url'
      ? 'Checking the feed…'
      : 'Checking with Shopify…'
    : source === 'feed_url'
      ? rotating
        ? 'Save feed URL'
        : 'Connect feed'
      : rotating
        ? 'Save connection'
        : 'Connect'

  // Portalled to <body> so no ancestor (a table row, an animated page) can clip
  // or contain the fixed backdrop.
  return createPortal(
    <div className="pc-overlay" onClick={onClose}>
      <div
        className="pc-dlg"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <h2>{title}</h2>
        <form onSubmit={submit} className="pc-body">
          <div className="pc-field">
            <span>Source</span>
            <div role="radiogroup" aria-label="Product source" className="pc-seg">
              <SourceOption
                label="Shopify"
                hint="Shopify app"
                selected={source === 'shopify'}
                onSelect={() => {
                  setSource('shopify')
                  setError(null)
                }}
              />
              <SourceOption
                label="Feed URL"
                hint="Google Shopping XML"
                selected={source === 'feed_url'}
                onSelect={() => {
                  setSource('feed_url')
                  setError(null)
                }}
              />
            </div>
          </div>

          {source === 'shopify' ? (
            shopifyMode === 'app' ? (
              <>
                <p className="pc-muted">
                  Connect through an app made in Shopify&apos;s Dev Dashboard. We check it with Shopify before saving.
                  The secret is stored encrypted and never shown again. Kompara only reads and never changes anything
                  in the shop.
                </p>
                <details className="pc-help">
                  <summary>How to set up the app in Shopify</summary>
                  <ol>
                    <li>
                      In the Dev Dashboard (dev.shopify.com), create an app. Make it in the shop&apos;s own organization
                      if you can: then nothing more is needed. An app in another organization (e.g. your agency&apos;s)
                      works too, but the shop has to approve it once in Shopify.
                    </li>
                    <li>
                      On the app&apos;s version, choose these scopes and release it:{' '}
                      <span className="pc-scopes">{OAUTH_SCOPES.join(', ')}</span>
                    </li>
                    <li>
                      Under Allowed redirection URL(s), add:
                      <span className="pc-copy">
                        <span className="pc-url">{redirectUrl}</span>
                        <button type="button" className="link" onClick={copyRedirect}>
                          {copied ? 'Copied' : 'Copy'}
                        </button>
                      </span>
                    </li>
                    <li>Install the app on the shop, then copy the client ID and secret from the app&apos;s Settings.</li>
                  </ol>
                </details>
                <label className="pc-field">
                  <span>Shop address</span>
                  <input
                    type="text"
                    value={shopUrl}
                    onChange={(e) => setShopUrl(e.target.value)}
                    placeholder="your-shop.myshopify.com"
                    autoFocus={mode === 'connect'}
                    className="pc-inp"
                    required
                  />
                  <small>The myshopify.com address, not the shop&apos;s own domain.</small>
                </label>
                <label className="pc-field">
                  <span>Client ID</span>
                  <input
                    type="text"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    autoFocus={rotating}
                    className="pc-inp"
                    required
                  />
                </label>
                <label className="pc-field">
                  <span>Client secret</span>
                  <input
                    type="password"
                    value={clientSecret}
                    onChange={(e) => setClientSecret(e.target.value)}
                    autoComplete="off"
                    className="pc-inp"
                    required
                  />
                </label>
                <button
                  type="button"
                  className="link pc-alt"
                  onClick={() => {
                    setShopifyMode('token')
                    setError(null)
                    setAuthorizeUrl(null)
                  }}
                >
                  I have an Admin API token from an older app
                </button>
              </>
            ) : (
              <>
                <p className="pc-muted">
                  For a shop that still has a custom app made in the Shopify admin. Shopify no longer lets you create
                  those, so new connections use app credentials. The token is stored encrypted and never shown again.
                </p>
                <label className="pc-field">
                  <span>Shop URL</span>
                  <input
                    type="text"
                    value={shopUrl}
                    onChange={(e) => setShopUrl(e.target.value)}
                    placeholder="your-shop.myshopify.com"
                    autoFocus={mode === 'connect'}
                    className="pc-inp"
                    required
                  />
                </label>
                <label className="pc-field">
                  <span>{rotating ? 'New token' : 'Admin API token'}</span>
                  <input
                    type="password"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder={rotating ? 'Paste the new token' : 'shpat_…'}
                    autoComplete="off"
                    autoFocus={rotating}
                    className="pc-inp"
                    required
                  />
                </label>
                <button
                  type="button"
                  className="link pc-alt"
                  onClick={() => {
                    setShopifyMode('app')
                    setError(null)
                  }}
                >
                  Use app credentials instead
                </button>
              </>
            )
          ) : (
            <>
              <p className="pc-muted">
                A public product feed, e.g. the Google Shopping feed an Umbraco site exports. We fetch it once to check
                it has products before saving, and again at every sync.
              </p>
              <label className="pc-field">
                <span>Feed URL</span>
                <input
                  type="url"
                  value={feedUrl}
                  onChange={(e) => setFeedUrl(e.target.value)}
                  placeholder="https://example.com/google-feed.xml"
                  autoFocus
                  className="pc-inp"
                  required
                />
              </label>
              <div className="pc-field">
                <span>Login (optional)</span>
                <div className="pc-two">
                  <input
                    type="text"
                    value={authUser}
                    onChange={(e) => setAuthUser(e.target.value)}
                    placeholder="Username"
                    autoComplete="off"
                    aria-label="Username for the feed"
                    className="pc-inp"
                  />
                  <input
                    type="password"
                    value={authPass}
                    onChange={(e) => setAuthPass(e.target.value)}
                    placeholder="Password"
                    autoComplete="new-password"
                    aria-label="Password for the feed"
                    className="pc-inp"
                  />
                </div>
                <small>
                  {rotating
                    ? 'Only for feeds behind a login (HTTP Basic Auth). Leave the fields empty to keep the saved login on the same domain.'
                    : 'Only for feeds behind a login (HTTP Basic Auth). Stored encrypted and never shown again.'}
                </small>
              </div>
            </>
          )}

          {switching && (
            <p className="note warn">
              {source === 'feed_url'
                ? 'This replaces the Shopify connection, and the saved token is deleted. The feeds fetch products from the feed URL at the next sync.'
                : 'This replaces the feed URL. The feeds fetch products from Shopify at the next sync.'}
            </p>
          )}
          {error && <p className="note warn">{error}</p>}
          {warning && <p className="note warn">{warning}</p>}
          {authorizeUrl && (
            <p className="note">
              <b>The shop has to approve the app.</b> The app is in another Shopify organization than the shop, so
              Shopify asks the shop to approve it once. Check that the redirect URL from step 3 is on the app&apos;s
              version, then continue. You come back here when it&apos;s done. Nothing has been saved yet.
            </p>
          )}

          <div className="pc-foot">
            <button type="button" onClick={onClose} className="wl-btn-secondary" disabled={submitting}>
              {warning ? 'Close' : 'Cancel'}
            </button>
            {authorizeUrl ? (
              <a href={authorizeUrl} className="wl-btn-primary">
                Approve in Shopify
              </a>
            ) : (
              <button type="submit" disabled={!canSubmit} className="wl-btn-primary">
                {submitLabel}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>,
    document.body
  )
}

// One half of the source toggle. Selected = dark, like every segmented control.
function SourceOption({
  label,
  hint,
  selected,
  onSelect,
}: {
  label: string
  hint: string
  selected: boolean
  onSelect: () => void
}) {
  return (
    <button type="button" role="radio" aria-checked={selected} onClick={onSelect} className="pc-opt">
      <b>{label}</b>
      <small>{hint}</small>
    </button>
  )
}

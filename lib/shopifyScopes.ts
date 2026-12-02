// Which Shopify access scopes this app needs, and what breaks without each one.
//
// The app is strictly read-only (see AGENTS.md), so every scope here is a read
// scope. They live in one place because the same list drives three things: the
// warning shown right after connecting, the warning shown on the project page
// afterwards, and the text a developer reads when wondering why a feed is full
// of raw Shopify IDs.
//
// `impact` is written for the person who has to fix it — what they will SEE go
// wrong, not the name of the API call that fails.

export type ScopeRequirement = {
  handle: string
  // false = the connection still works, but some capability is degraded.
  required: boolean
  impact: string
}

export const SHOPIFY_SCOPES: ScopeRequirement[] = [
  {
    handle: 'read_products',
    required: true,
    impact: 'Products cannot be synced at all.',
  },
  {
    handle: 'read_metaobjects',
    required: false,
    impact:
      'Metaobject fields (region, grape, country …) show a Shopify ID instead of the value.',
  },
  {
    handle: 'read_markets',
    required: false,
    impact: 'Markets cannot be loaded when you create a feed.',
  },
  {
    handle: 'read_translations',
    required: false,
    impact: 'Translated titles and descriptions are not fetched for feeds in other languages.',
  },
]

export type MissingScope = ScopeRequirement

// The scopes we want that this token does not have.
//
// An EMPTY granted list means we could not read the scopes, not that none are
// granted — reporting everything as missing there would be a false alarm, so
// callers treat an empty list as "unknown" and skip the check.
export function missingScopes(granted: string[]): MissingScope[] {
  if (granted.length === 0) return []
  return SHOPIFY_SCOPES.filter((s) => !granted.includes(s.handle))
}

// The scopes asked for when a shop connects through Shopify's approval screen
// (OAuth). Read-only, like everything else here. Beyond SHOPIFY_SCOPES above:
// orders and returns for the order sync, inventory and locations for stock
// analytics (lib/shopify.ts fetchLocations), and locales for the shop's
// languages. The same nine scopes the connected shops' tokens carry today.
// Not read_all_orders: it needs Shopify's approval for the app, and the order
// sync is built for the 60-day window (lib/shopifyOrders.ts).
export const OAUTH_SCOPES: string[] = [
  ...SHOPIFY_SCOPES.map((s) => s.handle),
  'read_orders',
  'read_returns',
  'read_inventory',
  'read_locations',
  'read_locales',
]

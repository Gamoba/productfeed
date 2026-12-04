// Names a mapped feed field may have. The name becomes the XML tag in the feed
// (<g:title>, <g:country> for "custom:country"), so it must be a valid tag
// name: a letter or underscore first, then letters, digits and underscores.
//
// Checked on save (lib/ops/feedConfig applyMappings, shared by the UI and the
// MCP tools) and again when the feed is written (lib/feedGenerator), so a name
// saved some other way can't add tags or break the XML (security review,
// 4 Dec 2026). Shared with the browser: no server-only imports.

export const FIELD_NAME_RE = /^(custom:)?[A-Za-z_][A-Za-z0-9_]{0,63}$/

export function isFeedFieldName(name: unknown): name is string {
  return typeof name === 'string' && FIELD_NAME_RE.test(name)
}

// For the "add custom field" box: the part after "custom:".
export const CUSTOM_FIELD_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

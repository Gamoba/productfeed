// Where to send someone after signing in: only a path on this site.
//
// Browsers drop tabs and newlines inside a URL and treat "\" like "/", so a
// value like "/\t/evil.com" or "/\evil.com" turns into "//evil.com", another
// site (security review, 3 Dec 2026). So: no control characters or
// backslashes at all, and the value must resolve to this site when parsed the
// way a browser does.
const BASE = 'http://same-site.invalid'

export function safeNext(v: unknown): string {
  if (typeof v !== 'string' || !v.startsWith('/') || v.startsWith('//')) return '/'
  if (/[\u0000-\u001f\u007f\\]/.test(v)) return '/'
  try {
    const url = new URL(v, BASE)
    if (url.origin !== BASE) return '/'
    return url.pathname + url.search + url.hash
  } catch {
    return '/'
  }
}

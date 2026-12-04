// Runs once when a server instance starts (Next.js instrumentation).
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // User-written regexes (extract mappings) on the linear engine, so none
    // can hang the server. See lib/regexSafety.ts.
    const { enableLinearRegex } = await import('./lib/regexSafety')
    if (enableLinearRegex()) console.log('[regexSafety] linear regex engine on')
  }
}

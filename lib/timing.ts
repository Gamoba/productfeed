// Request timing, to find where page loads spend their time (10 Dec 2026).
//
// Off unless PERF_TIMING=1 is set (in .env.local, or temporarily in Vercel's
// environment variables). When on, each wrapped page or API route logs one
// line to the server log (Vercel → Logs, filter "[timing]"):
//
//   [timing] api/shell 412ms · db 11 calls, 380ms busy, 395ms summed · steps: accounts 41, … · calls: GET accounts@3+38, …
//
// - "db … calls" counts every request a Supabase client made while the page or
//   route ran (database and auth), via timedFetch below.
// - "busy" is the time at least one call was in flight; "summed" adds them up.
//   Busy close to summed means the calls ran one after another (a waterfall);
//   busy well below summed means they ran in parallel.
// - calls are listed as METHOD table@start+duration, in ms from the start, so
//   a waterfall shows as starts that follow each other.
// API routes also get a Server-Timing header, which the browser's DevTools
// show under Network → Timing.
//
// Only table and endpoint names are logged: no query strings, ids or bodies.

import { AsyncLocalStorage } from 'node:async_hooks'

const ENABLED = process.env.PERF_TIMING === '1'

type Call = { what: string; start: number; ms: number }
type Trace = { name: string; t0: number; steps: { label: string; ms: number }[]; calls: Call[] }

const als = new AsyncLocalStorage<Trace>()

/**
 * Runs `fn` as one timed unit (a page render or an API route). Nested calls
 * join the outer unit. Errors (including redirect()/notFound()) pass through.
 */
export async function traced<T>(name: string, fn: () => Promise<T>): Promise<T> {
  if (!ENABLED || als.getStore()) return fn()
  const trace: Trace = { name, t0: performance.now(), steps: [], calls: [] }
  let out: T | undefined
  try {
    out = await als.run(trace, fn)
    return out
  } finally {
    const total = performance.now() - trace.t0
    if (out instanceof Response) {
      try {
        out.headers.set('Server-Timing', serverTiming(trace, total))
      } catch {
        // Immutable headers: the log line still has it.
      }
    }
    console.log(logLine(trace, total))
  }
}

/**
 * Wraps a page component or route handler in traced():
 *   export const GET = timed('api/shell', handleGet)
 *   export default timed('page feed', FeedPage)
 */
export function timed<A extends unknown[], R>(name: string, fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return (...args: A) => traced(name, () => fn(...args))
}

/** Times one step inside a traced unit. A no-op wrapper when timing is off. */
// Takes a promise or a thenable (a Supabase query builder runs when awaited).
export async function step<T>(label: string, work: PromiseLike<T> | (() => PromiseLike<T>)): Promise<T> {
  const trace = ENABLED ? als.getStore() : undefined
  const p = typeof work === 'function' ? work() : work
  if (!trace) return p
  const s = performance.now()
  try {
    return await p
  } finally {
    trace.steps.push({ label, ms: performance.now() - s })
  }
}

/** fetch for Supabase clients (`global: { fetch: timedFetch }`): counts and times each call. */
export const timedFetch: typeof fetch = async (input, init) => {
  const trace = ENABLED ? als.getStore() : undefined
  if (!trace) return fetch(input, init)
  const s = performance.now()
  try {
    return await fetch(input, init)
  } finally {
    trace.calls.push({ what: describe(input, init), start: s - trace.t0, ms: performance.now() - s })
  }
}

function describe(input: Parameters<typeof fetch>[0], init?: RequestInit): string {
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  let path = raw
  try {
    path = new URL(raw).pathname
  } catch {
    // Not a full URL: keep as is, minus any query.
    path = raw.split('?')[0]
  }
  // /rest/v1/feeds → feeds, /rest/v1/rpc/x → rpc/x, /auth/v1/user → auth/user
  const name = path.replace(/^\/rest\/v1\//, '').replace(/^\/auth\/v1\//, 'auth/')
  return `${method} ${name}`
}

function busyMs(calls: Call[]): number {
  const spans = calls.map((c) => [c.start, c.start + c.ms]).sort((a, b) => a[0] - b[0])
  let busy = 0
  let end = -Infinity
  for (const [s, e] of spans) {
    if (s > end) {
      busy += e - s
      end = e
    } else if (e > end) {
      busy += e - end
      end = e
    }
  }
  return busy
}

const r = (n: number) => Math.round(n)

function logLine(t: Trace, total: number): string {
  const summed = t.calls.reduce((n, c) => n + c.ms, 0)
  const parts = [
    `[timing] ${t.name} ${r(total)}ms`,
    `db ${t.calls.length} calls, ${r(busyMs(t.calls))}ms busy, ${r(summed)}ms summed`,
  ]
  if (t.steps.length) parts.push(`steps: ${t.steps.map((s) => `${s.label} ${r(s.ms)}`).join(', ')}`)
  if (t.calls.length) parts.push(`calls: ${t.calls.map((c) => `${c.what}@${r(c.start)}+${r(c.ms)}`).join(', ')}`)
  return parts.join(' · ')
}

function serverTiming(t: Trace, total: number): string {
  const token = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40)
  const entries = [
    `total;dur=${r(total)}`,
    `db;dur=${r(busyMs(t.calls))};desc="${t.calls.length} calls"`,
    ...t.steps.map((s, i) => `${i}_${token(s.label)};dur=${r(s.ms)}`),
  ]
  return entries.join(', ')
}

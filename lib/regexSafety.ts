// Server only (Node). Turns on V8's linear-time regex engine, so the regular
// expressions people write in extract mappings (lib/mappingExtract.ts) can't
// hang the server, however they're written (security review, 3 Dec 2026).
//
// V8's normal engine backtracks: a pattern like (a|aa)+$ takes seconds to
// minutes on an input of a few dozen characters. The linear engine can't
// backtrack, so its time grows with the input and nothing else. It sits behind
// a V8 flag; with the flag on, a regex created with the `l` flag always runs
// on it, and creating one with a feature that engine can't do (backreferences,
// lookahead, the `i` flag) throws instead of silently backtracking.
// lib/mappingExtract.ts uses `l` whenever it's available.
//
// Called from instrumentation.ts at server start, and again (it's idempotent)
// by the modules that evaluate patterns, so scripts and tests get it too.

import v8 from 'node:v8'

let state: boolean | null = null

/** True when `new RegExp(src, 'l')` works in this process. */
export function enableLinearRegex(): boolean {
  if (state !== null) return state
  try {
    v8.setFlagsFromString('--enable-experimental-regexp-engine')
    new RegExp('a', 'l')
    state = true
  } catch (err) {
    state = false
    // Extract patterns then run on the normal engine with only the older
    // guards (lib/mappingExtract.ts). Loud, so a deploy that loses the flag
    // (e.g. a Node version without it) shows up in the logs.
    console.error('[regexSafety] linear regex engine NOT available; extract patterns are not protected:', err)
  }
  return state
}

enableLinearRegex()

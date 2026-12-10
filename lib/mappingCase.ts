// The "Change case" transform: rewrites text written in capitals ("TØRDRAGT
// EXPEDITION HD2 TECH DRY MEND") as Title case or Sentence case, without
// touching the words that have to stay as they are.
//
// Pure string → string, shared by the feed generator and the mapping preview
// (through lib/mappingTransforms), so the preview shows exactly what the feed
// gets.
//
// ── Which titles ────────────────────────────────────────────────────────────
//
// With `onlyShouting` (the default) a value is changed only when at least
// `threshold` % (default 70) of its letters are capitals. A title already
// written by hand ("BIGBLUE 7l ensfarvet tørpose gul") is left alone.
//
// ── Word rules, first match wins (Title and Sentence case) ─────────────────
//
//   1. The shop's word list: written exactly as listed (DIN, SI-TECH, Aqua
//      Lung). Phrases of several words match too. Case is ignored when matching.
//   2. The brand: the product's vendor, written as in the vendor field
//      (SCUBAPRO → ScubaPro). For a vendor of two or more words, its first word
//      alone also matches when it has 3+ letters (BARE from "BARE Sports").
//   3. A unit after a number: 5MM → 5mm, "12.7 CM" → "12.7 cm",
//      "200/300 BAR" → "200/300 bar".
//   4. A word with a digit stays as it is: HD2, NW0500, 2XL.
//      Words joined with - or / get rules 3–8 part by part: 3-FINGER →
//      3-Finger, 3/2MM → 3/2mm, F-100 stays F-100.
//   5. A size stays in capitals: XS, S, M, L, XL, 2XL, ML.
//   6. A word without vowels stays as it is: BCD, DPV (æ, ø, å and y count as
//      vowels).
//   7. Small words (til, med, og …) are lowercase, except as the first word.
//   8. Everything else: Title case capitalises each word (and each part of
//      SI-TECH or TØR/VÅD); Sentence case capitalises only the first word.
//
// Lowercase and UPPERCASE modes change every letter and skip the rules.
//
// Æ, Ø and Å are ordinary letters to JavaScript's case functions: TØRDRAGT
// becomes Tørdragt. Mojibake such as "Tã¸rdragt" comes from reading UTF-8 as
// Latin-1 somewhere else; nothing here can produce it.

export type CaseMode = 'title' | 'sentence' | 'lower' | 'upper'

export const CASE_MODE_LABELS: Record<CaseMode, string> = {
  title: 'Title Case',
  sentence: 'Sentence case',
  lower: 'lowercase',
  upper: 'UPPERCASE',
}

export type CaseOptions = {
  mode?: CaseMode
  /** Change only values written mostly in capitals. Default true. */
  onlyShouting?: boolean
  /** % of letters that must be capitals, with onlyShouting. Default 70. */
  threshold?: number
  /** Words kept in lowercase. Default DEFAULT_SMALL_WORDS. */
  smallWords?: string[]
}

export type CaseContext = {
  /** The product's vendor (brand). */
  vendor?: string
  /** The shop's list of words written exactly as given. */
  words?: string[]
}

export const DEFAULT_SMALL_WORDS = ['af', 'og', 'i', 'på', 'til', 'med', 'for', 'uden', 'inkl', 'eller', 'fra', 'ved']
export const DEFAULT_CASE_THRESHOLD = 70

const SIZES = new Set([
  'XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'ML', 'SM',
  '2XS', '3XS', '2XL', '3XL', '4XL', '5XL', '6XL',
])

// Units that are lowercased after a number. Deliberately short: "in" (inch)
// and "x" are left out, as they are too often real words or dimensions.
const UNITS = new Set([
  'mm', 'cm', 'dm', 'm', 'km', 'ml', 'cl', 'dl', 'l', 'g', 'kg', 'mg',
  'bar', 'mbar', 'psi', 'w', 'kw', 'v', 'mah', 'ah', 'lb', 'lbs', 'oz', 'ft', 'mtr', 'ltr',
])

const VOWEL = /[aeiouyæøåäöüéèêáàíìóòúùâîôûë]/i
const DIGIT = /\p{N}/u
// A number, or a dimension such as 180X16 ("180X16 CM" → "180X16 cm").
const NUMBER = /^\p{N}+(?:[.,]\p{N}+)?(?:[xX×]\p{N}+(?:[.,]\p{N}+)?)*$/u
const NUMBER_UNIT = /^(\p{N}+(?:[.,]\p{N}+)?)(\p{L}+)$/u

// A word: letters and digits, with -, /, ', ’, . or , inside (SI-TECH, 5/8,
// 12.7, O'NEILL). Anything between words is kept exactly as written.
const WORD = /[\p{L}\p{N}]+(?:[-/'’.,][\p{L}\p{N}]+)*/gu

type Token = { text: string; word: boolean; fixed?: string }

function tokenize(value: string): Token[] {
  const out: Token[] = []
  let last = 0
  for (const m of value.matchAll(WORD)) {
    const i = m.index ?? 0
    if (i > last) out.push({ text: value.slice(last, i), word: false })
    out.push({ text: m[0], word: true })
    last = i + m[0].length
  }
  if (last < value.length) out.push({ text: value.slice(last), word: false })
  return out
}

/** Whether at least `threshold` % of the letters in `value` are capitals. */
export function isShouting(value: string, threshold = DEFAULT_CASE_THRESHOLD): boolean {
  let letters = 0
  let upper = 0
  for (const ch of value) {
    if (/\p{L}/u.test(ch)) {
      letters++
      if (/\p{Lu}/u.test(ch)) upper++
    }
  }
  return letters > 0 && (upper / letters) * 100 >= threshold
}

const cap = (s: string) => {
  const lower = s.toLowerCase()
  const first = lower.match(/\p{L}/u)
  if (!first || first.index === undefined) return lower
  return lower.slice(0, first.index) + lower[first.index].toUpperCase() + lower.slice(first.index + 1)
}

// Phrases to write exactly as given, longest first so "Aqua Lung Pro" wins
// over "Aqua Lung". Each is its word list, compared lowercase.
type Phrase = { words: string[]; canonical: string[] }

function phrases(ctx: CaseContext): Phrase[] {
  const list: string[] = []
  for (const w of ctx.words ?? []) if (w && w.trim()) list.push(w.trim())
  const vendor = ctx.vendor?.trim()
  if (vendor) {
    list.push(vendor)
    const vw = vendor.match(WORD) ?? []
    const head = vw[0] ?? ''
    if (vw.length >= 2 && (head.match(/\p{L}/gu)?.length ?? 0) >= 3) list.push(head)
  }
  const out: Phrase[] = []
  const seen = new Set<string>()
  for (const p of list) {
    const canonical = p.match(WORD) ?? []
    if (!canonical.length) continue
    const key = canonical.join(' ').toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ words: canonical.map((w) => w.toLowerCase()), canonical })
  }
  // Longest first. Within the same length the shop's list (added first) wins.
  return out.sort((a, b) => b.words.length - a.words.length)
}

// Marks words covered by a phrase as fixed. Words of one phrase may be
// separated only by whitespace.
function markPhrases(tokens: Token[], list: Phrase[]): void {
  const wordIdx: number[] = []
  tokens.forEach((t, i) => t.word && wordIdx.push(i))
  for (let w = 0; w < wordIdx.length; w++) {
    if (tokens[wordIdx[w]].fixed !== undefined) continue
    for (const p of list) {
      const n = p.words.length
      if (w + n > wordIdx.length) continue
      let ok = true
      for (let k = 0; k < n && ok; k++) {
        const t = tokens[wordIdx[w + k]]
        if (t.fixed !== undefined || t.text.toLowerCase() !== p.words[k]) ok = false
        if (ok && k > 0) {
          const between = tokens.slice(wordIdx[w + k - 1] + 1, wordIdx[w + k])
          if (!between.every((b) => /^\s+$/.test(b.text))) ok = false
        }
      }
      if (!ok) continue
      for (let k = 0; k < n; k++) tokens[wordIdx[w + k]].fixed = p.canonical[k]
      w += n - 1
      break
    }
  }
}

export function changeCase(value: string, opts: CaseOptions = {}, ctx: CaseContext = {}): string {
  if (!value) return value
  const mode: CaseMode = opts.mode ?? 'title'
  const threshold = Number.isFinite(Number(opts.threshold)) ? Number(opts.threshold) : DEFAULT_CASE_THRESHOLD
  if (opts.onlyShouting !== false && !isShouting(value, threshold)) return value

  if (mode === 'upper') return value.toUpperCase()
  if (mode === 'lower') return value.toLowerCase()

  const small = new Set((opts.smallWords ?? DEFAULT_SMALL_WORDS).map((w) => w.trim().toLowerCase()).filter(Boolean))
  const tokens = tokenize(value)
  markPhrases(tokens, phrases(ctx))

  let first = true
  let prevWord: string | null = null
  for (const t of tokens) {
    if (!t.word) continue
    const original = t.text
    t.text = t.fixed ?? caseWord(original, { mode, first, prevWord, small })
    // A unit reads the number before it: the last part of "200/300".
    prevWord = original.split(/[-/]/).pop() ?? original
    first = false
  }
  return tokens.map((t) => t.text).join('')
}

type WordState = { mode: CaseMode; first: boolean; prevWord: string | null; small: Set<string> }

// A word joined with - or / (3-FINGER, 3/2MM, SI-TECH, F-100) gets the rules
// part by part, so a digit in one part doesn't keep the rest in capitals.
function caseWord(word: string, s: WordState): string {
  const lower = word.toLowerCase()
  // 7. Small words (whole words only).
  if (!s.first && s.small.has(lower)) return lower
  const parts = word.split(/([-/])/)
  let prev = s.prevWord
  return parts
    .map((part, i) => {
      if (part === '-' || part === '/') return part
      const out = casePart(part, { ...s, first: s.first && i === 0, prevWord: prev })
      prev = part
      return out
    })
    .join('')
}

function casePart(part: string, s: WordState): string {
  const lower = part.toLowerCase()

  // 3. Units after a number: glued (5MM) or a word of their own (12.7 CM).
  const glued = part.match(NUMBER_UNIT)
  if (glued && UNITS.has(glued[2].toLowerCase())) return glued[1] + glued[2].toLowerCase()
  if (s.prevWord !== null && NUMBER.test(s.prevWord) && UNITS.has(lower)) return lower

  // 4. Digits: model numbers stay as written.
  if (DIGIT.test(part)) return part
  // 5. Sizes.
  if (SIZES.has(part.toUpperCase())) return part.toUpperCase()
  // 6. No vowels: abbreviations (BCD, DPV).
  if (!VOWEL.test(part)) return part
  // 8.
  if (s.mode === 'sentence') return s.first ? cap(part) : lower
  return cap(part)
}

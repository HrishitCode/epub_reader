// Builds a quiz from the user's saved words. Pure functions, no Supabase or
// React. `rng` is Math.random by default; tests pass a predictable one.
import type { QuizAnswer, Word } from "./supabase/queries"

export const QUIZ_LENGTH = 10
export const MIN_WORDS   = 4      // one right answer + three wrong ones
const MAX_MEANING = 180

type Rng = () => number
type Meanings = { partOfSpeech?: string; definitions?: { definition?: string }[] }[]

export type QuizWord = { id: number; word: string; pos: string; meaning: string; source: Word }
export type Question = {
  target: QuizWord
  ask: "meaning" | "word"   // show the word and pick its meaning, or the reverse
  options: QuizWord[]       // 4, shuffled, includes the target
}

// ── Choosing a definition that doesn't give the answer away ───────────────────

// "plural of confess", "past participle of smite"… say nothing about meaning.
// "form"/"spelling" only count with a qualifier ("obsolete form of"), so that
// "The form of a thing in full" stays usable.
const QUALIFIER = "(?:simple|present|past|third-person|singular|plural|indicative|comparative|superlative|alternative|obsolete|archaic|dated|rare|nonstandard|informal)"
const INFLECTION = new RegExp(
  `^(?:\\([^)]*\\)\\s*)?(?:` +
  `(?:${QUALIFIER} )*(?:plural|past|tense|present|participle|singular|indicative|comparative|superlative|inflection|misspelling)(?: and past participle)?` +
  `|(?:${QUALIFIER} )+(?:form|spelling)` +
  `) of\\b`, "i")

// Rough stem, so "penitent" also catches "penitence" and "confesses" "confess"
function stem(word: string): string {
  const w = word.toLowerCase()
  const cut = w.replace(/(ations?|ness|ments?|ences?|ances?|ents?|ants?|ities|ity|ies|ing|edly|ed|es|ly|al|s|y|e)$/, "")
  return cut.length >= 4 ? cut : w
}

function related(a: string, b: string): boolean {
  const x = stem(a), y = stem(b)
  return x === y || (Math.min(x.length, y.length) >= 5 && (x.startsWith(y) || y.startsWith(x)))
}

function shorten(text: string): string {
  if (text.length <= MAX_MEANING) return text
  return text.slice(0, MAX_MEANING).replace(/\s+\S*$/, "").replace(/[,;:.]$/, "") + "…"
}

export function toQuizWord(w: Word): QuizWord | null {
  const meanings = ((w.definition as { meanings?: Meanings } | null)?.meanings ?? [])
  let blanked: QuizWord | null = null
  for (const m of meanings) {
    for (const d of m.definitions ?? []) {
      const text = d.definition?.trim()
      if (!text || INFLECTION.test(text)) continue
      const hidden = text.replace(/[\p{L}'’-]+/gu, t => related(t, w.word) ? "____" : t)
      const q = { id: w.id, word: w.word, pos: m.partOfSpeech ?? "", meaning: shorten(hidden), source: w }
      if (hidden === text) return q
      // Mentions the word itself: usable with a blank, if enough is left to go on
      if (!blanked && hidden.replace(/____/g, "").trim().split(/\s+/).length >= 3) blanked = q
    }
  }
  return blanked
}

// ── Choosing which words to ask ───────────────────────────────────────────────

// Higher = likelier to be asked. `history` is this word's answers, oldest first.
export function weightOf(lookups: number, history: boolean[]): number {
  const hard = Math.min(Math.max(lookups - 1, 0), 3) * 0.5   // looked up repeatedly
  if (history.length === 0) return 3 + hard                  // never tested
  let streak = 0
  while (streak < history.length && history[history.length - 1 - streak]) streak++
  if (streak === 0) return 12 + hard                         // missed last time
  return Math.max(0.1, (1 + hard) * 0.5 ** (streak - 1))     // halves with each right answer in a row
}

function shuffle<T>(items: T[], rng: Rng): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// Weighted pick without repeats: each item draws random^(1/weight), top n win
// (Efraimidis–Spirakis sampling).
function pickWeighted<T>(items: T[], weight: (t: T) => number, n: number, rng: Rng): T[] {
  return items
    .map(item => ({ item, score: rng() ** (1 / weight(item)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map(x => x.item)
}

function wrongOptions(target: QuizWord, pool: QuizWord[], rng: Rng): QuizWord[] {
  const chosen: QuizWord[] = []
  const candidates = shuffle(pool, rng)
  // Same part of speech first, so the wrong answers are believable
  const ordered = [
    ...candidates.filter(c => c.pos === target.pos),
    ...candidates.filter(c => c.pos !== target.pos),
  ]
  for (const c of ordered) {
    // A second form of the same word, or a repeated meaning, would also be right
    if ([target, ...chosen].some(o => o.id === c.id || related(o.word, c.word) || o.meaning === c.meaning)) continue
    chosen.push(c)
    if (chosen.length === 3) break
  }
  return chosen
}

// Returns [] when there aren't enough usable words yet.
export function buildQuiz(words: Word[], answers: QuizAnswer[], rng: Rng = Math.random): Question[] {
  const pool = words.map(toQuizWord).filter((w): w is QuizWord => w !== null)
  const history = new Map<number, boolean[]>()
  for (const a of answers) history.set(a.word_id, [...(history.get(a.word_id) ?? []), a.correct])

  const targets = pickWeighted(
    pool, w => weightOf(w.source.total_count, history.get(w.id) ?? []), QUIZ_LENGTH, rng)
  // Half of each kind, in random order
  const kinds = shuffle(targets.map((_, i) => (i % 2 ? "word" : "meaning") as Question["ask"]), rng)

  return targets.flatMap((target, i) => {
    const wrong = wrongOptions(target, pool, rng)
    return wrong.length < MIN_WORDS - 1 ? [] : [{ target, ask: kinds[i], options: shuffle([target, ...wrong], rng) }]
  })
}

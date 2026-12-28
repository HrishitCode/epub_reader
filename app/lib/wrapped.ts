// Turns a year of raw rows into the numbers shown on the Wrapped page.
// Pure functions, no Supabase or React.
import type { WrappedBook, WrappedData } from "./supabase/queries"

const CHARS_PER_WORD   = 6          // average English word plus its space
const MIN_PACE_SECONDS = 10 * 60    // less reading than this gives a meaningless speed
const MIN_PACE_CHARS   = 5000

export type BookPace  = { book: WrappedBook; wpm: number; seconds: number }
export type TopWord   = { word: string; count: number; meaning: string | null }
export type DayPart   = "morning" | "afternoon" | "evening" | "night"

export type Wrapped = {
  totalSeconds: number
  daysRead: number
  longestStreak: number
  booksOpened: number
  finished: WrappedBook[]
  fastest: BookPace | null       // both null until two books can be compared
  slowest: BookPace | null
  pacedBooks: number
  topWords: TopWord[]
  totalLookups: number
  distinctWords: number
  hardestBook: { book: WrappedBook; lookups: number } | null
  highlights: number
  notes: number
  mostHighlighted: { book: WrappedBook; count: number } | null
  dayPart: { part: DayPart; share: number } | null
}

// In January last year's Wrapped is the interesting one.
export function defaultWrappedYear(now = new Date()): number {
  return now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear()
}

export function formatDuration(seconds: number): string {
  const min = Math.round(seconds / 60)
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60), m = min % 60
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`
}

function dayPartOf(d: Date): DayPart {
  const h = d.getHours()
  if (h >= 5 && h < 12)  return "morning"
  if (h >= 12 && h < 17) return "afternoon"
  if (h >= 17 && h < 21) return "evening"
  return "night"
}

// Whole-day number in local time (UTC math on local parts, so DST can't skew it)
const dayNumber = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000

function longestRun(days: number[]): number {
  let best = 0, run = 0, prev = NaN
  for (const d of [...days].sort((a, b) => a - b)) {
    run = d === prev + 1 ? run + 1 : 1
    best = Math.max(best, run)
    prev = d
  }
  return best
}

function countBy<K>(keys: Iterable<K>): [K, number][] {
  const m = new Map<K, number>()
  for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1)
  return [...m].sort((a, b) => b[1] - a[1])
}

function firstMeaning(definition: unknown): string | null {
  const d = definition as { meanings?: { definitions?: { definition?: string }[] }[] } | null
  return d?.meanings?.[0]?.definitions?.[0]?.definition ?? null
}

export function computeWrapped(data: WrappedData, year: number): Wrapped {
  const { sessions, lookups, words, highlights, books } = data
  const bookById = new Map(books.map(b => [b.id, b]))
  const wordById = new Map(words.map(w => [w.id, w]))
  const inYear = (iso: string | null) => !!iso && new Date(iso).getFullYear() === year

  // ── Time ──
  const days = new Set(sessions.map(s => dayNumber(new Date(s.started_at))))
  const parts = new Map<DayPart, number>()
  for (const s of sessions) {
    const p = dayPartOf(new Date(s.started_at))
    parts.set(p, (parts.get(p) ?? 0) + s.seconds)
  }
  const totalSeconds = sessions.reduce((n, s) => n + s.seconds, 0)
  const topPart = [...parts].sort((a, b) => b[1] - a[1])[0]

  // ── Pace per book ── sessions with no measured text would drag speed to zero
  const totals = new Map<number, { seconds: number; paceSeconds: number; chars: number }>()
  for (const s of sessions) {
    const t = totals.get(s.book_id) ?? { seconds: 0, paceSeconds: 0, chars: 0 }
    t.seconds += s.seconds
    if (s.chars_read > 0) { t.paceSeconds += s.seconds; t.chars += s.chars_read }
    totals.set(s.book_id, t)
  }
  const paces: BookPace[] = []
  for (const [id, t] of totals) {
    const book = bookById.get(id)
    if (!book || t.paceSeconds < MIN_PACE_SECONDS || t.chars < MIN_PACE_CHARS) continue
    paces.push({ book, seconds: t.seconds, wpm: Math.round(t.chars / CHARS_PER_WORD / (t.paceSeconds / 60)) })
  }
  paces.sort((a, b) => b.wpm - a.wpm)

  // ── Words ──
  const topWords = countBy(lookups.map(l => l.word_id))
    .flatMap(([id, count]) => {
      const w = wordById.get(id)
      return w ? [{ word: w.word, count, meaning: firstMeaning(w.definition) }] : []
    })
    .slice(0, 5)

  // Top book in a list of ids, ignoring books since removed from the library
  const topBook = (ids: (number | null)[]) => {
    const top = countBy(ids.filter((id): id is number => id !== null && bookById.has(id)))[0]
    return top ? { book: bookById.get(top[0])!, count: top[1] } : null
  }
  const hardest = topBook(lookups.map(l => l.book_id))

  // last_opened covers books read before sessions were recorded
  const opened = new Set(sessions.map(s => s.book_id))
  for (const b of books) if (inYear(b.last_opened)) opened.add(b.id)

  return {
    totalSeconds,
    daysRead: days.size,
    longestStreak: longestRun([...days]),
    booksOpened: opened.size,
    finished: books.filter(b => inYear(b.finished_at)),
    fastest: paces.length >= 2 ? paces[0] : null,
    slowest: paces.length >= 2 ? paces[paces.length - 1] : null,
    pacedBooks: paces.length,
    topWords,
    totalLookups: lookups.length,
    distinctWords: new Set(lookups.map(l => l.word_id)).size,
    hardestBook: hardest && { book: hardest.book, lookups: hardest.count },
    highlights: highlights.length,
    notes: highlights.filter(h => h.note).length,
    mostHighlighted: topBook(highlights.map(h => h.book_id)),
    dayPart: topPart && totalSeconds > 0 ? { part: topPart[0], share: topPart[1] / totalSeconds } : null,
  }
}

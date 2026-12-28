"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { getUserId, getWrappedData, type WrappedBook } from "../lib/supabase/queries"
import { computeWrapped, defaultWrappedYear, formatDuration, type BookPace, type DayPart, type Wrapped } from "../lib/wrapped"
import type { Cloth, StoryBlock, StoryCard } from "../lib/storyCard"
import ShareDialog from "./share-dialog"

// ── Slide colours ── each slide is a full-screen field, like a cloth book cover.
// These are fixed in both themes: the colour is the design, not the app chrome.
const CLOTH = {
  wine:    { bg: "#6b1f2a", fg: "#fbeee3", accent: "#f5b57a" },
  forest:  { bg: "#1e4a3b", fg: "#f1f3e4", accent: "#f0d27c" },
  scarlet: { bg: "#b93d24", fg: "#fff4ea", accent: "#ffd9a8" },
  sea:     { bg: "#1f4a5e", fg: "#ebf4f4", accent: "#9fd8d2" },
  mustard: { bg: "#e3ae3a", fg: "#2f1c0f", accent: "#7a2417" },
  plum:    { bg: "#4d2747", fg: "#f8eaf1", accent: "#f0a9b8" },
  paper:   { bg: "#f2e6c9", fg: "#33241a", accent: "#8a3b1f" },
} satisfies Record<string, Cloth>

// `story` is the shareable version of the slide; slides without one have no Share button
type Slide = { key: string; cloth: Cloth; body: React.ReactNode; story?: StoryCard }

const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`

const DAY_PART: Record<DayPart, string> = {
  morning:   "You read most in the morning",
  afternoon: "You read most in the afternoon",
  evening:   "You read most in the evening",
  night:     "You read most at night",
}

// ── Building blocks ───────────────────────────────────────────────────────────
function Title({ children }: { children: React.ReactNode }) {
  return <h2 className="text-[clamp(1.9rem,7vw,3.25rem)] leading-[1.08] text-balance">{children}</h2>
}

function Text({ children }: { children: React.ReactNode }) {
  return <p className="text-lg leading-relaxed max-w-[34ch]">{children}</p>
}

function Big({ children, color }: { children: React.ReactNode; color: string }) {
  return (
    <p className="text-[clamp(3.2rem,16vw,7rem)] leading-none tabular-nums" style={{ color }}>
      {children}
    </p>
  )
}

function Cover({ book, className }: { book: WrappedBook; className: string }) {
  return (
    <div
      className={`${className} aspect-[2/3] flex-shrink-0 rounded-[3px] overflow-hidden`}
      style={{ background: "#d9cfc4", boxShadow: "0 18px 40px rgba(0,0,0,0.35), inset 5px 0 6px -4px rgba(0,0,0,0.4)" }}
    >
      {book.cover_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={book.cover_url} alt="" className="w-full h-full object-cover" />
      ) : (
        <div className="w-full h-full flex items-end p-3 text-sm leading-snug" style={{ color: "#3d2b1f" }}>
          <span className="line-clamp-5">{book.title ?? "Untitled"}</span>
        </div>
      )}
    </div>
  )
}

// A slide about one book: cover beside the statement (stacked on phones)
function BookSlide({ label, book, children }: { label: string; book: WrappedBook; children: React.ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-7 sm:gap-12">
      <Cover book={book} className="w-36 sm:w-60" />
      <div className="flex flex-col gap-4 min-w-0">
        <p className="text-lg">{label}</p>
        <div className="line-clamp-4 break-words"><Title>{book.title ?? "Untitled"}</Title></div>
        {children}
      </div>
    </div>
  )
}

// Shorthand for the blocks a story card is built from
const big   = (text: string): StoryBlock => ({ kind: "text", text, size: "big", accent: true })
const title = (text: string, maxLines?: number): StoryBlock => ({ kind: "text", text, size: "title", maxLines })
const line  = (text: string, maxLines?: number): StoryBlock => ({ kind: "text", text, size: "body", maxLines })
const covers = (...books: WrappedBook[]): StoryBlock => ({ kind: "covers", books })

function paceText({ wpm, seconds }: BookPace) {
  return `About ${wpm.toLocaleString()} words a minute, over ${formatDuration(seconds)} of reading.`
}

// ── Which slides to show ── a slide with nothing to say is left out
function buildSlides(w: Wrapped, year: number): Slide[] {
  const slides: Slide[] = []
  const add = (key: string, cloth: Cloth, body: React.ReactNode, blocks?: StoryBlock[]) =>
    slides.push({ key, cloth, body, story: blocks && { cloth, blocks } })

  if (w.booksOpened > 0) {
    add("books", CLOTH.forest, <>
      <Big color={CLOTH.forest.accent}>{w.booksOpened}</Big>
      <Title>{w.booksOpened === 1 ? "book opened" : "books opened"}</Title>
      {w.finished.length > 0 && <>
        <Text>And you finished {w.finished.length === w.booksOpened && w.finished.length > 1 ? "every one" : w.finished.length} of them.</Text>
        <div className="flex gap-3">
          {w.finished.slice(0, 4).map(b => <Cover key={b.id} book={b} className="w-16 sm:w-24" />)}
        </div>
      </>}
    </>, [
      big(String(w.booksOpened)),
      title(w.booksOpened === 1 ? "book opened" : "books opened"),
      ...(w.finished.length > 0 ? [line(`${w.finished.length} finished`), covers(...w.finished.slice(0, 4))] : []),
    ])
  }

  if (w.totalSeconds >= 60) {
    add("time", CLOTH.sea, <>
      <Text>You spent</Text>
      <Big color={CLOTH.sea.accent}>{formatDuration(w.totalSeconds)}</Big>
      <Title>reading, on {plural(w.daysRead, "day")}</Title>
      {w.longestStreak > 1 && <Text>Your longest streak was {w.longestStreak} days in a row.</Text>}
      {w.dayPart && <Text>{DAY_PART[w.dayPart.part]}: {Math.round(w.dayPart.share * 100)}% of your time.</Text>}
    </>, [
      line("I spent"),
      big(formatDuration(w.totalSeconds)),
      title("reading"),
      line(`on ${plural(w.daysRead, "day")}${w.longestStreak > 1 ? `, with a ${w.longestStreak}-day streak` : ""}`),
    ])
  }

  if (w.fastest && w.slowest) {
    add("fastest", CLOTH.scarlet,
      <BookSlide label="Your fastest read" book={w.fastest.book}><Text>{paceText(w.fastest)}</Text></BookSlide>,
      [line("My fastest read"), covers(w.fastest.book), title(w.fastest.book.title ?? "Untitled"), line(`About ${w.fastest.wpm.toLocaleString()} words a minute`)])
    add("slowest", CLOTH.plum,
      <BookSlide label="Your slowest read" book={w.slowest.book}><Text>{paceText(w.slowest)}</Text></BookSlide>,
      [line("My slowest read"), covers(w.slowest.book), title(w.slowest.book.title ?? "Untitled"), line(`About ${w.slowest.wpm.toLocaleString()} words a minute`)])
  } else {
    add("pace", CLOTH.scarlet, <>
      <Title>Your fastest and slowest reads aren&apos;t in yet</Title>
      <Text>
        Speed is measured while you read. {w.pacedBooks === 1
          ? "One book is timed so far. Read another for at least 10 minutes to compare them."
          : "Read two books for at least 10 minutes each to compare them."}
      </Text>
    </>)
  }

  if (w.topWords.length > 0) {
    const [top, ...rest] = w.topWords
    add("words", CLOTH.mustard, <>
      <Text>The word you looked up most</Text>
      <div className="break-words"><Big color={CLOTH.mustard.accent}>
        <span className="text-[clamp(2.4rem,12vw,6rem)]">{top.word}</span>
      </Big></div>
      <Text>{top.count === 1 ? "Once" : top.count === 2 ? "Twice" : `${top.count} times`}.{top.meaning && ` ${top.meaning}`}</Text>
      {rest.length > 0 && (
        <ol className="w-full max-w-md text-lg">
          {rest.map(x => (
            <li key={x.word} className="flex justify-between gap-4 py-2 border-t border-current/25">
              <span className="min-w-0 break-words">{x.word}</span>
              <span className="tabular-nums">{x.count}×</span>
            </li>
          ))}
        </ol>
      )}
    </>, [
      line("The word I looked up most"),
      big(top.word),
      ...(top.meaning ? [line(top.meaning, 4)] : []),
      ...(rest.length > 0 ? [{ kind: "rows" as const, rows: rest.map((x): [string, string] => [x.word, `${x.count}×`]) }] : []),
    ])
  }

  if (w.hardestBook) {
    add("hardest", CLOTH.wine,
      <BookSlide label="The book that sent you to the dictionary" book={w.hardestBook.book}>
        <Text>{plural(w.hardestBook.lookups, "lookup")} out of {w.totalLookups.toLocaleString()} in {year}.</Text>
      </BookSlide>,
      [
        line("The book that sent me to the dictionary"),
        covers(w.hardestBook.book),
        title(w.hardestBook.book.title ?? "Untitled"),
        line(`${plural(w.hardestBook.lookups, "word lookup")}`),
      ])
  }

  if (w.highlights > 0) {
    add("highlights", CLOTH.paper, <>
      <Big color={CLOTH.paper.accent}>{w.highlights}</Big>
      <Title>
        <span style={{ background: "linear-gradient(transparent 55%, #f3c64f 55% 92%, transparent 92%)" }}>
          {w.highlights === 1 ? "passage saved" : "passages saved"}
        </span>
      </Title>
      {w.notes > 0 && <Text>{plural(w.notes, "of them has", "of them have")} a note from you.</Text>}
      {w.mostHighlighted && <Text>Most came from <em>{w.mostHighlighted.book.title ?? "Untitled"}</em>.</Text>}
    </>, [
      big(w.highlights.toLocaleString()),
      title(w.highlights === 1 ? "passage worth saving" : "passages worth saving"),
      ...(w.mostHighlighted ? [covers(w.mostHighlighted.book), line(`Most from ${w.mostHighlighted.book.title ?? "Untitled"}`, 2)] : []),
    ])
  }

  const facts: [string, string][] = []
  if (w.booksOpened)     facts.push(["Books opened", String(w.booksOpened)])
  if (w.finished.length) facts.push(["Books finished", String(w.finished.length)])
  if (w.totalSeconds >= 60) facts.push(["Time reading", formatDuration(w.totalSeconds)])
  if (w.fastest)         facts.push(["Fastest read", w.fastest.book.title ?? "Untitled"])
  if (w.slowest)         facts.push(["Slowest read", w.slowest.book.title ?? "Untitled"])
  if (w.topWords[0])     facts.push(["Top word", w.topWords[0].word])
  if (w.distinctWords)   facts.push(["Words looked up", w.distinctWords.toLocaleString()])
  if (w.highlights)      facts.push(["Passages saved", w.highlights.toLocaleString()])
  add("summary", CLOTH.forest, <>
    <Title>Your {year}</Title>
    <dl className="w-full max-w-xl text-lg">
      {facts.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-6 py-2.5 border-t border-current/25">
          <dt className="flex-shrink-0">{k}</dt>
          <dd className="min-w-0 text-right line-clamp-2 break-words" style={{ color: CLOTH.forest.accent }}>{v}</dd>
        </div>
      ))}
    </dl>
  </>, [title(`My ${year} in books`), { kind: "rows", rows: facts }])
  return slides
}

// ── Page ──────────────────────────────────────────────────────────────────────
type Result = { year: number; wrapped: Wrapped | null }   // null = failed to load

export default function WrappedPage() {
  const router = useRouter()
  const [year, setYear] = useState(defaultWrappedYear)
  const [result, setResult] = useState<Result | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [index, setIndex] = useState(0)
  const [sharing, setSharing] = useState<StoryCard | null>(null)

  useEffect(() => {
    let stale = false
    async function load() {
      let uid: string
      try { uid = await getUserId() } catch { router.push("/"); return }
      let wrapped: Wrapped | null = null
      try { wrapped = computeWrapped(await getWrappedData(uid, year), year) }
      catch (err) { console.error("Wrapped failed to load (has supabase/wrapped.sql been run?):", err) }
      if (!stale) setResult({ year, wrapped })
    }
    load()
    return () => { stale = true }
  }, [year, attempt, router])

  const loaded = result?.year === year ? result : null
  const w = loaded?.wrapped ?? null
  const isEmpty = !!w && !w.booksOpened && !w.totalSeconds && !w.totalLookups && !w.highlights

  // The other year on offer: last year, or the current one if showing last year
  const thisYear = new Date().getFullYear()
  const otherYear = year === thisYear ? thisYear - 1 : thisYear
  const switchYear = () => { setYear(otherYear); setIndex(0) }

  const yearButton = (
    <button onClick={switchYear} className="self-start min-h-11 text-base underline underline-offset-4">
      See {otherYear} instead
    </button>
  )

  let slides: Slide[]
  if (!loaded) {
    slides = [{ key: "loading", cloth: CLOTH.wine, body: <Text>Adding up your year…</Text> }]
  } else if (!w) {
    slides = [{ key: "error", cloth: CLOTH.wine, body: <>
      <Title>Couldn&apos;t load your Wrapped</Title>
      <Text>Check your connection and try again.</Text>
      <button onClick={() => { setResult(null); setAttempt(a => a + 1) }}
        className="self-start min-h-11 px-6 rounded-full text-base" style={{ background: CLOTH.wine.fg, color: CLOTH.wine.bg }}>
        Try again
      </button>
    </> }]
  } else if (isEmpty) {
    slides = [{ key: "empty", cloth: CLOTH.wine, body: <>
      <Title>Nothing to wrap for {year}</Title>
      <Text>Open a book and your reading will show up here.</Text>
      {yearButton}
    </> }]
  } else {
    slides = [{ key: "intro", cloth: CLOTH.wine, body: <>
      <Big color={CLOTH.wine.accent}>{year}</Big>
      <Title>Your year in books</Title>
      {year === thisYear && <Text>So far. It keeps counting until December 31.</Text>}
      {yearButton}
    </> }, ...buildSlides(w, year)]
  }

  const last = slides.length - 1
  const at = Math.min(index, last)
  const { key, cloth, body, story } = slides[at]
  const go = useCallback((delta: number) =>
    setIndex(i => Math.max(0, Math.min(last, i + delta))), [last])

  useEffect(() => {
    if (sharing) return   // the share dialog handles its own keys
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") go(1)
      else if (e.key === "ArrowLeft") go(-1)
      else if (e.key === "Escape") router.push("/library")
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [go, router, sharing])

  // Tap the left third to go back, anywhere else to go forward
  const onTap = (e: React.MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("button")) return
    const box = e.currentTarget.getBoundingClientRect()
    go(e.clientX - box.left < box.width / 3 ? -1 : 1)
  }

  return (
    <main
      className="h-[100svh] flex flex-col font-serif transition-colors duration-500 motion-reduce:transition-none"
      style={{
        background: cloth.bg, color: cloth.fg,
        paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)",
      }}
    >
      <header className="flex items-center gap-4 px-5 sm:px-10 pt-3">
        <div className="flex-1 flex gap-1.5" role="img" aria-label={`Slide ${at + 1} of ${slides.length}`}>
          {slides.map((s, i) => (
            <span key={s.key} className="flex-1 h-1 rounded-full bg-current" style={{ opacity: i <= at ? 1 : 0.3 }} />
          ))}
        </div>
        <button onClick={() => router.push("/library")} aria-label="Close Wrapped" className="w-11 h-11 -mr-3 text-xl">
          ✕
        </button>
      </header>

      <section onClick={onTap} aria-live="polite" className="flex-1 min-h-0 overflow-y-auto flex px-6 sm:px-10 py-6">
        {/* m-auto centres short slides but lets tall ones scroll from the top */}
        <div key={key} className="m-auto w-full max-w-4xl flex flex-col gap-5 motion-safe:animate-[slide-in_450ms_ease-out]">
          {body}
        </div>
      </section>

      {slides.length > 1 && (
        <nav className="flex justify-between px-5 sm:px-10 pb-5" aria-label="Slides">
          <button onClick={() => go(-1)} disabled={at === 0}
            className="min-h-11 px-5 rounded-full border border-current/50 disabled:invisible">
            Back
          </button>
          {story && (
            <button onClick={() => setSharing(story)} className="min-h-11 px-5 rounded-full border border-current/50">
              Share
            </button>
          )}
          <button onClick={() => at === last ? router.push("/library") : go(1)}
            className="min-h-11 px-7 rounded-full" style={{ background: cloth.fg, color: cloth.bg }}>
            {at === last ? "Done" : "Next"}
          </button>
        </nav>
      )}
      {sharing && <ShareDialog key={key} card={sharing} year={year} onClose={() => setSharing(null)} />}
    </main>
  )
}

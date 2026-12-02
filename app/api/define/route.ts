import { NextRequest, NextResponse } from "next/server"

// Dictionary words only: letters (any script, so "naïve"/"café" work),
// apostrophes, hyphens — and a sane length cap. This route proxies to external
// APIs, so the input must be tightly shaped (no path tricks, no abuse as a
// generic fetch relay).
const WORD_RE = /^\p{L}[\p{L}'-]{0,49}$/u

// Shape the reader expects (matches dictionaryapi.dev's entry format).
type DictEntry = {
  word: string
  phonetic?: string
  phonetics?: { text?: string; audio?: string }[]
  meanings: { partOfSpeech: string; definitions: { definition: string }[] }[]
}

// Result of one upstream source: an entry, a definite "no such word", or a
// failure (network error, timeout, rate limit, 5xx…) that's worth falling back on.
type Lookup = { entry: DictEntry } | { notFound: true } | { failed: true }

const TIMEOUT_MS = 6000
// Wikimedia asks API clients to identify themselves with a User-Agent.
const UA = "epub-reader-dictionary/1.0"

async function fetchJson(url: string): Promise<{ status: number; data: unknown }> {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  return { status: res.status, data: res.ok ? await res.json() : null }
}

// ── Source 1: Free Dictionary API (dictionaryapi.dev) ─────────────────────────
// Nice data (phonetics + audio) but rate-limited per IP — and serverless hosts
// share egress IPs, so in production it can 429/fail even at low traffic.
async function fromFreeDictionary(word: string): Promise<Lookup> {
  try {
    const { status, data } = await fetchJson(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`)
    if (status === 404) return { notFound: true }
    const entry = Array.isArray(data) ? (data[0] as DictEntry | undefined) : undefined
    return entry ? { entry } : { failed: true }
  } catch {
    return { failed: true }
  }
}

// ── Source 2: Wiktionary REST API (fallback) ──────────────────────────────────
// Broader coverage (inflected forms like "confesses", accented words), no audio.
// Definitions come back as HTML snippets, so we flatten them to plain text.
function htmlToText(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ")
    .trim()
}

type WiktionaryMeaning = { partOfSpeech?: string; definitions?: { definition?: string }[] }

async function fromWiktionary(word: string): Promise<Lookup> {
  try {
    const { status, data } = await fetchJson(
      `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`)
    if (status === 404) return { notFound: true }
    if (!data || typeof data !== "object") return { failed: true }

    const english = ((data as Record<string, unknown>).en ?? []) as WiktionaryMeaning[]
    const meanings = english
      .map(m => ({
        partOfSpeech: (m.partOfSpeech ?? "").toLowerCase(),
        definitions: (m.definitions ?? [])
          .map(d => ({ definition: htmlToText(d.definition ?? "") }))
          .filter(d => d.definition.length > 0),
      }))
      .filter(m => m.definitions.length > 0)

    // Page exists but has no English senses → treat as not found
    return meanings.length > 0 ? { entry: { word, phonetics: [], meanings } } : { notFound: true }
  } catch {
    return { failed: true }
  }
}

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("word")
  if (!raw || !WORD_RE.test(raw)) return NextResponse.json(null, { status: 400 })
  const word = raw.toLowerCase()

  const sources = [fromFreeDictionary, fromWiktionary]
  let anyFailed = false
  for (const source of sources) {
    const result = await source(word)
    if ("entry" in result) {
      // Definitions don't change — let the CDN cache them to spare the
      // rate-limited upstreams.
      return NextResponse.json(result.entry, {
        headers: { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800" },
      })
    }
    if ("failed" in result) anyFailed = true
  }

  // 404 only when every source answered "no such word"; if any source errored
  // we can't be sure, so report an upstream failure the client can retry.
  return NextResponse.json(null, { status: anyFailed ? 502 : 404 })
}

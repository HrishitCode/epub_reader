"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import {
  getUserId, getWords, getBooks, getQuizAnswers, saveQuizAnswer, type QuizAnswer,
} from "../lib/supabase/queries"
import { buildQuiz, type Question, type QuizWord } from "../lib/quiz"
import { PALETTE as t } from "../lib/theme"

type Loaded = { uid: string; questions: Question[]; titles: Map<number, string> }
type Status = "loading" | "error" | "ready"

const primary = "min-h-11 px-6 rounded-lg text-base font-medium"

// Books the word was looked up in, e.g. "The Fall and 2 other books"
function foundIn(w: QuizWord, titles: Map<number, string>): string | null {
  const names = w.source.book_stats.map(s => titles.get(s.book_id)).filter((x): x is string => !!x)
  if (names.length === 0) return null
  const others = names.length - 1
  return others === 0 ? names[0] : `${names[0]} and ${others} other ${others === 1 ? "book" : "books"}`
}

function audioOf(w: QuizWord): string | null {
  const list = (w.source.definition as { phonetics?: { audio?: string }[] } | null)?.phonetics
  const url = list?.find(p => p.audio)?.audio
  if (!url) return null
  return url.startsWith("//") ? `https:${url}` : url
}

function PlayButton({ word }: { word: QuizWord }) {
  const url = audioOf(word)
  if (!url) return null
  return (
    <button onClick={() => { new Audio(url).play().catch(() => {}) }}
      aria-label={`Play pronunciation of ${word.word}`} className="w-11 h-11 text-xl">
      🔊
    </button>
  )
}

export default function QuizPage() {
  const router = useRouter()
  const [status, setStatus]   = useState<Status>("loading")
  const [data, setData]       = useState<Loaded | null>(null)
  const [round, setRound]     = useState(0)                         // bump to start a new quiz
  const [index, setIndex]     = useState(0)
  const [pickedId, setPicked] = useState<number | null>(null)       // answer to the current question
  const [results, setResults] = useState<boolean[]>([])
  const [unsaved, setUnsaved] = useState(false)

  useEffect(() => {
    let stale = false
    async function load() {
      let uid: string
      try { uid = await getUserId() } catch { router.push("/"); return }
      try {
        const [words, books, answers] = await Promise.all([
          getWords(uid),
          getBooks(uid) as Promise<{ id: number; title: string | null }[]>,
          // Without past results the quiz still works, just less targeted
          getQuizAnswers(uid).catch((err): QuizAnswer[] => {
            console.error("Quiz history unavailable (has supabase/quiz.sql been run?):", err)
            return []
          }),
        ])
        if (stale) return
        setData({
          uid,
          questions: buildQuiz(words, answers),
          titles: new Map(books.map(b => [b.id, b.title ?? "Untitled"])),
        })
        setStatus("ready")
      } catch (err) {
        console.error("Quiz failed to load:", err)
        if (!stale) setStatus("error")
      }
    }
    load()
    return () => { stale = true }
  }, [round, router])

  const restart = () => {
    setStatus("loading"); setIndex(0); setPicked(null); setResults([]); setUnsaved(false)
    setRound(r => r + 1)
  }

  const question = data?.questions[index]
  const answered = pickedId !== null

  const answer = useCallback((option: QuizWord) => {
    if (!data || !question || answered) return
    const correct = option.id === question.target.id
    setPicked(option.id)
    setResults(r => [...r, correct])
    saveQuizAnswer(data.uid, question.target.id, correct).then(ok => { if (!ok) setUnsaved(true) })
  }, [data, question, answered])

  // Number keys 1–4 answer; Enter works on the focused Next button
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const option = question?.options[Number(e.key) - 1]
      if (option && !e.metaKey && !e.ctrlKey && !e.altKey) answer(option)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [question, answer])

  let body: React.ReactNode
  if (status === "loading") {
    body = <p className="text-center mt-24" style={{ color: t.muted }}>Picking your words…</p>
  } else if (status === "error") {
    body = (
      <div className="mt-16 flex flex-col items-start gap-4">
        <h1 className="text-2xl">Couldn&apos;t load your quiz</h1>
        <p style={{ color: t.muted }}>Check your connection and try again.</p>
        <button onClick={restart} className={primary} style={{ background: t.primaryBg, color: t.primaryText }}>Try again</button>
      </div>
    )
  } else if (!data || data.questions.length === 0) {
    body = (
      <div className="mt-16 flex flex-col items-start gap-4">
        <h1 className="text-2xl">Not enough words yet</h1>
        <p className="leading-relaxed" style={{ color: t.muted }}>
          A quiz needs a few saved words to choose between. Select a word while reading and tap Define to add it.
        </p>
        <button onClick={() => router.push("/library")} className={primary} style={{ background: t.primaryBg, color: t.primaryText }}>
          Go to library
        </button>
      </div>
    )
  } else if (!question) {
    body = <Results questions={data.questions} results={results} unsaved={unsaved}
      onAgain={restart} onDone={() => router.push("/vocabulary")} />
  } else {
    const { target, ask, options } = question
    const book = foundIn(target, data.titles)
    const right = pickedId === target.id
    body = (
      <div key={index} className="flex flex-col gap-6">
        <div>
          <div className="flex gap-1" role="img" aria-label={`Question ${index + 1} of ${data.questions.length}`}>
            {data.questions.map((q, i) => (
              <span key={q.target.id} className="flex-1 h-1 rounded-full"
                style={{ background: i < index || (i === index && answered) ? t.muted : t.coverBg }} />
            ))}
          </div>
          <p className="text-sm mt-3" style={{ color: t.muted }}>
            {index + 1} of {data.questions.length}. {ask === "meaning" ? "What does this word mean?" : "Which word means this?"}
          </p>
        </div>

        {ask === "meaning" ? (
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-4xl sm:text-5xl leading-tight min-w-0 break-words">{target.word}</h1>
              <PlayButton word={target} />
            </div>
            <p className="mt-1" style={{ color: t.muted }}>
              {target.pos && <em>{target.pos}</em>}{target.pos && book && ", "}{book && <>from {book}</>}
            </p>
          </div>
        ) : (
          <div>
            <h1 className="text-2xl leading-snug text-pretty">{target.meaning}</h1>
            {target.pos && <p className="mt-2" style={{ color: t.muted }}><em>{target.pos}</em></p>}
          </div>
        )}

        <ol className="flex flex-col gap-2.5">
          {options.map((o, i) => {
            const isRight = answered && o.id === target.id
            const isWrongPick = answered && o.id === pickedId && !isRight
            return (
              <li key={o.id}>
                <button
                  onClick={() => answer(o)}
                  disabled={answered}
                  className={`w-full min-h-12 flex items-start gap-3 text-left px-4 py-3 rounded-lg border leading-snug ${ask === "word" ? "text-lg" : "text-base"}`}
                  style={{
                    background: isRight ? "var(--badge-word-bg)" : t.card,
                    borderColor: isRight ? "var(--badge-word-fg)" : isWrongPick ? t.danger : t.border,
                    opacity: answered && !isRight && !isWrongPick ? 0.55 : 1,
                  }}
                >
                  <span className="w-4 flex-shrink-0 tabular-nums"
                    style={{ color: isRight ? "var(--badge-word-fg)" : isWrongPick ? t.danger : t.muted }}>
                    {isRight ? "✓" : isWrongPick ? "✕" : i + 1}
                  </span>
                  <span className="min-w-0 break-words">{ask === "meaning" ? o.meaning : o.word}</span>
                </button>
              </li>
            )
          })}
        </ol>

        {answered && (
          <div aria-live="polite" className="rounded-lg border p-4 flex flex-col gap-3" style={{ background: t.surface, borderColor: t.border }}>
            <div className="flex items-center gap-2">
              <p className="text-lg flex-1 min-w-0">{right ? "Right." : ask === "word" ? <>It&apos;s <strong>{target.word}</strong>.</> : "Not quite."}</p>
              {ask === "word" && <PlayButton word={target} />}
            </div>
            <Definition word={target} />
            {ask === "word" && book && <p className="text-sm" style={{ color: t.muted }}>From {book}</p>}
            <button autoFocus onClick={() => { setPicked(null); setIndex(i => i + 1) }}
              className={`${primary} w-full sm:w-auto sm:self-end`} style={{ background: t.primaryBg, color: t.primaryText }}>
              {index + 1 === data.questions.length ? "See score" : "Next"}
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <main className="min-h-screen px-5 py-6 sm:py-10 font-serif" style={{ background: t.bg, color: t.text }}>
      <div className="max-w-xl mx-auto">
        <button onClick={() => router.push("/vocabulary")} className="min-h-11 text-sm mb-3" style={{ color: t.muted }}>
          ← Notebook
        </button>
        {body}
      </div>
    </main>
  )
}

// The dictionary entry as saved: up to two senses for each of two parts of speech
function Definition({ word }: { word: QuizWord }) {
  const def = word.source.definition as
    { meanings?: { partOfSpeech?: string; definitions?: { definition?: string }[] }[] } | null
  return (
    <div className="flex flex-col gap-2">
      {def?.meanings?.slice(0, 2).map((m, i) => (
        <div key={i}>
          <em className="text-sm" style={{ color: t.muted }}>{m.partOfSpeech}</em>
          <ol className="list-decimal pl-5 text-[0.95rem] leading-relaxed">
            {m.definitions?.slice(0, 2).map((d, j) => <li key={j}>{d.definition}</li>)}
          </ol>
        </div>
      ))}
    </div>
  )
}

function Results({ questions, results, unsaved, onAgain, onDone }: {
  questions: Question[]; results: boolean[]; unsaved: boolean; onAgain: () => void; onDone: () => void
}) {
  const score = results.filter(Boolean).length
  const missed = questions.filter((_, i) => !results[i]).map(q => q.target)
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-5xl tabular-nums">{score} of {questions.length}</h1>
        <p className="mt-2 text-lg" style={{ color: t.muted }}>
          {missed.length === 0
            ? "Every one right. These words will come up less often now."
            : "The words you missed will come up more often."}
        </p>
        {unsaved && (
          <p className="mt-2 text-sm" style={{ color: t.danger }}>
            Some answers couldn&apos;t be saved, so they won&apos;t affect your next quiz.
          </p>
        )}
      </div>
      {missed.length > 0 && (
        <section>
          <h2 className="text-xl mb-2">Words to review</h2>
          <ul>
            {missed.map(w => (
              <li key={w.id} className="py-3 border-t" style={{ borderColor: t.border }}>
                <div className="flex items-center gap-1"><strong className="text-lg">{w.word}</strong><PlayButton word={w} /></div>
                <Definition word={w} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="flex flex-col sm:flex-row gap-3">
        <button onClick={onAgain} className={primary} style={{ background: t.primaryBg, color: t.primaryText }}>Take another quiz</button>
        <button onClick={onDone} className={`${primary} border`} style={{ borderColor: t.border, color: t.text }}>Back to Notebook</button>
      </div>
    </div>
  )
}

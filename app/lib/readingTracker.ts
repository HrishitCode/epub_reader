// Measures how long you actually read and how much text you paged through.
// Feeds the ReadingSessions table, which Wrapped turns into reading speeds.
//
// The hard part is NOT counting things that aren't reading:
//   • screen left on, reader wandered off → a page stops earning time after 5 min
//   • tab hidden / phone locked           → the caller passes visible=false
//   • chapter jumps, slider drags         → moved further than one page, no text counted
//   • flicking through to find your place → page shown under 3 s, no text counted
//
// Plain class with no React or epub.js imports: the reader feeds it events.

// The part of epub.js's Locations we need. A "location" is a marker every
// CHARS_PER_LOCATION characters, so the distance between two is text length.
export type LocationIndex = {
  locationFromCfi: (cfi: string) => number
  length: () => number
}
export const CHARS_PER_LOCATION = 1000

const MAX_PAGE_MS     = 5 * 60_000    // time one page can earn without a page turn
const MIN_PAGE_MS     = 3_000         // shorter than this = skimming past
const MAX_TICK_MS     = 10_000        // bigger gaps mean the device slept
const SESSION_GAP_MS  = 10 * 60_000   // a longer break starts a new session
const MIN_SESSION_MS  = 15_000        // don't record books opened by accident
const FINISHED_AT     = 0.95          // the rest is usually notes and adverts

export type SessionTotals = { started_at: string; seconds: number; chars_read: number }

type Session = { id: number | null; startedAt: number; ms: number; chars: number; dirty: boolean }
type Page    = { start: string; end: string }
type Turn    = { from: Page; to: string; session: Session }

export class ReadingTracker {
  private locations: LocationIndex | null = null
  private page: Page | null = null
  private pageMs = 0
  private lastTick: number
  private lastCounted = 0
  private sessions: Session[] = []     // last one is current; older ones wait to be saved
  private turns: Turn[] = []           // page turns made before locations were ready
  private saving: Promise<void> = Promise.resolve()

  constructor(
    private deps: {
      // Resolves to the saved row's id, or null if it failed (retried next flush)
      save: (id: number | null, totals: SessionTotals) => Promise<number | null>
      onFinished: () => void
    },
    now = Date.now(),
  ) {
    this.lastTick = now
  }

  // Call every few seconds, and whenever visibility changes.
  tick(visible: boolean, now = Date.now()) {
    const elapsed = Math.min(Math.max(0, now - this.lastTick), MAX_TICK_MS)
    this.lastTick = now
    if (!visible || !this.page || this.pageMs >= MAX_PAGE_MS || elapsed === 0) return

    let session = this.sessions.at(-1)
    if (!session || now - this.lastCounted > SESSION_GAP_MS) {
      session = { id: null, startedAt: now - elapsed, ms: 0, chars: 0, dirty: false }
      this.sessions.push(session)
    }
    this.pageMs += elapsed
    session.ms += elapsed
    session.dirty = true
    this.lastCounted = now
  }

  // Call with the CFIs of the first and last visible character on every move.
  pageChanged(start: string, end: string, now = Date.now()) {
    if (this.page?.start === start) {   // same place, e.g. re-laid out after a resize
      this.page.end = end
      return
    }
    this.tick(true, now)
    const session = this.sessions.at(-1)
    if (this.page && session && this.pageMs >= MIN_PAGE_MS) {
      this.turns.push({ from: this.page, to: start, session })
    }
    this.page = { start, end }
    this.pageMs = 0
    this.countTurns()
  }

  // epub.js needs a while to index a book; earlier turns are held until then.
  setLocations(locations: LocationIndex) {
    this.locations = locations
    this.countTurns()
  }

  private countTurns() {
    const locs = this.locations
    const last = (locs?.length() ?? 0) - 1
    if (!locs || last < 1) return
    for (const { from, to, session } of this.turns.splice(0)) {
      const a = locs.locationFromCfi(from.start)
      const b = locs.locationFromCfi(from.end)
      const c = locs.locationFromCfi(to)
      if (a < 0 || b < 0 || c < 0) continue
      const moved = c - a
      const onePage = Math.max(1, b - a) + 2   // +2: markers are coarse
      if (moved < 0 || moved > onePage) continue
      session.chars += moved * CHARS_PER_LOCATION
      session.dirty = true
      if (c / last >= FINISHED_AT) this.deps.onFinished()
    }
  }

  // Saves run one after another, so a row's id is known before its next update.
  flush(): Promise<void> {
    this.saving = this.saving.then(async () => {
      for (const s of [...this.sessions]) {
        if (!s.dirty || s.ms < MIN_SESSION_MS) continue
        s.dirty = false
        const id = await this.deps.save(s.id, {
          started_at: new Date(s.startedAt).toISOString(),
          seconds: Math.round(s.ms / 1000),
          chars_read: s.chars,
        }).catch(() => null)
        if (id === null) s.dirty = true
        else s.id = id
      }
      const current = this.sessions.at(-1)
      this.sessions = this.sessions.filter(s => s === current || (s.dirty && s.ms >= MIN_SESSION_MS))
    })
    return this.saving
  }
}

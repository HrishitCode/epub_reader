# EPUB Reader — Project Guide

## Stack
- **Framework**: Next.js 16 (App Router), React 19, TypeScript
- **Styling**: Tailwind CSS v4 (library/vocabulary pages); inline styles in the reader where react-reader requires them
- **Auth + DB**: Supabase (auth, postgres, `Test bucket` storage)
- **EPUB rendering**: `react-reader` (wraps epub.js); `fflate` for direct zip parsing (metadata, validation)
- **Package manager**: pnpm

## Project structure
```
app/
  page.tsx            # Login / signup page (with "check your email" modal)
  library/page.tsx    # Book grid, upload + validation, catalog search, naming/renaming, delete
  home/page.tsx       # Reader — themes, progress sync, selection bar, dictionary, notes
  vocabulary/page.tsx # Notebook — unified feed of words / highlights / notes
  wrapped/page.tsx    # Yearly recap — full-screen slides (time, fastest/slowest, top words…)
  wrapped/share-dialog.tsx # Story preview → phone's share menu (or save image)
  quiz/page.tsx       # 10-question quiz on saved words
  api/define/route.ts # Server proxy: Free Dictionary API → Wiktionary fallback (validated input)
  lib/readingTracker.ts # Counts reading time + text paged through (no React/epub.js imports)
  lib/wrapped.ts      # Pure stats: raw rows → numbers on the Wrapped page
  lib/storyCard.ts    # Draws the 1080×1920 Instagram Story images on a canvas
  lib/quiz.ts         # Picks words (missed ones more often), definitions and wrong answers
  lib/sentence.ts     # Finds the sentence around a selected word
  lib/supabase/
    client.ts         # Supabase client singleton (publishable key only)
    auth.ts           # signup(), login(), logout(), getExistingSession()
    queries.ts        # ALL Supabase calls live here
  types/supabase.ts   # Generated Supabase types
supabase/
  security-policies.sql  # RLS + storage policies — run in Supabase SQL Editor
  wrapped.sql            # ReadingSessions, WordLookups, Books.finished_at (+ RLS, backfill)
  quiz.sql               # QuizAnswers, WordLookups.sentence — run AFTER wrapped.sql, BEFORE deploying
```

## Supabase schema
- `Books` — per-user library: `id`, `user_id`, `book_url`, `title`, `cover_url`, `start_index`, `progress` (epub CFI), `catalog_id` (FK → Catalog), `finished_at` (first time past 95%). `title` is the user's own name for the book and may differ from the catalog's
- `Catalog` — shared, deduped books keyed by `file_hash` (SHA-256 of the epub bytes); files stored at `catalog/<hash>.epub`, covers at `catalog/covers/<hash>.jpg`
- `Words` — one row per (user, word): definition JSON + total count
- `WordBookStats` — per-(word, book) lookup counts
- `WordLookups` — one dated row per lookup (the counters above can't be split by year), with the `sentence` it was read in (for future fill-in-the-blank questions)
- `QuizAnswers` — one row per quiz question answered; drives which words come up next
- `ReadingSessions` — one row per sitting: `seconds` read, `chars_read`; speed = chars / time
- `Highlights` — saved passages, optional `note`
- Storage bucket `Test bucket` — public **read**; writes governed by storage policies (catalog files are insert-only/immutable; user files only under own `uid/` prefix)

## Security model (important)
- The browser talks to Supabase with the **publishable key** — client-side `.eq('user_id', …)` filters are convenience, NOT security. **RLS policies are the enforcement layer**: keep `supabase/security-policies.sql` applied and update it whenever a table is added.
- Never prefix server secrets with `NEXT_PUBLIC_` (that inlines them into browser JS). The secret key lives in `.env.local` as `SUPABASE_SECRET_API_KEY`, server-only.
- `allowScriptedContent` in the reader must stay **false** — epubs are user-uploaded HTML and catalog books are shared across users; scripts in the epub iframe could reach the app origin and the Supabase session.
  - Consequence: Safari/WebKit (= every iPhone browser) will NOT fire event listeners inside the epub iframe, even ones attached by the parent. Don't rely on `doc.addEventListener(...)` or epub.js events like `"selected"` for features — read iframe state from the parent instead (the selection bar polls `getSelection()` for this reason).
- Catalog storage files are content-addressed and immutable (`upsert: false`; "already exists" treated as success). Never delete `catalog/` storage objects when a user removes a book — other libraries point at them.
- The bucket is public-read by choice: anyone with a URL can download a book file, but cannot list, overwrite, or delete. Acceptable for now; switch to a private bucket + `createSignedUrl()` if book privacy starts to matter.

## Roadmap
1. ~~Book library UI~~ ✅
2. ~~Kindle-like reader theme~~ ✅ (sepia + dark, persisted in `reader_theme` localStorage key)
3. ~~Word definition on select~~ ✅ (selection bar → `/api/define` → popover; saved to Words; 🔊 pronunciation audio)
4. ~~Reader/library polish~~ ✅ (font size controls, continue-reading card, progress bars, in-book highlight rendering via CFI, installable PWA)
5. ~~Word quiz~~ ✅ (`/quiz`, from the Notebook). Next: fill-in-the-blank questions once enough lookups have a `sentence`
6. Offline reading (extend `public/sw.js` to cache epub files) and/or private bucket + signed URLs
7. (Notion integration — dropped by choice; export can be done locally instead)

> New columns required by #4 live in `supabase/feature-columns.sql` — must be
> run in the Supabase SQL Editor (alongside `security-policies.sql`).

## Key conventions
- Keep ALL Supabase calls in `app/lib/supabase/queries.ts`; do not scatter them in components
- Destructive queries take `uid` and scope with `.eq('user_id', uid)` — belt-and-braces on top of RLS
- Use `ArrayBuffer` when passing epub data between layers (Supabase Storage → react-reader)
- Tailwind for new UI; the reader keeps inline styles (react-reader constraint)
- Upload flow: validate epub structure (`validateEpub`) → SHA-256 hash → catalog lookup → user confirms/edits the title → upload only if new → add to user's library

## Known rough edges
- `definition` is typed `any` in Words / queries.ts — needs a proper DictEntry type end-to-end
- `types/supabase.ts` is stale; client.ts creates an untyped client (typed createClient is commented out)
- No password strength requirements beyond Supabase's default minimum
- `/api/define` has no rate limiting

## Learning checkpoints
- Supabase RLS → `supabase/security-policies.sql` is annotated; docs: policies, `auth.uid()`
- epub format internals → `library/page.tsx`: container.xml → OPF → manifest/spine parsing with fflate
- epub.js rendering → react-reader README + epub.js "Rendition" concept
- Notion API → Notion developers: "Append block children", database pages

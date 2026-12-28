-- ═══════════════════════════════════════════════════════════════════════════
-- Tables for the yearly "Wrapped" page — run in Supabase dashboard → SQL Editor.
-- Safe to run more than once.
--
-- WHY NEW TABLES
-- Words/WordBookStats only keep a running total, so "how many times did I look
-- this up in 2026?" can't be answered from them. Wrapped needs EVENTS (one row
-- per thing that happened, with a timestamp) that can be filtered by date.
-- Reading time wasn't recorded anywhere before this.
--
-- "Books".user_id is a text column while auth.uid() is a uuid, and Postgres
-- won't compare the two directly — hence the ::text casts on Books below.
-- ═══════════════════════════════════════════════════════════════════════════

-- When the reader first reached the end of a book.
alter table public."Books"
  add column if not exists finished_at timestamptz;

update public."Books"
  set finished_at = last_opened
  where finished_at is null and progress_pct >= 0.95;

-- ── ReadingSessions: one row per sitting with a book ────────────────────────
create table if not exists public."ReadingSessions" (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  book_id     bigint not null references public."Books"(id) on delete cascade,
  started_at  timestamptz not null default now(),
  seconds     integer not null default 0 check (seconds >= 0),     -- time actually spent reading
  chars_read  integer not null default 0 check (chars_read >= 0)   -- text paged through; speed = chars / time
);
create index if not exists reading_sessions_user_time
  on public."ReadingSessions" (user_id, started_at);

alter table public."ReadingSessions" enable row level security;

drop policy if exists "sessions_select_own" on public."ReadingSessions";
create policy "sessions_select_own" on public."ReadingSessions"
  for select using (auth.uid() = user_id);

drop policy if exists "sessions_insert_own" on public."ReadingSessions";
create policy "sessions_insert_own" on public."ReadingSessions"
  for insert with check (
    auth.uid() = user_id
    and exists (select 1 from public."Books" b where b.id = book_id and b.user_id::text = auth.uid()::text));

drop policy if exists "sessions_update_own" on public."ReadingSessions";
create policy "sessions_update_own" on public."ReadingSessions"
  for update using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (select 1 from public."Books" b where b.id = book_id and b.user_id::text = auth.uid()::text));

grant select, insert, update on public."ReadingSessions" to authenticated;

-- ── WordLookups: one row per dictionary lookup ──────────────────────────────
create table if not exists public."WordLookups" (
  id            bigint generated always as identity primary key,
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  word_id       bigint not null references public."Words"(id) on delete cascade,
  book_id       bigint references public."Books"(id) on delete set null,  -- keep the lookup if the book is removed
  looked_up_at  timestamptz not null default now()
);
create index if not exists word_lookups_user_time
  on public."WordLookups" (user_id, looked_up_at);

alter table public."WordLookups" enable row level security;

drop policy if exists "lookups_select_own" on public."WordLookups";
create policy "lookups_select_own" on public."WordLookups"
  for select using (auth.uid() = user_id);

drop policy if exists "lookups_insert_own" on public."WordLookups";
create policy "lookups_insert_own" on public."WordLookups"
  for insert with check (
    auth.uid() = user_id
    and exists (select 1 from public."Words" w where w.id = word_id and w.user_id = auth.uid()));

grant select, insert on public."WordLookups" to authenticated;

-- Backfill from the existing counters so past lookups show up. Only the first
-- and last dates were ever stored, so the first lookup gets first_seen and
-- every repeat gets last_seen. Pairs that already have rows are skipped.
insert into public."WordLookups" (user_id, word_id, book_id, looked_up_at)
select w.user_id, s.word_id, b.id,
       case when n = 1 then coalesce(s.first_seen, s.last_seen, now())
            else coalesce(s.last_seen, s.first_seen, now()) end
from public."WordBookStats" s
join public."Words" w on w.id = s.word_id
left join public."Books" b on b.id = s.book_id
cross join lateral generate_series(1, greatest(s.count, 1)::int) as n
where not exists (
  select 1 from public."WordLookups" l
  where l.word_id = s.word_id and l.book_id is not distinct from b.id);

-- Make the API pick up the new tables immediately.
notify pgrst, 'reload schema';

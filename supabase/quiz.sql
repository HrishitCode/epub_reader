-- ═══════════════════════════════════════════════════════════════════════════
-- Word quiz — run in Supabase dashboard → SQL Editor, BEFORE deploying the
-- quiz. Needs wrapped.sql to have been run. Safe to run more than once.
-- ═══════════════════════════════════════════════════════════════════════════

-- The sentence a word was looked up in, for future fill-in-the-blank questions.
alter table public."WordLookups"
  add column if not exists sentence text check (char_length(sentence) <= 500);

-- One row per question answered. The quiz reads these back to ask missed words
-- more often and well-known words less often.
create table if not exists public."QuizAnswers" (
  id           bigint generated always as identity primary key,
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  word_id      bigint not null references public."Words"(id) on delete cascade,
  correct      boolean not null,
  answered_at  timestamptz not null default now()
);
create index if not exists quiz_answers_user on public."QuizAnswers" (user_id, id);

alter table public."QuizAnswers" enable row level security;

drop policy if exists "quiz_select_own" on public."QuizAnswers";
create policy "quiz_select_own" on public."QuizAnswers"
  for select using (auth.uid() = user_id);

drop policy if exists "quiz_insert_own" on public."QuizAnswers";
create policy "quiz_insert_own" on public."QuizAnswers"
  for insert with check (
    auth.uid() = user_id
    and exists (select 1 from public."Words" w where w.id = word_id and w.user_id = auth.uid()));

grant select, insert on public."QuizAnswers" to authenticated;

notify pgrst, 'reload schema';

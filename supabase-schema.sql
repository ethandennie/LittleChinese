-- Daily 10-Min Mandarin: private per-user study data.
-- Run this whole file in Supabase Dashboard -> SQL Editor -> New query.

create table if not exists public.study_sessions (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  is_completed boolean not null default true check (is_completed = true),
  total_minutes integer not null check (total_minutes between 1 and 1440),
  created_at timestamptz not null default now(),
  primary key (user_id, date)
);

create table if not exists public.lesson_timer (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  elapsed_seconds integer not null default 0 check (elapsed_seconds between 0 and 600),
  started boolean not null default false,
  last_updated timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.study_sessions enable row level security;
alter table public.lesson_timer enable row level security;

revoke all on public.study_sessions from anon;
revoke all on public.lesson_timer from anon;
grant select, insert, update, delete on public.study_sessions to authenticated;
grant select, insert, update, delete on public.lesson_timer to authenticated;

drop policy if exists "Users can read their own study sessions" on public.study_sessions;
create policy "Users can read their own study sessions"
  on public.study_sessions for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can add their own study sessions" on public.study_sessions;
create policy "Users can add their own study sessions"
  on public.study_sessions for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own study sessions" on public.study_sessions;
create policy "Users can update their own study sessions"
  on public.study_sessions for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own study sessions" on public.study_sessions;
create policy "Users can delete their own study sessions"
  on public.study_sessions for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can read their own lesson timer" on public.lesson_timer;
create policy "Users can read their own lesson timer"
  on public.lesson_timer for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can add their own lesson timer" on public.lesson_timer;
create policy "Users can add their own lesson timer"
  on public.lesson_timer for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own lesson timer" on public.lesson_timer;
create policy "Users can update their own lesson timer"
  on public.lesson_timer for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own lesson timer" on public.lesson_timer;
create policy "Users can delete their own lesson timer"
  on public.lesson_timer for delete to authenticated
  using ((select auth.uid()) = user_id);

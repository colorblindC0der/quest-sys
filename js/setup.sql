-- Run once in Supabase > SQL Editor.

create table if not exists public.boards (
  code        text primary key,
  name        text not null,
  data        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.boards enable row level security;

-- Anyone with the code can read that board. Anyone can create one.
-- Codes are the only access control at this stage.
create policy "read boards by code" on public.boards
  for select using (true);

create policy "create boards" on public.boards
  for insert with check (true);

-- PaperCompass Cloud Schema (Supabase Free Tier)
-- Paste this ENTIRE file into your Supabase SQL Editor and click "Run".
-- Supports multi-user isolated workspaces, AES-256 encrypted Gemini API keys, and private PDF storage!

-- 0. Ensure authenticated users have table privileges (RLS policies below still isolate every row to auth.uid())
grant usage on schema public to anon, authenticated;

-- 1. Per-User Workspace (Topics, Papers, AI Reading Guides, Variable Cheat Sheets, Pins, Matrices, Reading List, Q&A)
create table if not exists public.user_workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  db jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

grant select, insert, update, delete on table public.user_workspaces to authenticated;
alter table public.user_workspaces enable row level security;

drop policy if exists "Users read own workspace" on public.user_workspaces;
create policy "Users read own workspace"
  on public.user_workspaces for select
  using (auth.uid() = user_id);

drop policy if exists "Users insert own workspace" on public.user_workspaces;
create policy "Users insert own workspace"
  on public.user_workspaces for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users update own workspace" on public.user_workspaces;
create policy "Users update own workspace"
  on public.user_workspaces for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users delete own workspace" on public.user_workspaces;
create policy "Users delete own workspace"
  on public.user_workspaces for delete
  using (auth.uid() = user_id);

-- 2. Per-User Encrypted Secrets (AES-256-GCM encrypted Google AI Studio key + preferred model)
create table if not exists public.user_secrets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  encrypted_gemini_key text,
  preferred_model text not null default 'gemini-3.5-flash-lite',
  updated_at timestamptz not null default now()
);

grant select, insert, update, delete on table public.user_secrets to authenticated;
alter table public.user_secrets enable row level security;

drop policy if exists "Users read own secrets" on public.user_secrets;
create policy "Users read own secrets"
  on public.user_secrets for select
  using (auth.uid() = user_id);

drop policy if exists "Users insert own secrets" on public.user_secrets;
create policy "Users insert own secrets"
  on public.user_secrets for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users update own secrets" on public.user_secrets;
create policy "Users update own secrets"
  on public.user_secrets for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users delete own secrets" on public.user_secrets;
create policy "Users delete own secrets"
  on public.user_secrets for delete
  using (auth.uid() = user_id);

-- 3. Private Storage Bucket for Uploaded PDFs (e.g., IEEE TIP MISTNet, DTUM)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('paper-pdfs', 'paper-pdfs', false, 41943040, array['application/pdf'])
on conflict (id) do nothing;

drop policy if exists "Users manage own PDFs" on storage.objects;
create policy "Users manage own PDFs"
  on storage.objects for all
  using (
    bucket_id = 'paper-pdfs'
    and auth.uid()::text = (storage.foldername(name))[1]
  )
  with check (
    bucket_id = 'paper-pdfs'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

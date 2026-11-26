-- Run this once in the Supabase SQL editor (SQL Editor -> New query -> Run).
-- It creates one row per sync account and practice direction.  Row-level
-- security makes each account able to read and write only its own rows.

create table if not exists public.progress_sync (
    user_id uuid not null default auth.uid()
        references auth.users (id) on delete cascade,
    mode text not null
        check (mode in ('de_en', 'en_de', 'fr_en', 'la_en')),
    progress text not null default '',
    settings jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now(),
    primary key (user_id, mode)
);

alter table public.progress_sync enable row level security;

drop policy if exists "sync rows are private" on public.progress_sync;
create policy "sync rows are private"
    on public.progress_sync
    for all
    to authenticated
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

grant select, insert, update, delete
    on public.progress_sync to authenticated;

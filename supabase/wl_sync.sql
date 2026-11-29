-- Weightlifting Analyzer: synchronizácia uložených analýz medzi zariadeniami
-- Spusti raz v Supabase → SQL Editor (rovnaký projekt ako trénerská appka pfs-app).
-- Každý vidí iba svoje analýzy. Ukladať môže zatiaľ iba admin (tréner).

create table if not exists public.wl_analyses (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (length(id) between 3 and 40),
  video_id text not null default '' check (length(video_id) <= 40),
  video_path text check (length(video_path) <= 200),
  updated bigint not null default 0,          -- čas poslednej zmeny (ms), podľa neho sa vyberá novšia verzia
  deleted boolean not null default false,     -- vymazané na jednom zariadení → zmizne aj na ostatných
  data jsonb,                                 -- celá analýza (nastavenia, dráha, kresby, náhľad)
  created_at timestamptz not null default now(),
  primary key (owner_id, id),
  check (data is null or length(data::text) < 3000000)
);

alter table public.wl_analyses enable row level security;

drop policy if exists "wl_select" on public.wl_analyses;
drop policy if exists "wl_insert" on public.wl_analyses;
drop policy if exists "wl_update" on public.wl_analyses;
drop policy if exists "wl_delete" on public.wl_analyses;
create policy "wl_select" on public.wl_analyses for select to authenticated
  using (owner_id = auth.uid());
create policy "wl_insert" on public.wl_analyses for insert to authenticated
  with check (owner_id = auth.uid() and public.is_admin());
create policy "wl_update" on public.wl_analyses for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid() and public.is_admin());
create policy "wl_delete" on public.wl_analyses for delete to authenticated
  using (owner_id = auth.uid());
grant select, insert, update, delete on public.wl_analyses to authenticated;

-- Videá k analýzam (súkromné). Cesta: <id používateľa>/<id videa>.<prípona>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('wl-videos', 'wl-videos', false, 52428800,
        array['video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp', 'video/x-m4v'])
on conflict (id) do nothing;

drop policy if exists "wlv_insert" on storage.objects;
drop policy if exists "wlv_select" on storage.objects;
drop policy if exists "wlv_update" on storage.objects;
drop policy if exists "wlv_delete" on storage.objects;
create policy "wlv_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'wl-videos' and (storage.foldername(name))[1] = auth.uid()::text and public.is_admin());
create policy "wlv_select" on storage.objects for select to authenticated
  using (bucket_id = 'wl-videos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "wlv_update" on storage.objects for update to authenticated
  using (bucket_id = 'wl-videos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'wl-videos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "wlv_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'wl-videos' and (storage.foldername(name))[1] = auth.uid()::text);

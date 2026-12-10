-- =====================================================================
-- ANIME OCTANE — database + storage setup
-- Run the ENTIRE script in: Supabase Dashboard > SQL Editor > New query.
-- Safe to re-run. It never touches your auth users.
--
-- Security model
--   * Anyone (even logged-out visitors) can WATCH videos.
--   * Only users listed in public.creators can UPLOAD files or ADD records.
--   * Nobody can add themselves to public.creators from the website;
--     you grant access from this SQL Editor (see STEP 8 at the bottom).
--   * A creator can only write inside their own storage folder and can only
--     create video records that belong to them and point to their own files.
-- =====================================================================


-- STEP 1 — Creator allow-list ------------------------------------------
create table if not exists public.creators (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.creators enable row level security;

drop policy if exists "Users can see own creator status" on public.creators;
create policy "Users can see own creator status"
on public.creators for select to authenticated
using (user_id = (select auth.uid()));

-- The website can only READ this table (and only its own row). No insert/update/delete.
revoke all on public.creators from anon, authenticated;
grant select on public.creators to authenticated;


-- STEP 2 — Helper used by the policies ---------------------------------
create or replace function public.is_creator()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.creators where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_creator() from public, anon;
grant execute on function public.is_creator() to authenticated;


-- STEP 3 — Videos table (matches your existing table, adds safe defaults) --
create table if not exists public.videos (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  video_url  text not null,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- If the table already existed, make sure defaults/constraints are in place.
alter table public.videos alter column id         set default gen_random_uuid();
alter table public.videos alter column user_id    set default auth.uid();
alter table public.videos alter column created_at set default now();
alter table public.videos alter column title      set not null;
alter table public.videos alter column video_url  set not null;
alter table public.videos alter column user_id    set not null;

-- Optional genre (powers the genre filter buttons). Nullable, so nothing breaks.
alter table public.videos add column if not exists genre text;

do $$
begin
  if not exists (select 1 from pg_constraint
                 where conname = 'videos_user_id_fkey' and conrelid = 'public.videos'::regclass) then
    alter table public.videos
      add constraint videos_user_id_fkey
      foreign key (user_id) references auth.users(id) on delete cascade;
  end if;

  if not exists (select 1 from pg_constraint
                 where conname = 'videos_title_length' and conrelid = 'public.videos'::regclass) then
    alter table public.videos
      add constraint videos_title_length
      check (char_length(title) between 1 and 100) not valid;
  end if;

  if not exists (select 1 from pg_constraint
                 where conname = 'videos_genre_allowed' and conrelid = 'public.videos'::regclass) then
    alter table public.videos
      add constraint videos_genre_allowed
      check (genre is null or genre in ('Action','Fantasy','Sci-Fi','Mystery')) not valid;
  end if;
end $$;

create index if not exists videos_created_at_idx on public.videos (created_at desc);
create index if not exists videos_user_id_idx    on public.videos (user_id);


-- STEP 4 — Row Level Security on videos --------------------------------
alter table public.videos enable row level security;

-- Remove every old policy on this table (including ones created by hand in the
-- dashboard) so only the policies below apply.
do $$
declare p record;
begin
  for p in select policyname from pg_policies
           where schemaname = 'public' and tablename = 'videos'
  loop
    execute format('drop policy %I on public.videos', p.policyname);
  end loop;
end $$;

-- Table privileges (RLS still decides which rows are allowed).
revoke all on public.videos from anon, authenticated;
grant select on public.videos to anon, authenticated;
grant insert, delete on public.videos to authenticated;

-- Public viewing
create policy "Anyone can view videos"
on public.videos for select to anon, authenticated
using (true);

-- Only approved creators, only as themselves, only pointing at their own folder
create policy "Creators add their own videos"
on public.videos for insert to authenticated
with check (
  user_id = (select auth.uid())
  and (select public.is_creator())
  and video_url like ('%/storage/v1/object/public/creator-videos/' || (select auth.uid())::text || '/%')
);

-- Creators can remove their own records
create policy "Creators delete their own videos"
on public.videos for delete to authenticated
using (user_id = (select auth.uid()));


-- STEP 5 — Storage bucket ----------------------------------------------
-- 52428800 = 50 MB, the maximum per file on the Supabase Free plan.
-- On a paid plan you can raise this (and MAX_UPLOAD_MB in app.js to match).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('creator-videos', 'creator-videos', true, 52428800,
        array['video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set
  public             = excluded.public,
  file_size_limit    = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;


-- STEP 6 — Storage policies --------------------------------------------
drop policy if exists "Creators upload to own folder"   on storage.objects;
drop policy if exists "Creators view own uploads"       on storage.objects;
drop policy if exists "Public can view creator videos"  on storage.objects;
drop policy if exists "Creators delete own uploads"     on storage.objects;

-- Upload: approved creators only, only inside <their user id>/ folder
create policy "Creators upload to own folder"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'creator-videos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and (select public.is_creator())
);

create policy "Creators view own uploads"
on storage.objects for select to authenticated
using (
  bucket_id = 'creator-videos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "Creators delete own uploads"
on storage.objects for delete to authenticated
using (
  bucket_id = 'creator-videos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

-- NOTE: there is deliberately no public SELECT policy on storage.objects.
-- The bucket is public, so playback via the public URL works without it, and
-- without it nobody can list every file in the bucket through the API.


-- STEP 7 — Make sure the API can see the new objects -------------------
notify pgrst, 'reload schema';


-- STEP 8 — Approve a creator (RUN SEPARATELY, AFTER THAT PERSON REGISTERED) --
-- 1. Register on the website with the email you want to approve.
-- 2. Replace the address below, select ONLY this statement, and run it.
--
-- insert into public.creators (user_id)
-- select id from auth.users where email = 'you@example.com'
-- on conflict do nothing;
--
-- To remove creator access later:
-- delete from public.creators
-- where user_id = (select id from auth.users where email = 'you@example.com');

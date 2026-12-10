-- Run this entire script in Supabase Dashboard > SQL Editor > New query.
-- Creates a public video bucket with authenticated, per-user upload permissions.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('creator-videos', 'creator-videos', true, 524288000, array['video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Creators upload to own folder" on storage.objects;
create policy "Creators upload to own folder"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'creator-videos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Creators view own uploads" on storage.objects;
create policy "Creators view own uploads"
on storage.objects for select to authenticated
using (
  bucket_id = 'creator-videos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Public can view creator videos" on storage.objects;
create policy "Public can view creator videos"
on storage.objects for select to anon, authenticated
using (bucket_id = 'creator-videos');

drop policy if exists "Creators delete own uploads" on storage.objects;
create policy "Creators delete own uploads"
on storage.objects for delete to authenticated
using (
  bucket_id = 'creator-videos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

-- ANIME OCTANE: public creator channel read access
-- Run once in Supabase SQL Editor after admin-moderation-setup.sql.
-- This exposes only approved creator application profiles (display name + bio).

drop policy if exists "Public can view approved creator profiles" on public.creator_applications;
create policy "Public can view approved creator profiles"
on public.creator_applications
for select to anon, authenticated
using (status = 'approved');

grant select on public.creator_applications to anon, authenticated;

notify pgrst, 'reload schema';

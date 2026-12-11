-- ANIME OCTANE: public creator channel read access
-- Run once in Supabase SQL Editor after admin-moderation-setup.sql.
-- Public visitors can read only the public-facing columns of approved profiles.

drop policy if exists "Public can view approved creator profiles" on public.creator_applications;
create policy "Public can view approved creator profiles"
on public.creator_applications
for select to anon, authenticated
using (status = 'approved');

-- Avoid exposing admin notes/reviewer fields through public channel queries.
revoke select on public.creator_applications from anon, authenticated;
grant select (user_id, display_name, bio, status) on public.creator_applications to anon;
grant select (id, user_id, display_name, bio, status, submitted_at)
  on public.creator_applications to authenticated;

notify pgrst, 'reload schema';

-- Run once to allow admins to remove video catalogue records.
-- The admin console uses the signed-in user's admin_users row for authorization.
drop policy if exists "Admins delete videos" on public.videos;
create policy "Admins delete videos"
on public.videos
for delete to authenticated
using ((select public.is_admin()));

notify pgrst, 'reload schema';

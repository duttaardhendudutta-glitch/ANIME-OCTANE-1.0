-- ANIME OCTANE: creator profile editing + subscriptions
-- Run once in Supabase SQL Editor after admin-moderation-setup.sql
-- and creator-channels-setup.sql.

-- Approved creators may edit only their public display name and bio.
drop policy if exists "Approved creators update own public profile" on public.creator_applications;
create policy "Approved creators update own public profile"
on public.creator_applications
for update to authenticated
using (user_id = (select auth.uid()) and status = 'approved')
with check (user_id = (select auth.uid()) and status = 'approved');

grant update (display_name, bio) on public.creator_applications to authenticated;

-- A subscription is one authenticated viewer following one approved creator.
create table if not exists public.creator_subscriptions (
  subscriber_id uuid not null references auth.users(id) on delete cascade,
  creator_id uuid not null references public.creator_applications(user_id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (subscriber_id, creator_id),
  constraint creator_subscriptions_no_self check (subscriber_id <> creator_id)
);
create index if not exists creator_subscriptions_creator_idx
  on public.creator_subscriptions (creator_id);

alter table public.creator_subscriptions enable row level security;
revoke all on public.creator_subscriptions from anon, authenticated;
grant select, insert, delete on public.creator_subscriptions to authenticated;

drop policy if exists "View own creator subscriptions" on public.creator_subscriptions;
create policy "View own creator subscriptions"
on public.creator_subscriptions for select to authenticated
using (subscriber_id = (select auth.uid()));

drop policy if exists "Subscribe as yourself to approved creators" on public.creator_subscriptions;
create policy "Subscribe as yourself to approved creators"
on public.creator_subscriptions for insert to authenticated
with check (
  subscriber_id = (select auth.uid())
  and subscriber_id <> creator_id
  and exists (
    select 1 from public.creator_applications a
    where a.user_id = creator_id and a.status = 'approved'
  )
);

drop policy if exists "Unsubscribe as yourself" on public.creator_subscriptions;
create policy "Unsubscribe as yourself"
on public.creator_subscriptions for delete to authenticated
using (subscriber_id = (select auth.uid()));

-- Public-safe aggregate: exposes only a count, never subscriber identities.
create or replace function public.get_creator_subscriber_count(p_creator_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select count(*) from public.creator_subscriptions
  where creator_id = p_creator_id;
$$;
revoke all on function public.get_creator_subscriber_count(uuid) from public;
grant execute on function public.get_creator_subscriber_count(uuid) to anon, authenticated;

-- Authenticated viewer can check only whether THEY follow the requested creator.
create or replace function public.is_subscribed_to_creator(p_creator_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.creator_subscriptions
    where creator_id = p_creator_id and subscriber_id = (select auth.uid())
  );
$$;
revoke all on function public.is_subscribed_to_creator(uuid) from public, anon;
grant execute on function public.is_subscribed_to_creator(uuid) to authenticated;

notify pgrst, 'reload schema';

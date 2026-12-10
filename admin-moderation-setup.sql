-- ANIME OCTANE: creator applications + administrator roles
-- Run after supabase-setup.sql. Replace the email in the bootstrap statement
-- with the email of YOUR EXISTING Supabase account. Never put a password here.

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.creator_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  display_name text not null,
  bio text,
  status text not null default 'pending'
    check (status in ('pending','approved','rejected')),
  admin_note text,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id)
);

alter table public.admin_users enable row level security;
alter table public.creator_applications enable row level security;

create or replace function public.is_admin()
returns boolean language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_users
    where user_id = (select auth.uid())
  );
$$;

create or replace function public.is_approved_creator()
returns boolean language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.creator_applications
    where user_id = (select auth.uid()) and status = 'approved'
  ) or exists (
    select 1 from public.creators
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
revoke all on function public.is_approved_creator() from public, anon;
grant execute on function public.is_approved_creator() to authenticated;

drop policy if exists "Admins read admin list" on public.admin_users;
create policy "Admins read admin list" on public.admin_users
for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
revoke all on public.admin_users from anon, authenticated;
grant select on public.admin_users to authenticated;

drop policy if exists "Applicants read own application" on public.creator_applications;
drop policy if exists "Applicants submit own application" on public.creator_applications;
drop policy if exists "Admins manage applications" on public.creator_applications;

create policy "Applicants read own application" on public.creator_applications
for select to authenticated
using (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "Applicants submit own application" on public.creator_applications
for insert to authenticated
with check (
  user_id = (select auth.uid())
  and status = 'pending'
  and reviewed_at is null
  and reviewed_by is null
);

create policy "Admins manage applications" on public.creator_applications
for all to authenticated
using ((select public.is_admin()))
with check ((select public.is_admin()));

revoke all on public.creator_applications from anon, authenticated;
grant select, insert on public.creator_applications to authenticated;
grant update, delete on public.creator_applications to authenticated;

-- Promote your EXISTING account to admin. Replace the email below.
-- This is a one-time bootstrap operation; do not publish an admin password.
-- insert into public.admin_users (user_id)
-- select id from auth.users where email = 'YOUR_EXISTING_LOGIN_EMAIL'
-- on conflict do nothing;

-- Keep existing creator allow-list compatible with the new approval flow.
-- New uploads can be gated with public.is_approved_creator() in the
-- storage/videos policies after the frontend migration is deployed.

notify pgrst, 'reload schema';

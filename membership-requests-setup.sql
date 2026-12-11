-- ANIME OCTANE: guardian-verified manual membership requests
-- Run once in Supabase SQL Editor after admin-moderation-setup.sql.
-- This does NOT collect money or verify payments automatically.

create table if not exists public.membership_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan text not null check (plan in ('supporter_2','premium_5','creator_support_10')),
  payment_reference text not null check (char_length(payment_reference) between 4 and 120),
  status text not null default 'pending'
    check (status in ('pending','approved','rejected')),
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id),
  admin_note text
);

create index if not exists membership_requests_user_idx
  on public.membership_requests (user_id, submitted_at desc);
create index if not exists membership_requests_status_idx
  on public.membership_requests (status, submitted_at desc);

alter table public.membership_requests enable row level security;
revoke all on public.membership_requests from anon, authenticated;
grant select, insert on public.membership_requests to authenticated;
grant update on public.membership_requests to authenticated;

drop policy if exists "Members view own requests and admins view all" on public.membership_requests;
create policy "Members view own requests and admins view all"
on public.membership_requests for select to authenticated
using (user_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists "Members submit own pending requests" on public.membership_requests;
create policy "Members submit own pending requests"
on public.membership_requests for insert to authenticated
with check (
  user_id = (select auth.uid())
  and status = 'pending'
  and reviewed_at is null
  and reviewed_by is null
  and admin_note is null
);

drop policy if exists "Admins review membership requests" on public.membership_requests;
create policy "Admins review membership requests"
on public.membership_requests for update to authenticated
using ((select public.is_admin()))
with check (
  (select public.is_admin())
  and status in ('approved','rejected')
);

notify pgrst, 'reload schema';

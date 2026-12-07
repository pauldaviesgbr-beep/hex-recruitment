-- Admin round 1 (7 Dec 2026), on Paul's answers.
--
-- 1. A private place to mark an employer "not hiring" (Paul's friends who
--    signed up as a favour), so the admin queue stops nagging about them.
--    RLS on with NO policies: only the service role reads or writes it. It is
--    a judgement about a real company and must never be readable by them.
create table if not exists public.admin_employer_flags (
  employer_user_id uuid primary key references auth.users(id) on delete cascade,
  not_hiring_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.admin_employer_flags enable row level security;

-- 2. Founding seats: ONE rule everywhere — approved employers, test accounts
--    left out. A test account is anything flagged is_test / is_house OR listed
--    in fixture_accounts (the same union lib/adminTestAccounts.ts uses).
--    Before this the public count also counted the fixtures (13 on 7 Dec).
create or replace function public.count_founding_spots_claimed()
returns integer
language sql
security definer
set search_path to 'public', 'auth'
as $function$
  select count(*)::int
  from public.employer_profiles p
  where p.approval_status = 'approved'
    and coalesce(p.is_test, false) = false
    and coalesce(p.is_house, false) = false
    and not exists (select 1 from public.fixture_accounts f where f.user_id = p.user_id);
$function$;

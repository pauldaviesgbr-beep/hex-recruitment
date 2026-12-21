-- Where a candidate created their account: the iOS app or the website.
-- Set once, on the row's first insert, from the request's user agent (the
-- app's web view appends "ThriveApp"). NULL means not recorded: every row
-- created before this column, and any row whose first write carried no
-- user agent. Never backfilled by guess.
alter table public.candidate_profiles
  add column if not exists signup_platform text
  check (signup_platform in ('app', 'web'));

comment on column public.candidate_profiles.signup_platform is
  'Where the account was created: app (iOS app, UA carries ThriveApp) or web. Set on first insert only. NULL = not recorded.';

notify pgrst, 'reload schema';

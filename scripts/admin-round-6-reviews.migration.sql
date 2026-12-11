-- ADMIN ROUND 6, REVIEWS: HIDE / RESTORE / FLAG, AND WHO CAN STILL READ A HIDDEN REVIEW.
--
-- Authorised by Paul (go note "reviews update hole step 1 - go to apply and
-- merge", 11 Dec 2026): apply when the round 6 build is ready to drive, as
-- exactly these three things and nothing else:
--   1. four hidden_* columns on company_reviews;
--   2. review_moderation_events, RLS on and NO policies (server only);
--   3. the two SELECT policies gain `hidden_at is null`, with a reviewer-own
--      exception so the person who wrote a hidden review still sees it.
-- Additive. No existing column, grant or row is changed. Nothing users see
-- changes until a review is actually hidden, and none is (0 reviews today).
--
-- Applied with apply_migration, then captured onto main (the ledger moves for
-- everyone the moment it runs). This file is the reviewed copy; it is deleted
-- from the branch once the captured file exists.

-- 1. THE FOUR COLUMNS. Written only by the admin API with the server key: the
--    step 1 column grants give reviewers UPDATE on named columns only, so these
--    new columns are not writable by any signed-in user (proven after apply).
alter table public.company_reviews
  add column hidden_at     timestamptz,
  add column hidden_reason text,
  add column hidden_note   text,
  add column hidden_by     uuid references auth.users(id) on delete set null;

alter table public.company_reviews
  add constraint company_reviews_hidden_reason_check
    check (hidden_reason is null or hidden_reason in ('personal_details','abusive','not_about_employer','spam','other')),
  add constraint company_reviews_hidden_pair_check
    check ((hidden_at is null) = (hidden_reason is null));

-- 2. THE HISTORY. Columns hold only the current state, so a restore would erase
--    the record of the hide; every flag / keep / hide / restore is a row here.
create table public.review_moderation_events (
  id         uuid primary key default gen_random_uuid(),
  review_id  uuid not null references public.company_reviews(id) on delete cascade,
  action     text not null check (action in ('flag','keep','hide','restore')),
  reason     text,
  note       text,
  actor_id   uuid references auth.users(id) on delete set null,
  at         timestamptz not null default now()
);
create index review_moderation_events_review_idx on public.review_moderation_events (review_id, at);
alter table public.review_moderation_events enable row level security;  -- no policies: server only
revoke all on public.review_moderation_events from anon, authenticated;

-- 3. THE READ POLICIES. Every public read of a review (the /reviews list, the
--    company reviews page, /company/<slug>, the rating card) is a browser query
--    under these, and no average is stored anywhere, so this one change drops a
--    hidden review from every page and every average at once. The reviewer
--    still reads their own (their write page says it is hidden). Admin reads
--    with the server key.
drop policy "Anyone can read reviews" on public.company_reviews;
create policy "Anyone can read reviews" on public.company_reviews
  for select to public
  using (hidden_at is null or reviewer_id = auth.uid());

drop policy "members select company_reviews" on public.company_reviews;
create policy "members select company_reviews" on public.company_reviews
  for select to authenticated
  using (hidden_at is null and is_employer_member(employer_id));

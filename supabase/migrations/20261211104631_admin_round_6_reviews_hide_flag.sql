-- ADMIN ROUND 6, REVIEWS: HIDE / RESTORE / FLAG, AND WHO CAN STILL READ A HIDDEN REVIEW.
-- Authorised by Paul (go note of 11 Dec 2026). Additive: four columns, one
-- server-only table, and the two SELECT policies gain `hidden_at is null` with
-- a reviewer-own exception. No existing column, grant or row is changed.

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

drop policy "Anyone can read reviews" on public.company_reviews;
create policy "Anyone can read reviews" on public.company_reviews
  for select to public
  using (hidden_at is null or reviewer_id = auth.uid());

drop policy "members select company_reviews" on public.company_reviews;
create policy "members select company_reviews" on public.company_reviews
  for select to authenticated
  using (hidden_at is null and is_employer_member(employer_id));

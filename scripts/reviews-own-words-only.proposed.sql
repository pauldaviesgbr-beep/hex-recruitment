-- REVIEWS: A REVIEWER MAY CHANGE ONLY THEIR OWN WORDS AND RATINGS.
--
-- PROPOSED, NOT APPLIED. Applying it is Paul's go (admin round 6 answers, Q5,
-- 11 Dec 2026). Once applied with apply_migration, `npm run migrations:capture`
-- writes the real file into supabase/migrations and this file is deleted.
--
-- THE HOLE (found 11 Dec 2026, admin round 6 diagnosis). anon and authenticated
-- held INSERT and UPDATE on every column of company_reviews, and the UPDATE
-- policy only asked "is this your review". So a reviewer could set, on their own
-- review: is_verified (the public "Verified" badge, which nothing else sets),
-- employer_response / employer_response_at (a fake reply from the employer),
-- is_flagged (clear an admin flag), company_name / employer_id (move it onto
-- any company), helpful_count, created_at. The same columns were open on INSERT.
-- And increment_review_helpful / decrement_review_helpful (SECURITY DEFINER,
-- callable by any signed-in user) moved the count with no vote behind it.
--
-- THE FIX.
-- 1. COLUMN GRANTS, not a policy check. Table-level INSERT and UPDATE are taken
--    away and given back column by column, so any column added later
--    (including admin round 6's hidden_*) is NOT writable by reviewers unless a
--    grant names it. The existing policies stay: insert as yourself, update and
--    delete only your own review.
-- 2. HELPFUL COUNT FOLLOWS THE VOTES. A trigger on review_helpful_votes sets
--    helpful_count to the number of vote rows whenever one is added or removed.
--    The two RPCs are kept (old clients call them) but now only recount, so
--    calling them without a vote changing moves nothing.
-- 3. THE EMPLOYER'S REPLY is no longer a table write by the browser at all: it
--    goes through POST /api/reviews/respond, which checks the caller owns the
--    company and writes with the server key. Nothing here grants it.

revoke insert, update, delete on public.company_reviews from anon;
revoke insert, update on public.company_reviews from authenticated;

grant insert (
  reviewer_id, company_name, employer_id,
  overall_rating, pros, cons, review_title, job_title, employment_status,
  recommend_to_friend, work_life_balance, career_progression, management,
  salary_benefits, culture, reviewer_name, reviewer_avatar
) on public.company_reviews to authenticated;

grant update (
  overall_rating, pros, cons, review_title, job_title, employment_status,
  recommend_to_friend, work_life_balance, career_progression, management,
  salary_benefits, culture
) on public.company_reviews to authenticated;

create or replace function public.sync_review_helpful_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  rid uuid;
begin
  if tg_op = 'DELETE' then rid := old.review_id; else rid := new.review_id; end if;
  update public.company_reviews
     set helpful_count = (select count(*) from public.review_helpful_votes v where v.review_id = rid)
   where id = rid;
  return null;
end;
$$;

revoke all on function public.sync_review_helpful_count() from public, anon, authenticated;

drop trigger if exists trg_review_helpful_votes_sync on public.review_helpful_votes;
create trigger trg_review_helpful_votes_sync
  after insert or delete on public.review_helpful_votes
  for each row execute function public.sync_review_helpful_count();

create or replace function public.increment_review_helpful(p_review_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.company_reviews
     set helpful_count = (select count(*) from public.review_helpful_votes v where v.review_id = p_review_id)
   where id = p_review_id;
$$;

create or replace function public.decrement_review_helpful(p_review_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.company_reviews
     set helpful_count = (select count(*) from public.review_helpful_votes v where v.review_id = p_review_id)
   where id = p_review_id;
$$;

-- REVIEWS: A REVIEWER MAY CHANGE ONLY THEIR OWN WORDS AND RATINGS.
--
-- Applied 11 Dec 2026 on Paul's go (admin round 6 answers, Q5; go to apply,
-- about 08:06 UK). The statements below are byte-identical to
-- scripts/reviews-own-words-only.proposed.sql as proven on branch
-- fix/reviews-update-own-words-only (bc29b35): the hole over HTTP
-- (prove-reviews-locked --expect=hole, 22/22) and the fix inside a transaction
-- that always rolled back (prove-reviews-fix-in-rollback, 33/33).
--
-- 1. Column grants: signed-in users may insert/update only named columns, so
--    any column added later (round 6 hidden_*) is not writable by reviewers.
-- 2. helpful_count follows the vote rows (trigger); the RPCs only recount.
-- 3. The employer reply is not granted here: it goes through
--    POST /api/reviews/respond with the server key.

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

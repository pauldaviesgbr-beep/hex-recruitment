-- EMPLOYERS MAY NOT CHANGE THEIR OWN SEAT OR TEST FLAGS. Applied 13 Dec 2026 on Paul's go.
--
-- Proven first in a transaction that could only roll back (20 of 20; 13 FAILED with the
-- two create trigger lines removed). scripts/prove-employer-protected-columns-in-rollback.mjs
-- still runs this file the same way, inside a rolled-back transaction, in npm run verify.
--
-- THE HOLE (admin round 8 diagnosis, 12 Dec 2026): a signed-in employer holds UPDATE on
-- every column of their own employer_profiles row (no column rule, no trigger), and
-- INSERT/UPDATE/DELETE on their own employer_subscriptions row. So a freemail signup
-- held at approval_status 'pending' could set it to 'approved' and take a founding seat
-- without Paul; any employer could set is_test or is_house and leave the seat count and
-- the admin views; and any employer could write their own founding subscription.
--
-- WHY A TRIGGER AND NOT COLUMN GRANTS. Employers legitimately edit ~40 columns of their
-- profile, and column grants do not cover a column added later: every future profile
-- feature would silently fail to save. A trigger names only the three columns that must
-- not move, and leaves everything else exactly as it is today.
--
-- WHO IS STOPPED. Only the two roles the browser uses: 'authenticated' and 'anon'. The
-- server key ('service_role') — signup provisioning, the approval link, admin, the
-- crons, erasure — and migrations ('postgres') are unaffected. A security-definer
-- function runs as its owner, so it is unaffected too.

create or replace function public.guard_employer_profile_protected_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.approval_status is not null or coalesce(new.is_test, false) or coalesce(new.is_house, false) then
      raise exception 'approval_status, is_test and is_house are set by Thrive, not by the account'
        using errcode = '42501';
    end if;
  elsif tg_op = 'UPDATE' then
    if new.approval_status is distinct from old.approval_status
       or new.is_test is distinct from old.is_test
       or new.is_house is distinct from old.is_house then
      raise exception 'approval_status, is_test and is_house are set by Thrive, not by the account'
        using errcode = '42501';
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists trg_guard_employer_profile_protected_columns on public.employer_profiles;
create trigger trg_guard_employer_profile_protected_columns
  before insert or update on public.employer_profiles
  for each row execute function public.guard_employer_profile_protected_columns();

-- The founding subscription row: the browser may not create it, remove it, or move the
-- columns that decide access. The only browser write today is the dormant cancel button
-- on /settings/subscription (cancel_at, cancel_at_period_end), which stays allowed.
create or replace function public.guard_employer_subscription_writes()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return coalesce(new, old);
  end if;
  if tg_op in ('INSERT', 'DELETE') then
    raise exception 'founding subscriptions are created and removed by Thrive, not by the account'
      using errcode = '42501';
  end if;
  if new.user_id is distinct from old.user_id
     or new.subscription_tier is distinct from old.subscription_tier
     or new.subscription_status is distinct from old.subscription_status
     or new.founding_period_ends_at is distinct from old.founding_period_ends_at
     or new.trial_ends_at is distinct from old.trial_ends_at
     or new.stripe_customer_id is distinct from old.stripe_customer_id
     or new.stripe_subscription_id is distinct from old.stripe_subscription_id then
    raise exception 'subscription tier, status and dates are set by Thrive, not by the account'
      using errcode = '42501';
  end if;
  return new;
end
$$;

drop trigger if exists trg_guard_employer_subscription_writes on public.employer_subscriptions;
create trigger trg_guard_employer_subscription_writes
  before insert or update or delete on public.employer_subscriptions
  for each row execute function public.guard_employer_subscription_writes();

-- ADMIN ROUND 2, JOBS (Paul's go, 8 Dec 2026, answers Q5 and Q6).
--
-- Archive needs somewhere to keep a reason; Mark filled needs to record WHICH
-- application was hired ("filled" means a hire through Thrive and nothing
-- else); the History tab needs a record of changes. Smallest shape: three
-- nullable columns on jobs, one append-only events table, two triggers.

alter table public.jobs
  add column if not exists archive_reason text
    check (archive_reason in ('gone_at_source', 'employer_closed', 'hired_elsewhere', 'other')),
  add column if not exists archive_note text
    check (archive_note is null or char_length(archive_note) <= 200),
  add column if not exists filled_application_id uuid
    references public.job_applications(id) on delete set null;

create index if not exists jobs_filled_application_idx on public.jobs (filled_application_id) where filled_application_id is not null;

-- History. actor_id and application_id carry NO foreign key on purpose: ~55
-- foreign keys into auth.users cascade (CLAUDE.md, 1 Sept 2026), and a history
-- row that vanished with its actor would destroy the record it exists to keep.
-- History starts the day this table does; older adverts say so on screen.
create table if not exists public.job_events (
  id             uuid primary key default gen_random_uuid(),
  job_id         uuid not null references public.jobs(id) on delete cascade,
  from_status    text,
  to_status      text,
  archive_reason text,
  archive_note   text,
  application_id uuid,
  actor_id       uuid,
  occurred_at    timestamptz not null default now()
);
create index if not exists job_events_job_idx on public.job_events (job_id, occurred_at);
alter table public.job_events enable row level security;   -- no policies: service role (admin) only

-- ONE PATH KEEPS THE STATE CONSISTENT, WHOEVER WRITES. The admin route, the
-- employer's own "Make live again", the Goldenkeys reconcile and Confirm Hire
-- all update jobs.status; none of them should have to remember to clear the
-- reason or the hire. So: leaving 'archived' clears the reason and note,
-- leaving 'filled' clears the hire, and a recorded hire must be an
-- application to THIS advert.
create or replace function public.normalise_job_state()
returns trigger language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
begin
  if new.status is distinct from 'archived' then
    new.archive_reason := null;
    new.archive_note := null;
  end if;
  if new.archive_reason is distinct from 'other' then
    new.archive_note := null;
  end if;
  if new.status is distinct from 'filled' then
    new.filled_application_id := null;
  end if;
  if new.filled_application_id is not null and not exists (
    select 1 from public.job_applications a where a.id = new.filled_application_id and a.job_id = new.id
  ) then
    raise exception 'filled_application_id % is not an application to job %', new.filled_application_id, new.id;
  end if;
  return new;
end $$;

drop trigger if exists jobs_normalise_state on public.jobs;
create trigger jobs_normalise_state before update on public.jobs
  for each row execute function public.normalise_job_state();

-- The log. Same shape as log_application_status_event: it swallows its own
-- failure, because losing a history row is acceptable and breaking a real
-- employer's click is not.
create or replace function public.log_job_event()
returns trigger language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
begin
  if old.status is distinct from new.status
     or old.archive_reason is distinct from new.archive_reason
     or old.archive_note is distinct from new.archive_note
     or old.filled_application_id is distinct from new.filled_application_id then
    begin
      insert into public.job_events (job_id, from_status, to_status, archive_reason, archive_note, application_id, actor_id)
      values (new.id, old.status, new.status, new.archive_reason, new.archive_note, new.filled_application_id, auth.uid());
    exception when others then
      raise warning 'job_events insert failed for %: %', new.id, sqlerrm;
    end;
  end if;
  return new;
end $$;

drop trigger if exists jobs_log_event on public.jobs;
create trigger jobs_log_event after update on public.jobs
  for each row execute function public.log_job_event();

notify pgrst, 'reload schema';

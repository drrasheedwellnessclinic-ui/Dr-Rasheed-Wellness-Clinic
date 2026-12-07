-- =====================================================================
--  Clinic analysis: record when each step of a visit happens, so the
--  Analysis page can show waiting times.
--    • seen_at      – when the doctor sent the prescription (or finished)
--    • dispensed_at – when pharmacy finished
--  (The fee time is the visit's created_at; discharge is discharged_at.)
--  Past visits are filled in from the change log, so waiting times
--  start with your history, not from zero.
--  Run billing.sql first. Then paste this whole file into
--  Supabase → SQL Editor → New query → Run. Safe to run more than once.
-- =====================================================================

alter table public.visits add column if not exists seen_at      timestamptz;
alter table public.visits add column if not exists dispensed_at timestamptz;

create or replace function public.stamp_visit_times()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- these times are set here only, never typed in
  new.seen_at := old.seen_at;
  new.dispensed_at := old.dispensed_at;
  -- the first time the visit leaves the doctor
  if old.status = 'waiting' and new.status <> 'waiting' and new.seen_at is null then
    new.seen_at := now();
  end if;
  -- the latest time pharmacy finished
  if new.status = 'done' and old.status is distinct from 'done' then
    new.dispensed_at := now();
    new.seen_at := coalesce(new.seen_at, now());
  end if;
  return new;
end
$$;

drop trigger if exists visits_stamp_times on public.visits;
create trigger visits_stamp_times
  before update on public.visits
  for each row execute function public.stamp_visit_times();

-- Fill in past visits from the change log (without adding to the log itself)
alter table public.visits disable trigger user;

update public.visits v set seen_at = a.at
  from (select row_id, min(at) as at from public.audit_log
         where table_name = 'visits' and action = 'UPDATE'
           and old_data->>'status' = 'waiting' and new_data->>'status' in ('pharmacy', 'done')
         group by row_id) a
 where a.row_id = v.id and v.seen_at is null;

update public.visits v set dispensed_at = a.at
  from (select row_id, max(at) as at from public.audit_log
         where table_name = 'visits' and action = 'UPDATE'
           and old_data->>'status' is distinct from 'done' and new_data->>'status' = 'done'
         group by row_id) a
 where a.row_id = v.id and v.dispensed_at is null;

alter table public.visits enable trigger user;

create index if not exists visits_date_idx on public.visits (visit_date);
create index if not exists visits_follow_up_idx on public.visits (follow_up);

-- =====================================================================
--  Done. You should see "Success. No rows returned".
-- =====================================================================

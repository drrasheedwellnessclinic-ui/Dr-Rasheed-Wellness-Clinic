-- =====================================================================
--  Daycare (treatment in the clinic before going home)
--    • daycare        – switched on by the doctor for this visit
--    • daycare_stay   – how long the patient stays, e.g. "2 hours"
--    • daycare_items  – infusions, injections and procedures given in
--                       the clinic, e.g. a drip, a dressing, debridement
--  Only the doctor can set or change these.
--  The daycare clock starts only when reception or the doctor presses
--  Start (or scans the QR code on the queue slip). Reception's start is
--  always "now"; only the doctor can change or clear a start time.
--  Reception, the daycare nurse or the doctor marks daycare completed
--  (at the current time); only the doctor can reopen it.
--  Daycare infusions and injections also go to pharmacy as prescription
--  lines marked "in clinic", so they are dispensed, charged and taken
--  off stock like any medicine, but not printed as take-home medicines.
--  Paste this whole file into Supabase → SQL Editor → New query → Run.
--  Safe to run more than once.
-- =====================================================================

alter table public.visits add column if not exists daycare       boolean not null default false;
alter table public.visits add column if not exists daycare_stay  text    not null default '';
alter table public.visits add column if not exists daycare_items jsonb   not null default '[]';

create or replace function public.guard_daycare()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.my_role() = 'doctor' then return new; end if;
  if (new.daycare, new.daycare_stay, new.daycare_items) is distinct from (old.daycare, old.daycare_stay, old.daycare_items) then
    raise exception 'Only the doctor can change daycare treatment';
  end if;
  return new;
end
$$;

drop trigger if exists visits_guard_daycare on public.visits;
create trigger visits_guard_daycare
  before update on public.visits
  for each row execute function public.guard_daycare();

-- When daycare actually started, and who started it
alter table public.visits add column if not exists daycare_started_at timestamptz;
alter table public.visits add column if not exists daycare_started_by uuid references auth.users (id);

create or replace function public.guard_daycare_start()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  r text := public.my_role();
begin
  if (new.daycare_started_at, new.daycare_started_by) is not distinct from (old.daycare_started_at, old.daycare_started_by) then
    return new;
  end if;
  if auth.uid() is null then return new; end if;
  if new.daycare_started_at is not null and not new.daycare then
    raise exception 'This patient isn’t on daycare';
  end if;
  if r = 'doctor' then
    new.daycare_started_by := case when new.daycare_started_at is null then null else auth.uid() end;
    return new;
  end if;
  if r in ('receptionist', 'nurse') and old.daycare_started_at is null and new.daycare_started_at is not null then
    new.daycare_started_at := now();      -- reception starts the clock now, never at another time
    new.daycare_started_by := auth.uid();
    return new;
  end if;
  raise exception 'Only reception, the daycare nurse or the doctor can start daycare, and only the doctor can change the start time';
end
$$;

drop trigger if exists visits_guard_daycare_start on public.visits;
create trigger visits_guard_daycare_start
  before update on public.visits
  for each row execute function public.guard_daycare_start();

-- When daycare was completed, and who completed it
alter table public.visits add column if not exists daycare_completed_at timestamptz;
alter table public.visits add column if not exists daycare_completed_by uuid references auth.users (id);

create or replace function public.guard_daycare_complete()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  r text := public.my_role();
begin
  if (new.daycare_completed_at, new.daycare_completed_by) is not distinct from (old.daycare_completed_at, old.daycare_completed_by) then
    return new;
  end if;
  if auth.uid() is null then return new; end if;
  if new.daycare_completed_at is not null and (not new.daycare or new.daycare_started_at is null) then
    raise exception 'Daycare has to be started before it can be completed';
  end if;
  if r = 'doctor' then
    new.daycare_completed_by := case when new.daycare_completed_at is null then null else auth.uid() end;
    return new;
  end if;
  if r in ('receptionist', 'nurse') and old.daycare_completed_at is null and new.daycare_completed_at is not null then
    new.daycare_completed_at := now();    -- completed now, never at another time
    new.daycare_completed_by := auth.uid();
    return new;
  end if;
  raise exception 'Only reception, the daycare nurse or the doctor can complete daycare, and only the doctor can reopen it';
end
$$;

drop trigger if exists visits_guard_daycare_complete on public.visits;
create trigger visits_guard_daycare_complete
  before update on public.visits
  for each row execute function public.guard_daycare_complete();

-- In-clinic lines on the prescription (daycare infusions and injections)
alter table public.prescription_items add column if not exists in_clinic boolean not null default false;

create or replace function public.guard_item_in_clinic()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.my_role() = 'doctor' then return new; end if;
  if new.in_clinic is distinct from old.in_clinic then
    raise exception 'Only the doctor can change a prescription';
  end if;
  return new;
end
$$;

drop trigger if exists prescription_items_guard_in_clinic on public.prescription_items;
create trigger prescription_items_guard_in_clinic
  before update on public.prescription_items
  for each row execute function public.guard_item_in_clinic();

-- =====================================================================
--  Done. You should see "Success. No rows returned".
-- =====================================================================

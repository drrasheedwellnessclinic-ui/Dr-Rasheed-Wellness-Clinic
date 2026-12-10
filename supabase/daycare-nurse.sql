-- =====================================================================
--  Daycare nurse
--    • A new kind of staff login: "Daycare nurse".
--    • The nurse can start daycare (always at the current time), tick off
--      each drip, injection or procedure as done, and record vitals
--      during the stay. Nothing else: no money, stock, phone numbers,
--      diagnoses to change, or settings.
--  Run daycare.sql first. Then paste this whole file into
--  Supabase → SQL Editor → New query → Run. Safe to run more than once.
-- =====================================================================

-- 1. The new role
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('doctor', 'consultant', 'receptionist', 'pharmacist', 'nurse'));

-- 2. What the nurse records during daycare
alter table public.visits add column if not exists daycare_progress jsonb not null default '{}';   -- treatment -> {at, by}
alter table public.visits add column if not exists daycare_vitals   jsonb not null default '[]';   -- [{at, by, bp, pulse, spo2, temperature}]

-- Only the doctor and the nurse can record daycare progress and vitals
create or replace function public.guard_daycare_care()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.my_role() in ('doctor', 'nurse') then return new; end if;
  if (new.daycare_progress, new.daycare_vitals) is distinct from (old.daycare_progress, old.daycare_vitals) then
    raise exception 'Only the doctor or the daycare nurse can record daycare care';
  end if;
  return new;
end
$$;
drop trigger if exists visits_guard_daycare_care on public.visits;
create trigger visits_guard_daycare_care
  before update on public.visits
  for each row execute function public.guard_daycare_care();

-- 3. The nurse may update a visit, but only the daycare care and vitals
drop policy if exists "staff update visits" on public.visits;
create policy "staff update visits" on public.visits
  for update to authenticated
  using (public.my_role() in ('doctor', 'pharmacist', 'receptionist', 'nurse'))
  with check (public.my_role() in ('doctor', 'pharmacist', 'receptionist', 'nurse'));

create or replace function public.guard_visit_nurse()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if public.my_role() is distinct from 'nurse' then return new; end if;
  if (new.patient_id, new.visit_date, new.token, new.status, new.complaint, new.diagnosis,
      new.advice, new.follow_up, new.investigations)
     is distinct from
     (old.patient_id, old.visit_date, old.token, old.status, old.complaint, old.diagnosis,
      old.advice, old.follow_up, old.investigations) then
    raise exception 'The daycare nurse can only record daycare care and vitals';
  end if;
  return new;
end
$$;
drop trigger if exists visits_guard_nurse on public.visits;
create trigger visits_guard_nurse
  before update on public.visits
  for each row execute function public.guard_visit_nurse();

-- The older visit rule turned away any role it didn't know; let the nurse through
-- to the nurse rule above (everything else stays exactly as it was)
do $$
declare
  src text := pg_get_functiondef('public.guard_visit_update'::regproc);
begin
  if position('''nurse''' in src) = 0 then
    src := replace(src, 'raise exception ''Only the doctor can change a visit'';',
                        'if r = ''nurse'' then return new; end if;' || chr(10) || '  raise exception ''Only the doctor can change a visit'';');
    execute src;
  end if;
end
$$;

-- Starting daycare: the nurse, like reception, starts it now and only once
do $$
declare
  src text := pg_get_functiondef('public.guard_daycare_start'::regproc);
begin
  if position('''nurse''' in src) = 0 then
    src := replace(src, 'if r = ''receptionist'' and old.daycare_started_at is null',
                        'if r in (''receptionist'', ''nurse'') and old.daycare_started_at is null');
    execute src;
  end if;
end
$$;

-- 4. Money stays with the doctor, reception and pharmacy
drop policy if exists "staff read bills" on public.bills;
create policy "staff read bills" on public.bills
  for select to authenticated using (public.my_role() in ('doctor', 'receptionist', 'pharmacist'));
drop policy if exists "staff update bills" on public.bills;
create policy "staff update bills" on public.bills
  for update to authenticated
  using (public.my_role() in ('doctor', 'receptionist', 'pharmacist'))
  with check (public.my_role() in ('doctor', 'receptionist', 'pharmacist'));
drop policy if exists "staff add bills" on public.bills;
create policy "staff add bills" on public.bills
  for insert to authenticated with check (public.my_role() in ('doctor', 'receptionist', 'pharmacist'));

-- =====================================================================
--  Done. You should see "Success. No rows returned".
--  Then in the app: Settings → Staff → Add staff member → Daycare nurse.
-- =====================================================================

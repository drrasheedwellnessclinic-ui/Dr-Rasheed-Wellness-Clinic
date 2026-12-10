-- =====================================================================
--  Logins for other doctors
--    • A new role, "consultant": a doctor who sees patients but is not
--      the clinic owner. They get Consultation, Patients & records,
--      Follow-ups, Daycare, their own Tasks and their own Staff page.
--      Settings, Payments, salaries, Analysis, Stock, Feedback and
--      patients' phone numbers stay with the owner (role "doctor").
--    • Reception picks the doctor when checking a patient in. Each
--      doctor sees only their own queue; the owner sees everyone's.
--    • Each doctor keeps their own details (name as printed,
--      qualifications, PMDC number, signature) for their prescriptions.
--
--  Paste this whole file into Supabase → SQL Editor → New query → Run.
--  Run it AFTER the other setup files. Safe to run more than once.
--  If you run any of the older setup files again later, run this one again too.
-- =====================================================================

-- 1. The role
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('doctor', 'consultant', 'receptionist', 'pharmacist', 'nurse'));

create or replace function public.is_clinician()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('doctor', 'consultant'), false)
$$;
grant execute on function public.is_clinician() to authenticated;

-- 2. Which doctor a visit is for (empty = the owner)
alter table public.visits add column if not exists doctor_id uuid references public.profiles(id) on delete set null;
create index if not exists visits_doctor_idx on public.visits (doctor_id, visit_date);

-- 3. Each doctor's printed details
create table if not exists public.doctor_details (
  staff_id       uuid primary key references public.profiles(id) on delete cascade,
  print_name     text not null default '',      -- e.g. "Dr Ali Khan"
  qualifications text not null default '',      -- e.g. "MBBS, FCPS (Medicine)"
  specialty      text not null default '',
  reg_no         text not null default '',      -- PMDC registration number
  signature      text,                          -- data:image/png;base64,…
  updated_at     timestamptz not null default now()
);
alter table public.doctor_details enable row level security;
drop policy if exists "staff read doctor details" on public.doctor_details;
create policy "staff read doctor details" on public.doctor_details
  for select to authenticated using (public.my_role() is not null);
drop policy if exists "doctors keep their details" on public.doctor_details;
create policy "doctors keep their details" on public.doctor_details
  for all to authenticated
  using (public.my_role() = 'doctor' or (public.my_role() = 'consultant' and staff_id = auth.uid()))
  with check (public.my_role() = 'doctor' or (public.my_role() = 'consultant' and staff_id = auth.uid()));

create or replace function public.guard_doctor_details()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.print_name := left(trim(coalesce(new.print_name, '')), 80);
  new.qualifications := left(trim(coalesce(new.qualifications, '')), 160);
  new.specialty := left(trim(coalesce(new.specialty, '')), 80);
  new.reg_no := left(trim(coalesce(new.reg_no, '')), 40);
  if new.signature is not null and (new.signature !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' or length(new.signature) > 400000) then
    raise exception 'The signature must be a picture';
  end if;
  if not exists (select 1 from public.profiles where id = new.staff_id and role in ('doctor', 'consultant')) then
    raise exception 'Doctor details are only for doctors';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists doctor_details_guard on public.doctor_details;
create trigger doctor_details_guard before insert or update on public.doctor_details
  for each row execute function public.guard_doctor_details();

-- 4. Choosing the doctor for a visit
create or replace function public.guard_visit_doctor()
returns trigger language plpgsql security definer set search_path = public as $$
declare r text := public.my_role();
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'UPDATE' and new.doctor_id is not distinct from old.doctor_id then
    -- the doctor who sees an unassigned patient takes the visit
    if r = 'consultant' and new.doctor_id is null and (new.status is distinct from old.status or new.diagnosis is distinct from old.diagnosis) then
      new.doctor_id := auth.uid();
    end if;
    return new;
  end if;
  if new.doctor_id is null then
    if r not in ('doctor', 'receptionist', 'consultant') then raise exception 'Only reception or a doctor can choose the doctor'; end if;
    return new;
  end if;
  if r not in ('doctor', 'receptionist', 'consultant') then
    raise exception 'Only reception or a doctor can choose the doctor';
  end if;
  if not exists (select 1 from public.profiles where id = new.doctor_id and active and role in ('doctor', 'consultant')) then
    raise exception 'Choose a doctor who has access';
  end if;
  return new;
end $$;
drop trigger if exists visits_guard_doctor on public.visits;
create trigger visits_guard_doctor before insert or update on public.visits
  for each row execute function public.guard_visit_doctor();

-- Tell the chosen doctor a patient is waiting for them
create or replace function public.notify_visit_doctor()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.doctor_id is not null and new.status = 'waiting' and new.doctor_id is distinct from old.doctor_id
     and to_regclass('public.notification_settings') is not null then
    perform public.notify('patient_waiting', 'New patient for you',
      format('Token %s · %s', new.token, (select full_name from public.patients where id = new.patient_id)),
      'doctor', 'waiting:' || new.id || ':' || new.doctor_id, new.doctor_id);
  end if;
  return new;
end $$;
drop trigger if exists visits_notify_doctor on public.visits;
create trigger visits_notify_doctor after update of doctor_id on public.visits
  for each row execute function public.notify_visit_doctor();

-- 5. Let consultants do the clinical work the owner does.
--    The rules below already exist; this adds "consultant" next to "doctor" in them.
do $$
declare
  pol record; q text; c text; sql text;
  fn record; def text; n text;
begin
  for pol in
    select * from pg_policies where schemaname = 'public' and (tablename, policyname) in (
      ('lab_reports', 'doctor reads lab reports'), ('lab_reports', 'fix lab reports'), ('lab_reports', 'remove lab reports'),
      ('lab_reports', 'staff add lab reports'),
      ('patients', 'reception or doctor add patients'), ('patients', 'reception or doctor edit patients'),
      ('prescription_items', 'doctor adds medicines to prescription'), ('prescription_items', 'doctor or pharmacy update prescription'),
      ('prescription_items', 'doctor removes medicines from prescription'),
      ('visits', 'staff update visits'),
      ('medicines', 'doctor or pharmacy add to medicine list'))
  loop
    q := pol.qual; c := pol.with_check;
    if coalesce(q, '') || coalesce(c, '') like '%consultant%' then continue; end if;
    q := replace(replace(q, 'my_role() = ''doctor''::text', 'my_role() = ANY (ARRAY[''doctor''::text, ''consultant''::text])'), 'ARRAY[''doctor''::text,', 'ARRAY[''doctor''::text, ''consultant''::text,');
    c := replace(replace(c, 'my_role() = ''doctor''::text', 'my_role() = ANY (ARRAY[''doctor''::text, ''consultant''::text])'), 'ARRAY[''doctor''::text,', 'ARRAY[''doctor''::text, ''consultant''::text,');
    q := regexp_replace(q, '''doctor''::text\]', '''doctor''::text, ''consultant''::text]', 'g');
    c := regexp_replace(c, '''doctor''::text\]', '''doctor''::text, ''consultant''::text]', 'g');
    q := replace(q, '''consultant''::text, ''consultant''::text', '''consultant''::text');
    c := replace(c, '''consultant''::text, ''consultant''::text', '''consultant''::text');
    sql := format('alter policy %I on public.%I', pol.policyname, pol.tablename);
    if q is not null then sql := sql || ' using (' || q || ')'; end if;
    if c is not null then sql := sql || ' with check (' || c || ')'; end if;
    execute sql;
  end loop;

  for fn in
    select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.proname in ('guard_daycare', 'guard_daycare_care', 'guard_daycare_complete', 'guard_daycare_start',
      'guard_item_in_clinic', 'guard_item_update', 'guard_lab_report', 'guard_symptoms', 'guard_visit_flow', 'guard_visit_update',
      'lab_report_list', 'guard_consult_tools', 'guard_vitals')
  loop
    def := pg_get_functiondef(fn.oid);
    if def like '%consultant%' then continue; end if;
    n := def;
    n := regexp_replace(n, '(in \([^)]*)''doctor''', '\1''doctor'', ''consultant''', 'g');
    n := regexp_replace(n, 'my_role\(\) = ''doctor''', 'my_role() in (''doctor'', ''consultant'')', 'g');
    n := regexp_replace(n, '\mr = ''doctor''', 'r in (''doctor'', ''consultant'')', 'g');
    n := regexp_replace(n, '\mr <> ''doctor''', 'r not in (''doctor'', ''consultant'')', 'g');
    if n <> def then execute n; end if;
  end loop;
end $$;

-- the consultation-tools and vitals guards use their own names; patch whichever exist
do $$
declare fn record; def text; n text;
begin
  for fn in
    select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    join pg_trigger t on t.tgfoid = p.oid
    where s.nspname = 'public' and t.tgrelid in ('public.visits'::regclass, 'public.prescription_items'::regclass)
      and not t.tgisinternal and p.prosrc like '%r = ''doctor''%' and p.prosrc not like '%consultant%'
      and p.proname not in ('guard_bill', 'guard_profile')
  loop
    def := pg_get_functiondef(fn.oid);
    n := regexp_replace(def, '(in \([^)]*)''doctor''', '\1''doctor'', ''consultant''', 'g');
    n := regexp_replace(n, '\mr = ''doctor''', 'r in (''doctor'', ''consultant'')', 'g');
    if n <> def then execute n; end if;
  end loop;
end $$;

-- 6. Notifications: consultants can be chosen as receivers in Settings → Notifications
-- (nothing to change in the table: roles is a list of role names)

-- =====================================================================
--  Done. You should see "Success. No rows returned".
-- =====================================================================

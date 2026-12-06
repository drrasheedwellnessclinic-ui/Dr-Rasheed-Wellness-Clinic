-- =====================================================================
--  Patient phone numbers: doctor only
--  Moves phone numbers into their own table that only the doctor can
--  read. Reception can still type a number when registering a patient
--  (or replace one), and can still find a patient by phone number, but
--  never sees the number itself. Pharmacy never sees it.
--  Paste into Supabase → SQL Editor → New query → Run. Run it once.
-- =====================================================================

create table if not exists public.patient_contacts (
  patient_id  uuid primary key references public.patients (id) on delete cascade deferrable initially deferred,
  phone       text not null default '',
  updated_at  timestamptz not null default now()
);

-- Lock the table to the doctor before any numbers go in
alter table public.patient_contacts enable row level security;
drop policy if exists "doctor reads phone numbers" on public.patient_contacts;
create policy "doctor reads phone numbers" on public.patient_contacts
  for select to authenticated using (public.my_role() = 'doctor');
drop policy if exists "doctor edits phone numbers" on public.patient_contacts;
create policy "doctor edits phone numbers" on public.patient_contacts
  for all to authenticated using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');

-- Move existing numbers across, then clear them from the patients table
insert into public.patient_contacts (patient_id, phone)
select id, btrim(phone) from public.patients where phone is not null and btrim(phone) <> ''
on conflict (patient_id) do update set phone = excluded.phone;
update public.patients set phone = null where phone is not null;
set constraints all immediate;   -- finish the checks on the moved numbers now, so the rest of the script can run

-- Any number written to patients.phone is moved straight into patient_contacts
create or replace function public.move_patient_phone()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.phone is not null then
    if btrim(new.phone) <> '' then
      insert into public.patient_contacts (patient_id, phone, updated_at)
      values (new.id, btrim(new.phone), now())
      on conflict (patient_id) do update set phone = excluded.phone, updated_at = now();
    elsif public.my_role() = 'doctor' then
      delete from public.patient_contacts where patient_id = new.id;   -- doctor cleared the number
    end if;
    new.phone := null;
  end if;
  return new;
end
$$;

drop trigger if exists patients_move_phone on public.patients;
create trigger patients_move_phone
  before insert or update on public.patients
  for each row execute function public.move_patient_phone();

-- Find patients by name, phone number or MR number, without revealing phone numbers
create or replace function public.search_patient_ids(q text)
returns setof uuid
language sql stable security definer
set search_path = public
as $$
  with t as (
    select btrim(coalesce(q, '')) as raw,
           regexp_replace(coalesce(q, ''), '\D', '', 'g') as digits,
           regexp_replace(btrim(coalesce(q, '')), '([%_\\])', '\\\1', 'g') as safe
  )
  select p.id
    from public.patients p
    left join public.patient_contacts c on c.patient_id = p.id, t
   where public.my_role() is not null
     and t.raw <> ''
     and (
          p.full_name ilike '%' || t.safe || '%'
       or (t.raw !~ '[A-Za-z]' and length(t.digits) >= 4
           and regexp_replace(c.phone, '\D', '', 'g') like '%' || t.digits || '%')
       or (t.raw ~* '^([a-z]+-?)?\s*0*[0-9]+$' and t.digits <> '' and p.mr_number = t.digits::bigint)
     )
   order by p.mr_number desc
   limit 200
$$;
revoke all on function public.search_patient_ids(text) from public, anon;
grant execute on function public.search_patient_ids(text) to authenticated;

-- Follow-up reminders are sent by the doctor only
do $$
begin
  if to_regclass('public.follow_up_contacts') is not null then
    execute 'drop policy if exists "doctor or reception log reminders" on public.follow_up_contacts';
    execute 'drop policy if exists "doctor logs reminders" on public.follow_up_contacts';
    execute 'create policy "doctor logs reminders" on public.follow_up_contacts for insert to authenticated
             with check (public.my_role() = ''doctor'' and contacted_by = auth.uid())';
  end if;
end $$;

-- Done. You should see "Success. No rows returned".

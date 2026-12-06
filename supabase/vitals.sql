-- =====================================================================
--  Vitals taken at reception
--  Adds heart rate and oxygen saturation, and lets reception record
--  vitals (BP, temperature, weight, heart rate, SpO2) on a visit.
--  Reception still cannot change anything else on a visit.
--  Paste into Supabase → SQL Editor → New query → Run. Run it once
--  (after consultation-tools.sql).
-- =====================================================================

alter table public.visits add column if not exists pulse text not null default '';
alter table public.visits add column if not exists spo2  text not null default '';
alter table public.visits add column if not exists investigations text not null default '';

create or replace function public.guard_visit_update()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  r text := public.my_role();
begin
  new.updated_at := now();

  if auth.uid() is null or r = 'doctor' then
    return new;
  end if;

  -- Reception: vitals only
  if r = 'receptionist' then
    if (new.patient_id, new.visit_date, new.token, new.status, new.complaint, new.diagnosis,
        new.advice, new.follow_up, new.investigations)
       is distinct from
       (old.patient_id, old.visit_date, old.token, old.status, old.complaint, old.diagnosis,
        old.advice, old.follow_up, old.investigations) then
      raise exception 'Reception can only record vitals';
    end if;
    return new;
  end if;

  -- Pharmacy: may only mark a visit as dispensed
  if r = 'pharmacist' then
    if (new.patient_id, new.visit_date, new.token, new.complaint, new.bp, new.temperature,
        new.weight, new.pulse, new.spo2, new.diagnosis, new.advice, new.follow_up, new.investigations)
       is distinct from
       (old.patient_id, old.visit_date, old.token, old.complaint, old.bp, old.temperature,
        old.weight, old.pulse, old.spo2, old.diagnosis, old.advice, old.follow_up, old.investigations) then
      raise exception 'Pharmacy can only mark a visit as dispensed';
    end if;
    if not (old.status = 'pharmacy' and new.status = 'done') then
      raise exception 'Pharmacy can only mark a visit as dispensed';
    end if;
    return new;
  end if;

  raise exception 'Only the doctor can change a visit';
end
$$;

drop policy if exists "doctor or pharmacy update visits" on public.visits;
drop policy if exists "staff update visits" on public.visits;
create policy "staff update visits" on public.visits
  for update to authenticated
  using (public.my_role() in ('doctor', 'pharmacist', 'receptionist'))
  with check (public.my_role() in ('doctor', 'pharmacist', 'receptionist'));

-- Done. You should see "Success. No rows returned".

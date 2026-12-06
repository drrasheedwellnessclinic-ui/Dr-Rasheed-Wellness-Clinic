-- =====================================================================
--  Investigations on each visit, and the clinic's WhatsApp number
--  (used in patient QR codes). Also keeps investigations doctor-only.
--  Paste into Supabase → SQL Editor → New query → Run. Run it once.
-- =====================================================================

alter table public.visits          add column if not exists investigations text not null default '';
alter table public.clinic_settings add column if not exists whatsapp       text not null default '';

-- Same rule as before (pharmacy may only mark a visit dispensed), now also covering investigations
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

  if r = 'pharmacist' then
    if (new.patient_id, new.visit_date, new.token, new.complaint, new.bp, new.temperature,
        new.weight, new.diagnosis, new.advice, new.follow_up, new.investigations)
       is distinct from
       (old.patient_id, old.visit_date, old.token, old.complaint, old.bp, old.temperature,
        old.weight, old.diagnosis, old.advice, old.follow_up, old.investigations) then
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

-- Done. You should see "Success. No rows returned".

-- =====================================================================
--  Comorbidities and allergies (patient's medical background)
--    Kept on the patient, so they carry over to every visit.
--    Only a doctor can change them; reception and pharmacy can see them
--    (pharmacy needs the allergies when dispensing).
--
--  Run in Supabase: SQL Editor → New query → paste → Run. Safe to run again.
-- =====================================================================

alter table public.patients add column if not exists comorbidities  text[]  not null default '{}';
alter table public.patients add column if not exists allergies      text[]  not null default '{}';
alter table public.patients add column if not exists no_comorbid    boolean;          -- true = "no known comorbidities" checked
alter table public.patients add column if not exists nkda           boolean;          -- true = "no known allergies" checked
alter table public.patients add column if not exists background_by  uuid references public.profiles(id) on delete set null;
alter table public.patients add column if not exists background_at  timestamptz;

create or replace function public.guard_patient_background()
returns trigger language plpgsql security definer set search_path = public as $$
declare changed boolean;
begin
  changed := tg_op = 'INSERT' and (cardinality(new.comorbidities) > 0 or cardinality(new.allergies) > 0 or new.no_comorbid is not null or new.nkda is not null)
          or tg_op = 'UPDATE' and (new.comorbidities is distinct from old.comorbidities or new.allergies is distinct from old.allergies
                                   or new.no_comorbid is distinct from old.no_comorbid or new.nkda is distinct from old.nkda);
  if not changed then
    if tg_op = 'UPDATE' then new.background_by := old.background_by; new.background_at := old.background_at; end if;
    return new;
  end if;
  if auth.uid() is not null and coalesce(public.my_role() in ('doctor', 'consultant'), false) is false then
    raise exception 'Only a doctor can change comorbidities and allergies';
  end if;
  -- tidy: trim, drop blanks and repeats, keep it short
  new.comorbidities := coalesce(array(select distinct on (lower(x)) left(x, 80) from unnest(new.comorbidities) as u(x0), lateral (select btrim(x0) as x) t where x <> ''), '{}');
  new.allergies     := coalesce(array(select distinct on (lower(x)) left(x, 80) from unnest(new.allergies)     as u(x0), lateral (select btrim(x0) as x) t where x <> ''), '{}');
  if cardinality(new.comorbidities) > 30 or cardinality(new.allergies) > 30 then raise exception 'Too many entries'; end if;
  if cardinality(new.comorbidities) > 0 then new.no_comorbid := false; end if;
  if cardinality(new.allergies) > 0 then new.nkda := false; end if;
  new.background_by := auth.uid(); new.background_at := now();
  return new;
end $$;
drop trigger if exists patients_guard_background on public.patients;
create trigger patients_guard_background before insert or update on public.patients
  for each row execute function public.guard_patient_background();

-- Done. You should see "Success. No rows returned".

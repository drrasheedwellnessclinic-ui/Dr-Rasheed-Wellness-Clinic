-- =====================================================================
--  Symptoms with how long each has been present
--    • symptoms – list of {name, n, unit}, e.g. Fever for 2 days.
--      The app shows them with the most recent symptom first.
--    • The "Complaints and findings" text stays for findings and notes.
--  Only the doctor can change symptoms.
--  Paste this whole file into Supabase → SQL Editor → New query → Run.
--  Safe to run more than once.
-- =====================================================================

alter table public.visits add column if not exists symptoms jsonb not null default '[]';

create or replace function public.guard_symptoms()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.my_role() = 'doctor' then return new; end if;
  if new.symptoms is distinct from old.symptoms then
    raise exception 'Only the doctor can change symptoms';
  end if;
  return new;
end
$$;

drop trigger if exists visits_guard_symptoms on public.visits;
create trigger visits_guard_symptoms
  before update on public.visits
  for each row execute function public.guard_symptoms();

-- =====================================================================
--  Done. You should see "Success. No rows returned".
-- =====================================================================

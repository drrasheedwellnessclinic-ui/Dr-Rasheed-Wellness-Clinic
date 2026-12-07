-- =====================================================================
--  Daycare (treatment in the clinic before going home)
--    • daycare        – switched on by the doctor for this visit
--    • daycare_stay   – how long the patient stays, e.g. "2 hours"
--    • daycare_items  – infusions, injections and procedures given in
--                       the clinic, e.g. a drip, a dressing, debridement
--  Only the doctor can set or change these.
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

-- =====================================================================
--  Done. You should see "Success. No rows returned".
-- =====================================================================

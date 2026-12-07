-- =====================================================================
--  Pharmacy stock register
--    • Each medicine has a unit, a price, the stock in hand and the
--      minimum stock to keep.
--    • Stock only changes through a recorded movement: opening stock,
--      stock received, a corrected count, or medicines dispensed.
--    • Dispensing takes stock off automatically when pharmacy marks a
--      prescription as dispensed.
--  Run billing.sql first. Then paste this whole file into
--  Supabase → SQL Editor → New query → Run. Safe to run more than once.
-- =====================================================================

alter table public.medicines add column if not exists price     numeric(10,2) check (price >= 0);
alter table public.medicines add column if not exists unit      text not null default 'tablet';
alter table public.medicines add column if not exists stock     numeric(12,2) not null default 0;
alter table public.medicines add column if not exists min_stock numeric(12,2) not null default 0 check (min_stock >= 0);

-- ---------------------------------------------------------------------
-- Stock movements: the history behind every stock number
-- ---------------------------------------------------------------------
create table if not exists public.stock_moves (
  id          uuid primary key default gen_random_uuid(),
  medicine_id uuid not null references public.medicines (id) on delete cascade,
  change      numeric(12,2) not null check (change <> 0),
  reason      text not null check (reason in ('opening', 'received', 'adjusted', 'dispensed')),
  visit_id    uuid references public.visits (id) on delete set null,
  note        text,
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid() references public.profiles (id)
);
create index if not exists stock_moves_medicine_idx on public.stock_moves (medicine_id, created_at desc);
create index if not exists stock_moves_visit_idx on public.stock_moves (visit_id);

-- Every movement changes the stock number
create or replace function public.apply_stock_move()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  perform set_config('clinic.stock_move', 'on', true);
  update public.medicines set stock = stock + new.change where id = new.medicine_id;
  perform set_config('clinic.stock_move', 'off', true);
  return new;
end
$$;
drop trigger if exists stock_moves_apply on public.stock_moves;
create trigger stock_moves_apply
  after insert on public.stock_moves
  for each row execute function public.apply_stock_move();

-- A sensible unit from the medicine's name (Brufen syrup → bottle)
create or replace function public.guess_unit(n text)
returns text language sql immutable as $$
  select case
    when n ~* '\m(syp|syrup|susp|suspension|elixir|solution|drops?|ml)\M' then 'bottle'
    when n ~* '\m(cap|caps|capsule)s?\M' then 'capsule'
    when n ~* '\m(inj|injection|amp|ampoule|vial)s?\M' then 'injection'
    when n ~* '\m(cream|gel|oint|ointment|lotion)\M' then 'tube'
    when n ~* '\m(inhaler|puffs?)\M' then 'inhaler'
    when n ~* '\m(sachets?|powder)\M' then 'sachet'
    else 'tablet' end
$$;

-- Nobody can type over the stock number directly
create or replace function public.guard_medicine_stock()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(current_setting('clinic.stock_move', true), 'off') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    new.stock := 0;
    if new.unit is null or new.unit = 'tablet' then new.unit := public.guess_unit(new.name); end if;
  elsif new.stock is distinct from old.stock then
    raise exception 'Stock changes only through Receive stock or Correct count';
  end if;
  return new;
end
$$;
drop trigger if exists medicines_guard_stock on public.medicines;
create trigger medicines_guard_stock
  before insert or update on public.medicines
  for each row execute function public.guard_medicine_stock();

-- Medicines already in the list get a sensible unit too (only where it still says tablet)
update public.medicines set unit = public.guess_unit(name)
 where unit = 'tablet' and public.guess_unit(name) <> 'tablet';

-- When pharmacy marks a prescription dispensed, take the medicines off stock.
-- If a dispensed prescription is changed and dispensed again, only the difference is taken.
create or replace function public.dispense_from_stock()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  it   record;
  mid  uuid;
  done numeric;
begin
  if not (new.status = 'done' and old.status is distinct from 'done') then return new; end if;
  for it in
    select x->>'name' as name, sum(coalesce((x->>'qty')::numeric, 0)) as qty
      from public.bills b, jsonb_array_elements(b.items) x
     where b.visit_id = new.id and b.kind = 'medicines'
     group by 1
  loop
    insert into public.medicines (name) values (it.name) on conflict (name) do nothing;
    select id into mid from public.medicines where name = it.name;
    select coalesce(-sum(change), 0) into done from public.stock_moves
     where visit_id = new.id and medicine_id = mid and reason = 'dispensed';
    if it.qty - done <> 0 then
      insert into public.stock_moves (medicine_id, change, reason, visit_id)
      values (mid, -(it.qty - done), 'dispensed', new.id);
    end if;
  end loop;
  return new;
end
$$;
drop trigger if exists visits_dispense_stock on public.visits;
create trigger visits_dispense_stock
  after update on public.visits
  for each row execute function public.dispense_from_stock();

-- ---------------------------------------------------------------------
-- Who can see and do what: doctor and pharmacy keep the register.
-- Dispensing is recorded only by the app itself, never typed in.
-- Movements can't be edited or deleted, so the history stays honest.
-- ---------------------------------------------------------------------
alter table public.stock_moves enable row level security;

drop policy if exists "doctor or pharmacy read stock moves" on public.stock_moves;
create policy "doctor or pharmacy read stock moves" on public.stock_moves
  for select to authenticated using (public.my_role() in ('doctor', 'pharmacist'));
drop policy if exists "doctor or pharmacy record stock" on public.stock_moves;
create policy "doctor or pharmacy record stock" on public.stock_moves
  for insert to authenticated
  with check (public.my_role() in ('doctor', 'pharmacist') and reason <> 'dispensed');

drop policy if exists "doctor or pharmacy update medicine prices" on public.medicines;
drop policy if exists "doctor or pharmacy update medicines" on public.medicines;
create policy "doctor or pharmacy update medicines" on public.medicines
  for update to authenticated
  using (public.my_role() in ('doctor', 'pharmacist'))
  with check (public.my_role() in ('doctor', 'pharmacist'));

-- Live updates, so the register and dashboard stay current
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'stock_moves') then
    alter publication supabase_realtime add table public.stock_moves;
  end if;
end
$$;

-- =====================================================================
--  Done. You should see "Success. No rows returned".
-- =====================================================================

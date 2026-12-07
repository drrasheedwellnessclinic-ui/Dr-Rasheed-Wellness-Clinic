-- =====================================================================
--  Medicine price changes
--    • Only the doctor and pharmacy can change a medicine's price
--      (reception can't, and can't open the stock register).
--    • Every price change is recorded: old price, new price, when, by whom.
--    • Only the doctor can see this record, for the price-change analysis.
--    • Changes made before today are rebuilt from what patients were
--      actually charged (one-off discounts are ignored).
--  Run billing.sql and stock-register.sql first. Then paste this whole
--  file into Supabase → SQL Editor → New query → Run. Safe to run again.
-- =====================================================================

create table if not exists public.medicine_price_changes (
  id          uuid primary key default gen_random_uuid(),
  medicine_id uuid not null references public.medicines (id) on delete cascade,
  old_price   numeric(10,2) not null,
  new_price   numeric(10,2) not null,
  changed_at  timestamptz not null default now(),
  changed_by  uuid default auth.uid() references public.profiles (id),
  source      text not null default 'app' check (source in ('app', 'sales'))
);
create index if not exists medicine_price_changes_idx on public.medicine_price_changes (medicine_id, changed_at);

-- Record every change of price, however it was made (register, receiving stock or dispensing)
create or replace function public.record_price_change()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if old.price is not null and new.price is not null and new.price <> old.price then
    insert into public.medicine_price_changes (medicine_id, old_price, new_price) values (new.id, old.price, new.price);
  end if;
  return new;
end
$$;
drop trigger if exists medicines_price_log on public.medicines;
create trigger medicines_price_log
  after update of price on public.medicines
  for each row execute function public.record_price_change();

-- Only the doctor and pharmacy change medicines (and so prices)
drop policy if exists "doctor or pharmacy update medicine prices" on public.medicines;
drop policy if exists "doctor or pharmacy update medicines" on public.medicines;
create policy "doctor or pharmacy update medicines" on public.medicines
  for update to authenticated
  using (public.my_role() in ('doctor', 'pharmacist'))
  with check (public.my_role() in ('doctor', 'pharmacist'));

-- Only the doctor reads the price record; nobody can type into it or change it
alter table public.medicine_price_changes enable row level security;
drop policy if exists "doctor reads price changes" on public.medicine_price_changes;
create policy "doctor reads price changes" on public.medicine_price_changes
  for select to authenticated using (public.my_role() = 'doctor');

-- Rebuild earlier changes from sales: a new price that was charged again
-- at the next sale (or is the latest sale) counts as a change
insert into public.medicine_price_changes (medicine_id, old_price, new_price, changed_at, changed_by, source)
select s.medicine_id, s.prev_price, s.price, s.paid_at, null, 'sales'
  from (
    select m.id as medicine_id, (x->>'price')::numeric as price, b.paid_at,
           lag((x->>'price')::numeric)  over w as prev_price,
           lead((x->>'price')::numeric) over w as next_price
      from public.bills b
      cross join jsonb_array_elements(b.items) x
      join public.medicines m on m.name = x->>'name'
     where b.kind = 'medicines' and b.status = 'paid' and b.paid_at is not null
    window w as (partition by m.id order by b.paid_at, b.receipt_no)
  ) s
 where s.prev_price is not null and s.price <> s.prev_price
   and (s.next_price is null or s.next_price = s.price)
   and not exists (select 1 from public.medicine_price_changes c
                    where c.medicine_id = s.medicine_id and c.changed_at = s.paid_at);

-- =====================================================================
--  Done. You should see "Success. No rows returned".
-- =====================================================================

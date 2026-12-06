-- =====================================================================
--  Billing: consultation fee at reception, medicine bill from pharmacy,
--  money collected and receipts printed at reception.
--  Paste this whole file into Supabase → SQL Editor → New query → Run.
--  Safe to run more than once.
-- =====================================================================

-- Consultation fee (set by the doctor in Clinic details)
alter table public.clinic_settings
  add column if not exists consultation_fee numeric(10,2) not null default 0 check (consultation_fee >= 0);

-- Price of one unit (tablet, capsule, bottle…) of each medicine, kept by pharmacy
alter table public.medicines
  add column if not exists price numeric(10,2) check (price >= 0);

drop policy if exists "doctor or pharmacy update medicine prices" on public.medicines;
create policy "doctor or pharmacy update medicine prices" on public.medicines
  for update to authenticated
  using (public.my_role() in ('doctor', 'pharmacist'))
  with check (public.my_role() in ('doctor', 'pharmacist'));


-- ---------------------------------------------------------------------
-- Bills: one consultation bill and one medicine bill per visit
-- ---------------------------------------------------------------------
create table if not exists public.bills (
  id          uuid primary key default gen_random_uuid(),
  receipt_no  bigint generated always as identity unique,
  visit_id    uuid not null references public.visits (id) on delete cascade,
  patient_id  uuid not null references public.patients (id) on delete cascade,
  kind        text not null check (kind in ('consultation', 'medicines')),
  items       jsonb not null default '[]',      -- medicines: [{name, qty, price}]
  amount      numeric(10,2) not null default 0 check (amount >= 0),
  status      text not null default 'due' check (status in ('due', 'paid')),
  method      text check (method in ('cash', 'card', 'online')),
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid() references auth.users (id),
  paid_at     timestamptz,
  paid_by     uuid references auth.users (id),
  unique (visit_id, kind)
);
create index if not exists bills_status_idx on public.bills (status);
create index if not exists bills_paid_at_idx on public.bills (paid_at);

-- Who may do what with a bill:
--   Reception: adds the consultation fee, can change it before it is paid,
--              and marks any bill as paid.
--   Pharmacy:  adds and corrects the medicine bill until it is paid.
--   Doctor:    everything, including undoing a payment.
-- The medicine total is always worked out here from the items, and the
-- time and person of each payment are recorded here, so they can't be faked.
create or replace function public.guard_bill()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  r text := public.my_role();
begin
  if new.kind = 'medicines' then
    select coalesce(sum(round((coalesce((x->>'qty')::numeric, 0) * coalesce((x->>'price')::numeric, 0)), 2)), 0)
      into new.amount
      from jsonb_array_elements(coalesce(new.items, '[]'::jsonb)) x;
  end if;

  if new.status = 'paid' and (tg_op = 'INSERT' or old.status <> 'paid') then
    new.paid_at := now(); new.paid_by := auth.uid();
    new.method := coalesce(new.method, 'cash');
  elsif new.status = 'due' then
    new.paid_at := null; new.paid_by := null; new.method := null;
  end if;

  if auth.uid() is null or r = 'doctor' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if r = 'receptionist' and new.kind = 'consultation' then return new; end if;
    if r = 'pharmacist' and new.kind = 'medicines' and new.status = 'due' then return new; end if;
    raise exception 'You can’t add this kind of bill';
  end if;

  -- updates
  if (new.visit_id, new.patient_id, new.kind) is distinct from (old.visit_id, old.patient_id, old.kind) then
    raise exception 'A bill can’t be moved to another visit';
  end if;
  if old.status = 'paid' then
    raise exception 'This bill is already paid. Only the doctor can change it.';
  end if;
  if r = 'receptionist' then
    if new.items is distinct from old.items or (old.kind = 'medicines' and new.amount is distinct from old.amount) then
      raise exception 'Only pharmacy can change the medicine bill';
    end if;
    return new;
  end if;
  if r = 'pharmacist' and old.kind = 'medicines' and new.status = 'due' then
    return new;
  end if;
  raise exception 'You can’t change this bill';
end
$$;

drop trigger if exists bills_guard on public.bills;
create trigger bills_guard
  before insert or update on public.bills
  for each row execute function public.guard_bill();

drop trigger if exists bills_audit on public.bills;
create trigger bills_audit after insert or update or delete on public.bills
  for each row execute function public.write_audit();

alter table public.bills enable row level security;

drop policy if exists "staff read bills" on public.bills;
create policy "staff read bills" on public.bills
  for select to authenticated using (public.my_role() is not null);
drop policy if exists "staff add bills" on public.bills;
create policy "staff add bills" on public.bills
  for insert to authenticated with check (public.my_role() is not null);
drop policy if exists "staff update bills" on public.bills;
create policy "staff update bills" on public.bills
  for update to authenticated
  using (public.my_role() is not null) with check (public.my_role() is not null);
drop policy if exists "doctor deletes bills" on public.bills;
create policy "doctor deletes bills" on public.bills
  for delete to authenticated using (public.my_role() = 'doctor');

-- Live updates, so reception sees a medicine bill the moment pharmacy sends it
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'bills') then
    alter publication supabase_realtime add table public.bills;
  end if;
end
$$;

-- =====================================================================
--  Done. You should see "Success. No rows returned".
--  Then set the consultation fee in the app: Clinic details.
-- =====================================================================

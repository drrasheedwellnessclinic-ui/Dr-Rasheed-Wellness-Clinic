-- =====================================================================
--  Billing and the step-by-step patient flow:
--    1. Reception takes the consultation fee, then the patient joins the
--       queue and gets a slip with their token number.
--    2. The doctor sees them and sends the prescription to pharmacy.
--    3. Pharmacy collects the medicine payment and gives the medicines.
--    4. Only then can reception print the prescription and discharge them.
--  Paste this whole file into Supabase → SQL Editor → New query → Run.
--  Safe to run more than once (also if you ran an earlier version).
-- =====================================================================

-- Consultation fee (only the doctor can change it, in Clinic details)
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
--   Reception: records the consultation fee, always at the doctor's set fee.
--   Pharmacy:  prices the medicines and records the medicine payment.
--   Doctor:    everything, including changing or undoing a payment.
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
    if r = 'receptionist' and new.kind = 'consultation' then
      select consultation_fee into new.amount from public.clinic_settings where id = 1;
      return new;
    end if;
    if r = 'pharmacist' and new.kind = 'medicines' then return new; end if;
    raise exception 'You can’t add this kind of bill';
  end if;

  -- updates
  if (new.visit_id, new.patient_id, new.kind) is distinct from (old.visit_id, old.patient_id, old.kind) then
    raise exception 'A bill can’t be moved to another visit';
  end if;
  if old.status = 'paid' then
    raise exception 'This bill is already paid. Only the doctor can change it.';
  end if;
  if r = 'pharmacist' and old.kind = 'medicines' then
    return new;
  end if;
  if r = 'receptionist' and old.kind = 'medicines' then
    raise exception 'Pharmacy handles the medicine payment';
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

-- ---------------------------------------------------------------------
-- Check-in: the fee is taken first, then the patient joins the queue.
-- Both happen together, so nobody is in the queue without paying.
-- ---------------------------------------------------------------------
create or replace function public.check_in_patient(p_patient uuid, p_method text default 'cash', p_amount numeric default null)
returns table (visit_id uuid, token int, receipt_no bigint, amount numeric, method text)
language plpgsql security definer
set search_path = public
as $$
declare
  r   text := public.my_role();
  fee numeric;
  v   public.visits;
  b   public.bills;
begin
  if r is null or r not in ('receptionist', 'doctor') then
    raise exception 'Only reception or the doctor can add a patient to the queue';
  end if;
  if coalesce(p_method, '') not in ('cash', 'card', 'online') then
    raise exception 'Choose how the fee was paid';
  end if;
  if exists (select 1 from public.visits x where x.patient_id = p_patient and x.visit_date = public.clinic_today()
             and x.status <> 'done') then
    raise exception 'This patient is already in today’s queue';
  end if;
  select consultation_fee into fee from public.clinic_settings where id = 1;
  -- Only the doctor can charge a different amount
  if r = 'doctor' and p_amount is not null then
    if p_amount < 0 then raise exception 'The fee can’t be negative'; end if;
    fee := p_amount;
  end if;

  insert into public.visits (patient_id) values (p_patient) returning * into v;
  if coalesce(fee, 0) > 0 then
    insert into public.bills (visit_id, patient_id, kind, amount, status, method)
    values (v.id, p_patient, 'consultation', fee, 'paid', p_method) returning * into b;
  end if;
  return query select v.id, v.token, b.receipt_no, coalesce(b.amount, 0), b.method;
end
$$;
revoke all on function public.check_in_patient(uuid, text, numeric) from public, anon;
grant execute on function public.check_in_patient(uuid, text, numeric) to authenticated;

-- Reception adds patients to the queue only through check-in above
drop policy if exists "reception or doctor add visits" on public.visits;
drop policy if exists "doctor adds visits" on public.visits;
create policy "doctor adds visits" on public.visits
  for insert to authenticated with check (public.my_role() = 'doctor');


-- ---------------------------------------------------------------------
-- Discharge, and the order of the steps
-- ---------------------------------------------------------------------
alter table public.visits add column if not exists discharged_at timestamptz;
alter table public.visits add column if not exists discharged_by uuid references auth.users (id);

create or replace function public.guard_visit_flow()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  r text := public.my_role();
begin
  if auth.uid() is null then return new; end if;

  -- Pharmacy can only finish once the medicines given are paid for
  if old.status = 'pharmacy' and new.status = 'done' then
    if exists (select 1 from public.bills b where b.visit_id = new.id and b.kind = 'medicines' and b.status = 'due' and b.amount > 0)
       or (exists (select 1 from public.prescription_items i where i.visit_id = new.id and i.dispense_status = 'given')
           and not exists (select 1 from public.bills b where b.visit_id = new.id and b.kind = 'medicines')) then
      raise exception 'Collect the medicine payment first';
    end if;
  end if;

  -- Discharge: reception or doctor, only after pharmacy has finished
  if new.discharged_at is distinct from old.discharged_at then
    if r not in ('receptionist', 'doctor') then
      raise exception 'Only reception can discharge a patient';
    end if;
    if new.discharged_at is not null then
      if old.status <> 'done' or new.status <> 'done' then
        raise exception 'The patient can be discharged only after pharmacy confirms';
      end if;
      new.discharged_at := coalesce(old.discharged_at, now());
      new.discharged_by := coalesce(old.discharged_by, auth.uid());
    elsif r <> 'doctor' then
      raise exception 'Only the doctor can undo a discharge';
    else
      new.discharged_by := null;
    end if;
  elsif new.discharged_by is distinct from old.discharged_by then
    new.discharged_by := old.discharged_by;
  end if;
  return new;
end
$$;

drop trigger if exists visits_flow_guard on public.visits;
create trigger visits_flow_guard
  before update on public.visits
  for each row execute function public.guard_visit_flow();


-- Live updates, so every screen moves on a medicine bill the moment pharmacy sends it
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

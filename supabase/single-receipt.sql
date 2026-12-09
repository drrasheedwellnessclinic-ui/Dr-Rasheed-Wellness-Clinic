-- One check-in, one payment, one receipt
-- Safe to run more than once. Run it in Supabase → SQL Editor, AFTER payments.sql and services.sql.
--
-- • At check-in reception ticks what the patient needs: the consultation fee (ticked to start with)
--   and any services. One payment is taken for the total, then the patient joins the queue.
-- • Everything is listed on one receipt with one number (the slip shows it).
-- • Leaving out the consultation fee needs the doctor's approval: reception asks with a reason,
--   the doctor approves or declines from the bell.
-- • Medicines stay on the pharmacy's own receipt.

create table if not exists public.receipts (
  id          uuid primary key default gen_random_uuid(),
  receipt_no  bigint generated always as identity unique,
  visit_id    uuid references public.visits (id) on delete set null,
  patient_id  uuid references public.patients (id) on delete set null,
  items       jsonb not null default '[]',      -- [{what, amount, service_id}]
  total       numeric(10,2) not null default 0,
  method      text,
  txn_ref     text,
  fee_waived  boolean not null default false,
  created_by  uuid default auth.uid() references auth.users (id),
  created_at  timestamptz not null default now()
);
create index if not exists receipts_visit_idx on public.receipts (visit_id);
alter table public.receipts enable row level security;
drop policy if exists "staff read receipts" on public.receipts;
create policy "staff read receipts" on public.receipts for select using (public.my_role() in ('doctor', 'receptionist', 'pharmacist'));

alter table public.bills add column if not exists receipt_id uuid references public.receipts (id) on delete set null;
alter table public.other_income add column if not exists receipt_id uuid references public.receipts (id) on delete set null;

-- Asking the doctor to leave out the consultation fee
create table if not exists public.fee_waivers (
  id           uuid primary key default gen_random_uuid(),
  patient_id   uuid not null references public.patients (id) on delete cascade,
  reason       text not null check (length(trim(reason)) between 3 and 200),
  status       text not null default 'requested' check (status in ('requested', 'approved', 'declined', 'used')),
  requested_by uuid default auth.uid() references auth.users (id),
  requested_at timestamptz not null default now(),
  decided_by   uuid references auth.users (id),
  decided_at   timestamptz
);
alter table public.fee_waivers enable row level security;
drop policy if exists "read fee waivers" on public.fee_waivers;
create policy "read fee waivers" on public.fee_waivers for select
  using (public.my_role() = 'doctor' or (requested_by = auth.uid() and public.my_role() is not null));

create or replace function public.request_fee_waiver(p_patient uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare w public.fee_waivers; nm text;
begin
  if public.my_role() not in ('doctor', 'receptionist') then raise exception 'Not allowed'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why the consultation fee should be left out'; end if;
  insert into public.fee_waivers (patient_id, reason, status, decided_by, decided_at)
  values (p_patient, trim(p_reason), case when public.my_role() = 'doctor' then 'approved' else 'requested' end,
          case when public.my_role() = 'doctor' then auth.uid() end, case when public.my_role() = 'doctor' then now() end)
  returning * into w;
  if w.status = 'requested' and to_regproc('public.notify') is not null then
    select full_name into nm from public.patients where id = p_patient;
    perform public.notify('fee_waiver', 'Leave out the consultation fee?', format('%s · %s · asked by %s', nm, w.reason,
      (select full_name from public.profiles where id = auth.uid())), 'waiver:' || w.id, 'waiver:' || w.id);
  end if;
  return w.id;
end $$;
create or replace function public.decide_fee_waiver(p_id uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() is distinct from 'doctor' then raise exception 'Only the doctor decides this'; end if;
  update public.fee_waivers set status = case when p_approve then 'approved' else 'declined' end, decided_by = auth.uid(), decided_at = now()
  where id = p_id and status = 'requested';
  if not found then raise exception 'This request was already answered'; end if;
end $$;
revoke all on function public.request_fee_waiver(uuid, text) from public, anon;
grant execute on function public.request_fee_waiver(uuid, text) to authenticated;
revoke all on function public.decide_fee_waiver(uuid, boolean) from public, anon;
grant execute on function public.decide_fee_waiver(uuid, boolean) to authenticated;

-- Check-in with services: one payment, one receipt, then the queue
-- p_services: [{"service_id": "...", "amount": 1500}]  (amount is used only where the doctor lets the price vary)
create or replace function public.check_in_with_services(p_patient uuid, p_method text default 'cash', p_services jsonb default '[]',
                                                         p_fee boolean default true, p_amount numeric default null,
                                                         p_waiver uuid default null, p_ref text default null)
returns table (visit_id uuid, token int, receipt_no bigint, total numeric, method text, items jsonb)
language plpgsql security definer set search_path = public as $$
declare
  r text := public.my_role(); fee numeric; v public.visits; rc public.receipts; b public.bills; o public.other_income;
  x jsonb; s public.services; its jsonb := '[]'; tot numeric := 0; amt numeric;
begin
  if r is null or r not in ('receptionist', 'doctor') then raise exception 'Only reception or the doctor can add a patient to the queue'; end if;
  if coalesce(p_method, '') not in ('cash', 'card', 'jazzcash', 'easypaisa', 'bank') then raise exception 'Choose how the patient paid'; end if;
  if exists (select 1 from public.visits x2 where x2.patient_id = p_patient and x2.visit_date = public.clinic_today() and x2.status <> 'done') then
    raise exception 'This patient is already in today’s queue';
  end if;
  -- leaving out the fee: the doctor may; reception needs the doctor's approval for this patient today
  if not p_fee and r <> 'doctor' then
    update public.fee_waivers set status = 'used'
     where id = p_waiver and patient_id = p_patient and status = 'approved' and requested_at > now() - interval '12 hours';
    if not found then raise exception 'The doctor hasn’t approved leaving out the consultation fee'; end if;
  end if;

  insert into public.receipts (patient_id, method, txn_ref, fee_waived) values (p_patient, p_method, nullif(trim(p_ref), ''), not p_fee) returning * into rc;
  insert into public.visits (patient_id) values (p_patient) returning * into v;

  if p_fee then
    select consultation_fee into fee from public.clinic_settings where id = 1;
    if r = 'doctor' and p_amount is not null then
      if p_amount < 0 then raise exception 'The fee can’t be negative'; end if;
      fee := p_amount;
    end if;
    if coalesce(fee, 0) > 0 then
      insert into public.bills (visit_id, patient_id, kind, amount, status, method, receipt_id, txn_ref)
      values (v.id, p_patient, 'consultation', fee, 'paid', p_method, rc.id, nullif(trim(p_ref), '')) returning * into b;
      its := its || jsonb_build_array(jsonb_build_object('what', 'Consultation fee', 'amount', b.amount));
      tot := tot + b.amount;
    end if;
  end if;

  for x in select * from jsonb_array_elements(coalesce(p_services, '[]')) loop
    select * into s from public.services where id = (x->>'service_id')::uuid;
    if not found or not s.active then raise exception 'A chosen service is no longer offered'; end if;
    amt := case when r = 'doctor' or s.price_flexible then coalesce((x->>'amount')::numeric, s.price) else s.price end;
    insert into public.other_income (kind, service_id, description, amount, method, patient_id, txn_ref, receipt_id)
    values ('service', s.id, s.name, amt, p_method, p_patient, nullif(trim(p_ref), ''), rc.id) returning * into o;
    its := its || jsonb_build_array(jsonb_build_object('what', s.name, 'amount', o.amount, 'service_id', s.id, 'until', o.valid_until));
    tot := tot + o.amount;
  end loop;

  update public.receipts set visit_id = v.id, items = its, total = tot where id = rc.id returning * into rc;
  return query select v.id, v.token, rc.receipt_no, rc.total, rc.method, rc.items;
end $$;
revoke all on function public.check_in_with_services(uuid, text, jsonb, boolean, numeric, uuid, text) from public, anon;
grant execute on function public.check_in_with_services(uuid, text, jsonb, boolean, numeric, uuid, text) to authenticated;

-- Notifications: the fee-waiver question goes to the doctor
do $$ begin
  if to_regclass('public.notification_settings') is not null then
    insert into public.notification_settings (kind, enabled, roles) values ('fee_waiver', true, '{doctor}') on conflict (kind) do nothing;
  end if;
end $$;

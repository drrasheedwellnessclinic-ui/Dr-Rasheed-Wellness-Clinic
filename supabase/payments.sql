-- Payments: the clinic's money in one place
-- Safe to run more than once. Run it in Supabase → SQL Editor (after billing.sql).
--
-- • More ways to pay: cash, JazzCash, Easypaisa, bank transfer, card. For anything that isn't cash the
--   transaction ID and a screenshot can be added, and the doctor ticks it as checked.
-- • Refunds: reception or pharmacy ask with a reason; the doctor approves. The receipt is kept and
--   marked refunded (it no longer counts as income), never deleted.
-- • Other charges: dressing, injection, nebulisation, ECG, certificates, lab sample collection …
-- • Expenses: rent, bills, medicine purchases, medical supplies …, paid from a cash drawer or by the doctor.
-- • Closing the day: reception and pharmacy each count their own cash drawer; the app works out what
--   should be there and records any shortage or extra.
-- • Only the doctor sees the monthly statement, every drawer and every receipt.

/* ---------- payment methods and online details on bills ---------- */
alter table public.bills drop constraint if exists bills_method_check;
alter table public.bills add constraint bills_method_check check (method in ('cash', 'card', 'online', 'jazzcash', 'easypaisa', 'bank'));
alter table public.bills drop constraint if exists bills_status_check;
alter table public.bills add constraint bills_status_check check (status in ('due', 'paid', 'refunded'));
alter table public.bills add column if not exists txn_ref text check (txn_ref is null or length(txn_ref) <= 60);
alter table public.bills add column if not exists proof_path text;
alter table public.bills add column if not exists verified_at timestamptz;
alter table public.bills add column if not exists verified_by uuid references auth.users (id);
alter table public.bills add column if not exists refunded_at timestamptz;
alter table public.bills add column if not exists refunded_by uuid references auth.users (id);
alter table public.bills add column if not exists refund_reason text;

-- Reception keeps the doctor's fee; the methods now include JazzCash, Easypaisa and bank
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
  if coalesce(p_method, '') not in ('cash', 'card', 'online', 'jazzcash', 'easypaisa', 'bank') then
    raise exception 'Choose how the fee was paid';
  end if;
  if exists (select 1 from public.visits x where x.patient_id = p_patient and x.visit_date = public.clinic_today()
             and x.status <> 'done') then
    raise exception 'This patient is already in today’s queue';
  end if;
  select consultation_fee into fee from public.clinic_settings where id = 1;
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

/* ---------- other charges (not a consultation or a prescription) ---------- */
create table if not exists public.other_income (
  id          uuid primary key default gen_random_uuid(),
  receipt_no  bigint generated always as identity unique,
  kind        text not null default 'other' check (kind in ('dressing', 'injection', 'nebulisation', 'procedure', 'ecg', 'bp_sugar', 'lab_sample', 'certificate', 'daycare', 'walk_in_medicine', 'other')),
  description text check (description is null or length(description) <= 200),
  amount      numeric(10,2) not null check (amount > 0),
  method      text not null default 'cash' check (method in ('cash', 'card', 'jazzcash', 'easypaisa', 'bank')),
  patient_id  uuid references public.patients (id) on delete set null,
  txn_ref     text check (txn_ref is null or length(txn_ref) <= 60),
  proof_path  text,
  verified_at timestamptz,
  verified_by uuid references auth.users (id),
  status      text not null default 'paid' check (status in ('paid', 'refunded')),
  refunded_at timestamptz,
  refund_reason text,
  received_by uuid default auth.uid() references auth.users (id),
  received_at timestamptz not null default now()
);
create index if not exists other_income_at_idx on public.other_income (received_at desc);

/* ---------- expenses ---------- */
create table if not exists public.expenses (
  id          uuid primary key default gen_random_uuid(),
  spent_on    date not null default public.clinic_today(),
  category    text not null check (category in ('rent', 'electricity', 'gas', 'water', 'internet', 'medicine_purchase', 'medical_supplies', 'lab_outsourcing',
                                                'equipment', 'repairs', 'cleaning', 'printing', 'salaries', 'staff_food', 'marketing', 'other')),
  amount      numeric(10,2) not null check (amount > 0),
  method      text not null default 'cash' check (method in ('cash', 'card', 'jazzcash', 'easypaisa', 'bank')),
  from_drawer boolean not null default true,    -- paid out of a cash drawer (counts when closing the day)
  note        text check (note is null or length(note) <= 300),
  bill_path   text,                             -- photo of the bill
  created_by  uuid default auth.uid() references auth.users (id),
  created_at  timestamptz not null default now()
);
create index if not exists expenses_on_idx on public.expenses (spent_on desc);

/* ---------- refunds ---------- */
create table if not exists public.refund_requests (
  id           uuid primary key default gen_random_uuid(),
  source       text not null check (source in ('bill', 'other')),
  source_id    uuid not null,
  receipt_no   bigint,
  patient_id   uuid references public.patients (id) on delete set null,
  patient_name text,
  what         text,
  amount       numeric(10,2) not null,
  method       text,
  paid_at      timestamptz,
  received_by  uuid,
  reason       text not null check (length(trim(reason)) between 3 and 300),
  status       text not null default 'requested' check (status in ('requested', 'approved', 'declined')),
  requested_by uuid default auth.uid() references auth.users (id),
  requested_at timestamptz not null default now(),
  decided_by   uuid references auth.users (id),
  decided_at   timestamptz,
  decision_note text
);
create index if not exists refund_requests_at_idx on public.refund_requests (requested_at desc);
create unique index if not exists refund_requests_open_idx on public.refund_requests (source, source_id) where status = 'requested';

/* ---------- closing the day (each person's cash drawer) ---------- */
create table if not exists public.drawer_closings (
  id            uuid primary key default gen_random_uuid(),
  staff_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  role          text,
  period_from   timestamptz not null,
  closed_at     timestamptz not null default now(),
  opening_cash  numeric(10,2) not null default 0,
  cash_in       numeric(10,2) not null default 0,
  cash_out      numeric(10,2) not null default 0,
  online_in     numeric(10,2) not null default 0,
  receipts      int not null default 0,
  cash_expected numeric(10,2) not null,
  cash_counted  numeric(10,2) not null,
  difference    numeric(10,2) generated always as (cash_counted - cash_expected) stored,
  handed_over   numeric(10,2),
  note          text,
  checked_by    uuid references auth.users (id),
  checked_at    timestamptz
);
create index if not exists drawer_closings_at_idx on public.drawer_closings (closed_at desc);

/* ---------- a bill's paper trail can be added after it is paid ---------- */
-- guard_bill blocks staff from touching a paid bill; these functions are the only way round it
create or replace function public.guard_bill_bypass() returns boolean language sql stable as $$
  select coalesce(current_setting('clinic.bill_bypass', true), '') = '1'
$$;
do $$
declare src text;
begin
  select prosrc into src from pg_proc where proname = 'guard_bill' and pronamespace = 'public'::regnamespace;
  if src is not null and position('guard_bill_bypass' in src) = 0 then
    src := replace(src, 'if auth.uid() is null or r = ''doctor'' then', 'if auth.uid() is null or r = ''doctor'' or public.guard_bill_bypass() then');
    execute format('create or replace function public.guard_bill() returns trigger language plpgsql security definer set search_path = public as %L', src);
  end if;
end $$;

-- Add the transaction ID / screenshot: the person who took it (within 3 days) or the doctor
create or replace function public.set_payment_proof(p_source text, p_id uuid, p_ref text, p_proof text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r text := public.my_role(); who uuid; at timestamptz;
begin
  if r is null then raise exception 'Sign in first'; end if;
  if p_source = 'bill' then
    select paid_by, paid_at into who, at from public.bills where id = p_id and status = 'paid';
  else
    select received_by, received_at into who, at from public.other_income where id = p_id and status = 'paid';
  end if;
  if at is null then raise exception 'Receipt not found'; end if;
  if r <> 'doctor' and not (who = auth.uid() and at > now() - interval '3 days') then
    raise exception 'Only the person who took this payment (within 3 days) or the doctor can change it';
  end if;
  perform set_config('clinic.bill_bypass', '1', true);
  if p_source = 'bill' then
    update public.bills set txn_ref = coalesce(nullif(trim(p_ref), ''), txn_ref), proof_path = coalesce(p_proof, proof_path) where id = p_id;
  else
    update public.other_income set txn_ref = coalesce(nullif(trim(p_ref), ''), txn_ref), proof_path = coalesce(p_proof, proof_path) where id = p_id;
  end if;
  perform set_config('clinic.bill_bypass', '', true);
end $$;
revoke all on function public.set_payment_proof(text, uuid, text, text) from public, anon;
grant execute on function public.set_payment_proof(text, uuid, text, text) to authenticated;

-- The doctor ticks an online payment as checked against the account (or unticks it)
create or replace function public.verify_payment(p_source text, p_id uuid, p_ok boolean default true)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() is distinct from 'doctor' then raise exception 'Only the doctor checks online payments'; end if;
  perform set_config('clinic.bill_bypass', '1', true);
  if p_source = 'bill' then
    update public.bills set verified_at = case when p_ok then now() end, verified_by = case when p_ok then auth.uid() end where id = p_id;
  else
    update public.other_income set verified_at = case when p_ok then now() end, verified_by = case when p_ok then auth.uid() end where id = p_id;
  end if;
  perform set_config('clinic.bill_bypass', '', true);
end $$;
revoke all on function public.verify_payment(text, uuid, boolean) from public, anon;
grant execute on function public.verify_payment(text, uuid, boolean) to authenticated;

-- Ask for a refund (the doctor's own requests are approved straight away)
create or replace function public.request_refund(p_source text, p_id uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare r text := public.my_role(); b public.bills; o public.other_income; q public.refund_requests; nm text;
begin
  if r is null or r not in ('doctor', 'receptionist', 'pharmacist') then raise exception 'Not allowed'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why the money is being returned'; end if;
  if exists (select 1 from public.refund_requests where source = p_source and source_id = p_id and status = 'requested') then
    raise exception 'A refund for this receipt is already waiting for the doctor';
  end if;
  if p_source = 'bill' then
    select * into b from public.bills where id = p_id;
    if not found or b.status <> 'paid' then raise exception 'Only a paid receipt can be refunded'; end if;
    if r = 'receptionist' and b.kind <> 'consultation' then raise exception 'Pharmacy handles medicine refunds'; end if;
    if r = 'pharmacist' and b.kind <> 'medicines' then raise exception 'Reception handles consultation refunds'; end if;
    select full_name into nm from public.patients where id = b.patient_id;
    insert into public.refund_requests (source, source_id, receipt_no, patient_id, patient_name, what, amount, method, paid_at, received_by, reason)
    values ('bill', b.id, b.receipt_no, b.patient_id, nm, case b.kind when 'consultation' then 'Consultation fee' else 'Medicines' end, b.amount, b.method, b.paid_at, b.paid_by, trim(p_reason))
    returning * into q;
  else
    select * into o from public.other_income where id = p_id;
    if not found or o.status <> 'paid' then raise exception 'Only a paid receipt can be refunded'; end if;
    select full_name into nm from public.patients where id = o.patient_id;
    insert into public.refund_requests (source, source_id, receipt_no, patient_id, patient_name, what, amount, method, paid_at, received_by, reason)
    values ('other', o.id, o.receipt_no, o.patient_id, nm, coalesce(o.description, o.kind), o.amount, o.method, o.received_at, o.received_by, trim(p_reason))
    returning * into q;
  end if;
  if r = 'doctor' then perform public.decide_refund(q.id, true, null); end if;
  return q.id;
end $$;

create or replace function public.decide_refund(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare q public.refund_requests;
begin
  if public.my_role() is distinct from 'doctor' then raise exception 'Only the doctor approves refunds'; end if;
  select * into q from public.refund_requests where id = p_id and status = 'requested';
  if not found then raise exception 'This request was already decided'; end if;
  update public.refund_requests set status = case when p_approve then 'approved' else 'declined' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(p_note), '') where id = q.id;
  if p_approve then
    perform set_config('clinic.bill_bypass', '1', true);
    if q.source = 'bill' then
      update public.bills set status = 'refunded', refunded_at = now(), refunded_by = auth.uid(), refund_reason = q.reason where id = q.source_id;
    else
      update public.other_income set status = 'refunded', refunded_at = now(), refund_reason = q.reason where id = q.source_id;
    end if;
    perform set_config('clinic.bill_bypass', '', true);
  end if;
end $$;
revoke all on function public.request_refund(text, uuid, text) from public, anon;
grant execute on function public.request_refund(text, uuid, text) to authenticated;
revoke all on function public.decide_refund(uuid, boolean, text) from public, anon;
grant execute on function public.decide_refund(uuid, boolean, text) to authenticated;

-- What this person has taken since their last closing (or since the start of today)
create or replace function public.drawer_summary(p_staff uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := coalesce(p_staff, auth.uid()); since timestamptz; last public.drawer_closings;
begin
  if public.my_role() is null then raise exception 'Sign in first'; end if;
  if p_staff is not null and p_staff <> auth.uid() and public.my_role() <> 'doctor' then raise exception 'Not allowed'; end if;
  select * into last from public.drawer_closings where staff_id = me order by closed_at desc limit 1;
  since := greatest(coalesce(last.closed_at, '-infinity'), (public.clinic_today()::timestamp) at time zone 'Asia/Karachi');
  return jsonb_build_object(
    'since', since,
    'last_closed', last.closed_at,
    'cash_bills', coalesce((select sum(amount) from public.bills where paid_by = me and paid_at >= since and method = 'cash' and status in ('paid', 'refunded')), 0),
    'cash_other', coalesce((select sum(amount) from public.other_income where received_by = me and received_at >= since and method = 'cash'), 0),
    'online_in',  coalesce((select sum(amount) from public.bills where paid_by = me and paid_at >= since and method <> 'cash' and status in ('paid', 'refunded')), 0)
                + coalesce((select sum(amount) from public.other_income where received_by = me and received_at >= since and method <> 'cash'), 0),
    'expenses',   coalesce((select sum(amount) from public.expenses where created_by = me and created_at >= since and from_drawer and method = 'cash'), 0),
    'refunds',    coalesce((select sum(amount) from public.refund_requests where requested_by = me and status = 'approved' and decided_at >= since and method = 'cash'), 0),
    'receipts',   (select count(*) from public.bills where paid_by = me and paid_at >= since and amount > 0)
                + (select count(*) from public.other_income where received_by = me and received_at >= since)
  );
end $$;
revoke all on function public.drawer_summary(uuid) from public, anon;
grant execute on function public.drawer_summary(uuid) to authenticated;

create or replace function public.close_drawer(p_counted numeric, p_opening numeric default 0, p_handed numeric default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s jsonb := public.drawer_summary(null); c public.drawer_closings; cin numeric; cout numeric;
begin
  if public.my_role() is null or public.my_role() = 'nurse' then raise exception 'Not allowed'; end if;
  if p_counted is null or p_counted < 0 then raise exception 'Enter the cash you counted'; end if;
  cin := (s->>'cash_bills')::numeric + (s->>'cash_other')::numeric;
  cout := (s->>'expenses')::numeric + (s->>'refunds')::numeric;
  insert into public.drawer_closings (staff_id, role, period_from, opening_cash, cash_in, cash_out, online_in, receipts, cash_expected, cash_counted, handed_over, note)
  values (auth.uid(), public.my_role(), (s->>'since')::timestamptz, coalesce(p_opening, 0), cin, cout, (s->>'online_in')::numeric,
          (s->>'receipts')::int, coalesce(p_opening, 0) + cin - cout, p_counted, p_handed, nullif(trim(p_note), ''))
  returning * into c;
  return to_jsonb(c);
end $$;
revoke all on function public.close_drawer(numeric, numeric, numeric, text) from public, anon;
grant execute on function public.close_drawer(numeric, numeric, numeric, text) to authenticated;

/* ---------- who sees and changes what ---------- */
alter table public.other_income    enable row level security;
alter table public.expenses        enable row level security;
alter table public.refund_requests enable row level security;
alter table public.drawer_closings enable row level security;

-- other charges: reception, pharmacy and the doctor take them; staff see their own
drop policy if exists "read other income" on public.other_income;
create policy "read other income" on public.other_income for select
  using (public.my_role() = 'doctor' or (received_by = auth.uid() and public.my_role() in ('receptionist', 'pharmacist')));
drop policy if exists "take other income" on public.other_income;
create policy "take other income" on public.other_income for insert
  with check (public.my_role() in ('doctor', 'receptionist', 'pharmacist') and received_by = auth.uid() and status = 'paid' and verified_at is null);
drop policy if exists "doctor fixes other income" on public.other_income;
create policy "doctor fixes other income" on public.other_income for update using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');
drop policy if exists "doctor removes other income" on public.other_income;
create policy "doctor removes other income" on public.other_income for delete using (public.my_role() = 'doctor');

-- expenses: anyone who handles cash records what they pay out; the doctor sees all
drop policy if exists "read expenses" on public.expenses;
create policy "read expenses" on public.expenses for select
  using (public.my_role() = 'doctor' or (created_by = auth.uid() and public.my_role() in ('receptionist', 'pharmacist')));
drop policy if exists "add expenses" on public.expenses;
create policy "add expenses" on public.expenses for insert
  with check (public.my_role() in ('doctor', 'receptionist', 'pharmacist') and created_by = auth.uid());
drop policy if exists "fix expenses" on public.expenses;
create policy "fix expenses" on public.expenses for update
  using (public.my_role() = 'doctor' or (created_by = auth.uid() and created_at > now() - interval '24 hours'))
  with check (public.my_role() = 'doctor' or created_by = auth.uid());
drop policy if exists "remove expenses" on public.expenses;
create policy "remove expenses" on public.expenses for delete
  using (public.my_role() = 'doctor' or (created_by = auth.uid() and created_at > now() - interval '24 hours'));

-- refunds: changed only through request_refund / decide_refund
drop policy if exists "read refunds" on public.refund_requests;
create policy "read refunds" on public.refund_requests for select
  using (public.my_role() = 'doctor' or (requested_by = auth.uid() and public.my_role() is not null));

-- drawer closings: made only through close_drawer; the doctor marks them checked
drop policy if exists "read drawer closings" on public.drawer_closings;
create policy "read drawer closings" on public.drawer_closings for select
  using (public.my_role() = 'doctor' or (staff_id = auth.uid() and public.my_role() is not null));
drop policy if exists "doctor checks drawer closings" on public.drawer_closings;
create policy "doctor checks drawer closings" on public.drawer_closings for update using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');

-- stamp who/when on other income so it can't be back-dated
create or replace function public.stamp_other_income() returns trigger language plpgsql as $$
begin
  if auth.uid() is not null and public.my_role() <> 'doctor' then
    new.received_by := auth.uid(); new.received_at := now(); new.verified_at := null; new.verified_by := null;
  end if;
  return new;
end $$;
drop trigger if exists other_income_stamp on public.other_income;
create trigger other_income_stamp before insert on public.other_income for each row execute function public.stamp_other_income();

/* ---------- private bucket for payment screenshots and bill photos ---------- */
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs', 'payment-proofs', false, 8388608, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "staff upload payment proofs" on storage.objects;
create policy "staff upload payment proofs" on storage.objects for insert to authenticated
  with check (bucket_id = 'payment-proofs' and public.my_role() in ('doctor', 'receptionist', 'pharmacist') and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "read payment proofs" on storage.objects;
create policy "read payment proofs" on storage.objects for select to authenticated
  using (bucket_id = 'payment-proofs' and (public.my_role() = 'doctor'
    or (public.my_role() in ('receptionist', 'pharmacist') and (storage.foldername(name))[1] = auth.uid()::text)));   -- files are kept under the uploader's own folder

/* ---------- tell the doctor (bell), if notifications.sql has been run ---------- */
do $$ begin
  if to_regclass('public.notification_settings') is not null then
    insert into public.notification_settings (kind, enabled, roles) values ('refund_request', true, '{doctor}'), ('drawer_short', true, '{doctor}') on conflict (kind) do nothing;
    create or replace function public.notify_refund() returns trigger language plpgsql security definer set search_path = public as $f$
    begin
      if new.status = 'requested' then
        perform public.notify('refund_request', 'Refund waiting for you',
          format('%s · Rs %s · %s', coalesce(new.patient_name, new.what), trim(to_char(new.amount, 'FM999,999,990')), left(new.reason, 80)), 'payments', 'refund:' || new.id);
      end if;
      return new;
    end $f$;
    drop trigger if exists refund_notify on public.refund_requests;
    create trigger refund_notify after insert on public.refund_requests for each row execute function public.notify_refund();
    create or replace function public.notify_drawer() returns trigger language plpgsql security definer set search_path = public as $f$
    begin
      if new.difference <> 0 then
        perform public.notify('drawer_short', case when new.difference < 0 then 'Cash drawer short' else 'Extra cash in drawer' end,
          format('%s · counted Rs %s, expected Rs %s', (select full_name from public.profiles where id = new.staff_id),
                 trim(to_char(new.cash_counted, 'FM999,999,990')), trim(to_char(new.cash_expected, 'FM999,999,990'))), 'payments', 'drawer:' || new.id);
      end if;
      return new;
    end $f$;
    drop trigger if exists drawer_notify on public.drawer_closings;
    create trigger drawer_notify after insert on public.drawer_closings for each row execute function public.notify_drawer();
  end if;
end $$;

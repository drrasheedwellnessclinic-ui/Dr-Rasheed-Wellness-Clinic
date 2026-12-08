-- Staff: roster, attendance (clinic QR now, a biometric machine later), leave and pay
-- Safe to run more than once. Run it in Supabase → SQL Editor.
--
-- • The doctor sets each person's weekly shifts and changes for single dates.
-- • Staff check in and out by scanning the clinic's attendance QR code. The code is secret;
--   printing a new one (Staff → Attendance QR) makes old prints stop working.
--   Every record keeps its source ('qr', 'manual' or 'device') so a biometric machine can be added later.
-- • Staff request leave; the doctor approves or declines.
-- • Salary, deductions and staff phone numbers are visible to the doctor only.
-- Clinic dates follow Pakistan time.

create or replace function public.clinic_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Karachi')::date $$;

-- weekly pattern: one row per working weekday (0 = Sunday … 6 = Saturday); no row = day off
create table if not exists public.staff_shifts (
  staff_id uuid not null references public.profiles(id) on delete cascade,
  weekday int not null check (weekday between 0 and 6),
  start_time time not null,
  end_time time not null,
  primary key (staff_id, weekday)
);
-- a change for one date: a different shift, or a day off
create table if not exists public.roster_changes (
  staff_id uuid not null references public.profiles(id) on delete cascade,
  on_date date not null,
  off boolean not null default false,
  start_time time,
  end_time time,
  note text,
  primary key (staff_id, on_date)
);
create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.profiles(id) on delete cascade,
  work_date date not null,
  check_in timestamptz,
  check_out timestamptz,
  source text not null default 'qr' check (source in ('qr', 'manual', 'device')),
  note text,
  marked_by uuid,
  updated_at timestamptz not null default now(),
  unique (staff_id, work_date)
);
create table if not exists public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.profiles(id) on delete cascade,
  from_date date not null,
  to_date date not null,
  paid boolean not null default true,
  reason text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  check (to_date >= from_date)
);
create index if not exists leave_requests_staff_idx on public.leave_requests (staff_id, from_date);
-- rules everyone may read (used to show "late")
create table if not exists public.attendance_rules (
  id int primary key default 1 check (id = 1),
  late_grace_min int not null default 15 check (late_grace_min between 0 and 240),
  lates_per_cut int not null default 3 check (lates_per_cut between 0 and 31),
  track_from date not null default public.clinic_today()   -- days before this aren't counted as absent
);
alter table public.attendance_rules add column if not exists track_from date not null default public.clinic_today();
insert into public.attendance_rules (id) values (1) on conflict do nothing;
-- the secret on the printed QR (doctor only)
create table if not exists public.attendance_qr (
  id int primary key default 1 check (id = 1),
  code text not null default replace(gen_random_uuid()::text, '-', ''),
  made_at timestamptz not null default now()
);
insert into public.attendance_qr (id) values (1) on conflict do nothing;
-- pay (doctor only)
create table if not exists public.staff_pay (
  staff_id uuid primary key references public.profiles(id) on delete cascade,
  monthly_salary numeric(12, 2) not null default 0 check (monthly_salary >= 0),
  updated_at timestamptz not null default now()
);

alter table public.staff_shifts enable row level security;
alter table public.roster_changes enable row level security;
alter table public.attendance enable row level security;
alter table public.leave_requests enable row level security;
alter table public.attendance_rules enable row level security;
alter table public.attendance_qr enable row level security;
alter table public.staff_pay enable row level security;

-- roster: the doctor sees and changes all; staff see their own
drop policy if exists "read shifts" on public.staff_shifts;
create policy "read shifts" on public.staff_shifts for select using (public.my_role() = 'doctor' or staff_id = auth.uid() and public.my_role() is not null);
drop policy if exists "doctor sets shifts" on public.staff_shifts;
create policy "doctor sets shifts" on public.staff_shifts for all using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');
drop policy if exists "read roster changes" on public.roster_changes;
create policy "read roster changes" on public.roster_changes for select using (public.my_role() = 'doctor' or staff_id = auth.uid() and public.my_role() is not null);
drop policy if exists "doctor sets roster changes" on public.roster_changes;
create policy "doctor sets roster changes" on public.roster_changes for all using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');

-- attendance: staff read their own; only the doctor writes directly (staff use the QR)
drop policy if exists "read attendance" on public.attendance;
create policy "read attendance" on public.attendance for select using (public.my_role() = 'doctor' or staff_id = auth.uid() and public.my_role() is not null);
drop policy if exists "doctor corrects attendance" on public.attendance;
create policy "doctor corrects attendance" on public.attendance for all using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');

-- leave
drop policy if exists "read leave" on public.leave_requests;
create policy "read leave" on public.leave_requests for select using (public.my_role() = 'doctor' or staff_id = auth.uid() and public.my_role() is not null);
drop policy if exists "request leave" on public.leave_requests;
create policy "request leave" on public.leave_requests for insert
  with check (public.my_role() = 'doctor' or (public.my_role() is not null and staff_id = auth.uid()));
drop policy if exists "decide leave" on public.leave_requests;
create policy "decide leave" on public.leave_requests for update
  using (public.my_role() = 'doctor' or (staff_id = auth.uid() and status = 'pending' and public.my_role() is not null))
  with check (public.my_role() = 'doctor' or (staff_id = auth.uid() and public.my_role() is not null));
drop policy if exists "doctor removes leave" on public.leave_requests;
create policy "doctor removes leave" on public.leave_requests for delete using (public.my_role() = 'doctor');

drop policy if exists "read attendance rules" on public.attendance_rules;
create policy "read attendance rules" on public.attendance_rules for select using (public.my_role() is not null);
drop policy if exists "doctor sets attendance rules" on public.attendance_rules;
create policy "doctor sets attendance rules" on public.attendance_rules for update using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');
drop policy if exists "doctor reads attendance qr" on public.attendance_qr;
create policy "doctor reads attendance qr" on public.attendance_qr for select using (public.my_role() = 'doctor');
drop policy if exists "doctor renews attendance qr" on public.attendance_qr;
create policy "doctor renews attendance qr" on public.attendance_qr for update using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');
drop policy if exists "doctor manages pay" on public.staff_pay;
create policy "doctor manages pay" on public.staff_pay for all using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');

-- Leave: staff can only ask (pending) or withdraw their pending request; the doctor decides
create or replace function public.guard_leave()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if public.my_role() = 'doctor' then
    if tg_op = 'INSERT' and new.staff_id <> auth.uid() and new.status = 'pending' then new.status := 'approved'; end if;   -- leave the doctor enters is approved
    if new.status in ('approved', 'declined') and (tg_op = 'INSERT' or old.status is distinct from new.status) then
      new.decided_by := auth.uid(); new.decided_at := now();
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'pending'; new.decided_by := null; new.decided_at := null; new.decision_note := null; new.created_at := now();
    return new;
  end if;
  if old.status <> 'pending' then raise exception 'This leave has already been decided'; end if;
  if new.status not in ('pending', 'cancelled') or new.staff_id <> old.staff_id then
    raise exception 'Only the doctor can approve or decline leave';
  end if;
  new.decided_by := old.decided_by; new.decided_at := old.decided_at; new.decision_note := old.decision_note;
  return new;
end $$;
drop trigger if exists leave_guard on public.leave_requests;
create trigger leave_guard before insert or update on public.leave_requests for each row execute function public.guard_leave();

create or replace function public.stamp_attendance()
returns trigger language plpgsql as $$
begin new.updated_at := now(); if auth.uid() is not null then new.marked_by := auth.uid(); end if; return new; end $$;
drop trigger if exists attendance_stamp on public.attendance;
create trigger attendance_stamp before insert or update on public.attendance for each row execute function public.stamp_attendance();

-- Scanning the clinic QR: first scan of the day checks in, the next checks out
create or replace function public.attendance_punch(p_code text)
returns table (action text, at timestamptz, checked_in timestamptz)
language plpgsql security definer set search_path = public as $$
declare r text := public.my_role(); d date := public.clinic_today(); a public.attendance;
begin
  if r is null then raise exception 'Sign in first'; end if;
  if p_code is distinct from (select q.code from public.attendance_qr q where q.id = 1) then
    raise exception 'This isn’t the clinic’s current attendance QR code. It may be an old print; ask the doctor for the new one.';
  end if;
  select * into a from public.attendance where staff_id = auth.uid() and work_date = d for update;
  if not found then
    insert into public.attendance (staff_id, work_date, check_in, source) values (auth.uid(), d, now(), 'qr') returning * into a;
    return query select 'in'::text, a.check_in, a.check_in; return;
  end if;
  if a.check_in is null then
    update public.attendance set check_in = now(), source = 'qr' where id = a.id returning * into a;
    return query select 'in'::text, a.check_in, a.check_in; return;
  end if;
  if a.check_out is null then
    if now() - a.check_in < interval '2 minutes' then
      return query select 'already_in'::text, a.check_in, a.check_in; return;
    end if;
    update public.attendance set check_out = now() where id = a.id returning * into a;
    return query select 'out'::text, a.check_out, a.check_in; return;
  end if;
  return query select 'done'::text, a.check_out, a.check_in;
end $$;
revoke all on function public.attendance_punch(text) from public, anon;
grant execute on function public.attendance_punch(text) to authenticated;

-- Who is on duty today: names and shift times only, for everyone on staff
create or replace function public.staff_on_duty()
returns table (staff_id uuid, full_name text, role text, start_time time, end_time time, on_leave boolean, checked_in boolean)
language sql stable security definer set search_path = public as $$
  with d as (select public.clinic_today() as day)
  select p.id, p.full_name, p.role,
         coalesce(c.start_time, s.start_time), coalesce(c.end_time, s.end_time),
         exists (select 1 from public.leave_requests l, d where l.staff_id = p.id and l.status = 'approved' and d.day between l.from_date and l.to_date),
         exists (select 1 from public.attendance a, d where a.staff_id = p.id and a.work_date = d.day and a.check_in is not null)
  from public.profiles p cross join d
  left join public.staff_shifts s on s.staff_id = p.id and s.weekday = extract(dow from d.day)::int
  left join public.roster_changes c on c.staff_id = p.id and c.on_date = d.day
  where p.active and p.role <> 'doctor' and public.my_role() is not null
    and (case when c.staff_id is not null then not c.off else s.staff_id is not null end)
  order by 4, 2
$$;
revoke all on function public.staff_on_duty() from public, anon;
grant execute on function public.staff_on_duty() to authenticated;

-- Staff WhatsApp numbers (doctor only), for messaging staff from Staff → Today
create table if not exists public.staff_contacts (
  staff_id uuid primary key references public.profiles(id) on delete cascade,
  phone text check (phone is null or length(phone) <= 30),
  updated_at timestamptz not null default now()
);
alter table public.staff_contacts enable row level security;
drop policy if exists "doctor keeps staff numbers" on public.staff_contacts;
create policy "doctor keeps staff numbers" on public.staff_contacts for all
  using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');

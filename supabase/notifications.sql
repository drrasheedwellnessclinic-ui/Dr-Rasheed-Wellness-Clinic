-- Notifications: the bell beside the light/dark button
-- Safe to run more than once. Run it in Supabase → SQL Editor LAST, after the other setup files
-- (labs, staff, payments, services, feedback, single receipt). It connects the alerts of every
-- feature that is set up; if you set up a new feature later, run this file again.
--
-- • Things that happen in the clinic (a patient joins the queue, a prescription reaches the
--   pharmacy, daycare time is up, a lab report arrives, stock runs low, leave is requested …)
--   create a notification for the right people.
-- • The doctor chooses, per kind, whether it is on and which roles get it (Settings → Notifications).
-- • Everyone reads, marks read and clears only their own notifications.
-- • Time-based ones (daycare time up, staff not in yet, follow-ups due) are checked by the app
--   every minute while anyone has it open, through notify_due().

create table if not exists public.notification_settings (
  kind text primary key,
  enabled boolean not null default true,
  roles text[] not null default '{}'
);
insert into public.notification_settings (kind, enabled, roles) values
  ('patient_waiting',    true,  '{doctor}'),
  ('sent_to_pharmacy',   true,  '{pharmacist}'),
  ('ready_to_discharge', true,  '{receptionist}'),
  ('daycare_due',        true,  '{doctor,nurse,receptionist}'),
  ('daycare_completed',  true,  '{doctor}'),
  ('lab_report',         true,  '{doctor}'),
  ('low_stock',          true,  '{pharmacist,doctor}'),
  ('task_assigned',      true,  '{}'),     -- goes to the person the task is for
  ('task_done',          true,  '{}'),     -- goes to the person who set the task
  ('leave_request',      true,  '{doctor}'),
  ('leave_decided',      true,  '{}'),     -- goes to the person who asked
  ('staff_late',         true,  '{doctor}'),
  ('staff_not_in',       true,  '{doctor}'),
  ('followups_due',      true,  '{receptionist,doctor}'),
  ('feedback',           true,  '{doctor}'),
  ('payment_to_verify',  true,  '{doctor}'),
  ('task_due',           true,  '{}'),     -- goes to the person the task is for (and, once overdue, who set it)
  ('refund_request',     true,  '{doctor}'),
  ('drawer_short',       true,  '{doctor}'),
  ('service_sold',       true,  '{doctor}'),
  ('fee_waiver',         true,  '{doctor}'),
  ('test',               true,  '{}')
on conflict (kind) do nothing;

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  link text,
  dedupe_key text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (user_id, dedupe_key)
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);

alter table public.notification_settings enable row level security;
alter table public.notifications enable row level security;

drop policy if exists "staff read notification settings" on public.notification_settings;
create policy "staff read notification settings" on public.notification_settings for select using (public.my_role() is not null);
drop policy if exists "doctor sets notifications" on public.notification_settings;
create policy "doctor sets notifications" on public.notification_settings for update using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');

drop policy if exists "read own notifications" on public.notifications;
create policy "read own notifications" on public.notifications for select using (user_id = auth.uid());
drop policy if exists "mark own notifications" on public.notifications;
create policy "mark own notifications" on public.notifications for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "clear own notifications" on public.notifications;
create policy "clear own notifications" on public.notifications for delete using (user_id = auth.uid());

-- Only "read" can be changed on a notification
create or replace function public.guard_notification()
returns trigger language plpgsql as $$
begin
  new.user_id := old.user_id; new.kind := old.kind; new.title := old.title; new.body := old.body;
  new.link := old.link; new.dedupe_key := old.dedupe_key; new.created_at := old.created_at;
  return new;
end $$;
drop trigger if exists notifications_guard on public.notifications;
create trigger notifications_guard before update on public.notifications for each row execute function public.guard_notification();

-- Send one notification to everyone it is meant for (never to the person who caused it)
drop function if exists public.notify(text, text, text, text, text, uuid);
create or replace function public.notify(p_kind text, p_title text, p_body text, p_link text, p_key text, p_user uuid default null, p_clock boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare st public.notification_settings;
begin
  select * into st from public.notification_settings where kind = p_kind;
  if not found or not st.enabled then return; end if;
  insert into public.notifications (user_id, kind, title, body, link, dedupe_key)
  select p.id, p_kind, p_title, p_body, p_link, p_key
  from public.profiles p
  where p.active
    and (case when p_user is not null then p.id = p_user else p.role = any (st.roles) end)
    and (p_clock or p.id is distinct from auth.uid())   -- clock-based ones go to everyone, even the person whose app checked
  on conflict (user_id, dedupe_key) do nothing;
end $$;
revoke all on function public.notify(text, text, text, text, text, uuid, boolean) from public, anon, authenticated;

/* ---- events ---- */
create or replace function public.notify_visit()
returns trigger language plpgsql security definer set search_path = public as $$
declare nm text; j jsonb := to_jsonb(new); o jsonb;
begin
  select full_name into nm from public.patients where id = new.patient_id;
  if tg_op = 'INSERT' then
    if new.status = 'waiting' and new.visit_date = public.clinic_today() then
      perform public.notify('patient_waiting', 'New patient in the queue', format('Token %s · %s', new.token, nm), 'doctor', 'waiting:' || new.id);
    end if;
    return new;
  end if;
  o := to_jsonb(old);
  if new.status = 'pharmacy' and old.status is distinct from 'pharmacy' then
    perform public.notify('sent_to_pharmacy', 'Prescription at the pharmacy', format('Token %s · %s', new.token, nm), 'pharmacy', 'pharmacy:' || new.id);
  end if;
  if new.status = 'done' and old.status is distinct from 'done' and (j->>'discharged_at') is null then
    perform public.notify('ready_to_discharge', 'Ready to discharge', format('Token %s · %s: print the prescription and discharge', new.token, nm), 'reception', 'discharge:' || new.id);
  end if;
  if (j->>'daycare_completed_at') is not null and (o->>'daycare_completed_at') is null then
    perform public.notify('daycare_completed', 'Daycare completed', format('Token %s · %s', new.token, nm), 'daycare', 'dcdone:' || new.id || ':' || (j->>'daycare_completed_at'));
  end if;
  return new;
end $$;
drop trigger if exists visits_notify on public.visits;
create trigger visits_notify after insert or update on public.visits for each row execute function public.notify_visit();

create or replace function public.notify_task()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.notify('task_assigned', case when new.urgent then 'Urgent task for you' else 'New task for you' end, new.title, 'tasks', 'task:' || new.id, new.assigned_to);
  elsif new.status = 'done' and old.status <> 'done' and new.created_by is not null then
    perform public.notify('task_done', 'Task done', format('%s · by %s', new.title, coalesce((select full_name from public.profiles where id = new.assigned_to), 'staff')), 'tasks', 'taskdone:' || new.id, new.created_by);
  end if;
  return new;
end $$;
drop trigger if exists tasks_notify on public.tasks;
create trigger tasks_notify after insert or update on public.tasks for each row execute function public.notify_task();

create or replace function public.notify_stock()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.stock is null or old.stock is null then return new; end if;
  if new.stock <= 0 and old.stock > 0 then
    perform public.notify('low_stock', 'Out of stock', new.name, 'stock', 'out:' || new.id || ':' || now());
  elsif coalesce(new.min_stock, 0) > 0 and new.stock <= new.min_stock and old.stock > new.min_stock then
    perform public.notify('low_stock', 'Stock running low', format('%s · %s left (keep %s)', new.name, trim(to_char(new.stock, 'FM999999990.##')), trim(to_char(new.min_stock, 'FM999999990.##'))), 'stock', 'low:' || new.id || ':' || now());
  end if;
  return new;
end $$;
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'medicines' and column_name = 'stock') then
    drop trigger if exists medicines_notify on public.medicines;
    create trigger medicines_notify after update of stock on public.medicines for each row execute function public.notify_stock();
  end if;
end $$;

-- the following tables only exist once their own setup file has been run
do $$ begin
  if to_regclass('public.lab_reports') is not null then
    create or replace function public.notify_lab() returns trigger language plpgsql security definer set search_path = public as $f$
    begin
      if public.my_role() is distinct from 'doctor' then
        perform public.notify('lab_report', 'New lab report',
          format('%s · added by %s', (select full_name from public.patients where id = new.patient_id), coalesce((select full_name from public.profiles where id = new.created_by), 'staff')),
          'patient:' || new.patient_id, 'lab:' || new.id);
      end if;
      return new;
    end $f$;
    drop trigger if exists lab_reports_notify on public.lab_reports;
    create trigger lab_reports_notify after insert on public.lab_reports for each row execute function public.notify_lab();
  end if;
  if to_regclass('public.leave_requests') is not null then
    create or replace function public.notify_leave() returns trigger language plpgsql security definer set search_path = public as $f$
    declare nm text := (select full_name from public.profiles where id = new.staff_id);
            dates text := to_char(new.from_date, 'FMDD Mon') || case when new.to_date > new.from_date then ' – ' || to_char(new.to_date, 'FMDD Mon') else '' end;
    begin
      if tg_op = 'INSERT' and new.status = 'pending' then
        perform public.notify('leave_request', 'Leave request', format('%s · %s%s', nm, dates, coalesce(' · ' || new.reason, '')), 'team', 'leave:' || new.id);
      elsif tg_op = 'UPDATE' and new.status in ('approved', 'declined') and old.status = 'pending' then
        perform public.notify('leave_decided', case when new.status = 'approved' then 'Leave approved' else 'Leave declined' end,
          dates || case when new.status = 'approved' then case when new.paid then ' · paid' else ' · unpaid' end else '' end || coalesce(' · ' || new.decision_note, ''),
          'team', 'leavedone:' || new.id, new.staff_id);
      end if;
      return new;
    end $f$;
    drop trigger if exists leave_notify on public.leave_requests;
    create trigger leave_notify after insert or update on public.leave_requests for each row execute function public.notify_leave();
  end if;
  if to_regclass('public.attendance') is not null then
    create or replace function public.notify_attendance() returns trigger language plpgsql security definer set search_path = public as $f$
    declare st time; late int; g int := coalesce((select late_grace_min from public.attendance_rules where id = 1), 15);
    begin
      if new.check_in is null or (tg_op = 'UPDATE' and old.check_in is not null) or new.source = 'manual' then return new; end if;
      select coalesce(case when c.staff_id is not null then case when c.off then null else c.start_time end end, s.start_time) into st
      from (select 1) x
      left join public.roster_changes c on c.staff_id = new.staff_id and c.on_date = new.work_date
      left join public.staff_shifts s on s.staff_id = new.staff_id and s.weekday = extract(dow from new.work_date)::int;
      if st is null then return new; end if;
      late := floor(extract(epoch from ((new.check_in at time zone 'Asia/Karachi')::time - st)) / 60);
      if late > g then
        perform public.notify('staff_late', 'Staff arrived late',
          format('%s · checked in %s, %s min late', (select full_name from public.profiles where id = new.staff_id), to_char(new.check_in at time zone 'Asia/Karachi', 'FMHH12:MI am'), late),
          'team', 'late:' || new.staff_id || ':' || new.work_date);
      end if;
      return new;
    end $f$;
    drop trigger if exists attendance_notify on public.attendance;
    create trigger attendance_notify after insert or update on public.attendance for each row execute function public.notify_attendance();
  end if;
end $$;

-- feedback from the public page (feedback.sql)
do $$ begin
  if to_regclass('public.feedback') is not null then
    create or replace function public.notify_feedback() returns trigger language plpgsql security definer set search_path = public as $f$
    begin
      perform public.notify('feedback',
        case new.kind when 'complaint' then 'New complaint' when 'compliment' then 'New compliment' when 'suggestion' then 'New suggestion' else 'New feedback' end,
        coalesce(repeat('★', new.rating) || ' · ', '') || left(new.message, 90) || coalesce(' · ' || new.name, ''),
        'feedback', 'fb:' || new.id, null, true);
      return new;
    end $f$;
    drop trigger if exists feedback_notify on public.feedback;
    create trigger feedback_notify after insert on public.feedback for each row execute function public.notify_feedback();
  end if;
end $$;

/* ---- connect the alerts of features that are set up (run this file last, or again any time) ---- */
do $$ begin
  -- online payments the doctor should tick against the account
  if to_regclass('public.bills') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'bills' and column_name = 'txn_ref') then
    create or replace function public.notify_payment_check() returns trigger language plpgsql security definer set search_path = public as $f$
    declare j jsonb := to_jsonb(new); nm text; lbl text;
    begin
      if tg_table_name = 'receipts' then
        if coalesce(new.total, 0) <= 0 or coalesce(new.method, 'cash') = 'cash' then return new; end if;
      elsif tg_table_name = 'bills' then
        if new.status <> 'paid' or coalesce(new.method, 'cash') = 'cash' or (tg_op = 'UPDATE' and old.status = 'paid') or (j->>'receipt_id') is not null then return new; end if;
      else
        if coalesce(new.method, 'cash') = 'cash' or (j->>'receipt_id') is not null then return new; end if;
      end if;
      select full_name into nm from public.patients where id = (j->>'patient_id')::uuid;
      lbl := case new.method when 'jazzcash' then 'JazzCash' when 'easypaisa' then 'Easypaisa' when 'bank' then 'Bank transfer' when 'card' then 'Card' else 'Online' end;
      perform public.notify('payment_to_verify', 'Payment to check',
        format('%s Rs %s · %s%s', lbl, trim(to_char(coalesce((j->>'total')::numeric, (j->>'amount')::numeric), 'FM999,999,990')), coalesce(nm, 'Walk-in'),
               coalesce(' · ID ' || nullif(j->>'txn_ref', ''), ' · no transaction ID yet')),
        'payments', 'verify:' || new.id, null, true);
      return new;
    end $f$;
    drop trigger if exists bills_notify_check on public.bills;
    create trigger bills_notify_check after insert or update of status on public.bills for each row execute function public.notify_payment_check();
    if to_regclass('public.other_income') is not null then
      drop trigger if exists other_income_notify_check on public.other_income;
      create trigger other_income_notify_check after insert on public.other_income for each row execute function public.notify_payment_check();
    end if;
    if to_regclass('public.receipts') is not null then
      drop trigger if exists receipts_notify_check on public.receipts;
      create trigger receipts_notify_check after update of total on public.receipts for each row execute function public.notify_payment_check();
    end if;
  end if;

  -- refunds and cash drawers (payments.sql)
  if to_regclass('public.refund_requests') is not null then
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
  end if;
  if to_regclass('public.drawer_closings') is not null then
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

  -- services booked (services.sql)
  if to_regclass('public.services') is not null and to_regclass('public.other_income') is not null then
    create or replace function public.notify_service() returns trigger language plpgsql security definer set search_path = public as $f$
    begin
      if new.kind = 'service' then
        perform public.notify('service_sold', 'Service booked',
          format('%s · %s%s', coalesce((select full_name from public.patients where id = new.patient_id), 'Walk-in'), new.description,
                 coalesce(' · until ' || to_char(new.valid_until, 'FMDD Mon'), '')),
          case when new.patient_id is not null then 'patient:' || new.patient_id else 'payments' end, 'svc:' || new.id);
      end if;
      return new;
    end $f$;
    drop trigger if exists other_income_notify on public.other_income;
    create trigger other_income_notify after insert on public.other_income for each row execute function public.notify_service();
  end if;
end $$;

-- A test notification to yourself (Settings → Notifications)
create or replace function public.notify_test()
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() is null then raise exception 'Sign in first'; end if;
  insert into public.notifications (user_id, kind, title, body, link, dedupe_key)
  values (auth.uid(), 'test', 'Test notification', 'Notifications are working on this login.', 'home', 'test:' || gen_random_uuid());
end $$;
revoke all on function public.notify_test() from public, anon;
grant execute on function public.notify_test() to authenticated;

-- Checks that depend on the clock. The app calls this every minute; repeats are ignored.
create or replace function public.notify_due()
returns int language plpgsql security definer set search_path = public as $$
declare d date := public.clinic_today(); nowt time := (now() at time zone 'Asia/Karachi')::time; r record; n int := 0;
begin
  if public.my_role() is null then return 0; end if;
  -- daycare time is up
  begin
    for r in
      select v.id, v.token, p.full_name, v.daycare_started_at,
             (select sum(m[1]::numeric * case when m[2] like 'h%' then 60 else 1 end)
                from regexp_matches(lower(coalesce(v.daycare_stay, '')), '(\d+(?:\.\d+)?)\s*(hours|hour|hrs|hr|h|minutes|minute|mins|min|m)\M', 'g') m) as mins
      from public.visits v join public.patients p on p.id = v.patient_id
      where v.visit_date = d and v.daycare and v.daycare_started_at is not null and v.daycare_completed_at is null and v.discharged_at is null
    loop
      if r.mins > 0 and r.daycare_started_at + make_interval(mins => r.mins::int) <= now() then
        perform public.notify('daycare_due', 'Daycare time is up', format('Token %s · %s', r.token, r.full_name), 'daycare', 'dcdue:' || r.id || ':' || r.daycare_started_at, null, true);
        n := n + 1;
      end if;
    end loop;
  exception when undefined_column or undefined_table then null;
  end;
  -- rostered staff not in 30 minutes after their shift started
  begin
    for r in
      select p.id, p.full_name, coalesce(case when c.staff_id is not null then case when c.off then null else c.start_time end end, s.start_time) st,
             coalesce(case when c.staff_id is not null then c.end_time end, s.end_time) en
      from public.profiles p
      left join public.roster_changes c on c.staff_id = p.id and c.on_date = d
      left join public.staff_shifts s on s.staff_id = p.id and s.weekday = extract(dow from d)::int
      where p.active and p.role <> 'doctor'
        and not exists (select 1 from public.attendance a where a.staff_id = p.id and a.work_date = d and a.check_in is not null)
        and not exists (select 1 from public.leave_requests l where l.staff_id = p.id and l.status = 'approved' and d between l.from_date and l.to_date)
        and d >= coalesce((select track_from from public.attendance_rules where id = 1), d)
    loop
      if r.st is not null and nowt >= r.st + interval '30 minutes' and nowt < coalesce(r.en, '23:59') then
        perform public.notify('staff_not_in', 'Not checked in yet', format('%s · shift started %s', r.full_name, to_char(r.st, 'FMHH12:MI am')), 'team', 'notin:' || r.id || ':' || d, null, true);
      end if;
    end loop;
  exception when undefined_column or undefined_table then null;
  end;
  -- tasks: due today (to the person it is for), overdue (to them and to whoever set it), from 8 am
  if nowt >= '08:00' then
    for r in select t.id, t.title, t.assigned_to, t.created_by, t.due_date from public.tasks t
             where t.status <> 'done' and t.due_date is not null and t.due_date <= d loop
      if r.due_date = d then
        perform public.notify('task_due', 'Task due today', r.title, 'tasks', 'taskdue:' || r.id || ':' || d, r.assigned_to, true);
      else
        perform public.notify('task_due', 'Task overdue', format('%s · was due %s', r.title, to_char(r.due_date, 'FMDD Mon')), 'tasks', 'taskover:' || r.id || ':' || d, r.assigned_to, true);
        if r.created_by is not null and r.created_by is distinct from r.assigned_to then
          perform public.notify('task_due', 'Task overdue', format('%s · for %s · was due %s', r.title,
            coalesce((select full_name from public.profiles where id = r.assigned_to), 'staff'), to_char(r.due_date, 'FMDD Mon')), 'tasks', 'taskover:' || r.id || ':' || d, r.created_by, true);
        end if;
      end if;
    end loop;
  end if;
  -- follow-ups due today (once a day, from 8 am)
  if nowt >= '08:00' then
    select count(*) into n from public.visits where follow_up = d;
    if n > 0 then
      perform public.notify('followups_due', 'Follow-ups due today', format('%s patient%s should come back today', n, case when n = 1 then '' else 's' end), 'followups', 'fu:' || d, null, true);
    end if;
  end if;
  -- keep the list short: clear read ones after 30 days, all after 90
  delete from public.notifications where (read_at is not null and created_at < now() - interval '30 days') or created_at < now() - interval '90 days';
  return n;
end $$;
revoke all on function public.notify_due() from public, anon;
grant execute on function public.notify_due() to authenticated;

-- live updates to the bell
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

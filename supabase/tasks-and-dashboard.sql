-- =====================================================================
--  Tasks for staff, and the daily target shown on the dashboard
--  Paste into Supabase → SQL Editor → New query → Run. Run it once.
-- =====================================================================

-- Daily patient target (the doctor can change it on the dashboard)
alter table public.clinic_settings add column if not exists daily_target int not null default 30;

-- Tasks the doctor assigns to reception or pharmacy
create table if not exists public.tasks (
  id           uuid primary key default gen_random_uuid(),
  title        text not null check (length(trim(title)) > 0),
  details      text not null default '',
  assigned_to  uuid not null references public.profiles (id),
  created_by   uuid default auth.uid() references public.profiles (id),
  due_date     date not null default public.clinic_today(),
  urgent       boolean not null default false,
  status       text not null default 'open' check (status in ('open', 'done')),
  done_at      timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists tasks_assigned_idx on public.tasks (assigned_to, status);

-- Staff can only tick their own tasks done (or reopen them); they can't edit the task itself
create or replace function public.guard_task_update()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.my_role() = 'doctor' then
    new.done_at := case when new.status = 'done' then coalesce(new.done_at, now()) else null end;
    return new;
  end if;
  if old.assigned_to <> auth.uid() then
    raise exception 'You can only update your own tasks';
  end if;
  if (new.title, new.details, new.assigned_to, new.created_by, new.due_date, new.urgent, new.created_at)
     is distinct from
     (old.title, old.details, old.assigned_to, old.created_by, old.due_date, old.urgent, old.created_at) then
    raise exception 'Only the doctor can change a task';
  end if;
  new.done_at := case when new.status = 'done' then now() else null end;
  return new;
end
$$;

drop trigger if exists tasks_guard on public.tasks;
create trigger tasks_guard before update on public.tasks
  for each row execute function public.guard_task_update();

alter table public.tasks enable row level security;

drop policy if exists "doctor sees all tasks, staff see their own" on public.tasks;
create policy "doctor sees all tasks, staff see their own" on public.tasks
  for select to authenticated
  using (public.my_role() = 'doctor' or assigned_to = auth.uid());

drop policy if exists "doctor creates tasks" on public.tasks;
create policy "doctor creates tasks" on public.tasks
  for insert to authenticated
  with check (public.my_role() = 'doctor' and created_by = auth.uid());

drop policy if exists "doctor or assignee updates tasks" on public.tasks;
create policy "doctor or assignee updates tasks" on public.tasks
  for update to authenticated
  using (public.my_role() = 'doctor' or assigned_to = auth.uid())
  with check (public.my_role() = 'doctor' or assigned_to = auth.uid());

drop policy if exists "doctor deletes tasks" on public.tasks;
create policy "doctor deletes tasks" on public.tasks
  for delete to authenticated using (public.my_role() = 'doctor');

-- New tasks appear on staff screens straight away
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'tasks') then
    alter publication supabase_realtime add table public.tasks;
  end if;
end $$;

-- Done. You should see "Success. No rows returned".

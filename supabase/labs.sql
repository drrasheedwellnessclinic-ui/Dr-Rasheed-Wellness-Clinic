-- Lab reports in the patient's chart
-- Safe to run more than once. Run it in Supabase → SQL Editor.
--
-- • The doctor, reception and the daycare nurse can add a lab report: typed values,
--   photos / PDFs of the paper report, or both.
-- • A report either answers tests the doctor advised at a visit (visit_id) or is an
--   older report the patient brought along (kind = 'previous').
-- • Only the doctor sees the results and the attached pictures. Reception and the nurse
--   see a short list (date, lab, how many tests) and can fix or remove their own
--   entries on the day they added them.
-- • Report photos are kept in a private storage bucket, "lab-reports".

create table if not exists public.lab_reports (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients(id) on delete cascade,
  visit_id uuid references public.visits(id) on delete set null,
  kind text not null default 'result' check (kind in ('result', 'previous')),
  report_date date not null default current_date,
  lab_name text,
  items jsonb not null default '[]'::jsonb,   -- [{test, value, unit, range, flag}]
  files jsonb not null default '[]'::jsonb,   -- [{path, name, type, size}]
  notes text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid
);
create index if not exists lab_reports_patient_idx on public.lab_reports (patient_id, report_date desc);
create index if not exists lab_reports_visit_idx on public.lab_reports (visit_id);
create index if not exists lab_reports_review_idx on public.lab_reports (reviewed_at) where reviewed_at is null;

alter table public.lab_reports enable row level security;

drop policy if exists "doctor reads lab reports" on public.lab_reports;
create policy "doctor reads lab reports" on public.lab_reports for select
  using (public.my_role() = 'doctor' or (public.my_role() in ('receptionist', 'nurse') and created_by = auth.uid()));

drop policy if exists "staff add lab reports" on public.lab_reports;
create policy "staff add lab reports" on public.lab_reports for insert
  with check (public.my_role() in ('doctor', 'receptionist', 'nurse'));

drop policy if exists "fix lab reports" on public.lab_reports;
create policy "fix lab reports" on public.lab_reports for update
  using (public.my_role() = 'doctor'
    or (public.my_role() in ('receptionist', 'nurse') and created_by = auth.uid() and created_at > now() - interval '24 hours'));

drop policy if exists "remove lab reports" on public.lab_reports;
create policy "remove lab reports" on public.lab_reports for delete
  using (public.my_role() = 'doctor'
    or (public.my_role() in ('receptionist', 'nurse') and created_by = auth.uid() and created_at > now() - interval '24 hours'));

-- Who added it is stamped by the database; only the doctor marks a report as reviewed
create or replace function public.guard_lab_report()
returns trigger language plpgsql security definer set search_path = public as $$
declare r text := public.my_role();
begin
  if auth.uid() is null then return new; end if;   -- SQL Editor / maintenance
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
    if r = 'doctor' then
      new.reviewed_at := now(); new.reviewed_by := auth.uid();   -- the doctor has seen what he typed
    else
      new.reviewed_at := null; new.reviewed_by := null;
    end if;
    return new;
  end if;
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  if new.patient_id is distinct from old.patient_id then
    raise exception 'A lab report can’t be moved to another patient';
  end if;
  if r = 'doctor' then
    if new.reviewed_at is not null and old.reviewed_at is null then new.reviewed_at := now(); new.reviewed_by := auth.uid(); end if;
    if new.reviewed_at is null then new.reviewed_by := null; end if;
  else
    new.reviewed_at := old.reviewed_at; new.reviewed_by := old.reviewed_by;
  end if;
  return new;
end $$;
drop trigger if exists lab_reports_guard on public.lab_reports;
create trigger lab_reports_guard before insert or update on public.lab_reports
  for each row execute function public.guard_lab_report();

-- Short list for reception and the nurse: what has been added, never the values
create or replace function public.lab_report_list(p_patient uuid)
returns table (id uuid, visit_id uuid, kind text, report_date date, lab_name text,
               tests int, files int, added_by text, mine boolean, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select l.id, l.visit_id, l.kind, l.report_date, l.lab_name,
         jsonb_array_length(l.items), jsonb_array_length(l.files),
         coalesce(pr.full_name, 'Staff'), l.created_by = auth.uid(), l.created_at
  from public.lab_reports l left join public.profiles pr on pr.id = l.created_by
  where l.patient_id = p_patient and public.my_role() in ('doctor', 'receptionist', 'nurse')
  order by l.report_date desc, l.created_at desc
$$;
revoke all on function public.lab_report_list(uuid) from public, anon;
grant execute on function public.lab_report_list(uuid) to authenticated;

-- Private bucket for report photos and PDFs (10 MB each)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lab-reports', 'lab-reports', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "staff upload lab files" on storage.objects;
create policy "staff upload lab files" on storage.objects for insert to authenticated
  with check (bucket_id = 'lab-reports' and public.my_role() in ('doctor', 'receptionist', 'nurse'));

-- The doctor opens every report; reception and the nurse only the files of reports they added
drop policy if exists "read lab files" on storage.objects;
create policy "read lab files" on storage.objects for select to authenticated
  using (bucket_id = 'lab-reports' and (public.my_role() = 'doctor'
    or (public.my_role() in ('receptionist', 'nurse') and exists (
      select 1 from public.lab_reports l where l.created_by = auth.uid()
        and l.files @> jsonb_build_array(jsonb_build_object('path', storage.objects.name))))));

drop policy if exists "remove lab files" on storage.objects;
create policy "remove lab files" on storage.objects for delete to authenticated
  using (bucket_id = 'lab-reports' and (public.my_role() = 'doctor'
    or (public.my_role() in ('receptionist', 'nurse') and exists (
      select 1 from public.lab_reports l where l.created_by = auth.uid()
        and l.files @> jsonb_build_array(jsonb_build_object('path', storage.objects.name))))));

-- Feedback & complaints, and the public clinic page (feedback.html)
-- Safe to run more than once. Run it in Supabase → SQL Editor.
--
-- • Anyone who scans the clinic QR sees the clinic's public details and can leave feedback,
--   a complaint, a suggestion or a compliment, without signing in.
-- • The public page can only READ the details listed in public_clinic_info() and SEND feedback
--   through submit_feedback(); it can't see anything else in the app.
-- • Only the doctor reads feedback, marks it in progress or resolved, and adds notes.

alter table public.clinic_settings add column if not exists public_hours text;
alter table public.clinic_settings add column if not exists public_about text;
alter table public.clinic_settings add column if not exists public_services text;
alter table public.clinic_settings add column if not exists public_map text;
alter table public.clinic_settings add column if not exists public_review text;   -- Google review link, offered to happy patients

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('feedback', 'complaint', 'suggestion', 'compliment')),
  rating int check (rating between 1 and 5),
  message text not null check (length(trim(message)) between 2 and 2000),
  name text check (length(name) <= 80),
  phone text check (length(phone) <= 30),
  mr text check (length(mr) <= 20),
  visit_date date,
  status text not null default 'new' check (status in ('new', 'in_progress', 'resolved')),
  doctor_note text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
alter table public.feedback add column if not exists tags text[] not null default '{}';   -- topics tapped on the form, e.g. Long wait
create index if not exists feedback_created_idx on public.feedback (created_at desc);
alter table public.feedback enable row level security;
drop policy if exists "doctor reads feedback" on public.feedback;
create policy "doctor reads feedback" on public.feedback for select using (public.my_role() = 'doctor');
drop policy if exists "doctor handles feedback" on public.feedback;
create policy "doctor handles feedback" on public.feedback for update using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');
drop policy if exists "doctor removes feedback" on public.feedback;
create policy "doctor removes feedback" on public.feedback for delete using (public.my_role() = 'doctor');

create or replace function public.stamp_feedback()
returns trigger language plpgsql as $$
begin
  if new.status = 'resolved' and old.status <> 'resolved' then new.resolved_at := now(); end if;
  if new.status <> 'resolved' then new.resolved_at := null; end if;
  new.created_at := old.created_at; new.message := old.message; new.kind := old.kind; new.rating := old.rating; new.tags := old.tags;
  return new;
end $$;
drop trigger if exists feedback_stamp on public.feedback;
create trigger feedback_stamp before update on public.feedback for each row execute function public.stamp_feedback();

-- What the public page may show
drop function if exists public.public_clinic_info();
create or replace function public.public_clinic_info()
returns table (clinic_name text, doctor_name text, qualifications text, address text, phone text, whatsapp text,
               hours text, about text, services text, map text, review text)
language sql stable security definer set search_path = public as $$
  select c.clinic_name, c.doctor_name, c.qualifications, c.address, c.phone, c.whatsapp,
         c.public_hours, c.public_about, c.public_services, c.public_map, c.public_review
  from public.clinic_settings c order by c.id limit 1
$$;
revoke all on function public.public_clinic_info() from public;
grant execute on function public.public_clinic_info() to anon, authenticated;

-- Sending feedback from the public page (with simple limits against spam)
drop function if exists public.submit_feedback(text, int, text, text, text, text, date);
create or replace function public.submit_feedback(p_kind text, p_rating int, p_message text, p_name text default null,
                                                  p_phone text default null, p_mr text default null, p_visit date default null,
                                                  p_tags text[] default '{}')
returns text language plpgsql security definer set search_path = public as $$
declare msg text := left(trim(coalesce(p_message, '')), 2000);
        tg text[] := coalesce((select array_agg(distinct left(trim(x), 40)) from unnest(coalesce(p_tags, '{}')) x where length(trim(x)) > 0), '{}');
begin
  if array_length(tg, 1) > 12 then tg := tg[1:12]; end if;
  if length(msg) < 2 and array_length(tg, 1) > 0 then msg := array_to_string(tg, ', '); end if;   -- only topics tapped
  if p_kind not in ('feedback', 'complaint', 'suggestion', 'compliment') then raise exception 'Please choose what this is about'; end if;
  if length(msg) < 2 then raise exception 'Please write a few words'; end if;
  if p_rating is not null and p_rating not between 1 and 5 then raise exception 'Rating must be 1 to 5 stars'; end if;
  if (select count(*) from public.feedback where created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'Too many messages right now. Please try again in a few minutes.';
  end if;
  if exists (select 1 from public.feedback where message = msg and created_at > now() - interval '1 hour') then
    return 'duplicate';   -- same text sent twice (double tap): keep one
  end if;
  insert into public.feedback (kind, rating, message, name, phone, mr, visit_date, tags)
  values (p_kind, p_rating, msg, nullif(left(trim(p_name), 80), ''), nullif(left(trim(p_phone), 30), ''),
          nullif(left(trim(p_mr), 20), ''), case when p_visit between current_date - 365 and current_date + 1 then p_visit end, tg);
  return 'ok';
end $$;
revoke all on function public.submit_feedback(text, int, text, text, text, text, date, text[]) from public;
grant execute on function public.submit_feedback(text, int, text, text, text, text, date, text[]) to anon, authenticated;

-- Tell the doctor (bell) when feedback arrives, if notifications.sql has been run
do $$ begin
  if to_regclass('public.notification_settings') is not null then
    insert into public.notification_settings (kind, enabled, roles) values ('feedback', true, '{doctor}') on conflict (kind) do nothing;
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

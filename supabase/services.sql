-- Clinic services (nutrition, gym training plans, packages …) sold at reception
-- Safe to run more than once. Run it in Supabase → SQL Editor, AFTER payments.sql.
--
-- • The doctor keeps the list in Settings → Services: name, price, how long a plan lasts, on/off.
-- • Reception (or the doctor) sells a service to a patient; it is saved as a payment
--   (Payments → Other charges) with the service attached, so it shows in receipts and the statement.
-- • Reception charges the doctor's price, unless the doctor allowed the price to vary for that service.

create table if not exists public.services (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(trim(name)) between 2 and 80),
  name_ur        text check (name_ur is null or length(name_ur) <= 80),
  category       text not null default 'other' check (category in ('nutrition', 'fitness', 'package', 'chronic', 'therapy', 'home', 'online', 'other')),
  price          numeric(10,2) not null default 0 check (price >= 0),
  price_flexible boolean not null default false,   -- reception may change the amount
  duration_days  int check (duration_days is null or duration_days between 1 and 730),
  description    text check (description is null or length(description) <= 300),
  active         boolean not null default false,
  sort           int not null default 100,
  created_at     timestamptz not null default now()
);
create unique index if not exists services_name_idx on public.services (lower(name));
alter table public.services enable row level security;
drop policy if exists "staff read services" on public.services;
create policy "staff read services" on public.services for select using (public.my_role() is not null);
drop policy if exists "doctor manages services" on public.services;
create policy "doctor manages services" on public.services for all using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');

-- Suggestions to start from: switched off, no price, until the doctor sets them up
insert into public.services (name, name_ur, category, duration_days, description, sort) values
  ('Nutrition consultation',         'غذائی مشاورہ',              'nutrition', null, 'One session: diet history, BMI and advice', 10),
  ('Personalised diet plan (1 month)','ذاتی ڈائٹ پلان (ایک ماہ)', 'nutrition', 30,   'Written diet plan with weekly follow-up', 11),
  ('Weight-loss programme (3 months)','وزن کم کرنے کا پروگرام',    'nutrition', 90,   'Diet plan, weigh-ins and progress reviews', 12),
  ('Gym personal training plan (1 month)', 'جم پرسنل ٹریننگ پلان', 'fitness',   30,   'Exercise plan made for the patient, for the gym', 20),
  ('Fitness assessment',             'فٹنس اسسمنٹ',               'fitness',   null, 'Body measurements, BMI, fitness tests', 21),
  ('Basic health check-up',          'بنیادی طبی معائنہ',          'package',   null, 'Consultation, vitals, BMI, sugar and basic advice', 30),
  ('Executive health check-up',      'مکمل طبی معائنہ',            'package',   null, 'Full check with labs and a written report', 31),
  ('Diabetes care plan (3 months)',  'ذیابیطس کیئر پلان',          'chronic',   90,   'Regular sugar and HbA1c checks, diet and follow-ups', 40),
  ('Blood pressure care plan (3 months)', 'بلڈ پریشر کیئر پلان',  'chronic',   90,   'BP monitoring, medication review and follow-ups', 41),
  ('Physiotherapy session',          'فزیوتھراپی سیشن',            'therapy',   null, null, 50),
  ('Home visit',                     'گھر پر وزٹ',                 'home',      null, 'Doctor or nurse visit at home', 60),
  ('Online consultation',            'آن لائن مشاورہ',             'online',    null, 'Video or WhatsApp consultation', 70),
  ('Lifestyle & stress counselling', 'طرزِ زندگی کونسلنگ',         'other',     null, null, 80)
on conflict do nothing;

-- Services are sold as payments: other_income gets the service and, for plans, an end date
alter table public.other_income add column if not exists service_id uuid references public.services (id) on delete set null;
alter table public.other_income add column if not exists valid_until date;
alter table public.other_income drop constraint if exists other_income_kind_check;
alter table public.other_income add constraint other_income_kind_check check (kind in ('dressing', 'injection', 'nebulisation', 'procedure', 'ecg', 'bp_sugar', 'lab_sample', 'certificate', 'daycare', 'walk_in_medicine', 'service', 'other'));
create index if not exists other_income_service_idx on public.other_income (service_id) where service_id is not null;
create index if not exists other_income_patient_idx on public.other_income (patient_id) where patient_id is not null;

-- Reception charges the doctor's price (unless it may vary) and the plan length comes from the service
create or replace function public.guard_service_sale() returns trigger language plpgsql security definer set search_path = public as $$
declare s public.services;
begin
  if new.service_id is null then return new; end if;
  select * into s from public.services where id = new.service_id;
  if not found then raise exception 'Service not found'; end if;
  if tg_op = 'INSERT' and not s.active and public.my_role() <> 'doctor' then raise exception 'This service is switched off'; end if;
  new.kind := 'service';
  new.description := coalesce(nullif(new.description, ''), s.name);
  if public.my_role() <> 'doctor' and not s.price_flexible then new.amount := s.price; end if;
  if new.amount is null or new.amount <= 0 then raise exception 'This service has no price yet. The doctor sets it in Settings → Services.'; end if;
  if s.duration_days is not null and new.valid_until is null then
    new.valid_until := (coalesce(new.received_at, now()) at time zone 'Asia/Karachi')::date + s.duration_days - 1;
  end if;
  return new;
end $$;
drop trigger if exists other_income_service on public.other_income;
create trigger other_income_service before insert or update of service_id, amount on public.other_income
  for each row execute function public.guard_service_sale();

-- A patient's services (any staff who can open the patient): name, dates, whether still running. No amounts.
create or replace function public.patient_services(p_patient uuid)
returns table (id uuid, service text, sold_at timestamptz, valid_until date, status text)
language sql stable security definer set search_path = public as $$
  select o.id, coalesce(s.name, o.description), o.received_at, o.valid_until, o.status
  from public.other_income o left join public.services s on s.id = o.service_id
  where o.patient_id = p_patient and o.kind = 'service' and public.my_role() is not null
  order by o.received_at desc
$$;
revoke all on function public.patient_services(uuid) from public, anon;
grant execute on function public.patient_services(uuid) to authenticated;

-- Tell the doctor when a service is sold (e.g. to prepare a diet plan), if notifications.sql has been run
do $$ begin
  if to_regclass('public.notification_settings') is not null then
    insert into public.notification_settings (kind, enabled, roles) values ('service_sold', true, '{doctor}') on conflict (kind) do nothing;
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

-- =====================================================================
--  The clinic's public page (clinic.html)
--    A page anyone can open (no login): open-now status and timings,
--    call / WhatsApp / directions, the doctors, services (prices only
--    if you choose), about, Giants Gym, social links and a button to
--    the feedback form. Fill it in from Settings → Public page.
--
--    The page can only READ what public_clinic_page() lists below.
--    Nothing else in the database is visible to it. No phone numbers
--    of patients or staff, no signatures.
--
--  Run in Supabase: SQL Editor → New query → paste → Run.
--  Run it after feedback.sql and services.sql. Safe to run again.
-- =====================================================================

alter table public.clinic_settings add column if not exists public_info jsonb not null default '{}'::jsonb;
-- public_info keys:
--   days        [1,2,3,4,5,6]          days open (0 = Sunday)
--   shifts      [["09:00","14:00"],["17:00","21:00"]]   up to two timings a day
--   show_prices true/false             show service prices
--   show_doctors true/false            show the doctors
--   gym_url     https://…/gym.html     Giants Gym's public page
--   show_gym    true/false             show the Giants Gym card (details read live from the gym app)
--   instagram, facebook, tiktok, youtube   links

create or replace function public.public_clinic_page()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c record; i jsonb; svc jsonb := '[]'::jsonb; docs jsonb := '[]'::jsonb; more jsonb;
begin
  select * into c from public.clinic_settings order by id limit 1;
  if not found then return null; end if;
  i := coalesce(to_jsonb(c) -> 'public_info', '{}'::jsonb);

  if to_regclass('public.services') is not null then
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object(
               'name', s.name, 'name_ur', s.name_ur, 'description', s.description, 'category', s.category,
               'price', case when ($1 ->> 'show_prices')::boolean then s.price end,
               'from', s.price_flexible, 'days', s.duration_days) order by s.sort, s.name), '[]'::jsonb)
      from public.services s where s.active $q$ into svc using i;
  end if;

  if coalesce((i ->> 'show_doctors')::boolean, true) then
    docs := jsonb_build_array(jsonb_build_object('name', c.doctor_name, 'quals', c.qualifications, 'lead', true));
    if to_regclass('public.doctor_details') is not null then
      execute $q$
        select coalesce(jsonb_agg(jsonb_build_object('name', coalesce(nullif(d.print_name, ''), p.full_name),
                 'quals', d.qualifications, 'specialty', d.specialty) order by p.full_name), '[]'::jsonb)
        from public.profiles p left join public.doctor_details d on d.staff_id = p.id
        where p.role = 'consultant' and p.active $q$ into more;
      docs := docs || coalesce(more, '[]'::jsonb);
    end if;
  end if;

  return jsonb_build_object(
    'clinic_name', c.clinic_name, 'doctor_name', c.doctor_name, 'qualifications', c.qualifications,
    'address', c.address, 'phone', c.phone, 'whatsapp', c.whatsapp,
    'hours', to_jsonb(c) ->> 'public_hours', 'about', to_jsonb(c) ->> 'public_about',
    'services_text', to_jsonb(c) ->> 'public_services', 'map', to_jsonb(c) ->> 'public_map', 'review', to_jsonb(c) ->> 'public_review',
    'days', i -> 'days', 'shifts', i -> 'shifts',
    'gym_url', i ->> 'gym_url', 'show_gym', coalesce((i ->> 'show_gym')::boolean, true), 'instagram', i ->> 'instagram', 'facebook', i ->> 'facebook', 'tiktok', i ->> 'tiktok', 'youtube', i ->> 'youtube',
    'services', svc, 'doctors', docs,
    -- the website front: headline, why-us points, photos, video, booking, PMDC number
    'site', jsonb_build_object('headline', i -> 'headline', 'subline', i -> 'subline', 'why', i -> 'why', 'photos', i -> 'photos',
      'video', i -> 'video', 'show_video', coalesce((i ->> 'show_video')::boolean, true), 'show_visit', coalesce((i ->> 'show_visit')::boolean, true),
      'reg_no', i -> 'reg_no'));
end $$;
revoke all on function public.public_clinic_page() from public;
grant execute on function public.public_clinic_page() to anon, authenticated;

-- Keep links tidy: only http(s) links are kept
create or replace function public.guard_public_info()
returns trigger language plpgsql as $$
declare k text;
begin
  foreach k in array array['gym_url', 'instagram', 'facebook', 'tiktok', 'youtube'] loop
    if coalesce(new.public_info ->> k, '') <> '' and (new.public_info ->> k) !~* '^https?://[^\s<>"]+$' then
      raise exception 'Links should start with https://';
    end if;
  end loop;
  if jsonb_typeof(new.public_info -> 'photos') = 'array' and jsonb_array_length(new.public_info -> 'photos') > 16 then
    raise exception 'Up to 16 photos';
  end if;
  return new;
end $$;
drop trigger if exists clinic_settings_public_info on public.clinic_settings;
create trigger clinic_settings_public_info before insert or update of public_info on public.clinic_settings
  for each row execute function public.guard_public_info();

-- Photos and video for the website (Settings → Public page → Website photos)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site-media', 'site-media', true, 26214400, array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists site_media_insert on storage.objects;
drop policy if exists site_media_update on storage.objects;
drop policy if exists site_media_delete on storage.objects;
create policy site_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'site-media' and (storage.foldername(name))[1] = 'site' and public.my_role() = 'doctor');
create policy site_media_update on storage.objects for update to authenticated
  using (bucket_id = 'site-media' and (storage.foldername(name))[1] = 'site' and public.my_role() = 'doctor');
create policy site_media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'site-media' and (storage.foldername(name))[1] = 'site' and public.my_role() = 'doctor');

-- Done. You should see "Success. No rows returned".

-- Giants Gym link: members' "Clinic consultation" requests from the gym app
-- Safe to run more than once. Run it in Supabase → SQL Editor.
--
-- • In the gym app (Settings → Giants Plus → Clinic app link) make a link key, then paste it
--   in this app: Settings → Giants Gym link.
-- • The key is kept here where only the doctor can read it (gym members' phone numbers come with
--   the requests, so reception and pharmacy never see them).
-- • The app then shows the requests under "Gym clients"; your reply reaches the member's gym app.

create table if not exists public.gym_link (
  id       int primary key default 1 check (id = 1),
  gym_key  text not null check (length(gym_key) between 20 and 200),
  saved_at timestamptz not null default now(),
  saved_by uuid default auth.uid()
);
alter table public.gym_link enable row level security;
drop policy if exists gym_link_doctor on public.gym_link;
create policy gym_link_doctor on public.gym_link for all to authenticated
  using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');
grant select, insert, update, delete on public.gym_link to authenticated;
grant all on public.gym_link to service_role;

notify pgrst, 'reload schema';

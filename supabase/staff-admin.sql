-- =====================================================================
--  Staff settings: the doctor is the administrator.
--    • The doctor can turn any staff member's access off or on.
--      Access off takes effect at once, even if they are signed in:
--      they can no longer see or change anything. Their past records stay.
--    • The doctor can change staff names and roles.
--    • New staff logins are added from the app through the
--      staff-admin function (see supabase/functions/staff-admin).
--  Paste this whole file into Supabase → SQL Editor → New query → Run.
--  Safe to run more than once.
-- =====================================================================

alter table public.profiles add column if not exists active boolean not null default true;
alter table public.profiles add column if not exists email  text;

-- Fill in the sign-in email of existing staff, for the staff list
update public.profiles p set email = u.email
  from auth.users u
 where u.id = p.id and p.email is distinct from u.email;

-- Staff whose access is off have no role, so every rule in the app shuts them out
create or replace function public.my_role()
returns text
language sql stable security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and active
$$;

-- Only the doctor changes staff details, and can't lock the clinic out
create or replace function public.guard_profile()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null then return new; end if;
  if public.my_role() is distinct from 'doctor' then
    raise exception 'Only the doctor can change staff details';
  end if;
  if new.id is distinct from old.id or new.email is distinct from old.email then
    raise exception 'The sign-in email can’t be changed here';
  end if;
  if new.id = auth.uid() and (not new.active or new.role <> 'doctor') then
    raise exception 'You can’t turn off your own access or change your own role';
  end if;
  if old.role = 'doctor' and old.active and (not new.active or new.role <> 'doctor')
     and not exists (select 1 from public.profiles where role = 'doctor' and active and id <> old.id) then
    raise exception 'The clinic needs at least one doctor with access';
  end if;
  if length(trim(new.full_name)) = 0 then
    raise exception 'Enter a name';
  end if;
  new.full_name := trim(new.full_name);
  return new;
end
$$;

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard
  before update on public.profiles
  for each row execute function public.guard_profile();

drop policy if exists "doctor updates staff" on public.profiles;
create policy "doctor updates staff" on public.profiles
  for update to authenticated
  using (public.my_role() = 'doctor') with check (public.my_role() = 'doctor');

-- Changes to staff are kept in the change log
drop trigger if exists profiles_audit on public.profiles;
create trigger profiles_audit after update on public.profiles
  for each row execute function public.write_audit();

-- Each person can always check their own access, so the app can tell them it was turned off
create or replace function public.my_access()
returns table (active boolean, role text)
language sql stable security definer
set search_path = public
as $$
  select p.active, p.role from public.profiles p where p.id = auth.uid()
$$;
revoke all on function public.my_access() from public, anon;
grant execute on function public.my_access() to authenticated;

-- =====================================================================
--  Done. You should see "Success. No rows returned".
-- =====================================================================

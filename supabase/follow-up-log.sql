-- =====================================================================
--  Follow-up reminder log
--  Records each WhatsApp reminder sent from the Follow-ups screen,
--  so everyone can see who was already messaged, when, and by whom.
--  Paste into Supabase → SQL Editor → New query → Run. Run it once.
-- =====================================================================

create table if not exists public.follow_up_contacts (
  id            uuid primary key default gen_random_uuid(),
  visit_id      uuid not null references public.visits (id) on delete cascade,
  contacted_by  uuid default auth.uid() references public.profiles (id),
  contacted_at  timestamptz not null default now(),
  method        text not null default 'whatsapp'
);
create index if not exists follow_up_contacts_visit_idx on public.follow_up_contacts (visit_id);

alter table public.follow_up_contacts enable row level security;

drop policy if exists "staff read reminders" on public.follow_up_contacts;
create policy "staff read reminders" on public.follow_up_contacts
  for select to authenticated using (public.my_role() is not null);

drop policy if exists "doctor or reception log reminders" on public.follow_up_contacts;
create policy "doctor or reception log reminders" on public.follow_up_contacts
  for insert to authenticated
  with check (public.my_role() in ('doctor', 'receptionist') and contacted_by = auth.uid());

-- Done. You should see "Success. No rows returned".

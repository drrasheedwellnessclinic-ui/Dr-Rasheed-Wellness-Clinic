-- =====================================================================
--  WhatsApp message log
--  Records each message sent from the WhatsApp screen (who it went to,
--  what it said, who sent it), so you can see recent announcements.
--  Paste into Supabase → SQL Editor → New query → Run. Run it once.
-- =====================================================================

create table if not exists public.whatsapp_messages (
  id           uuid primary key default gen_random_uuid(),
  campaign_id  uuid not null,
  patient_id   uuid references public.patients (id) on delete cascade,
  phone        text not null,
  body         text not null,
  sent_by      uuid default auth.uid() references public.profiles (id),
  sent_at      timestamptz not null default now()
);
create index if not exists whatsapp_messages_campaign_idx on public.whatsapp_messages (campaign_id);
create index if not exists whatsapp_messages_patient_idx  on public.whatsapp_messages (patient_id);

alter table public.whatsapp_messages enable row level security;

drop policy if exists "doctor reads messages" on public.whatsapp_messages;
create policy "doctor reads messages" on public.whatsapp_messages
  for select to authenticated using (public.my_role() = 'doctor');

drop policy if exists "doctor logs messages" on public.whatsapp_messages;
create policy "doctor logs messages" on public.whatsapp_messages
  for insert to authenticated
  with check (public.my_role() = 'doctor' and sent_by = auth.uid());

-- Done. You should see "Success. No rows returned".

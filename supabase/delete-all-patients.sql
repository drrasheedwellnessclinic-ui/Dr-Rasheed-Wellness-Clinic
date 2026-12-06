-- =====================================================================
--  DELETE ALL PATIENTS — this cannot be undone.
--
--  Removes every patient and everything linked to them: visits,
--  prescriptions, follow-up reminders, WhatsApp message records, and
--  their entries in the change log. MR numbers start again at DRW-00001.
--
--  Kept: staff logins, clinic details, signature, daily target,
--  medicine list, and tasks.
--
--  Paste into Supabase → SQL Editor → New query → Run.
-- =====================================================================

do $$
begin
  -- Tables added by later setup files are cleared only if they exist
  if to_regclass('public.follow_up_contacts') is not null then
    execute 'delete from public.follow_up_contacts';
  end if;
  if to_regclass('public.whatsapp_messages') is not null then
    execute 'delete from public.whatsapp_messages';
  end if;

  delete from public.prescription_items;
  delete from public.visits;
  delete from public.patients;
  delete from public.audit_log where table_name in ('patients', 'visits', 'prescription_items');

  -- Next patient registered gets DRW-00001
  alter table public.patients alter column mr_number restart with 1;
end $$;

-- Check: all three should be 0
select (select count(*) from public.patients)           as patients,
       (select count(*) from public.visits)             as visits,
       (select count(*) from public.prescription_items) as prescription_items;

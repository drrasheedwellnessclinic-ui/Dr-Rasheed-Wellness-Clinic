-- =====================================================================
--  Adds a place to keep the doctor's signature for printed prescriptions.
--  Paste into Supabase → SQL Editor → New query → Run. Run it once.
--  The signature itself is uploaded from the app: Clinic details → Signature.
-- =====================================================================

alter table public.clinic_settings add column if not exists signature text;

-- Done. You should see "Success. No rows returned".

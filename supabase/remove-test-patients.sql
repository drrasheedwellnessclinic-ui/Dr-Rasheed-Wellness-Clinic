-- =====================================================================
--  Removes all test patients (names ending in "(test)") and their visits,
--  prescriptions and reminders. Real patients are not touched.
-- =====================================================================

delete from public.prescription_items
 where visit_id in (select v.id from public.visits v join public.patients p on p.id = v.patient_id
                     where p.full_name like '%(test)');

delete from public.visits
 where patient_id in (select id from public.patients where full_name like '%(test)');

delete from public.patients where full_name like '%(test)';

select count(*) as test_patients_left from public.patients where full_name like '%(test)';

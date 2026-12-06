-- =====================================================================
--  Lets the doctor delete patients from inside the app
--  (Patients → patient record → Delete patient, or select several).
--  Deletes the patient's details, visits, vitals, prescriptions,
--  follow-up reminders and WhatsApp message records, and removes them
--  from the change log. Only a note of how many were deleted and their
--  MR numbers is kept. Only the doctor can do this.
--  Paste into Supabase → SQL Editor → New query → Run. Run it once.
-- =====================================================================

create or replace function public.delete_patients(p_ids uuid[])
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_ids uuid[];
  i_ids uuid[];
  mrs   bigint[];
  n     integer;
begin
  if public.my_role() is distinct from 'doctor' then
    raise exception 'Only the doctor can delete patients';
  end if;

  select coalesce(array_agg(id), '{}') into v_ids from public.visits where patient_id = any(p_ids);
  select coalesce(array_agg(id), '{}') into i_ids from public.prescription_items where visit_id = any(v_ids);
  select coalesce(array_agg(mr_number order by mr_number), '{}') into mrs from public.patients where id = any(p_ids);

  -- Visits take their prescriptions and reminders with them; WhatsApp records go with the patient
  delete from public.visits where id = any(v_ids);
  delete from public.patients where id = any(p_ids);
  get diagnostics n = row_count;

  -- Remove the deleted patients' details from the change log, keep only a short note
  delete from public.audit_log where row_id = any(p_ids) or row_id = any(v_ids) or row_id = any(i_ids);
  if n > 0 then
    insert into public.audit_log (user_id, table_name, action, new_data)
    values (auth.uid(), 'patients', 'PURGE', jsonb_build_object('patients_deleted', n, 'mr_numbers', to_jsonb(mrs)));
  end if;

  return n;
end
$$;

revoke all on function public.delete_patients(uuid[]) from public, anon;
grant execute on function public.delete_patients(uuid[]) to authenticated;

-- Done. You should see "Success. No rows returned".

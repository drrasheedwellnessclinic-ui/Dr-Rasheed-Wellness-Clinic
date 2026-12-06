-- =====================================================================
--  Test patients for trying out records and follow-ups
--
--  BEFORE RUNNING: on the line that says  my_number text := ...
--  replace 03XXXXXXXXX with YOUR OWN WhatsApp number (e.g. 03001234567).
--  Every test patient gets your number, so test reminders only ever
--  reach you, never a stranger.
--
--  All test patients have "(test)" after their name.
--  To remove them later, run remove-test-patients.sql.
-- =====================================================================

do $$
declare
  my_number text := '03XXXXXXXXX';          -- <<< put your own WhatsApp number here
  t date := public.clinic_today();
  p uuid;
  v uuid;
begin
  if my_number like '%X%' then
    raise exception 'First replace 03XXXXXXXXX with your own WhatsApp number, then run again.';
  end if;

  if exists (select 1 from public.patients where full_name like '%(test)') then
    raise exception 'Test patients are already added. Run remove-test-patients.sql first if you want to add them again.';
  end if;

  -- 1. Bilal: high blood pressure, follow-up 5 days OVERDUE
  insert into public.patients (full_name, phone, age, sex) values ('Bilal Ahmed (test)', my_number, 45, 'M') returning id into p;
  insert into public.visits (patient_id, visit_date, status, complaint, bp, temperature, weight, diagnosis, advice, follow_up)
  values (p, t - 30, 'done', 'Headaches for 2 weeks, high BP on home check', '158/96', '98.4', '82',
          'Hypertension, stage 2', 'Low-salt diet, walk 30 minutes daily, check BP at home twice a week', t - 5)
  returning id into v;
  insert into public.prescription_items (visit_id, position, medicine, frequency, days, instructions, dispense_status) values
    (v, 0, 'Amlodipine 5 mg tab', '1-0-0', '30', 'After breakfast', 'given');

  -- 2. Usman: diabetes, two earlier visits, follow-up 30 days OVERDUE
  insert into public.patients (full_name, phone, age, sex) values ('Usman Tariq (test)', my_number, 58, 'M') returning id into p;
  insert into public.visits (patient_id, visit_date, status, complaint, bp, temperature, weight, diagnosis, advice, follow_up)
  values (p, t - 150, 'done', 'Excess thirst, frequent urination', '134/86', '98.2', '91',
          'Type 2 diabetes, newly diagnosed', 'Diabetic diet, avoid sugary drinks', t - 90)
  returning id into v;
  insert into public.prescription_items (visit_id, position, medicine, frequency, days, instructions, dispense_status) values
    (v, 0, 'Metformin 500 mg tab', '1-0-1', '60', 'With meals', 'given');
  insert into public.visits (patient_id, visit_date, status, complaint, bp, temperature, weight, diagnosis, advice, follow_up)
  values (p, t - 60, 'done', 'Routine review, fasting sugar 168 mg/dL', '130/84', '98.4', '89',
          'Type 2 diabetes, not yet controlled', 'Get HbA1c done before next visit', t - 30)
  returning id into v;
  insert into public.prescription_items (visit_id, position, medicine, frequency, days, instructions, dispense_status) values
    (v, 0, 'Metformin 500 mg tab', '1-1-1', '30', 'With meals', 'given');

  -- 3. Sana: anaemia, follow-up DUE TODAY
  insert into public.patients (full_name, phone, age, sex) values ('Sana Malik (test)', my_number, 32, 'F') returning id into p;
  insert into public.visits (patient_id, visit_date, status, complaint, bp, temperature, weight, diagnosis, advice, follow_up)
  values (p, t - 14, 'done', 'Tiredness, breathless on stairs', '108/70', '98.6', '54',
          'Iron deficiency anaemia', 'Iron-rich diet; repeat CBC before follow-up', t)
  returning id into v;
  insert into public.prescription_items (visit_id, position, medicine, frequency, days, instructions, dispense_status) values
    (v, 0, 'Ferrous sulphate 200 mg tab', '1-0-0', '30', 'Empty stomach with water', 'given'),
    (v, 1, 'Folic acid 5 mg tab', '1-0-0', '30', '', 'given');

  -- 4. Ayesha: UTI, follow-up in 3 days (UPCOMING)
  insert into public.patients (full_name, phone, age, sex) values ('Ayesha Siddiqui (test)', my_number, 27, 'F') returning id into p;
  insert into public.visits (patient_id, visit_date, status, complaint, bp, temperature, weight, diagnosis, advice, follow_up)
  values (p, t - 7, 'done', 'Burning urination, lower abdominal pain', '112/72', '100.2', '58',
          'Urinary tract infection', 'Drink 8–10 glasses of water daily', t + 3)
  returning id into v;
  insert into public.prescription_items (visit_id, position, medicine, frequency, days, instructions, dispense_status) values
    (v, 0, 'Ciprofloxacin 500 mg tab', '1-0-1', '5', 'After food', 'given'),
    (v, 1, 'Paracetamol 500 mg tab', '1-1-1', '3', 'If fever', 'given');

  -- 5. Hamza (child): tonsillitis, follow-up in 2 days (UPCOMING)
  insert into public.patients (full_name, phone, age, sex) values ('Hamza Qureshi (test)', my_number, 8, 'M') returning id into p;
  insert into public.visits (patient_id, visit_date, status, complaint, bp, temperature, weight, diagnosis, advice, follow_up)
  values (p, t - 5, 'done', 'Sore throat and fever for 3 days', '', '101.8', '25',
          'Acute tonsillitis', 'Warm fluids, soft diet, rest', t + 2)
  returning id into v;
  insert into public.prescription_items (visit_id, position, medicine, frequency, days, instructions, dispense_status) values
    (v, 0, 'Amoxicillin 250 mg/5 ml syrup', '1-1-1', '7', '5 ml after food', 'given');

  -- 6. Rukhsana: BP and diabetes, follow-up in 10 days (UPCOMING)
  insert into public.patients (full_name, phone, age, sex) values ('Rukhsana Bibi (test)', my_number, 66, 'F') returning id into p;
  insert into public.visits (patient_id, visit_date, status, complaint, bp, temperature, weight, diagnosis, advice, follow_up)
  values (p, t - 45, 'done', 'Routine review, occasional dizziness', '146/90', '98.4', '70',
          'Hypertension with type 2 diabetes', 'Regular meals, do not skip doses', t + 10)
  returning id into v;
  insert into public.prescription_items (visit_id, position, medicine, frequency, days, instructions, dispense_status) values
    (v, 0, 'Amlodipine 5 mg tab', '1-0-0', '60', 'Morning', 'given'),
    (v, 1, 'Metformin 500 mg tab', '1-0-1', '60', 'With meals', 'given');

  -- 7. Nadia: was due for follow-up but CAME BACK, so she should NOT be in Follow-ups
  insert into public.patients (full_name, phone, age, sex) values ('Nadia Hussain (test)', my_number, 50, 'F') returning id into p;
  insert into public.visits (patient_id, visit_date, status, complaint, bp, temperature, weight, diagnosis, advice, follow_up)
  values (p, t - 20, 'done', 'Right knee pain on walking', '128/82', '98.4', '74',
          'Osteoarthritis, right knee', 'Knee exercises, avoid squatting', t - 10)
  returning id into v;
  insert into public.prescription_items (visit_id, position, medicine, frequency, days, instructions, dispense_status) values
    (v, 0, 'Ibuprofen 400 mg tab', '1-0-1', '7', 'After food', 'given');
  insert into public.visits (patient_id, visit_date, status, complaint, bp, temperature, weight, diagnosis, advice, follow_up)
  values (p, t - 9, 'done', 'Knee pain better', '126/80', '98.4', '73',
          'Osteoarthritis, right knee, improving', 'Continue exercises', null);

  -- 8. Kamran: migraine, no follow-up needed
  insert into public.patients (full_name, phone, age, sex) values ('Kamran Javed (test)', my_number, 39, 'M') returning id into p;
  insert into public.visits (patient_id, visit_date, status, complaint, bp, temperature, weight, diagnosis, advice, follow_up)
  values (p, t - 3, 'done', 'One-sided throbbing headache with nausea', '122/80', '98.4', '76',
          'Migraine without aura', 'Regular sleep, avoid skipping meals', null)
  returning id into v;
  insert into public.prescription_items (visit_id, position, medicine, frequency, days, instructions, dispense_status) values
    (v, 0, 'Naproxen 500 mg tab', 'As needed', '5', 'At start of headache, after food', 'given');
end $$;

-- Check: lists the 8 test patients with their MR numbers
select 'DRW-' || lpad(mr_number::text, 5, '0') as mr, full_name, phone
  from public.patients where full_name like '%(test)' order by mr_number;

ALTER TABLE classes DROP COLUMN teacher_id;
ALTER TABLE schedule_sessions DROP COLUMN teacher_id;
ALTER TABLE employee_profiles DROP COLUMN verified_toeic_score, DROP COLUMN specializations,
  ADD CONSTRAINT employee_profiles_admin_profile CHECK (profile_type = 'EMPLOYEE');

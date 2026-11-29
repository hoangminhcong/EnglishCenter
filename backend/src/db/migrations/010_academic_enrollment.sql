-- Academic HTTP codes use a shared sequence for portal and staff-created students.
CREATE SEQUENCE academic_student_number;
SELECT setval('academic_student_number', coalesce(max(substring(student_code from '^HV-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false)
FROM student_profiles;
CREATE SEQUENCE academic_enrollment_number;
SELECT setval('academic_enrollment_number', coalesce(max(substring(enrollment_code from '^ENR-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false)
FROM enrollments;

CREATE FUNCTION academic_code(prefix text, seq regclass, width integer) RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT prefix || '-' || to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh','YYYY') || '-' ||
    lpad(n,greatest(width,length(n)),'0') FROM (SELECT nextval(seq)::text AS n) seq_value
$$;
ALTER TABLE student_profiles ALTER COLUMN student_code SET DEFAULT academic_code('HV','academic_student_number',6);
ALTER TABLE enrollments ALTER COLUMN enrollment_code SET DEFAULT academic_code('ENR','academic_enrollment_number',4);
ALTER TABLE student_profiles
  ADD COLUMN created_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  ADD COLUMN status_changed_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT;
CREATE INDEX idx_academic_student_phone ON student_profiles(crm_phone(phone)) WHERE is_active AND deleted_at IS NULL;
CREATE INDEX idx_academic_student_email ON student_profiles(lower(trim(email))) WHERE is_active AND deleted_at IS NULL;

CREATE VIEW academic_student_records AS
SELECT s.id,s.branch_id,s.created_by_user_id AS owner_id,e.department_id,
  jsonb_strip_nulls(jsonb_build_object(
    'id',s.id,'userAccountId',s.user_id,'studentCode',s.student_code,'fullName',s.full_name,'phone',s.phone,
    'email',s.email,'dateOfBirth',s.date_of_birth,'schoolOrWork',s.school_or_work,'branchId',b.code,'branchName',b.name,
    'currentCourseId',s.current_course_id,'currentCourseName',k.name,'currentClassId',s.current_class_id,'currentClassCode',c.class_code,
    'entryScore',jsonb_build_object('lc',s.entry_lc_score,'rc',s.entry_rc_score,'total',s.entry_total_score),
    'goalScore',jsonb_build_object('lc',s.goal_lc_score,'rc',s.goal_rc_score,'total',s.goal_total_score),
    'commitmentSummary',s.commitment_summary,'learningStatus',lower(s.status),'expectedStartMonth',s.expected_start_month,
    'sourceRegistrationId',s.source_registration_id,'note',s.note,'createdAt',s.created_at,'updatedAt',s.updated_at)) AS data
FROM student_profiles s JOIN branches b ON b.id=s.branch_id LEFT JOIN course_catalogs k ON k.id=s.current_course_id
LEFT JOIN classes c ON c.id=s.current_class_id LEFT JOIN employee_profiles e ON e.user_id=s.created_by_user_id
WHERE s.is_active AND s.deleted_at IS NULL;

ALTER TABLE enrollments ADD COLUMN previous_enrollment_id UUID REFERENCES enrollments(id) ON DELETE RESTRICT;

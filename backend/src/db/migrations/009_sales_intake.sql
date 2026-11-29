-- Keep the original public inquiry alongside its normalized CRM fields.
ALTER TABLE leads ADD COLUMN intake_details JSONB;

CREATE FUNCTION crm_phone(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT regexp_replace(regexp_replace(value, '[[:space:]().-]', '', 'g'), '^[+]?84([0-9]{9})$', '0\1')
$$;
CREATE INDEX idx_leads_normalized_phone ON leads (crm_phone(phone)) WHERE is_active AND deleted_at IS NULL;
CREATE INDEX idx_leads_normalized_email ON leads (lower(trim(email))) WHERE is_active AND deleted_at IS NULL;

CREATE FUNCTION crm_status(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT replace(initcap(replace(value, '_', ' ')), ' ', '')
$$;

CREATE SEQUENCE sales_registration_number;
SELECT setval('sales_registration_number', COALESCE(MAX(substring(registration_code from '^REG-[0-9]{4}-([0-9]+)$')::bigint), 0) + 1, false)
FROM course_registrations;

CREATE VIEW sales_lead_records AS
SELECT l.id, l.assigned_sale_id AS owner_id, e.department_id, l.preferred_branch_id AS branch_id,
  l.updated_at, l.phone, l.email, jsonb_strip_nulls(jsonb_build_object(
    'id',l.id,'fullName',l.full_name,'phone',l.phone,'email',l.email,'facebookUrl',l.facebook_url,
    'schoolOrWork',l.school_or_work,'learningNeed',l.learning_need,'currentLevelNote',l.current_level_note,
    'targetGoalNote',l.target_goal_note,'preferredContactTime',l.preferred_contact_time,'interestedCourseIds',l.interested_course_ids,
    'preferredBranchId',b.code,'interestedClassId',l.interested_class_id,'source',lower(replace(l.source,'_','-')),
    'consentSummary',l.consent_summary,'assignedSaleId',COALESCE(l.assigned_sale_id::text,''),'status',crm_status(l.status),
    'createdAt',l.created_at,'updatedAt',l.updated_at)) AS data
FROM leads l LEFT JOIN branches b ON b.id=l.preferred_branch_id LEFT JOIN employee_profiles e ON e.user_id=l.assigned_sale_id
WHERE l.is_active AND l.deleted_at IS NULL;

CREATE VIEW sales_registration_records AS
SELECT r.id,r.lead_id,r.sale_id AS owner_id,e.department_id,r.branch_id,r.updated_at,
  jsonb_strip_nulls(jsonb_build_object('id',r.id,'leadId',r.lead_id,'registrationCode',r.registration_code,
    'courseId',r.course_id,'branchId',b.code,'classId',r.class_id,'saleId',r.sale_id,'scoreGoal',r.score_goal,
    'commitment',r.commitment,'estimatedTuition',r.estimated_tuition,'status',crm_status(r.status),'reviewerNote',r.reviewer_note,
    'createdAt',r.created_at,'updatedAt',r.updated_at,'submittedAt',r.submitted_at,
    'snapshot',jsonb_build_object('capturedAt',s.captured_at,'courseCode',s.course_code,'courseName',s.course_name,
      'targetOutcomeLabel',s.target_outcome_label,'branchName',s.branch_name,'classCode',s.class_code,'className',s.class_name,
      'classScheduleSummary',s.class_schedule_summary,'classStartDate',s.class_start_date,'listedTuitionVnd',s.listed_tuition_vnd,
      'policyCode',s.policy_code,'discountProgramName',s.discount_program_name,'discountAmountVnd',s.discount_amount_vnd,
      'netEstimatedTuitionVnd',s.net_estimated_tuition_vnd,'scaleVersionCode',s.scale_version_code))) AS data
FROM course_registrations r JOIN branches b ON b.id=r.branch_id LEFT JOIN employee_profiles e ON e.user_id=r.sale_id
LEFT JOIN registration_snapshots s ON s.registration_id=r.id WHERE r.is_active AND r.deleted_at IS NULL;

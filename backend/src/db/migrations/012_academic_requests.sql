CREATE SEQUENCE academic_request_number;
SELECT setval('academic_request_number',coalesce(max(substring(request_code from '^REQ-ACA-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false) FROM student_academic_requests;
ALTER TABLE student_academic_requests ALTER COLUMN request_code SET DEFAULT academic_code('REQ-ACA','academic_request_number',4);
ALTER TABLE student_academic_requests ADD COLUMN contact TEXT;
CREATE SEQUENCE teaching_request_number;
SELECT setval('teaching_request_number',coalesce(max(substring(request_code from '^TRQ-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false) FROM teaching_schedule_requests;
ALTER TABLE teaching_schedule_requests ALTER COLUMN request_code SET DEFAULT academic_code('TRQ','teaching_request_number',4);
CREATE INDEX idx_teaching_request_class ON teaching_schedule_requests(class_id,status);

CREATE VIEW academic_request_records AS
SELECT r.id,s.branch_id,s.owner_id,s.department_id,r.submitted_at,r.contact,
  jsonb_strip_nulls(jsonb_build_object('id',r.id,'requestCode',r.request_code,'studentId',s.id,'studentCode',s.data->>'studentCode',
    'studentName',s.data->>'fullName','studentPhone',s.data->>'phone','enrollmentId',r.enrollment_id,
    'currentCourseId',k.id,'currentCourseName',k.name,'currentClassId',c.id,'currentClassCode',c.class_code,
    'targetClassId',t.id,'targetClassCode',t.class_code,'requestType',lower(r.request_type),'reason',r.reason,
    'detailNote',r.detail_note,'effectiveDate',r.effective_date,'holdUntilDate',r.hold_until_date,'status',crm_status(r.status),
    'submittedAt',r.submitted_at,'reviewedByUserId',u.id,'reviewedByName',coalesce(e.full_name,u.username),
    'reviewedAt',r.reviewed_at,'resolutionNote',r.resolution_note)) AS data
FROM student_academic_requests r JOIN academic_student_records s ON s.id=r.student_id JOIN course_catalogs k ON k.id=r.current_course_id
LEFT JOIN classes c ON c.id=r.current_class_id LEFT JOIN classes t ON t.id=r.target_class_id
LEFT JOIN user_accounts u ON u.id=r.reviewed_by_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id
WHERE r.request_type<>'SUPPORT';

CREATE VIEW teaching_request_records AS
SELECT r.id,r.class_id,c.branch_id,t.user_id AS owner_id,t.department_id,r.requested_at,
  jsonb_strip_nulls(jsonb_build_object('id',r.id,'requestCode',r.request_code,'classId',c.id,'classCode',c.class_code,
    'className',c.class_name,'courseId',k.id,'courseName',k.name,'branchId',b.code,'branchName',b.name,
    'teacherId',t.user_id,'teacherCode',t.employee_code,'teacherName',t.full_name,'studyDays',r.study_days,
    'startTime',r.start_time,'endTime',r.end_time,'startDate',r.start_date,'note',r.note,'status',crm_status(r.status),
    'requestedAt',r.requested_at,'reviewedByName',coalesce(e.full_name,u.username),'reviewedAt',r.reviewed_at,
    'reviewNote',r.review_note)) AS data
FROM teaching_schedule_requests r JOIN classes c ON c.id=r.class_id JOIN course_catalogs k ON k.id=c.course_id
JOIN branches b ON b.id=c.branch_id JOIN employee_profiles t ON t.id=r.teacher_id
LEFT JOIN user_accounts u ON u.id=r.reviewed_by_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id;

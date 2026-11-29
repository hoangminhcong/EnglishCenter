import { pool, type DbClient } from '../../config/db.ts';

type Score = { lc: number; rc: number; total: number };
type Profile = { id: string; entryScore: Score; goalScore: Score };
type Resource = { id: string; title: string; kind: 'PDF' | 'Audio' | 'Video' | 'Link'; url: string; lessonId?: string };

export async function profile(userId: string, db: DbClient = pool) {
  return (await db.query<{ student: Profile; currentClassId: string | null }>(`SELECT s.current_class_id AS "currentClassId",
    jsonb_strip_nulls(jsonb_build_object('id',s.id,'studentCode',s.student_code,'fullName',s.full_name,
      'email',coalesce(s.email,u.email),'phone',s.phone,'dateOfBirth',s.date_of_birth,'schoolOrWork',s.school_or_work,
      'branchName',b.name,'learningStatus',lower(s.status),'commitmentSummary',s.commitment_summary,
      'entryScore',jsonb_build_object('lc',s.entry_lc_score,'rc',s.entry_rc_score,'total',s.entry_total_score),
      'goalScore',jsonb_build_object('lc',s.goal_lc_score,'rc',s.goal_rc_score,'total',s.goal_total_score))) AS student
    FROM student_profiles s JOIN user_accounts u ON u.id=s.user_id JOIN branches b ON b.id=s.branch_id
    WHERE s.user_id=$1 AND s.is_active AND s.deleted_at IS NULL`, [userId])).rows[0];
}

export async function classInfo(id: string, db: DbClient = pool) {
  return (await db.query<{ id: string; courseId: string }>(`SELECT c.id,c.class_code AS "classCode",k.id AS "courseId",k.name AS "courseName",
    coalesce(t.full_name,'Chưa phân công') AS "teacherName",b.name AS "branchName",c.study_days AS "scheduleDays",
    c.start_time || ' – ' || c.end_time AS "scheduleTime",coalesce(c.room_label,'') AS "roomName",
    c.start_date::text AS "startDate",coalesce(c.end_date,s.last_date,c.start_date)::text AS "endDate",
    greatest(coalesce(s.weeks,0),1+(coalesce(c.end_date,s.last_date,c.start_date)-c.start_date)/7) AS "totalWeeks",
    s.total AS "totalSessions"
    FROM classes c JOIN course_catalogs k ON k.id=c.course_id JOIN branches b ON b.id=c.branch_id
    LEFT JOIN employee_profiles t ON t.id=c.teacher_id CROSS JOIN LATERAL (
      SELECT count(*)::int AS total,max(session_date) AS last_date,max(week_index) AS weeks
      FROM schedule_sessions WHERE class_id=c.id AND status<>'CANCELLED'
    ) s WHERE c.id=$1 AND c.is_active AND c.deleted_at IS NULL AND c.status<>'CANCELLED'`, [id])).rows[0] ?? null;
}

export async function lessons(classId: string, studentId: string, db: DbClient = pool) {
  type Lesson = { id: string; weekIndex: number; date: string; sessionNumber: number; type: string; title: string;
    resources: Resource[]; attendanceId?: string; teacherStatus?: string; attendanceNote?: string };
  return (await db.query<{ data: Lesson }>(`SELECT jsonb_strip_nulls(jsonb_build_object(
    'id',s.id,'learningPlanId',coalesce(p.id,v.id,s.id),'sessionNumber',s."sessionNumber",'weekIndex',s."weekIndex"-1,
    'date',s."sessionDate",'type',s."activityType",'title',coalesce(p."topicTitle",s."officialTitle"),
    'lcContent',coalesce(p."lcContent",template.data->>'lcSummary',''),'rcContent',coalesce(p."rcContent",template.data->>'rcSummary',''),
    'startTime',s."startTime",'endTime',s."endTime",'roomName',s."roomLabel",'teacherName',s."teacherName",
    'sessionStatus',CASE WHEN p."completionStatus"='completed' THEN 'completed' ELSE lower(raw.status) END,
    'learningObjectives',coalesce(p."learningObjectives",template.data->>'learningObjectives'),'homeworkSummary',p."homeworkBrief",
    'resources',coalesce(links.items,'[]'::jsonb),'attendanceId',a.id,'teacherStatus',crm_status(a.status),'attendanceNote',a.note
    )) AS data FROM teaching_sessions s JOIN schedule_sessions raw ON raw.id=s.id JOIN classes c ON c.id=s."classId"
    LEFT JOIN course_syllabus_versions v ON v.id=c.syllabus_version_id
    LEFT JOIN LATERAL (SELECT data FROM jsonb_array_elements(v.sessions) AS item(data)
      WHERE data->>'sessionNumber'=s."sessionNumber"::text LIMIT 1) template ON true
    LEFT JOIN teaching_plans p ON p."sessionId"=s.id AND p."classId"=s."classId"
    LEFT JOIN attendance_records a ON a.session_id=s.id AND a.class_id=s."classId" AND a.student_id=$2
    LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('id',s.id::text||'-'||n,'lessonId',s.id,
      'title','Tài liệu '||n,'kind','Link','url',url) ORDER BY n) AS items
      FROM jsonb_array_elements_text(coalesce(p."materialLinks",template.data->'teachingMaterials'))
      WITH ORDINALITY AS link(url,n)) links ON true
    WHERE s."classId"=$1 ORDER BY s."sessionDate",s."startTime",s."sessionNumber"`, [classId, studentId])).rows.map(row => row.data);
}

export async function assignments(classId: string, studentId: string, db: DbClient = pool) {
  type Assignment = { id: string; lessonId: string; assignedDate: string; dueDate: string;
    submission: { status: string }; isClosed: boolean; parts: { key: string; label: string; maxQuestions: number }[] | null };
  return (await db.query<{ data: Assignment }>(`SELECT jsonb_strip_nulls(jsonb_build_object(
    'id',a.id,'lessonId',a."sessionId",'sessionNumber',a."sessionNumber",'weekIndex',s."weekIndex"-1,
    'code',a.code,'title',a.title,'instructions',a.instructions,'attachmentUrl',a."attachmentUrl",
    'submissionFormat',a."submissionFormat",'maxScore',a."maxScore",'isClosed',a.status='closed' OR NOT target.eligible,
    'assignedDate',a."assignedDate",'dueDate',a."dueAt",'isDemoTest',a."isDemoTest")) || jsonb_build_object(
    'parts',CASE WHEN jsonb_typeof(a."partMaxQuestions"->'lc')='number'
      AND jsonb_typeof(a."partMaxQuestions"->'rc')='number' THEN jsonb_build_array(
      jsonb_build_object('key','lc','label','Listening','maxQuestions',a."partMaxQuestions"->'lc'),
      jsonb_build_object('key','rc','label','Reading','maxQuestions',a."partMaxQuestions"->'rc')) END,
    'submission',coalesce(r.data,jsonb_build_object('assignmentId',a.id,'studentId',$2::uuid,'status','todo'))) AS data
    FROM teaching_assignments a JOIN teaching_sessions s ON s.id=a."sessionId" AND s."classId"=a."classId"
    CROSS JOIN LATERAL (SELECT a."targetScope"='whole_class' OR $2::uuid=ANY(a."targetStudentIds") AS eligible) target
    LEFT JOIN assignment_submissions sub ON sub.assignment_id=a.id AND sub.class_id=a."classId" AND sub.student_id=$2
    LEFT JOIN student_submission_results r ON r.id=sub.id
    WHERE a."classId"=$1 AND (target.eligible OR sub.status<>'NOT_SUBMITTED')
    ORDER BY a."assignedDate",a."dueAt",a.id`, [classId, studentId])).rows.map(row => row.data);
}

export async function resources(classId: string, courseId: string, db: DbClient = pool) {
  return (await db.query<Resource>(`SELECT id,title,file_url AS url,true AS "isCourseGeneral",
    CASE file_type WHEN 'PDF' THEN 'PDF' WHEN 'AUDIO' THEN 'Audio' WHEN 'VIDEO' THEN 'Video' ELSE 'Link' END AS kind
    FROM learning_materials WHERE is_active AND deleted_at IS NULL AND status='PUBLISHED'
      AND (published_at IS NULL OR published_at<=now()) AND coalesce(media_metadata->>'status','ready')='ready'
      AND (access_scope='ALL_STUDENTS' OR (access_scope='BY_COURSE' AND course_id=$2)
      OR (access_scope='BY_CLASS' AND class_id=$1)) ORDER BY created_at,id`, [classId, courseId])).rows;
}

export async function supportRequests(studentId: string, db: DbClient = pool) {
  return (await db.query(`SELECT jsonb_strip_nulls(jsonb_build_object('id',v.id,'studentId',$1::uuid,
    'requestCode',v.data->'requestCode','type',v.data->'requestType','requestType',v.data->'requestType',
    'reason',v.data->'reason','content',coalesce(v.data->>'detailNote',''),'detailNote',v.data->'detailNote',
    'effectiveDate',v.data->'effectiveDate','holdUntilDate',v.data->'holdUntilDate','targetClassCode',v.data->'targetClassCode',
    'contact',v.contact,'createdAt',v.submitted_at,'submittedAt',v.submitted_at,'status',v.data->'status',
    'reviewedByName',v.data->'reviewedByName','reviewedAt',v.data->'reviewedAt','resolutionNote',v.data->'resolutionNote')) AS data
    FROM student_academic_requests r JOIN academic_request_records v ON v.id=r.id WHERE r.student_id=$1
    ORDER BY v.submitted_at DESC,v.id`, [studentId])).rows.map(row => row.data);
}

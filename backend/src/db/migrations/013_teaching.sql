ALTER TABLE class_assignments ADD COLUMN close_reason TEXT;
CREATE TABLE submission_grade_audits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES assignment_submissions(id) ON DELETE RESTRICT,
  previous_score NUMERIC(6,2),
  next_score NUMERIC(6,2),
  changed_by_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  note TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_submission_grade_audits_submission ON submission_grade_audits(submission_id);
CREATE INDEX idx_assignment_submissions_class_status ON assignment_submissions(class_id,status);

CREATE VIEW teaching_sessions AS
SELECT s.id,s.class_id AS "classId",c.class_code AS "classCode",k.id AS "courseId",k.name AS "courseName",
  b.name AS "branchName",coalesce(t.user_id::text,'') AS "teacherId",coalesce(t.full_name,'Chưa phân công') AS "teacherName",
  s.session_number AS "sessionNumber",s.week_index AS "weekIndex",s.session_date::text AS "sessionDate",
  s.start_time AS "startTime",s.end_time AS "endTime",coalesce(s.room_label,'') AS "roomLabel",
  lower(s.activity_type) AS "activityType",s.official_title AS "officialTitle"
FROM schedule_sessions s JOIN classes c ON c.id=s.class_id JOIN course_catalogs k ON k.id=c.course_id
JOIN branches b ON b.id=c.branch_id LEFT JOIN employee_profiles t ON t.id=coalesce(s.teacher_id,c.teacher_id)
WHERE s.status<>'CANCELLED';

CREATE VIEW teaching_plans AS
SELECT p.id,p.session_id AS "sessionId",p.class_id AS "classId",e.user_id AS "teacherId",p.topic_title AS "topicTitle",
  p.lc_content AS "lcContent",p.rc_content AS "rcContent",p.learning_objectives AS "learningObjectives",
  p.material_links AS "materialLinks",p.homework_brief AS "homeworkBrief",p.teacher_note AS "teacherNote",
  lower(p.status) AS "completionStatus",p.updated_at AS "updatedAt"
FROM teaching_session_plans p JOIN employee_profiles e ON e.id=p.teacher_id;

CREATE VIEW teaching_assignments AS
SELECT a.id,a.code,a.class_id AS "classId",c.class_code AS "classCode",a.session_id AS "sessionId",s.session_number AS "sessionNumber",
  a.title,a.instructions,a.attachment_url AS "attachmentUrl",a.assigned_date::text AS "assignedDate",a.due_at AS "dueAt",
  lower(a.submission_format) AS "submissionFormat",a.max_score AS "maxScore",a.is_demo_test AS "isDemoTest",
  a.part_max_questions AS "partMaxQuestions",lower(a.target_scope) AS "targetScope",a.target_group_label AS "targetGroupLabel",
  a.target_student_ids AS "targetStudentIds",lower(a.status) AS status,a.closed_at AS "closedAt",t.user_id AS "createdByTeacherId",
  t.full_name AS "createdByTeacherName",a.created_at AS "createdAt"
FROM class_assignments a JOIN classes c ON c.id=a.class_id JOIN schedule_sessions s ON s.id=a.session_id AND s.class_id=a.class_id
JOIN employee_profiles t ON t.id=a.created_by_teacher_id;

CREATE VIEW teaching_submissions AS
SELECT s.id,s.assignment_id AS "assignmentId",s.class_id AS "classId",p.id AS "studentId",p.student_code AS "studentCode",
  p.full_name AS "studentName",crm_status(s.status) AS status,s.submission_url AS "submissionUrl",s.student_answer_note AS "studentAnswerNote",
  s.lc_correct AS "lcCorrect",s.rc_correct AS "rcCorrect",s.demo_scores AS "demoScores",lower(s.evaluation_outcome) AS "evaluationOutcome",
  s.submitted_at AS "submittedAt",s.score,s.teacher_feedback AS "teacherFeedback",t.user_id AS "gradedByTeacherId",
  t.full_name AS "gradedByTeacherName",s.graded_at AS "gradedAt"
FROM assignment_submissions s JOIN class_assignments a ON a.id=s.assignment_id AND a.class_id=s.class_id
JOIN student_profiles p ON p.id=s.student_id LEFT JOIN employee_profiles t ON t.id=s.graded_by_teacher_id;

CREATE VIEW teaching_grades AS
SELECT g.id,g.class_id AS "classId",c.class_code AS "classCode",p.id AS "studentId",p.student_code AS "studentCode",p.full_name AS "studentName",
  lower(g.category) AS category,g.assessment_title AS "assessmentTitle",g.exam_date::text AS "examDate",
  g.max_listening_score AS "maxListeningScore",g.max_reading_score AS "maxReadingScore",g.max_total_score AS "maxTotalScore",
  g.listening_score AS "listeningScore",g.reading_score AS "readingScore",g.total_score AS "totalScore",
  g.part_breakdown AS "partBreakdown",g.teacher_comment AS "teacherComment",e.user_id AS "updatedByTeacherId",
  e.full_name AS "updatedByTeacherName",g.updated_at AS "updatedAt"
FROM official_exam_grades g JOIN classes c ON c.id=g.class_id JOIN student_profiles p ON p.id=g.student_id
JOIN employee_profiles e ON e.id=g.updated_by_teacher_id;

CREATE VIEW teaching_grade_history AS
SELECT l.id,l.grade_id AS "gradeId",l.class_id AS "classId",p.full_name AS "studentName",g.assessment_title AS "assessmentTitle",
  l.previous_total AS "previousTotal",l.next_total AS "nextTotal",coalesce(e.full_name,u.username) AS "changedByName",
  l.changed_at AS "changedAt",l.note FROM grade_audit_logs l JOIN official_exam_grades g ON g.id=l.grade_id
JOIN student_profiles p ON p.id=l.student_id JOIN user_accounts u ON u.id=l.changed_by_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id
UNION ALL
SELECT l.id,s.id,s.class_id,p.full_name,concat('[',a.code,'] ',a.title),l.previous_score,l.next_score,coalesce(e.full_name,u.username),
  l.created_at,l.note FROM submission_grade_audits l JOIN assignment_submissions s ON s.id=l.submission_id
JOIN class_assignments a ON a.id=s.assignment_id JOIN student_profiles p ON p.id=s.student_id
JOIN user_accounts u ON u.id=l.changed_by_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id;

CREATE VIEW student_submission_results AS
SELECT s.id,s."studentId" AS student_id,
  jsonb_strip_nulls(jsonb_build_object('assignmentId',s."assignmentId",'studentId',s."studentId",
    'status',CASE WHEN s.status='NotSubmitted' THEN 'todo' WHEN s.status='ReturnedForRevision' THEN 'failed'
      WHEN s.status='Graded' THEN coalesce(s."evaluationOutcome",'passed') ELSE 'submitted' END,
    'driveLink',s."submissionUrl",'studentAnswerNote',s."studentAnswerNote",
    'partScores',CASE WHEN s."lcCorrect" IS NOT NULL AND s."rcCorrect" IS NOT NULL
      THEN jsonb_build_object('lc',s."lcCorrect",'rc',s."rcCorrect") END,
    'demoScores',CASE WHEN s."demoScores" IS NOT NULL THEN jsonb_build_object('lc',s."demoScores"->'lcScore',
      'rc',s."demoScores"->'rcScore','total',s."demoScores"->'totalScore') END,
    'isConfirmedByTeacher',s."demoScores"->'isConfirmedByTeacher','teacherFeedback',s."teacherFeedback",
    'teacherComment',s."teacherFeedback",'gradedByTeacherName',s."gradedByTeacherName",'gradedAt',s."gradedAt",
    'submittedAt',s."submittedAt")) || jsonb_build_object('score',s.score) AS data
FROM teaching_submissions s;

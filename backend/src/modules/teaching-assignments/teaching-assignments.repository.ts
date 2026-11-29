import { pool, type DbClient } from '../../config/db.ts';
import type { Assignment, Grading, Submission } from './teaching-assignments.schema.ts';
const submissionData = "jsonb_strip_nulls(to_jsonb(s)) || jsonb_build_object('score',s.score)";

export async function assignments(ids: string[], db: DbClient = pool) {
  return (await db.query('SELECT jsonb_strip_nulls(to_jsonb(a)) AS data FROM teaching_assignments a WHERE "classId"=ANY($1::uuid[]) ORDER BY "createdAt" DESC,id', [ids])).rows.map(r => r.data);
}
export async function submissions(ids: string[], db: DbClient = pool) {
  // Converting the row to JSON also serializes NUMERIC scores as JSON numbers.
  return (await db.query(`SELECT ${submissionData} AS data FROM teaching_submissions s WHERE "classId"=ANY($1::uuid[]) ORDER BY "studentName",id`, [ids])).rows.map(r => r.data);
}
export async function assignment(id: string, lock: boolean, db: DbClient = pool) {
  if (lock) await db.query('SELECT id FROM class_assignments WHERE id::text=$1 FOR UPDATE', [id]);
  return (await db.query('SELECT jsonb_strip_nulls(to_jsonb(a)) AS data FROM teaching_assignments a WHERE id::text=$1', [id])).rows[0]?.data;
}
export async function submission(id: string, db: DbClient = pool) {
  return (await db.query(`SELECT ${submissionData} AS data FROM teaching_submissions s WHERE id::text=$1`, [id])).rows[0]?.data;
}
export async function save(id: string | undefined, classId: string, input: Assignment, actor: string, recipients: string[], db: DbClient = pool) {
  const target = input.targetScope === 'whole_class' ? [] : recipients;
  const args = [input.code, input.sessionId, input.title, input.instructions, input.attachmentUrl || null, input.dueDate,
    input.submissionFormat.toUpperCase(), input.maxScore, !!input.isDemoTest, input.partMaxQuestions ?? (input.isDemoTest ? { lc: 100, rc: 100 } : null),
    input.targetScope.toUpperCase(), input.targetScope === 'group' ? input.targetGroupLabel : null, target];
  const deadline = "(($6::date + time '23:59:59.999999') AT TIME ZONE 'Asia/Ho_Chi_Minh')";
  const query = id ? `UPDATE class_assignments SET code=$1,session_id=$2,title=$3,instructions=$4,attachment_url=$5,due_at=${deadline},
    submission_format=$7,max_score=$8,is_demo_test=$9,part_max_questions=$10,target_scope=$11,target_group_label=$12,target_student_ids=$13 WHERE id=$14` :
    `INSERT INTO class_assignments(code,session_id,title,instructions,attachment_url,due_at,submission_format,max_score,is_demo_test,
    part_max_questions,target_scope,target_group_label,target_student_ids,class_id,created_by_teacher_id,assigned_date)
    VALUES($1,$2,$3,$4,$5,${deadline},$7,$8,$9,$10,$11,$12,$13,$14,$15,(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)`;
  const saved = (await db.query<{ id: string }>(query + ' RETURNING id', [...args, ...(id ? [id] : [classId, actor])])).rows[0]!.id;
  // Only empty tracking rows can be removed when the audience changes.
  await db.query("DELETE FROM assignment_submissions WHERE assignment_id=$1 AND status='NOT_SUBMITTED' AND NOT(student_id=ANY($2::uuid[]))", [saved, recipients]);
  await db.query(`INSERT INTO assignment_submissions(assignment_id,class_id,student_id)
    SELECT $1,$2,x FROM unnest($3::uuid[]) x ON CONFLICT(assignment_id,student_id) DO NOTHING`, [saved, classId, recipients]);
  return assignment(saved, false, db);
}
export async function maxScore(id: string, db: DbClient = pool) {
  return Number((await db.query('SELECT max(score) AS score FROM assignment_submissions WHERE assignment_id=$1', [id])).rows[0].score ?? 0);
}
export async function close(id: string, reason: string | undefined, db: DbClient = pool) {
  await db.query("UPDATE class_assignments SET status='CLOSED',closed_at=now(),close_reason=$2 WHERE id=$1", [id, reason || null]);
  return assignment(id, false, db);
}
export async function learnerSubmission(assignmentId: string, student: string, db: DbClient = pool) {
  return (await db.query('SELECT to_jsonb(s) AS data FROM teaching_submissions s WHERE "assignmentId"=$1 AND "studentId"=$2', [assignmentId, student])).rows[0]?.data;
}
export async function submit(assignmentId: string, classId: string, studentId: string, data: Submission, db: DbClient = pool) {
  const hw = data.submissionType === 'homework' ? data : undefined;
  const demo = data.submissionType === 'demo' ? { lcScore: data.demoScores.lc, rcScore: data.demoScores.rc,
    totalScore: data.demoScores.lc + data.demoScores.rc, isConfirmedByTeacher: false } : null;
  const row = (await db.query<{ id: string }>(`INSERT INTO assignment_submissions(assignment_id,class_id,student_id,status,
    submission_url,student_answer_note,lc_correct,rc_correct,demo_scores,submitted_at)
    SELECT id,$2,$3,CASE WHEN clock_timestamp()>due_at THEN 'LATE_SUBMITTED' ELSE 'SUBMITTED' END,$4,$5,$6,$7,$8,clock_timestamp()
    FROM class_assignments WHERE id=$1 ON CONFLICT(assignment_id,student_id) DO UPDATE SET status=excluded.status,
    submission_url=excluded.submission_url,student_answer_note=excluded.student_answer_note,lc_correct=excluded.lc_correct,
    rc_correct=excluded.rc_correct,demo_scores=excluded.demo_scores,submitted_at=excluded.submitted_at,score=NULL,
    evaluation_outcome=NULL,teacher_feedback=NULL,graded_by_teacher_id=NULL,graded_at=NULL RETURNING id`,
    [assignmentId, classId, studentId, hw?.driveLink || null, hw?.studentAnswerNote || null, hw?.partScores.lc, hw?.partScores.rc, demo])).rows[0]!;
  return (await db.query('SELECT data FROM student_submission_results WHERE id=$1 AND student_id=$2', [row.id, studentId])).rows[0]!.data;
}
export async function grade(id: string, data: Grading, teacher: string, demo: object | null, db: DbClient = pool) {
  const graded = data.decision === 'Graded';
  await db.query(`UPDATE assignment_submissions SET status=$2,score=$3,evaluation_outcome=$4,teacher_feedback=$5,
    graded_by_teacher_id=$6,graded_at=now(),demo_scores=$7 WHERE id=$1`, [id, graded ? 'GRADED' : 'RETURNED_FOR_REVISION',
    graded ? data.score : null, graded ? data.evaluationOutcome?.toUpperCase() : null, data.teacherFeedback || null, teacher, demo]);
  return submission(id, db);
}
export async function audit(id: string, prev: number | null, next: number | null, actor: string, note: string, db: DbClient = pool) {
  await db.query('INSERT INTO submission_grade_audits(submission_id,previous_score,next_score,changed_by_user_id,note) VALUES($1,$2,$3,$4,$5)',
    [id, prev, next, actor, note]);
}

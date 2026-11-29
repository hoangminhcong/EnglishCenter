import { pool, type DbClient } from '../../config/db.ts';
import type { GradeInput } from './teaching-grades.schema.ts';

export type Grade = { id: string; classId: string; studentId: string; category: GradeInput['category'];
  examDate: string; partBreakdown?: GradeInput['partBreakdown'];
  totalScore: number | null; maxTotalScore: number; listeningScore: number | null; readingScore: number | null };
const gradeData = `jsonb_strip_nulls(to_jsonb(g)) || jsonb_build_object('totalScore',g."totalScore",
  'listeningScore',g."listeningScore",'readingScore',g."readingScore")`;
export async function list(classIds: string[], db: DbClient = pool) {
  return (await db.query<{ data: Grade }>(`SELECT ${gradeData} AS data FROM teaching_grades g WHERE "classId"=ANY($1::uuid[]) ORDER BY "examDate" DESC,id`, [classIds])).rows.map(r => r.data);
}
export async function studentGrades(studentId: string, db: DbClient = pool) {
  return (await db.query<{ data: Grade }>(`SELECT ${gradeData} AS data FROM teaching_grades g WHERE "studentId"=$1 ORDER BY "examDate" DESC,id`, [studentId])).rows.map(r => r.data);
}
export async function audits(classIds: string[], db: DbClient = pool) {
  return (await db.query(`SELECT CASE WHEN l.note IS NULL THEN to_jsonb(l)-'note' ELSE to_jsonb(l) END AS data
    FROM teaching_grade_history l WHERE "classId"=ANY($1::uuid[]) ORDER BY "changedAt" DESC,id`,
    [classIds])).rows.map(r => r.data);
}
export async function record(id: string, db: DbClient = pool) {
  return (await db.query<{ data: Grade }>(`SELECT ${gradeData} AS data FROM teaching_grades g WHERE id::text=$1`, [id])).rows[0]?.data;
}
export async function lockStudentGrades(classId: string, studentId: string, db: DbClient = pool) {
  await db.query('SELECT pg_advisory_xact_lock(11,hashtext($1))', [classId + '/' + studentId]);
  return (await db.query<{ id: string }>(`SELECT id FROM enrollments WHERE class_id=$1 AND student_id=$2 AND is_active
    AND deleted_at IS NULL AND status='ACTIVE' ORDER BY enrolled_at DESC LIMIT 1`, [classId, studentId])).rows[0]?.id;
}
export async function duplicateMajor(g: GradeInput, id: string | undefined, db: DbClient = pool) {
  return (await db.query(`SELECT 1 FROM official_exam_grades WHERE student_id=$1 AND class_id=$2 AND category=$3
    AND id IS DISTINCT FROM $4::uuid LIMIT 1`, [g.studentId, g.classId, g.category.toUpperCase(), id])).rowCount === 1;
}
export async function save(id: string | undefined, g: GradeInput, enrollmentId: string, teacher: string, db: DbClient = pool) {
  const values = [g.category.toUpperCase(), g.assessmentTitle, g.examDate, g.maxListeningScore, g.maxReadingScore,
    g.maxListeningScore + g.maxReadingScore, g.listeningScore, g.readingScore,
    g.listeningScore === null ? null : g.listeningScore + g.readingScore!, g.partBreakdown, g.teacherComment || null, teacher];
  const sql = id ? `UPDATE official_exam_grades SET category=$1,assessment_title=$2,exam_date=$3,max_listening_score=$4,
    max_reading_score=$5,max_total_score=$6,listening_score=$7,reading_score=$8,total_score=$9,part_breakdown=$10,
    teacher_comment=$11,updated_by_teacher_id=$12 WHERE id=$13` :
    `INSERT INTO official_exam_grades(category,assessment_title,exam_date,max_listening_score,max_reading_score,max_total_score,
    listening_score,reading_score,total_score,part_breakdown,teacher_comment,updated_by_teacher_id,class_id,student_id,enrollment_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`;
  const saved = (await db.query<{ id: string }>(sql + ' RETURNING id', [...values, ...(id ? [id] : [g.classId, g.studentId, enrollmentId])])).rows[0]!;
  return (await record(saved.id, db))!;
}
export async function audit(prev: Grade, next: Grade, actor: string, reason: string, db: DbClient = pool) {
  await db.query(`INSERT INTO grade_audit_logs(grade_id,class_id,student_id,previous_total,next_total,changed_by_user_id,note)
    VALUES($1,$2,$3,$4,$5,$6,$7)`, [prev.id, prev.classId, prev.studentId, prev.totalScore, next.totalScore, actor, reason]);
}

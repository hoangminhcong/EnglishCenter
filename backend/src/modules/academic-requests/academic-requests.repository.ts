import { pool, type DbClient } from '../../config/db.ts';
import { academicParams } from '../../shared/types/academic-access.ts';
import { scopedRecords, type SalesAccess } from '../../shared/types/sales-access.ts';
import type { CreateRequest, Transition } from './academic-requests.schema.ts';

type RequestData = Omit<CreateRequest, 'targetClassId'> & {
  id: string; requestCode: string; studentName: string; enrollmentId?: string; currentClassId?: string;
  currentCourseId: string; targetClassId?: string; status: Transition['toStatus'];
  submittedAt: string; reviewedAt?: string; reviewedByName?: string;
};

export async function list(access: SalesAccess, db: DbClient = pool) {
  const rows = await db.query<{ data: RequestData }>(`SELECT data FROM academic_request_records WHERE ${scopedRecords}
    ORDER BY submitted_at DESC,id`, academicParams(access));
  return rows.rows.map(r => r.data);
}
export async function record(id: string, lock: boolean, db: DbClient = pool) {
  if (lock) await db.query('SELECT id FROM student_academic_requests WHERE id::text=$1 FOR UPDATE', [id]);
  return (await db.query<{ data: RequestData }>('SELECT data FROM academic_request_records WHERE id::text=$1', [id])).rows[0]?.data;
}
export async function forStudent(id: string, access: SalesAccess, db: DbClient = pool) {
  return (await db.query<{ data: RequestData }>(`SELECT data FROM academic_request_records WHERE ${scopedRecords}
    AND data->>'studentId'=$5 ORDER BY submitted_at DESC,id`, [...academicParams(access), id])).rows.map(r => r.data);
}
export async function profile(studentId: string | undefined, userId: string | undefined, db: DbClient = pool) {
  return (await db.query<{ id: string; status: string; course: string | null; current_class_id: string | null }>(
    `SELECT id,status,current_course_id AS course,current_class_id FROM student_profiles
     WHERE is_active AND deleted_at IS NULL AND (id=$1 OR user_id=$2) FOR UPDATE`, [studentId, userId])).rows[0];
}
export async function source(studentId: string, type: CreateRequest['requestType'], course: string | null,
  classId: string | null, db: DbClient = pool) {
  const status = type === 'retake' ? 'COMPLETED' : type === 'resume' ? 'HOLD' : 'ACTIVE';
  return (await db.query<{ id: string; class_id: string; course_id: string }>(
    `SELECT id,class_id,course_id FROM enrollments WHERE student_id=$1 AND status=$2 AND is_active AND deleted_at IS NULL
     AND ($3::uuid IS NULL OR course_id=$3) AND ($4::uuid IS NULL OR class_id=$4)
     ORDER BY enrolled_at DESC,id LIMIT 1 FOR UPDATE`, [studentId, status, course, type === 'retake' ? null : classId])).rows[0];
}
export async function target(id: string, db: DbClient = pool) {
  return (await db.query<{ course_id: string; branch_id: string; owner_id: string | null; department_id: string | null;
    status: string; max_students: number; seats: number }>(
    `SELECT c.course_id,c.branch_id,t.user_id AS owner_id,t.department_id,c.status,c.max_students,
      (SELECT count(DISTINCT student_id)::int FROM enrollments WHERE class_id=c.id AND status IN ('ACTIVE','HOLD')
       AND is_active AND deleted_at IS NULL) AS seats
     FROM classes c LEFT JOIN employee_profiles t ON c.teacher_id=t.id WHERE c.id=$1 AND c.is_active AND c.deleted_at IS NULL`, [id])).rows[0];
}
export async function insert(input: CreateRequest, source: { id: string; class_id: string; course_id: string },
  contact: string | undefined, db: DbClient = pool) {
  return (await db.query<{ id: string }>(`INSERT INTO student_academic_requests(student_id,enrollment_id,current_course_id,
    current_class_id,target_class_id,request_type,reason,detail_note,effective_date,hold_until_date,contact)
    VALUES($1,$2,$3,$4,$5,$6::varchar,$7,$8,$9::date,CASE WHEN $6::varchar='HOLD' THEN coalesce($10::date,$9::date+60) END,$11) RETURNING id`,
    [input.studentId, source.id, source.course_id, source.class_id, input.targetClassId, input.requestType.toUpperCase(),
      input.reason, input.detailNote, input.effectiveDate, input.holdUntilDate, contact])).rows[0]!.id;
}
export async function update(id: string, input: Transition, actor: string, db: DbClient = pool) {
  await db.query(`UPDATE student_academic_requests SET status=$2,target_class_id=coalesce($3,target_class_id),
    reviewed_by_user_id=$4,reviewed_at=now(),resolution_note=coalesce(nullif($5,''),resolution_note) WHERE id=$1`,
    [id, input.toStatus.toUpperCase(), input.targetClassId, actor, input.resolutionNote]);
}
export async function hold(id: string, student: string, actor: string, db: DbClient = pool) {
  await db.query("UPDATE enrollments SET status='HOLD' WHERE id=$1", [id]);
  await db.query("UPDATE student_profiles SET status='HOLD',status_changed_by_user_id=$2 WHERE id=$1", [student, actor]);
}
export async function waitForPlacement(student: string, date: string, actor: string, db: DbClient = pool) {
  await db.query(`UPDATE student_profiles SET status='WAITING_PLACEMENT',current_class_id=NULL,
    expected_start_month=left($2,7),status_changed_by_user_id=$3 WHERE id=$1`, [student, date, actor]);
}

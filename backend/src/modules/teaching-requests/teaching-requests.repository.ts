import { pool, type DbClient } from '../../config/db.ts';
import { academicParams } from '../../shared/types/academic-access.ts';
import { scopedRecords, type SalesAccess, type SalesOwner } from '../../shared/types/sales-access.ts';

type Data = { id: string; classId: string; teacherId: string; status: 'Requested' | 'UnderReview' | 'Approved' | 'Rejected' | 'Cancelled' };
export async function list(access: SalesAccess, classId?: string, db: DbClient = pool) {
  return (await db.query<{ data: Data }>(`SELECT data FROM teaching_request_records WHERE ${scopedRecords}
    AND ($5::uuid IS NULL OR class_id=$5) ORDER BY requested_at DESC,id`, [...academicParams(access), classId])).rows.map(r => r.data);
}
export async function record(id: string, lock: boolean, db: DbClient = pool) {
  if (lock) await db.query('SELECT id FROM teaching_schedule_requests WHERE id::text=$1 FOR UPDATE', [id]);
  return (await db.query<SalesOwner & { data: Data }>('SELECT * FROM teaching_request_records WHERE id::text=$1', [id])).rows[0];
}
export async function pendingCount(access: SalesAccess, db: DbClient = pool) {
  return (await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM teaching_request_records
    WHERE ${scopedRecords} AND data->>'status' IN ('Requested','UnderReview')`, academicParams(access))).rows[0]!.count;
}
export async function lockOffering(id: string, db: DbClient = pool) {
  return (await db.query<{ id: string; branch_id: string; teacher_id: string | null; status: string }>(
    'SELECT id,branch_id,teacher_id,status FROM classes WHERE id=$1 AND is_active AND deleted_at IS NULL FOR UPDATE', [id])).rows[0];
}
export async function assignedClasses(id: string | null, teacher: string, db: DbClient = pool) {
  return (await db.query<{ id: string }>(`SELECT c.id FROM classes c WHERE id IS DISTINCT FROM $1::uuid AND is_active AND deleted_at IS NULL
    AND status NOT IN ('CANCELLED','COMPLETED') AND (teacher_id=$2 OR EXISTS
      (SELECT 1 FROM schedule_sessions s WHERE s.class_id=c.id AND s.teacher_id=$2 AND s.status<>'CANCELLED'))`, [id, teacher])).rows.map(r => r.id);
}
export async function alreadyRequested(id: string, teacher: string, db: DbClient = pool) {
  return (await db.query(`SELECT 1 FROM teaching_schedule_requests WHERE class_id=$1 AND teacher_id=$2
    AND status NOT IN ('REJECTED','CANCELLED') LIMIT 1`, [id, teacher])).rowCount === 1;
}
export async function submit(id: string, teacher: string, note: string, db: DbClient = pool) {
  return (await db.query<{ id: string }>(`INSERT INTO teaching_schedule_requests(class_id,teacher_id,study_days,start_time,end_time,start_date,note)
    SELECT id,$2,study_days,start_time,end_time,start_date,$3 FROM classes WHERE id=$1 RETURNING id`, [id, teacher, note])).rows[0]!.id;
}
export async function assign(id: string, teacher: string, db: DbClient = pool) {
  await db.query('UPDATE classes SET teacher_id=$2 WHERE id=$1', [id, teacher]);
  await db.query(`UPDATE schedule_sessions SET teacher_id=$2 WHERE class_id=$1 AND teacher_id IS NULL
    AND status IN ('SCHEDULED','RESCHEDULED') AND session_date >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`, [id, teacher]);
}
export async function review(id: string, decision: string, actor: string, note: string | undefined, db: DbClient = pool) {
  await db.query(`UPDATE teaching_schedule_requests SET status=$2,reviewed_by_user_id=$3,reviewed_at=now(),review_note=$4 WHERE id=$1`,
    [id, decision.toUpperCase(), actor, note || null]);
}
export async function cancel(id: string, db: DbClient = pool) {
  await db.query("UPDATE teaching_schedule_requests SET status='CANCELLED' WHERE id=$1", [id]);
}

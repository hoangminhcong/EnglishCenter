import { pool, type DbClient } from '../../config/db.ts';
import type { Attendance, Plan } from './teaching-sessions.schema.ts';

export async function sessions(ids: string[], db: DbClient = pool) {
  return (await db.query('SELECT * FROM teaching_sessions WHERE "classId"=ANY($1::uuid[]) ORDER BY "sessionDate","startTime",id', [ids])).rows;
}
export async function plans(ids: string[], db: DbClient = pool) {
  return (await db.query(`SELECT jsonb_strip_nulls(to_jsonb(p)) AS data FROM teaching_plans p JOIN teaching_sessions s ON s.id=p."sessionId"
    WHERE p."classId"=ANY($1::uuid[]) ORDER BY s."sessionDate",s."sessionNumber"`, [ids])).rows.map(r => r.data);
}
export async function savePlan(data: Plan, classId: string, actor: string, db: DbClient = pool) {
  await db.query(`INSERT INTO teaching_session_plans(session_id,class_id,teacher_id,topic_title,lc_content,rc_content,learning_objectives,
    material_links,homework_brief,teacher_note,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
    ON CONFLICT(session_id) DO UPDATE SET teacher_id=excluded.teacher_id,topic_title=excluded.topic_title,lc_content=excluded.lc_content,
    rc_content=excluded.rc_content,learning_objectives=excluded.learning_objectives,material_links=excluded.material_links,
    homework_brief=excluded.homework_brief,teacher_note=excluded.teacher_note,status=excluded.status`,
    [data.sessionId, classId, actor, data.topicTitle, data.lcContent, data.rcContent, data.learningObjectives,
      JSON.stringify(data.materialLinks), data.homeworkBrief, data.teacherNote, data.completionStatus.toUpperCase()]);
  return (await db.query('SELECT jsonb_strip_nulls(to_jsonb(p)) AS data FROM teaching_plans p WHERE "sessionId"=$1', [data.sessionId])).rows[0]!.data;
}
export async function lockSession(id: string, db: DbClient = pool) {
  await db.query('SELECT id FROM schedule_sessions WHERE id=$1 FOR UPDATE', [id]);
}
export async function entries(ids: string[], sessionId?: string, db: DbClient = pool) {
  return (await db.query(`SELECT jsonb_strip_nulls(to_jsonb(entry)) AS data FROM (
    SELECT a.id,a.session_id AS "sessionId",a.class_id AS "classId",a.student_id AS "studentId",
    crm_status(a.status) AS status,a.note,e.user_id AS "recordedByTeacherId",e.full_name AS "recordedByTeacherName",a.updated_at AS "updatedAt"
    FROM attendance_records a LEFT JOIN employee_profiles e ON e.id=a.recorded_by_teacher_id WHERE a.class_id=ANY($1::uuid[])
    AND ($2::uuid IS NULL OR a.session_id=$2)) entry`, [ids, sessionId])).rows.map(r => r.data);
}
export async function history(id: string, db: DbClient = pool) {
  return (await db.query(`SELECT jsonb_strip_nulls(to_jsonb(entry)) AS data FROM (
    SELECT a.id,a.session_id AS "sessionId",a.class_id AS "classId",a.student_id AS "studentId",p.full_name AS "studentName",
    crm_status(a.previous_status) AS "previousStatus",crm_status(a.next_status) AS "nextStatus",coalesce(e.full_name,u.username) AS "changedByName",
    a.changed_at AS "changedAt",a.reason FROM attendance_audit_logs a JOIN student_profiles p ON p.id=a.student_id
    JOIN user_accounts u ON u.id=a.changed_by_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id
    WHERE a.session_id=$1) entry ORDER BY entry."changedAt" DESC,entry.id`, [id])).rows.map(r => r.data);
}
export async function mark(sessionId: string, classId: string, row: Attendance['entries'][number], teacher: string, db: DbClient = pool) {
  return (await db.query<{ id: string }>(`INSERT INTO attendance_records(session_id,class_id,student_id,status,note,recorded_by_teacher_id)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(session_id,student_id) DO UPDATE SET status=excluded.status,note=excluded.note,
    recorded_by_teacher_id=excluded.recorded_by_teacher_id RETURNING id`, [sessionId, classId, row.studentId, row.status.toUpperCase(), row.note || null, teacher])).rows[0]!.id;
}
export async function audit(id: string, previous: string, user: string, reason: string | undefined, db: DbClient = pool) {
  await db.query(`INSERT INTO attendance_audit_logs(attendance_id,session_id,class_id,student_id,previous_status,next_status,changed_by_user_id,reason)
    SELECT id,session_id,class_id,student_id,$2,status,$3,$4 FROM attendance_records WHERE id=$1`, [id, previous.toUpperCase(), user, reason]);
}

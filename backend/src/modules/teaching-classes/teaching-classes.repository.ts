import { pool, type DbClient } from '../../config/db.ts';
import type { SalesOwner } from '../../shared/types/sales-access.ts';
import type { Student } from '../academic-students/academic-students.service.ts';

export async function classRecord(id: string, db: DbClient = pool) {
  return (await db.query<SalesOwner>(`SELECT c.branch_id,e.user_id AS owner_id,e.department_id FROM classes c
    LEFT JOIN employee_profiles e ON e.id=c.teacher_id WHERE c.id::text=$1 AND c.is_active AND c.deleted_at IS NULL FOR SHARE OF c`, [id])).rows[0];
}
export async function actor(userId: string, db: DbClient = pool) {
  return (await db.query<{ id: string }>(`SELECT id FROM employee_profiles WHERE user_id=$1 AND status='ACTIVE'
    AND is_active AND deleted_at IS NULL`, [userId])).rows[0]?.id;
}
export async function members(ids: string[], db: DbClient = pool) {
  return (await db.query<{ classId: string; student: Student }>(`SELECT DISTINCT ON (e.class_id,e.student_id)
    e.class_id AS "classId",s.data AS student FROM enrollments e JOIN academic_student_records s ON s.id=e.student_id
    WHERE e.class_id=ANY($1::uuid[]) AND e.status='ACTIVE' AND e.is_active AND e.deleted_at IS NULL
    ORDER BY e.class_id,e.student_id,e.enrolled_at DESC`, [ids])).rows;
}
export async function counts(ids: string[], db: DbClient = pool) {
  return (await db.query<{ id: string; sessionsCount: number; activeEnrolledCount: number; ungradedCount: number }>(`SELECT c.id,
    (SELECT count(*)::int FROM teaching_sessions WHERE "classId"=c.id) AS "sessionsCount",
    (SELECT count(DISTINCT student_id)::int FROM enrollments WHERE class_id=c.id AND status='ACTIVE' AND is_active AND deleted_at IS NULL) AS "activeEnrolledCount",
    (SELECT count(*)::int FROM assignment_submissions WHERE class_id=c.id AND status IN ('SUBMITTED','GRADING','LATE_SUBMITTED')) AS "ungradedCount"
    FROM classes c WHERE c.id=ANY($1::uuid[])`, [ids])).rows;
}
export async function enrolled(classId: string, student: string, activeOnly: boolean, db: DbClient = pool) {
  return (await db.query(`SELECT 1 FROM enrollments WHERE class_id=$1 AND student_id=$2 AND is_active
    AND deleted_at IS NULL AND (NOT $3::boolean OR status='ACTIVE') LIMIT 1`, [classId, student, activeOnly])).rowCount === 1;
}
export async function session(id: string, db: DbClient = pool) {
  return (await db.query<{ id: string; classId: string; sessionDate: string; teacherId: string }>(
    'SELECT * FROM teaching_sessions WHERE id::text=$1', [id])).rows[0];
}
export async function studentAccount(userId: string, db: DbClient = pool) {
  return (await db.query<{ id: string }>('SELECT id FROM student_profiles WHERE user_id=$1 AND is_active AND deleted_at IS NULL', [userId])).rows[0]?.id;
}

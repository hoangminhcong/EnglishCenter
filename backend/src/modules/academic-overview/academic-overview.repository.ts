import { pool, type DbClient } from '../../config/db.ts';
import { academicParams } from '../../shared/types/academic-access.ts';
import { scopedRecords, type SalesAccess } from '../../shared/types/sales-access.ts';

export async function transfers(classIds: string[], limit: number | undefined, studentId: string | null, db: DbClient = pool) {
  return (await db.query(`SELECT h.id,h.student_id AS "studentId",s.full_name AS "studentName",s.student_code AS "studentCode",
    h.from_class_id AS "fromClassId",f.class_code AS "fromClassCode",h.to_class_id AS "toClassId",t.class_code AS "toClassCode",
    h.course_id AS "courseId",h.reason,u.id AS "transferredByUserId",coalesce(e.full_name,u.username) AS "transferredByName",
    h.transferred_at AS "transferredAt" FROM class_transfer_history h JOIN student_profiles s ON s.id=h.student_id
    JOIN classes f ON f.id=h.from_class_id JOIN classes t ON t.id=h.to_class_id
    JOIN user_accounts u ON u.id=h.transferred_by_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id
    WHERE h.from_class_id=ANY($1::uuid[]) OR h.to_class_id=ANY($1::uuid[]) OR h.student_id=$3
    ORDER BY h.transferred_at DESC,h.id LIMIT $2`, [classIds, limit, studentId])).rows;
}
export async function studentCounts(access: SalesAccess, db: DbClient = pool) {
  return (await db.query<{ status: string; count: number }>(`SELECT data->>'learningStatus' AS status,count(*)::int AS count
    FROM academic_student_records WHERE ${scopedRecords} GROUP BY 1`, academicParams(access))).rows;
}

import { pool, type DbClient } from '../../config/db.ts';
import { academicParams } from '../../shared/types/academic-access.ts';
import { scopedRecords, type SalesAccess } from '../../shared/types/sales-access.ts';

export async function enrollmentRows(classId: string | null, studentId: string | null, db: DbClient = pool) {
  return (await db.query(`SELECT s.data AS student,jsonb_strip_nulls(jsonb_build_object('id',e.id,'enrollmentCode',e.enrollment_code,
    'studentId',e.student_id,'courseId',k.id,'courseName',k.name,'classId',c.id,'classCode',c.class_code,
    'branchId',b.code,'branchName',b.name,'status',lower(e.status),'agreedTuitionVnd',e.agreed_tuition_vnd,
    'listedTuitionSnapshotVnd',e.listed_tuition_snapshot_vnd,'discountSnapshotVnd',e.discount_snapshot_vnd,
    'tuitionPolicyIdSnapshot',e.tuition_policy_id_snapshot,'tuitionPolicyCodeSnapshot',e.tuition_policy_code_snapshot,
    'billingExemptionReason',lower(e.billing_exemption_reason),'sourceRegistrationCode',r.registration_code,
    'enrolledAt',e.enrolled_at,'endedAt',e.ended_at,'note',e.note)) AS enrollment
    FROM enrollments e JOIN academic_student_records s ON s.id=e.student_id JOIN course_catalogs k ON k.id=e.course_id
    JOIN classes c ON c.id=e.class_id JOIN branches b ON b.id=e.branch_id LEFT JOIN course_registrations r ON r.id=e.source_registration_id
    WHERE e.is_active AND e.deleted_at IS NULL AND ((e.class_id=$1 AND e.status<>'TRANSFERRED') OR e.student_id=$2)
    ORDER BY s.data->>'fullName',e.enrolled_at DESC,e.id`, [classId,studentId])).rows;
}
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

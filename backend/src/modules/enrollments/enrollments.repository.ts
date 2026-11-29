import { pool, type DbClient } from '../../config/db.ts';
import type { SalesOwner } from '../../shared/types/sales-access.ts';

const live = "is_active AND deleted_at IS NULL AND status IN ('ACTIVE','HOLD')";
type EnrollmentRecord = { id: string; classId: string; status: string };
export async function enrollmentRows(classId: string | null, studentId: string | null, db: DbClient = pool) {
  return (await db.query<{ student: unknown; enrollment: EnrollmentRecord }>(`SELECT s.data AS student,jsonb_strip_nulls(jsonb_build_object('id',e.id,'enrollmentCode',e.enrollment_code,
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

type Class = SalesOwner & {
  id: string; course_id: string; branch_id: string; class_code: string; status: string; seats: number; max_students: number;
  price: string; course_name: string; branch_name: string; branch_code: string;
};
export type Snapshot = {
  agreed: number; listed: number; discount: number; policyId?: string; policyCode?: string; registrationId?: string; registrationCode?: string;
};
type Existing = { id: string; class_id: string; course_id: string; status: string; snapshot: Snapshot };
export async function current(student: string, db: DbClient = pool) {
  return (await db.query<Existing>(`SELECT e.id,e.class_id,e.course_id,e.status,jsonb_strip_nulls(jsonb_build_object(
    'agreed',e.agreed_tuition_vnd,'listed',e.listed_tuition_snapshot_vnd,'discount',e.discount_snapshot_vnd,
    'policyId',e.tuition_policy_id_snapshot,'policyCode',e.tuition_policy_code_snapshot,'registrationId',e.source_registration_id,
    'registrationCode',r.registration_code)) AS snapshot
    FROM enrollments e LEFT JOIN course_registrations r ON r.id=e.source_registration_id
    WHERE e.student_id=$1 AND e.is_active AND e.deleted_at IS NULL AND e.status IN ('ACTIVE','HOLD') ORDER BY e.id FOR UPDATE OF e`, [student])).rows;
}
export async function lockClasses(ids: string[], db: DbClient = pool) {
  await db.query('SELECT id FROM classes WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);
  return (await db.query<Class>(`SELECT c.id,c.course_id,c.branch_id,c.class_code,c.status,c.max_students,k.name AS course_name,
    k.listed_tuition_vnd AS price,b.code AS branch_code,b.name AS branch_name,t.user_id AS owner_id,t.department_id,
    (SELECT count(DISTINCT student_id)::int FROM enrollments WHERE class_id=c.id AND ${live}) AS seats
    FROM classes c JOIN branches b ON b.id=c.branch_id JOIN course_catalogs k ON k.id=c.course_id
    LEFT JOIN employee_profiles t ON t.id=c.teacher_id WHERE c.id=ANY($1::uuid[]) AND c.is_active AND c.deleted_at IS NULL`, [ids])).rows;
}
export async function refreshSeats(ids: string[], db: DbClient = pool) {
  await db.query(`UPDATE classes c SET enrolled_students=q.seats,status=CASE
    WHEN c.status='OPEN' AND q.seats>=c.max_students THEN 'FULL'
    WHEN c.status='FULL' AND q.seats<c.max_students THEN 'OPEN' ELSE c.status END
    FROM (SELECT x.id,(SELECT count(DISTINCT student_id)::int FROM enrollments WHERE class_id=x.id AND ${live}) AS seats
      FROM unnest($1::uuid[]) x(id)) q WHERE c.id=q.id`, [ids]);
}
export async function policy(id: string | undefined, code: string | undefined, course: string, db: DbClient = pool) {
  return (await db.query<{ id: string; policy_code: string }>(`SELECT id,policy_code FROM tuition_policies
    WHERE course_id=$1 AND ($2::uuid IS NULL OR id=$2) AND ($3::text IS NULL OR policy_code=$3)`, [course, id, code])).rows[0];
}
export async function receivable(student: string, course: string, previous: string | undefined, db: DbClient = pool) {
  return (await db.query<{ enrollment_id: string; snapshot: Snapshot }>(`WITH RECURSIVE lineage AS (
    SELECT id,previous_enrollment_id FROM enrollments WHERE id=$3 UNION
    SELECT e.id,e.previous_enrollment_id FROM enrollments e JOIN lineage l ON e.id=l.previous_enrollment_id)
    SELECT b.enrollment_id,jsonb_strip_nulls(jsonb_build_object(
    'agreed',b.total_receivable_vnd,'listed',b.listed_tuition_vnd,'discount',b.discount_amount_vnd,
    'policyId',b.tuition_policy_id,'policyCode',b.tuition_policy_code,'registrationId',e.source_registration_id,
    'registrationCode',r.registration_code)) AS snapshot FROM receivables b JOIN enrollments e ON e.id=b.enrollment_id
    LEFT JOIN course_registrations r ON r.id=e.source_registration_id
    WHERE b.student_id=$1 AND b.course_id=$2 AND b.status<>'CANCELLED' AND b.is_active AND b.deleted_at IS NULL
    AND ($3::uuid IS NULL OR b.enrollment_id IN (SELECT id FROM lineage))
    ORDER BY b.created_at DESC,b.id LIMIT 1 FOR UPDATE OF b`, [student, course, previous])).rows[0];
}
export async function hasCompleted(student: string, course: string, db: DbClient = pool) {
  return (await db.query("SELECT id FROM enrollments WHERE student_id=$1 AND course_id=$2 AND status='COMPLETED' AND is_active AND deleted_at IS NULL LIMIT 1", [student, course])).rowCount !== 0;
}
export async function end(id: string, status: string, note: string | undefined, db: DbClient = pool) {
  await db.query("UPDATE enrollments SET status=$2,ended_at=now(),note=nullif(concat_ws(' | ',nullif(note,''),$3::text),'') WHERE id=$1", [id, status, note || null]);
}
export async function changeStatus(studentId: string, status: string, note: string | undefined, actor: string, db: DbClient = pool) {
  await db.query(`UPDATE student_profiles SET status=$2,status_changed_by_user_id=$4,note=coalesce($3,note),
    current_class_id=CASE WHEN $2::varchar='DROPPED' THEN NULL ELSE current_class_id END WHERE id=$1`, [studentId, status, note || null, actor]);
}
export async function insert(student: string, target: Class, price: Snapshot, exemption: string | undefined,
  previous: string | undefined, note: string | undefined, actor: string, db: DbClient = pool) {
  const { rows } = await db.query<{ id: string; enrollmentCode: string; enrolledAt: Date }>(`INSERT INTO enrollments
    (student_id,course_id,class_id,branch_id,source_registration_id,tuition_policy_id_snapshot,tuition_policy_code_snapshot,
    listed_tuition_snapshot_vnd,discount_snapshot_vnd,agreed_tuition_vnd,billing_exemption_reason,previous_enrollment_id,note)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id,enrollment_code AS "enrollmentCode",enrolled_at AS "enrolledAt"`,
    [student, target.course_id, target.id, target.branch_id, price.registrationId, price.policyId, price.policyCode,
      price.listed, price.discount, price.agreed, exemption?.toUpperCase(), previous, note]);
  await db.query(`UPDATE student_profiles SET status='STUDYING',current_course_id=$2,current_class_id=$3,branch_id=$4,
    status_changed_by_user_id=$5 WHERE id=$1`, [student, target.course_id, target.id, target.branch_id, actor]);
  return {
    ...rows[0]!, studentId: student, courseId: target.course_id, courseName: target.course_name, classId: target.id, classCode: target.class_code,
    branchId: target.branch_code, branchName: target.branch_name, status: 'active', agreedTuitionVnd: price.agreed, listedTuitionSnapshotVnd: price.listed,
    discountSnapshotVnd: price.discount, tuitionPolicyIdSnapshot: price.policyId, tuitionPolicyCodeSnapshot: price.policyCode,
    sourceRegistrationCode: price.registrationCode, billingExemptionReason: exemption, note
  };
}
export async function moveReceivables(source: string, target: Class, db: DbClient = pool) {
  await db.query(`WITH RECURSIVE lineage AS (
    SELECT id,previous_enrollment_id FROM enrollments WHERE id=$1 UNION
    SELECT e.id,e.previous_enrollment_id FROM enrollments e JOIN lineage l ON e.id=l.previous_enrollment_id)
    UPDATE receivables SET class_id=$2,branch_id=$3 WHERE enrollment_id IN (SELECT id FROM lineage)
    AND is_active AND deleted_at IS NULL AND status<>'CANCELLED'`, [source, target.id, target.branch_id]);
}
export async function logTransfer(source: Existing, target: Class, student: string, reason: string, actor: string, db: DbClient = pool) {
  await db.query(`INSERT INTO class_transfer_history(student_id,enrollment_id,course_id,from_class_id,to_class_id,reason,transferred_by_user_id)
    VALUES($1,$2,$3,$4,$5,$6,$7)`, [student, source.id, target.course_id, source.class_id, target.id, reason, actor]);
}

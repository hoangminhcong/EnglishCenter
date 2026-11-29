import { pool, type DbClient } from '../../config/db.ts';
import type { PolicyInput, PolicyStatus } from './tuition.schema.ts';

const today = "(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date";
const fields = `p.id, p.policy_code AS "policyCode", c.id AS "courseId", c.name AS "courseName",
  to_jsonb(p.listed_tuition_vnd) AS "listedTuitionVnd", coalesce(p.discount_program_name,'') AS "discountProgramName",
  to_jsonb(p.discount_percent) AS "discountPercent", to_jsonb(p.discount_amount_vnd) AS "discountFixedVnd",
  to_jsonb(p.net_tuition_vnd) AS "netTuitionVnd", to_char(p.effective_from,'YYYY-MM-DD') AS "effectiveFrom",
  to_char(p.effective_to,'YYYY-MM-DD') AS "effectiveTo", coalesce(p.note,'') AS "applicabilityNote",
  CASE WHEN p.status='ACTIVE' AND p.effective_to < ${today} THEN 'expired' ELSE lower(p.status) END AS status`;
const joinCourse = 'FROM tuition_policies p JOIN course_catalogs c ON c.id=p.course_id';

export async function listManaged(id?: string, db: DbClient = pool) {
  const { rows } = await db.query(`SELECT ${fields}, p.updated_at AS "updatedAt", coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',h.id,'versionNumber',h.version_number,'changedAt',h.created_at,
      'changedBy',h.changed_by_name,'note',h.note,'listedTuitionVnd',h.listed_tuition_vnd,'netTuitionVnd',h.net_tuition_vnd)
      ORDER BY h.version_number DESC) FROM tuition_policy_history h WHERE h.policy_id=p.id
    ),'[]'::jsonb) AS history ${joinCourse}
    WHERE ($1::uuid IS NULL OR p.id=$1) ORDER BY p.updated_at DESC, p.id`, [id ?? null]);
  return rows;
}

export async function listEffective(db: DbClient = pool) {
  return (await db.query(`SELECT ${fields} ${joinCourse} WHERE c.deleted_at IS NULL AND c.is_active
    AND c.status IN ('ACTIVE','PAUSED') AND p.status='ACTIVE'
    AND p.effective_from <= ${today} AND (p.effective_to IS NULL OR p.effective_to >= ${today})
    ORDER BY c.display_order, p.policy_code`)).rows;
}

export async function lockPolicy(id: string, db: DbClient = pool) {
  return (await db.query<{ courseId: string; effectiveFrom: string; effectiveTo: string | null }>(
    `SELECT course_id AS "courseId", to_char(effective_from,'YYYY-MM-DD') AS "effectiveFrom",
     to_char(effective_to,'YYYY-MM-DD') AS "effectiveTo" FROM tuition_policies WHERE id::text=$1 FOR UPDATE`,
    [id])).rows[0];
}

export async function lockCourse(courseId: string, db: DbClient = pool) {
  const result = await db.query('SELECT id FROM course_catalogs WHERE id::text=$1 AND deleted_at IS NULL FOR NO KEY UPDATE', [courseId]);
  return result.rows.length > 0;
}

export async function hasOverlap(courseId: string, from: string, to: string | null, id?: string, db: DbClient = pool) {
  const { rows } = await db.query(`SELECT 1 FROM tuition_policies WHERE course_id=$1 AND status='ACTIVE'
    AND ($2::uuid IS NULL OR id<>$2) AND (effective_to IS NULL OR effective_to >= $3::date)
    AND ($4::date IS NULL OR effective_from <= $4) LIMIT 1`, [courseId, id ?? null, from, to]);
  return rows.length > 0;
}

export async function save(id: string | undefined, input: PolicyInput, net: number, userId: string, db: DbClient = pool) {
  const values = [input.policyCode, input.courseId, input.listedTuitionVnd, input.discountProgramName,
    input.discountPercent, input.discountFixedVnd, net, input.effectiveFrom, input.effectiveTo,
    input.status.toUpperCase(), input.applicabilityNote];
  const sql = id === undefined
    ? `INSERT INTO tuition_policies (policy_code,course_id,listed_tuition_vnd,discount_program_name,discount_percent,
       discount_amount_vnd,net_tuition_vnd,effective_from,effective_to,status,note,created_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`
    : `UPDATE tuition_policies SET policy_code=$1,course_id=$2,listed_tuition_vnd=$3,discount_program_name=$4,
       discount_percent=$5,discount_amount_vnd=$6,net_tuition_vnd=$7,effective_from=$8,effective_to=$9,status=$10,
       note=$11 WHERE id=$12`;
  const result = await db.query<{ id: string }>(sql + ' RETURNING id', [...values, id ?? userId]);
  return result.rows[0]!.id;
}

export async function setStatus(id: string, status: PolicyStatus, db: DbClient = pool) {
  await db.query('UPDATE tuition_policies SET status=$2 WHERE id=$1', [id, status.toUpperCase()]);
}

export async function appendHistory(id: string, userId: string, name: string, note: string, db: DbClient = pool) {
  await db.query(`INSERT INTO tuition_policy_history (policy_id, version_number, changed_by_user_id, changed_by_name,
    note, listed_tuition_vnd, net_tuition_vnd)
    SELECT p.id,(SELECT coalesce(max(version_number),0)+1 FROM tuition_policy_history WHERE policy_id=p.id),
      $2,$3,$4,p.listed_tuition_vnd,p.net_tuition_vnd FROM tuition_policies p WHERE p.id=$1`, [id, userId, name, note]);
}

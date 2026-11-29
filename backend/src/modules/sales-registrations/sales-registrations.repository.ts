import { pool, type DbClient } from '../../config/db.ts';
import { scopedRecords, scopeParams, type SalesAccess, type SalesOwner } from '../../shared/types/sales-access.ts';
import type { Registration, Transition } from './sales-registrations.schema.ts';

type RegistrationData = Pick<Registration, 'leadId' | 'courseId' | 'branchId' | 'classId' | 'scoreGoal' | 'commitment' | 'estimatedTuition'> &
{ id: string; saleId: string; status: Transition['toStatus'] };
type Row = SalesOwner & { data: RegistrationData };
type ClassSlot = { course_id: string; study_days: string; start_time: string; end_time: string; start_date: string; end_date: string | null };
type Catalog = ClassSlot & {
  id: string; class_code: string; class_name: string; max_students: number; seats: number; status: string; expired: boolean | null;
  branch_id: string; branch_name: string; branch_code: string; course_code: string; course_name: string; target_score_label: string;
  skill_category: string; course_price: string; milestone_id: string | null; milestone_label: string | null;
  policy_id: string | null; policy_code: string | null; policy_price: string | null; net_tuition_vnd: string | null; discount_program_name: string | null;
  version_code: string | null; total_min: number | null; total_max: number | null; speaking_min: number | null; speaking_max: number | null;
  writing_min: number | null; writing_max: number | null;
};
const today = "(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date";
export async function record(id: string, lock: boolean | 'share', db: DbClient = pool) {
  if (lock) await db.query('SELECT id FROM course_registrations WHERE id::text=$1 FOR ' + (lock === 'share' ? 'SHARE' : 'UPDATE'), [id]);
  return (await db.query<Row>('SELECT * FROM sales_registration_records WHERE id::text=$1', [id])).rows[0];
}
export async function list(access: SalesAccess, db: DbClient = pool) {
  return (await db.query<Row>(`SELECT data FROM sales_registration_records WHERE ${scopedRecords} ORDER BY updated_at DESC,id`,
    scopeParams(access))).rows.map(r => r.data);
}
export async function history(id: string, db: DbClient = pool) {
  return (await db.query(`SELECT h.id,h.registration_id AS "registrationId",crm_status(h.from_status) AS "fromStatus",
    crm_status(h.to_status) AS "toStatus",h.changed_by_user_id AS "changedByUserId",e.full_name AS "changedByName",h.changed_at AS "changedAt",h.note
    FROM registration_status_history h JOIN employee_profiles e ON e.user_id=h.changed_by_user_id
    WHERE h.registration_id=$1 ORDER BY h.changed_at DESC,h.id`, [id])).rows.map(row => ({ ...row, note: row.note ?? undefined }));
}
export async function catalog(id: string, db: DbClient = pool) {
  // A concurrent enrollment also locks the class. Read occupancy after acquiring that lock.
  await db.query('SELECT id FROM classes WHERE id=$1 FOR UPDATE', [id]);
  return (await db.query<Catalog>(`SELECT c.id,c.class_code,c.class_name,c.study_days,c.start_time,c.end_time,c.start_date::text,c.end_date::text,
    c.max_students,c.status,c.registration_deadline<${today} AS expired,b.id AS branch_id,b.code AS branch_code,b.name AS branch_name,
    k.id AS course_id,k.code AS course_code,k.name AS course_name,k.target_score_label,k.skill_category,k.listed_tuition_vnd AS course_price,
    m.id AS milestone_id,CASE WHEN m.applicability_scope='NEW_COURSES_ONLY' AND k.created_at<m.updated_at AND m.version_number>1
      THEN coalesce((SELECT h.definition->>'label' FROM toeic_milestone_history h WHERE h.milestone_id=m.id
        AND h.created_at>=k.created_at ORDER BY h.version_number LIMIT 1),k.target_score_label) ELSE m.label END AS milestone_label,
    p.id AS policy_id,p.policy_code,p.listed_tuition_vnd AS policy_price,p.net_tuition_vnd,p.discount_program_name,
    s.version_code,s.total_min,s.total_max,s.speaking_min,s.speaking_max,s.writing_min,s.writing_max,
    (SELECT count(DISTINCT student_id)::int FROM enrollments WHERE class_id=c.id AND is_active AND deleted_at IS NULL AND status IN ('HOLD','ACTIVE')) AS seats
    FROM classes c JOIN branches b ON b.id=c.branch_id AND b.is_active AND b.deleted_at IS NULL
    JOIN course_catalogs k ON k.id=c.course_id AND k.is_active AND k.deleted_at IS NULL AND k.status='ACTIVE'
    LEFT JOIN toeic_milestones m ON m.id=k.milestone_id AND m.is_active
    LEFT JOIN LATERAL (SELECT * FROM tuition_policies WHERE course_id=k.id AND status='ACTIVE' AND effective_from<=${today}
      AND (effective_to IS NULL OR effective_to>=${today}) ORDER BY effective_from DESC,id LIMIT 1) p ON true
    LEFT JOIN LATERAL (SELECT * FROM score_scale_versions WHERE status='ACTIVE' ORDER BY updated_at DESC,id LIMIT 1) s ON true
    WHERE c.id=$1 AND c.is_active AND c.deleted_at IS NULL`, [id])).rows[0];
}

export async function activeClasses(leadId: string, id: string | undefined, classId: string, db: DbClient = pool) {
  return (await db.query<ClassSlot & { actual: boolean; overlaps: boolean }>(`SELECT r.course_id,c.study_days,c.start_time,c.end_time,c.start_date::text,c.end_date::text,
    EXISTS(SELECT 1 FROM schedule_sessions WHERE class_id=$3) AND EXISTS(SELECT 1 FROM schedule_sessions WHERE class_id=c.id) AS actual,
    EXISTS(SELECT 1 FROM schedule_sessions a JOIN schedule_sessions b ON b.session_date=a.session_date
      AND a.start_time<b.end_time AND b.start_time<a.end_time WHERE a.class_id=$3 AND b.class_id=c.id
      AND a.status<>'CANCELLED' AND b.status<>'CANCELLED') AS overlaps
    FROM course_registrations r JOIN classes c ON c.id=r.class_id WHERE r.lead_id=$1 AND r.id IS DISTINCT FROM $2::uuid
    AND r.is_active AND r.deleted_at IS NULL AND r.status NOT IN ('CANCELLED','REJECTED')`, [leadId, id, classId])).rows;
}

export async function save(id: string | undefined, input: Registration, branchId: string, owner: string, status: string, db: DbClient = pool) {
  const values = [input.leadId, input.courseId, branchId, input.classId, owner, input.estimatedTuition.policyId, input.scoreGoal,
  input.commitment, input.estimatedTuition, status];
  const sql = id ? `UPDATE course_registrations SET course_id=$2,branch_id=$3,class_id=$4,tuition_policy_id=$6,score_goal=$7,
    commitment=$8,estimated_tuition=$9,status=$10::varchar,submitted_at=CASE WHEN $10::varchar='SUBMITTED' THEN now() ELSE submitted_at END
    WHERE id=$11 AND lead_id=$1 AND sale_id=$5` :
    `INSERT INTO course_registrations(lead_id,course_id,branch_id,class_id,sale_id,tuition_policy_id,score_goal,commitment,estimated_tuition,status,
    submitted_at,registration_code) SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10::varchar,CASE WHEN $10::varchar='SUBMITTED' THEN now() END,
    'REG-'||to_char(${today},'YYYY')||'-'||lpad(n,greatest(4,length(n)),'0') FROM (SELECT nextval('sales_registration_number')::text AS n) seq`;
  return (await db.query<{ id: string }>(sql + ' RETURNING id', id ? [...values, id] : values)).rows[0]!.id;
}
export async function snapshot(id: string, c: NonNullable<Awaited<ReturnType<typeof catalog>>>, input: Registration, db: DbClient = pool) {
  const price = input.estimatedTuition;
  const summary = c.end_time ? c.study_days + ' (' + c.start_time + ' – ' + c.end_time + ')' : [...new Set([c.study_days, c.start_time])].filter(Boolean).join(' ');
  await db.query(`INSERT INTO registration_snapshots(registration_id,course_code,course_name,target_outcome_label,branch_name,
    class_code,class_name,class_schedule_summary,class_start_date,listed_tuition_vnd,policy_code,discount_program_name,discount_amount_vnd,
    net_estimated_tuition_vnd,scale_version_code) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
    ON CONFLICT(registration_id) DO UPDATE SET captured_at=now(),course_code=excluded.course_code,course_name=excluded.course_name,
    target_outcome_label=excluded.target_outcome_label,branch_name=excluded.branch_name,class_code=excluded.class_code,class_name=excluded.class_name,
    class_schedule_summary=excluded.class_schedule_summary,class_start_date=excluded.class_start_date,listed_tuition_vnd=excluded.listed_tuition_vnd,
    policy_code=excluded.policy_code,discount_program_name=excluded.discount_program_name,discount_amount_vnd=excluded.discount_amount_vnd,
    net_estimated_tuition_vnd=excluded.net_estimated_tuition_vnd,scale_version_code=excluded.scale_version_code`,
    [id, c.course_code, c.course_name, c.target_score_label, c.branch_name, c.class_code, c.class_name, summary, c.start_date, price.listedTuitionVnd,
      price.policyCode, price.discountProgramName, price.discountAmountVnd, price.netEstimatedTuitionVnd, input.scoreGoal.scaleVersionCode]);
}
export async function appendHistory(id: string, from: string | null, to: string, actor: string, note: string | undefined, db: DbClient = pool) {
  await db.query('INSERT INTO registration_status_history(registration_id,from_status,to_status,changed_by_user_id,note) VALUES($1,$2,$3,$4,$5)',
    [id, from, to, actor, note]);
}
export async function convert(id: string, student: string, classId: string, db: DbClient = pool) {
  const result = await db.query(`UPDATE course_registrations SET student_id=$2,class_id=$3,status='CONVERTED'
    WHERE id=$1 AND status='APPROVED' AND is_active AND deleted_at IS NULL`,[id,student,classId]);
  return result.rowCount === 1;
}
export async function setStatus(id: string, status: string, reviewer: string | undefined, note: string | undefined, db: DbClient = pool) {
  await db.query(`UPDATE course_registrations SET status=$2,reviewer_user_id=coalesce($3,reviewer_user_id),
    reviewed_at=CASE WHEN $3::uuid IS NULL THEN reviewed_at ELSE now() END,
    reviewer_note=CASE WHEN $3::uuid IS NULL THEN reviewer_note ELSE coalesce($4,reviewer_note) END WHERE id=$1`, [id, status, reviewer, note]);
}

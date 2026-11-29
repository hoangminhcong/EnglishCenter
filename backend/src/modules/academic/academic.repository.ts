import { pool, type DbClient } from '../../config/db.ts';
import { academicParams } from '../../shared/types/academic-access.ts';
import { scopedRecords, scopeParams, type SalesAccess, type SalesOwner } from '../../shared/types/sales-access.ts';
import type { Contact } from './academic.schema.ts';

type Registration = {
  id: string; registrationCode: string; status: string; leadId: string; leadFullName: string; leadPhone: string; leadEmail?: string;
  saleOwnerId: string; saleOwnerName: string; courseId: string; courseName: string; branchId: string; branchName: string;
  classId: string; classCode: string; classStartDate: string; classScheduleSummary?: string;
  entryScoreTotal: number; targetScoreTotal: number; listedTuitionVnd: number; discountAmountVnd: number; netEstimatedTuitionVnd: number;
  tuitionPolicyId?: string; tuitionPolicyCode?: string; discountReason?: string; advisedOutcomeLabel: string;
  commitmentConditionsText: string; consultationNote?: string; reviewerNote?: string; submittedAt: string; updatedAt: string;
};
type Row = SalesOwner & { data: Registration; student_id: string | null };
const registrations = `SELECT r.id,r.student_id,r.registration_code,r.sale_id AS owner_id,emp.department_id,r.branch_id,
  jsonb_strip_nulls(jsonb_build_object('id',r.id,'registrationCode',r.registration_code,'status',crm_status(r.status),
    'leadId',r.lead_id,'leadFullName',l.full_name,'leadPhone',l.phone,'leadEmail',l.email,'saleOwnerId',r.sale_id,
    'saleOwnerName',coalesce(emp.full_name,u.username),'courseId',k.id,'courseName',k.name,'branchId',b.code,'branchName',b.name,
    'classId',c.id,'classCode',c.class_code,'classStartDate',c.start_date,'classScheduleSummary',s.class_schedule_summary,
    'entryScoreTotal',coalesce((r.score_goal->>'currentScore')::int,0),'targetScoreTotal',coalesce((r.score_goal->>'targetScore')::int,0),
    'listedTuitionVnd',coalesce(s.listed_tuition_vnd,(r.estimated_tuition->>'listedTuitionVnd')::bigint,0),
    'discountAmountVnd',coalesce(s.discount_amount_vnd,(r.estimated_tuition->>'discountAmountVnd')::bigint,0),
    'netEstimatedTuitionVnd',coalesce(s.net_estimated_tuition_vnd,(r.estimated_tuition->>'netEstimatedTuitionVnd')::bigint,0),
    'tuitionPolicyId',r.tuition_policy_id,'tuitionPolicyCode',coalesce(s.policy_code,r.estimated_tuition->>'policyCode'),
    'discountReason',coalesce(s.discount_program_name,r.estimated_tuition->>'discountProgramName'),
    'advisedOutcomeLabel',coalesce(r.commitment->>'advisedOutcomeLabel',s.target_outcome_label,''),
    'commitmentConditionsText',coalesce(r.commitment->>'attendanceAndHomeworkConditions',''),
    'consultationNote',nullif(concat_ws(' • ',nullif(l.learning_need,''),nullif(l.current_level_note,'')),''),
    'reviewerNote',r.reviewer_note,'submittedAt',coalesce(r.submitted_at,r.created_at),'updatedAt',r.updated_at)) AS data
  FROM course_registrations r JOIN leads l ON l.id=r.lead_id JOIN classes c ON c.id=r.class_id
  JOIN course_catalogs k ON k.id=r.course_id JOIN branches b ON b.id=r.branch_id JOIN user_accounts u ON u.id=r.sale_id
  LEFT JOIN employee_profiles emp ON emp.user_id=r.sale_id LEFT JOIN registration_snapshots s ON s.registration_id=r.id
  WHERE r.is_active AND r.deleted_at IS NULL`;
export async function queueRegistrations(access: SalesAccess, strictBranch: boolean, db: DbClient = pool) {
  return (await db.query<Row>(`SELECT data FROM (${registrations}
    AND r.status IN ('SUBMITTED','REVIEWING','NEED_ADDITIONAL_INFO','APPROVED')) q WHERE ${scopedRecords}
    ORDER BY (data->>'submittedAt')::timestamptz DESC,id`, strictBranch ? academicParams(access) : scopeParams(access))).rows.map(r => r.data);
}
export async function lockRegistration(key: string, byCode: boolean, db: DbClient = pool) {
  const condition = byCode ? 'registration_code=$1' : 'id=$1';
  const row = (await db.query<{ id: string }>('SELECT id FROM course_registrations WHERE ' + condition + ' AND is_active AND deleted_at IS NULL FOR UPDATE', [key])).rows[0];
  if (!row) return undefined;
  return (await db.query<Row>(registrations + ' AND r.id=$1 FOR SHARE OF l', [row.id])).rows[0];
}

type Log = {
  id: string; targetKey: string; studentOrLeadName: string; phone: string; contactedAt: string;
  contactedByUserId: string; contactedByName: string; resultSummary: string; nextFollowUpDate?: string; note?: string
};
const logs = `SELECT l.id,coalesce(l.registration_id,l.student_id) AS "targetKey",l.contact_name AS "studentOrLeadName",l.phone,
  l.contacted_at AS "contactedAt",l.contacted_by_user_id AS "contactedByUserId",e.full_name AS "contactedByName",
  l.result_summary AS "resultSummary",l.next_follow_up_date::text AS "nextFollowUpDate",l.note
  FROM placement_contact_logs l JOIN employee_profiles e ON e.user_id=l.contacted_by_user_id`;
export async function contacts(access: SalesAccess, strictBranch: boolean, db: DbClient = pool) {
  const academicScope = scopedRecords.replace(/\$(\d)/g, (_, n: string) => '$' + (Number(n) + 4));
  return (await db.query<{ data: Log }>(`SELECT jsonb_strip_nulls(to_jsonb(item)) AS data FROM (${logs}
    WHERE l.registration_id IN (SELECT id FROM sales_registration_records WHERE ${scopedRecords})
      OR l.student_id IN (SELECT id FROM academic_student_records WHERE ${academicScope})
    ORDER BY l.contacted_at DESC,l.id) item ORDER BY item."contactedAt" DESC,id`, [...(strictBranch ? academicParams(access) : scopeParams(access)), ...academicParams(access)])).rows.map(r => r.data);
}
export async function contact(input: Contact, registration: boolean, name: string, phone: string, actor: string, db: DbClient = pool) {
  const { rows } = await db.query<{ id: string }>(`INSERT INTO placement_contact_logs(student_id,registration_id,contact_name,phone,
    contacted_by_user_id,result_summary,next_follow_up_date,note) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [registration ? null : input.targetKey, registration ? input.targetKey : null, name, phone, actor, input.resultSummary, input.nextFollowUpDate || null, input.note]);
  return (await db.query<{ data: Log }>(`SELECT jsonb_strip_nulls(to_jsonb(item)) AS data FROM (${logs} WHERE l.id=$1) item`, [rows[0]!.id])).rows[0]!.data;
}
export async function defaultCourse(db: DbClient = pool) {
  return (await db.query<{ id: string; name: string }>(`SELECT id,name FROM course_catalogs WHERE slug='foundation-toeic'
    AND is_active AND status='ACTIVE' AND deleted_at IS NULL`)).rows[0];
}

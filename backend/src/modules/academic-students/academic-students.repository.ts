import { pool, type DbClient } from '../../config/db.ts';
import { academicParams } from '../../shared/types/academic-access.ts';
import { scopedRecords, type SalesAccess, type SalesOwner } from '../../shared/types/sales-access.ts';
import type { StudentInput } from './academic-students.schema.ts';

type Score = { lc: number; rc: number; total: number };
export type Student = {
  id: string; studentCode: string; fullName: string; phone: string; email?: string; branchId: string; branchName: string;
  learningStatus: string; currentCourseId?: string; currentCourseName?: string; currentClassId?: string;
  entryScore: Score; goalScore: Score; commitmentSummary?: { advisedOutcomeLabel: string; conditionsText: string };
  expectedStartMonth?: string; note?: string; updatedAt: string;
};
type Record = SalesOwner & { data: Student };
export async function list(access: SalesAccess, waiting = false, db: DbClient = pool) {
  const { rows } = await db.query<Record>(`SELECT data FROM academic_student_records WHERE ${scopedRecords}
    ${waiting ? "AND data->>'learningStatus'='waiting_placement'" : ''} ORDER BY data->>'fullName',id`, academicParams(access));
  return rows.map(r => r.data);
}
export async function record(id: string, lock: boolean, db: DbClient = pool) {
  if (lock) await db.query('SELECT id FROM student_profiles WHERE id::text=$1 FOR UPDATE', [id]);
  return (await db.query<Record>('SELECT * FROM academic_student_records WHERE id::text=$1', [id])).rows[0];
}
export async function contactMatches(phone: string, email: string | undefined, db: DbClient = pool) {
  if (email) await db.query('SELECT pg_advisory_xact_lock(2,hashtext(lower(trim($1))))', [email]);
  await db.query('SELECT pg_advisory_xact_lock(8,hashtext(crm_phone($1)))', [phone]);
  return (await db.query<{ id: string; same_phone: boolean; email_conflict: boolean }>(`SELECT id,crm_phone(phone)=crm_phone($1) AS same_phone,
    coalesce(nullif(lower(trim(email)),'') <> lower(trim($2)),false) AS email_conflict
    FROM student_profiles WHERE is_active AND deleted_at IS NULL
    AND (crm_phone(phone)=crm_phone($1) OR lower(trim(email))=lower(trim($2))) ORDER BY id`, [phone, email || null])).rows;
}
export async function save(id: string | undefined, input: StudentInput, branch: string, actor: string, db: DbClient = pool) {
  const params = [input.fullName, input.phone, input.email || null, input.dateOfBirth || null, input.schoolOrWork || null,
    branch, input.currentCourseId || null, input.entryLc, input.entryRc, input.goalLc, input.goalRc, input.expectedStartMonth || null, input.note || null];
  const query = id ? `UPDATE student_profiles SET full_name=$1,phone=$2,email=$3,date_of_birth=$4,school_or_work=$5,
    branch_id=$6,current_course_id=coalesce($7,current_course_id),entry_lc_score=$8,entry_rc_score=$9,
    entry_total_score=CASE WHEN entry_lc_score=$8 AND entry_rc_score=$9 THEN entry_total_score ELSE $8::int+$9::int END,
    goal_lc_score=$10,goal_rc_score=$11,
    goal_total_score=CASE WHEN goal_lc_score=$10 AND goal_rc_score=$11 THEN goal_total_score ELSE $10::int+$11::int END,
    expected_start_month=coalesce($12,expected_start_month),
    note=$13 WHERE id=$14` :
    `INSERT INTO student_profiles(full_name,phone,email,date_of_birth,school_or_work,branch_id,current_course_id,entry_lc_score,
      entry_rc_score,entry_total_score,goal_lc_score,goal_rc_score,goal_total_score,expected_start_month,note,created_by_user_id)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$8::int+$9::int,$10,$11,$10::int+$11::int,
       coalesce($12,to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh','YYYY-MM')),$13,$14)`;
  return (await db.query<{ id: string }>(query + ' RETURNING id', [...params, id ?? actor])).rows[0]!.id;
}
export async function attachRegistration(student: string, reg: string, commitment: object,
  scores: { entry: number; goal: number } | undefined, db: DbClient = pool) {
  await db.query(`UPDATE student_profiles SET source_registration_id=$2,commitment_summary=$3,
    entry_total_score=coalesce($4,entry_total_score),goal_total_score=coalesce($5,goal_total_score) WHERE id=$1`,
    [student, reg, commitment, scores?.entry, scores?.goal]);
}

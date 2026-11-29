import { pool, type DbClient } from '../../config/db.ts';
import type { AccountStatus } from '../../shared/constants/roles.ts';
import type { PermissionScope } from '../../shared/types/permission-scope.ts';
import type { CreateStaff, StaffProfile, StaffRole, UpdateStaff } from './staff-accounts.schema.ts';

export type Access = { scope: PermissionScope; userId: string; departmentId: string };
const accessValues = ({ scope, userId, departmentId }: Access) => [scope.type, userId, departmentId, scope.scopeIds];
const profiles = `FROM user_accounts u
  LEFT JOIN employee_profiles e ON e.user_id=u.id AND e.deleted_at IS NULL
  LEFT JOIN student_profiles s ON s.user_id=u.id AND s.deleted_at IS NULL`;
const visible = `u.deleted_at IS NULL AND (e.id IS NOT NULL OR s.id IS NOT NULL) AND (
  $1='ALL' OR ($1='OWN' AND u.id=$2::uuid) OR ($1='TEAM' AND e.department_id=$3::uuid)
  OR ($1='BRANCH' AND coalesce(e.branch_id,s.branch_id)=ANY($4::uuid[])))`;

type Assignment = {
  userId: string; roleId: StaffRole; scopeType: PermissionScope['type']; scopeIds: string[];
  assignedByUserId?: string; assignedAt: string
};
type Employee = StaffProfile & {
  id: string; userId: string; departmentName: string; branchName: string;
  status: 'ACTIVE' | 'INACTIVE'; assignedClassCodes: string[]
};
type Student = {
  profileId: string; studentCode: string; fullName: string; enrolledClassCode: string;
  courseName: string; entryScore: number; targetScore: number; branchName: string
};
type AccountRow = {
  id: string; username: string; email: string; phone: string; accountType: 'STAFF' | 'STUDENT';
  status: AccountStatus; provisioningMethod: string; mustChangePassword: boolean; createdAt: Date; updatedAt: Date;
  lastLoginAt: Date | null; invitationSentAt: Date | null; employee: Employee | null; student: Student | null;
  assignments: Assignment[]; permissions: string[]
};

export async function accountRows(access: Access, userId?: string, db: DbClient = pool) {
  const { rows } = await db.query<AccountRow>(
    `SELECT u.id,u.username,u.email,coalesce(e.phone,s.phone,'') AS phone,u.account_type AS "accountType",
      u.status,u.provisioning_method AS "provisioningMethod",u.must_change_password AS "mustChangePassword",
      u.created_at AS "createdAt",u.updated_at AS "updatedAt",u.last_login_at AS "lastLoginAt",
      u.invitation_sent_at AS "invitationSentAt",
      CASE WHEN e.id IS NOT NULL THEN jsonb_strip_nulls(jsonb_build_object(
        'id',e.id,'userId',u.id,'profileType',e.profile_type,'fullName',e.full_name,'employeeCode',e.employee_code,
        'email',e.email,'phone',e.phone,'branchId',b.code,'branchName',b.name,'departmentId',d.code,
        'departmentName',d.name,'jobTitle',e.job_title,'verifiedToeicScore',e.verified_toeic_score,
        'specializations',e.specializations,'status',e.status,'assignedClassCodes',ARRAY(
          SELECT c.class_code FROM classes c WHERE c.teacher_id=e.id AND c.deleted_at IS NULL ORDER BY c.class_code)))
      END AS employee,
      CASE WHEN s.id IS NOT NULL THEN jsonb_build_object('profileId',s.id,'studentCode',s.student_code,
        'fullName',s.full_name,'branchName',b.name,'enrolledClassCode',coalesce(cl.class_code,''),
        'courseName',coalesce(cc.name,''),'entryScore',s.entry_total_score,'targetScore',s.goal_total_score) END AS student,
      coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'userId',u.id,'roleId',r.code,'scopeType',a.scope_type,'scopeIds',ARRAY(SELECT br.code FROM branches br
          WHERE br.id=ANY(a.scope_ids) ORDER BY br.code),'assignedByUserId',a.assigned_by_user_id,'assignedAt',a.created_at))
        ORDER BY a.created_at,a.id) FROM user_role_assignments a JOIN roles r ON r.id=a.role_id
        WHERE a.user_id=u.id AND a.is_active AND r.is_active AND r.portal_type='STAFF'),'[]') AS assignments,
      ARRAY(SELECT DISTINCT p.code FROM user_role_assignments a JOIN roles r ON r.id=a.role_id
        JOIN role_permissions rp ON rp.role_id=r.id JOIN permissions p ON p.id=rp.permission_id
        WHERE a.user_id=u.id AND a.is_active AND r.is_active ORDER BY p.code) AS permissions
     ${profiles}
     JOIN branches b ON b.id=coalesce(e.branch_id,s.branch_id)
     LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN classes cl ON cl.id=s.current_class_id
     LEFT JOIN course_catalogs cc ON cc.id=s.current_course_id
     WHERE ${visible} AND ($5::text IS NULL OR u.id::text=$5) ORDER BY u.created_at DESC,u.id`,
    [...accessValues(access), userId ?? null]);
  return rows;
}

export async function listAudit(access: Access, db: DbClient = pool) {
  const { rows } = await db.query(
    `SELECT l.id,u.id AS "targetUserId",u.username AS "targetUsername",coalesce(e.full_name,s.full_name) AS "targetFullName",
      l.action_type AS "actionType",actor.id AS "actorUserId",coalesce(ae.full_name,ast.full_name,actor.username) AS "actorName",
      l.occurred_at AS "occurredAt",l.previous_summary AS "previousSummary",l.next_summary AS "nextSummary",l.reason
     ${profiles} JOIN account_audit_logs l ON l.target_user_id=u.id JOIN user_accounts actor ON actor.id=l.actor_user_id
     LEFT JOIN employee_profiles ae ON ae.user_id=actor.id LEFT JOIN student_profiles ast ON ast.user_id=actor.id
     WHERE ${visible} ORDER BY l.occurred_at DESC,l.id`, accessValues(access));
  return rows.map(row => ({ ...row, previousSummary: row.previousSummary ?? undefined, reason: row.reason ?? undefined }));
}

export async function roleMatrix(access: Access, db: DbClient = pool) {
  const { rows } = await db.query<{ role: StaffRole; label: string; description: string | null; accountCount: number; permissions: string[] }>(
    `SELECT r.code AS role,r.name AS label,r.description,
      (SELECT count(*)::int ${profiles} JOIN user_role_assignments a ON a.user_id=u.id
       WHERE a.role_id=r.id AND a.is_active AND ${visible}) AS "accountCount",
      ARRAY(SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id
            WHERE rp.role_id=r.id ORDER BY p.code) AS permissions
     FROM roles r WHERE r.portal_type='STAFF' AND r.is_active ORDER BY r.code`, accessValues(access));
  return rows;
}

export async function lookup(access: Access, role: 'SALES' | 'TEACHER', db: DbClient = pool) {
  const { rows } = await db.query(
    `SELECT u.id,e.full_name AS "fullName",e.employee_code AS "employeeCode",b.name AS "branchName"
     ${profiles} JOIN branches b ON b.id=e.branch_id
     WHERE ${visible} AND u.status='ACTIVE' AND u.is_active AND e.is_active AND e.status='ACTIVE'
       AND (($5='TEACHER' AND e.profile_type='TEACHER') OR EXISTS (
          SELECT 1 FROM user_role_assignments a JOIN roles r ON r.id=a.role_id
          WHERE a.user_id=u.id AND a.is_active AND r.is_active AND r.code=$5))
     ORDER BY e.full_name,u.id`,
    [...accessValues(access), role]);
  return rows;
}

export async function resolveProfileRefs(profile: StaffProfile, db: DbClient = pool) {
  const { rows } = await db.query<{ branchId: string; departmentId: string }>(
    `SELECT b.id AS "branchId",d.id AS "departmentId" FROM branches b CROSS JOIN departments d
     WHERE (b.code=$1 OR b.id::text=$1) AND b.is_active AND b.deleted_at IS NULL
       AND (d.code=$2 OR d.id::text=$2) AND d.is_active AND $3=ANY(d.profile_types)
     ORDER BY (b.code=$1) DESC,(d.code=$2) DESC LIMIT 1 FOR SHARE OF b,d`, [profile.branchId, profile.departmentId, profile.profileType]);
  return rows[0];
}

export async function resolveBranchScope(codes: string[], db: DbClient = pool) {
  const { rows } = await db.query<{ id: string }>(
    `SELECT b.id FROM unnest($1::text[]) AS input(ref) CROSS JOIN LATERAL (
       SELECT id FROM branches WHERE (code=input.ref OR id::text=input.ref) AND is_active AND deleted_at IS NULL
       ORDER BY (code=input.ref) DESC LIMIT 1 FOR SHARE) b`, [codes]);
  return rows.map(row => row.id);
}

export async function lockTarget(access: Access, id: string, db: DbClient = pool) {
  const { rows } = await db.query<{
    id: string; username: string; email: string; type: 'STAFF' | 'STUDENT'; status: AccountStatus;
    method: string; mustChange: boolean; activated: boolean; branchId: string; departmentId: string
  }>(
    `SELECT u.id,u.username,u.email,u.account_type AS type,u.status,u.provisioning_method AS method,
       u.must_change_password AS "mustChange",coalesce(e.branch_id,s.branch_id) AS "branchId",e.department_id AS "departmentId",
       EXISTS (SELECT 1 FROM account_audit_logs l WHERE l.target_user_id=u.id AND l.action_type='FIRST_LOGIN_PASSWORD_CHANGED') AS activated
     ${profiles} WHERE u.id::text=$5 AND ${visible} FOR UPDATE OF u`, [...accessValues(access), id]);
  return rows[0];
}

export async function checkContacts(profile: StaffProfile, loginEmail: string, exceptId: string | null, db: DbClient = pool) {
  await db.query('SELECT pg_advisory_xact_lock(3,hashtext($1))', [profile.phone]);
  const normalizedPhone = "regexp_replace(regexp_replace(phone, '[[:space:]]+', '', 'g'), '^[+]84', '0')";
  const { rows } = await db.query<{ exists: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM user_accounts WHERE lower(email)=ANY($1) AND id IS DISTINCT FROM $3::uuid
      UNION ALL SELECT 1 FROM employee_profiles WHERE user_id IS DISTINCT FROM $3 AND
        (lower(email)=ANY($1) OR ${normalizedPhone}=$2 OR upper(employee_code)=$4)
      UNION ALL SELECT 1 FROM student_profiles WHERE user_id IS DISTINCT FROM $3 AND (lower(email)=ANY($1) OR ${normalizedPhone}=$2))`,
    [[profile.email, loginEmail], profile.phone, exceptId, profile.employeeCode]);
  return rows[0]!.exists;
}

export async function insertAccount(input: CreateStaff['account'], hash: string, status: AccountStatus, db: DbClient = pool) {
  const invite = input.provisioningMethod === 'INVITE_LINK';
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO user_accounts (username,email,password_hash,account_type,status,provisioning_method,must_change_password,invitation_sent_at)
     VALUES ($1,$2,$3,'STAFF',$4,$5,$6,CASE WHEN $7 THEN now() END) RETURNING id`,
    [input.username, input.loginEmail, hash, status, input.provisioningMethod, invite || input.mustChangePasswordOnFirstLogin || status === 'PASSWORD_RESET_REQUIRED', invite]);
  return rows[0]!.id;
}

type Refs = { branchId: string; departmentId: string };
export async function saveProfile(id: string, p: StaffProfile | UpdateStaff['profile'], refs: Refs, db: DbClient = pool) {
  const teacher = p.profileType === 'TEACHER';
  await db.query(
    `INSERT INTO employee_profiles (user_id,profile_type,full_name,employee_code,phone,email,branch_id,department_id,
       job_title,verified_toeic_score,specializations,status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,coalesce($11,'{}'::text[]),$12)
     ON CONFLICT (user_id) DO UPDATE SET profile_type=$2,full_name=$3,employee_code=$4,phone=$5,email=$6,
       branch_id=$7,department_id=$8,job_title=$9,status=$12,
       verified_toeic_score=CASE WHEN $2='TEACHER' THEN coalesce($10,employee_profiles.verified_toeic_score) END,
       specializations=coalesce($11,employee_profiles.specializations)`,
    [id, p.profileType, p.fullName, p.employeeCode, p.phone, p.email, refs.branchId, refs.departmentId,
      p.jobTitle || null, teacher ? p.verifiedToeicScore ?? null : null, teacher ? p.specializations ?? null : [],
      'status' in p ? p.status : 'ACTIVE']);
}

export async function assignRole(id: string, auth: CreateStaff['authorization'], ids: string[], actor: string, db: DbClient = pool) {
  const result = await db.query(
    `INSERT INTO user_role_assignments (user_id,role_id,scope_type,scope_ids,assigned_by_user_id,reason)
     SELECT $1,id,$3,$4,$5,$6 FROM roles WHERE code=$2 AND is_active AND portal_type='STAFF'`,
    [id, auth.role, auth.scopeType, ids, actor, auth.reason ?? null]);
  return result.rowCount === 1;
}

export async function updateLoginEmail(id: string, email: string, db: DbClient = pool) {
  await db.query('UPDATE user_accounts SET email=$2 WHERE id=$1', [id, email]);
}

export async function changeStatus(id: string, status: AccountStatus, hash: string | null, db: DbClient = pool) {
  await db.query(`UPDATE user_accounts SET status=$2::varchar, is_active=($2::varchar <> 'DISABLED'), password_hash=coalesce($3,password_hash),
    must_change_password=must_change_password OR $2::varchar='PASSWORD_RESET_REQUIRED' WHERE id=$1`, [id, status, hash]);
}

export async function markInvited(id: string, db: DbClient = pool) {
  await db.query('UPDATE user_accounts SET invitation_sent_at=now() WHERE id=$1', [id]);
}

export async function audit(id: string, actor: string, action: string, before: string | null, after: string, reason: string | undefined, db: DbClient = pool) {
  await db.query(`INSERT INTO account_audit_logs(target_user_id,actor_user_id,action_type,previous_summary,next_summary,reason)
    VALUES ($1,$2,$3,$4,$5,$6)`, [id, actor, action, before, after, reason ?? null]);
}

import { pool, type DbClient } from '../../config/db.ts';
import { academicParams } from '../../shared/types/academic-access.ts';
import type { SalesAccess } from '../../shared/types/sales-access.ts';

export type Visibility = { access: SalesAccess; section: SalesAccess; branchId?: string };
const values = ({ access, section, branchId }: Visibility) => [...academicParams(access), ...academicParams(section), branchId ?? null];

// Scope is applied to source rows before grouping. Dashboard sections also require their own scope.
function visible(branch: string, owner: string, department: string) {
  return `($1::boolean OR ${owner}=$2::uuid OR ${department}=$3::uuid OR ${branch}=ANY($4::uuid[]))
    AND ($5::boolean OR ${owner}=$6::uuid OR ${department}=$7::uuid OR ${branch}=ANY($8::uuid[]))
    AND ($9::uuid IS NULL OR ${branch}=$9)`;
}
const fromDate = `($10::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')`;
const monthKey = (timestamp: string) => `to_char(${timestamp} AT TIME ZONE 'Asia/Ho_Chi_Minh','YYYY-MM')`;

export async function branch(codeOrId: string, db: DbClient = pool) {
  return (await db.query<{ id: string }>(`SELECT id FROM branches WHERE deleted_at IS NULL AND (code=$1 OR id::text=$1)
    ORDER BY (code=$1) DESC LIMIT 1`, [codeOrId])).rows[0];
}

export async function enrollmentTrend(scope: Visibility, since: string, db: DbClient = pool) {
  return (await db.query<{ month: string; count: number }>(`SELECT ${monthKey('e.enrolled_at')} AS month,count(*)::int AS count
    FROM enrollments e JOIN academic_student_records s ON s.id=e.student_id
    WHERE e.is_active AND e.deleted_at IS NULL AND e.status<>'DROPPED' AND e.enrolled_at>=${fromDate} AND e.enrolled_at<=now()
    AND ${visible('e.branch_id', 's.owner_id', 's.department_id')} GROUP BY 1`, [...values(scope), since])).rows;
}

export async function revenueTrend(scope: Visibility, since: string, db: DbClient = pool) {
  const { rows } = await db.query<{ month: string; amount: string }>(`WITH scoped AS (
    SELECT id FROM finance_bill_context b WHERE ${visible('b.branch_id', 'b.owner_id', 'b.department_id')}
  ), movements AS (
    SELECT t.paid_at AS at,t.amount_vnd AS amount FROM payment_transactions t JOIN scoped b ON b.id=t.receivable_id
    WHERE t.is_active AND t.status='CONFIRMED' AND t.paid_at BETWEEN ${fromDate} AND now()
    UNION ALL
    SELECT coalesce(f.completed_at,f.requested_at),-f.amount_vnd FROM refund_records f JOIN scoped b ON b.id=f.receivable_id
    WHERE f.status='COMPLETED' AND coalesce(f.completed_at,f.requested_at) BETWEEN ${fromDate} AND now()
  ) SELECT ${monthKey('at')} AS month,sum(amount) AS amount FROM movements GROUP BY 1`, [...values(scope), since]);
  return rows.map(row => ({ month: row.month, amount: Number(row.amount) }));
}

export async function attendance(scope: Visibility, since: string, db: DbClient = pool) {
  return (await db.query<{ label: string; marked: number; present: number }>(`WITH scoped_classes AS (
    SELECT c.id,c.branch_id FROM classes c LEFT JOIN employee_profiles t ON t.id=c.teacher_id
    WHERE c.is_active AND c.deleted_at IS NULL AND c.status<>'CANCELLED' AND ${visible('c.branch_id', 't.user_id', 't.department_id')}
  ), totals AS (
    SELECT c.branch_id,count(*)::int AS marked,count(*) FILTER (WHERE a.status='PRESENT')::int AS present
    FROM scoped_classes c JOIN schedule_sessions s ON s.class_id=c.id
    JOIN attendance_records a ON a.session_id=s.id AND a.class_id=c.id
    WHERE s.status<>'CANCELLED' AND a.status<>'UNMARKED'
      AND s.session_date BETWEEN $10::date AND (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date GROUP BY c.branch_id
  ) SELECT coalesce(nullif(b.short_label,''),b.name) AS label,coalesce(t.marked,0) AS marked,coalesce(t.present,0) AS present
    FROM branches b LEFT JOIN totals t ON t.branch_id=b.id WHERE b.is_active AND b.deleted_at IS NULL
    AND ($9::uuid IS NULL OR b.id=$9) AND (($1::boolean OR b.id=ANY($4::uuid[]))
      OR EXISTS (SELECT 1 FROM scoped_classes c WHERE c.branch_id=b.id))
    ORDER BY b.display_order,b.code`, [...values(scope), since])).rows;
}

export async function testAttempts(scope: Visibility, since: string, db: DbClient = pool) {
  return (await db.query<{ id: string; code: string; title: string; collection: string; attempts: number;
    totalQuestions: number; versionNumber: number; status: string }>(`WITH totals AS (
    SELECT a.test_id,count(*)::int AS attempts FROM test_attempts a
    LEFT JOIN student_profiles p ON p.id=a.student_id OR (a.student_id IS NULL AND p.user_id=a.user_id)
    LEFT JOIN academic_student_records s ON s.id=p.id
    WHERE a.started_at BETWEEN ${fromDate} AND now() AND ${visible('s.branch_id', 's.owner_id', 's.department_id')}
    GROUP BY a.test_id
  ) SELECT d.id,d.code,d.title,coalesce(nullif(d.collection_group,''),'Bộ đề luyện thi') AS collection,t.attempts,
    coalesce(v.total_questions,0) AS "totalQuestions",d.active_version_number AS "versionNumber",lower(d.status) AS status
    FROM totals t JOIN test_definitions d ON d.id=t.test_id AND d.is_active AND d.deleted_at IS NULL
    LEFT JOIN test_versions v ON v.test_id=d.id AND v.version_number=d.active_version_number
    ORDER BY t.attempts DESC,d.code,d.id`, [...values(scope), since])).rows;
}

export async function academicCounts(scope: Visibility, db: DbClient = pool) {
  type Counts = { students: number; studying: number; waiting: number; classes: number; ongoing: number;
    recruiting: number; completed: number; courses: { label: string; value: number }[] };
  return (await db.query<Counts>(`WITH scoped_classes AS (
    SELECT c.id,c.course_id,c.status FROM classes c LEFT JOIN employee_profiles t ON t.id=c.teacher_id
    WHERE c.is_active AND c.deleted_at IS NULL AND c.status<>'CANCELLED' AND ${visible('c.branch_id', 't.user_id', 't.department_id')}
  ), students AS (
    SELECT count(*)::int AS students,count(*) FILTER (WHERE data->>'learningStatus'='studying')::int AS studying,
    count(*) FILTER (WHERE data->>'learningStatus'='waiting_placement')::int AS waiting FROM academic_student_records s
    WHERE ${visible('s.branch_id', 's.owner_id', 's.department_id')}
  ), courses AS (
    SELECT k.code AS label,count(DISTINCT e.student_id)::int AS value FROM scoped_classes c
    JOIN course_catalogs k ON k.id=c.course_id AND k.is_active AND k.deleted_at IS NULL
    JOIN enrollments e ON e.class_id=c.id AND e.is_active AND e.deleted_at IS NULL AND e.status IN ('ACTIVE','HOLD')
    JOIN academic_student_records s ON s.id=e.student_id WHERE ${visible('e.branch_id', 's.owner_id', 's.department_id')}
    GROUP BY k.code
  ) SELECT students.*,class_counts.*,coalesce((SELECT jsonb_agg(to_jsonb(courses) ORDER BY label) FROM courses),'[]') AS courses
    FROM students CROSS JOIN (SELECT count(*)::int AS classes,count(*) FILTER (WHERE status='ONGOING')::int AS ongoing,
      count(*) FILTER (WHERE status IN ('OPEN','UPCOMING','FULL'))::int AS recruiting,
      count(*) FILTER (WHERE status='COMPLETED')::int AS completed FROM scoped_classes) class_counts`, values(scope))).rows[0]!;
}

export async function accountCounts(scope: Visibility, db: DbClient = pool) {
  return (await db.query<{ teachers: number; activeTeachers: number; staff: number; activeStaff: number }>(`SELECT
    count(*) FILTER (WHERE e.profile_type='TEACHER')::int AS teachers,
    count(*) FILTER (WHERE e.profile_type='TEACHER' AND u.status='ACTIVE' AND u.is_active)::int AS "activeTeachers",
    count(*) FILTER (WHERE e.profile_type='EMPLOYEE')::int AS staff,
    count(*) FILTER (WHERE e.profile_type='EMPLOYEE' AND u.status='ACTIVE' AND u.is_active)::int AS "activeStaff"
    FROM employee_profiles e JOIN user_accounts u ON u.id=e.user_id WHERE e.deleted_at IS NULL AND u.deleted_at IS NULL
    AND u.account_type='STAFF' AND ${visible('e.branch_id', 'u.id', 'e.department_id')}`, values(scope))).rows[0]!;
}

export async function courseCounts(db: DbClient = pool) {
  return (await db.query<{ total: number; active: number }>(`SELECT count(*)::int AS total,
    count(*) FILTER (WHERE status='ACTIVE')::int AS active FROM course_catalogs WHERE deleted_at IS NULL AND is_active`)).rows[0]!;
}

export async function registrationCounts(scope: Visibility, db: DbClient = pool) {
  return (await db.query<{ approved: number; pending: number }>(`SELECT
    count(*) FILTER (WHERE r.status IN ('APPROVED','CONVERTED'))::int AS approved,
    count(*) FILTER (WHERE r.status IN ('SUBMITTED','REVIEWING','NEED_ADDITIONAL_INFO'))::int AS pending
    FROM course_registrations r LEFT JOIN employee_profiles e ON e.user_id=r.sale_id
    WHERE r.is_active AND r.deleted_at IS NULL AND ${visible('r.branch_id', 'r.sale_id', 'e.department_id')}`, values(scope))).rows[0]!;
}

export async function financeCounts(scope: Visibility, db: DbClient = pool) {
  const { rows: [row] } = await db.query<{ confirmed: number; pending: number; amount: string; open: number; overdue: number }>(`WITH scoped AS (
    SELECT id,data FROM finance_bills b WHERE ${visible('b.branch_id', 'b.owner_id', 'b.department_id')}
  ), bills AS (
    SELECT (data->>'remainingVnd')::bigint AS remaining,(data->>'dueDate')::date AS due FROM scoped
  ) SELECT debts.*,transactions.* FROM (SELECT coalesce(sum(remaining),0) AS amount,
    count(*) FILTER (WHERE remaining>0)::int AS open,
    count(*) FILTER (WHERE remaining>0 AND due<(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)::int AS overdue FROM bills) debts
    CROSS JOIN (SELECT count(*) FILTER (WHERE t.status='CONFIRMED')::int AS confirmed,
      count(*) FILTER (WHERE t.status='PENDING_VERIFICATION')::int AS pending
      FROM payment_transactions t JOIN scoped b ON b.id=t.receivable_id WHERE t.is_active) transactions`, values(scope));
  return { ...row!, amount: Number(row!.amount) };
}

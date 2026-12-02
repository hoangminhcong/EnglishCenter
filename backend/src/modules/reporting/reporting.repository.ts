import { pool, type DbClient } from '../../config/db.ts';

export async function monthlyActivity(months: number, db: DbClient = pool) {
  return (await db.query<{label: string; inquiries: number; attempts: number}>(`
    WITH calendar AS (SELECT generate_series(
      date_trunc('month', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') - make_interval(months => $1-1),
      date_trunc('month', now() AT TIME ZONE 'Asia/Ho_Chi_Minh'), interval '1 month') AS month)
    SELECT to_char(month,'MM/YYYY') AS label,
      (SELECT count(*)::int FROM consultation_requests WHERE created_at >= month AT TIME ZONE 'Asia/Ho_Chi_Minh'
        AND created_at < (month + interval '1 month') AT TIME ZONE 'Asia/Ho_Chi_Minh') AS inquiries,
      (SELECT count(*)::int FROM test_attempts WHERE started_at >= month AT TIME ZONE 'Asia/Ho_Chi_Minh'
        AND started_at < (month + interval '1 month') AT TIME ZONE 'Asia/Ho_Chi_Minh') AS attempts
    FROM calendar ORDER BY month`, [months])).rows;
}
export async function totals(db: DbClient = pool) {
  return (await db.query(`SELECT (SELECT count(*)::int FROM course_catalogs WHERE is_active AND deleted_at IS NULL) AS courses,
    (SELECT count(*)::int FROM classes WHERE is_active AND deleted_at IS NULL) AS schedules`)).rows[0]!;
}
export async function tests(months: number, branchId: string, db: DbClient = pool) {
  return (await db.query<{id: string; code: string; title: string; collection: string; attempts: number; totalQuestions: number; versionNumber: number; status: string}>(`
    SELECT d.id,d.code,d.title,coalesce(nullif(d.collection_group,''),'Bộ đề luyện thi') AS collection,
      count(*)::int AS attempts,coalesce(v.total_questions,0) AS "totalQuestions",
      d.active_version_number AS "versionNumber", lower(d.status) AS status
    FROM test_attempts a JOIN test_definitions d ON d.id=a.test_id AND d.is_active AND d.deleted_at IS NULL
    LEFT JOIN test_versions v ON v.test_id=d.id AND v.version_number=d.active_version_number
    LEFT JOIN student_profiles p ON p.id=a.student_id OR (a.student_id IS NULL AND p.user_id=a.user_id)
    LEFT JOIN branches b ON b.id=p.branch_id
    WHERE a.started_at >= (date_trunc('month', now() AT TIME ZONE 'Asia/Ho_Chi_Minh')
      - make_interval(months => $1-1)) AT TIME ZONE 'Asia/Ho_Chi_Minh'
      AND ($2='ALL' OR b.code=$2 OR b.id::text=$2)
    GROUP BY d.id,v.total_questions ORDER BY attempts DESC,d.code,d.id`, [months,branchId])).rows;
}

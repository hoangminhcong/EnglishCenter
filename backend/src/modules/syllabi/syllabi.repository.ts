import { pool, type DbClient } from '../../config/db.ts';
import type { SyllabusInput, SyllabusSession } from './syllabi.schema.ts';

const selectSyllabus = `SELECT v.id, v.course_id AS "courseId", c.code AS "courseCode", c.name AS "courseName",
  v.version_code AS "versionCode", lower(v.status) AS status, to_char(v.effective_from, 'YYYY-MM-DD') AS "effectiveFrom",
  v.summary_note AS "summaryNote", v.sessions, coalesce(e.full_name,u.username,'Hệ thống') AS "updatedByName",
  v.updated_at AS "updatedAt" FROM course_syllabus_versions v JOIN course_catalogs c ON c.id=v.course_id
  LEFT JOIN user_accounts u ON u.id=v.updated_by_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id`;

export async function list(id?: string, db: DbClient = pool) {
  return (await db.query(`${selectSyllabus} WHERE ($1::text IS NULL OR v.id::text=$1)
    ORDER BY v.updated_at DESC,v.id`, [id ?? null])).rows;
}

export async function lockCourse(id: string, db: DbClient = pool) {
  return (await db.query<{ id: string; name: string; sessions_count: number | null }>(
    'SELECT id,name,sessions_count FROM course_catalogs WHERE id::text=$1 AND deleted_at IS NULL FOR NO KEY UPDATE', [id])).rows[0];
}

export async function findVersion(id: string, db: DbClient = pool) {
  return (await db.query<{ course_id: string; status: string; sessions: SyllabusSession[] }>(
    'SELECT course_id,status,sessions FROM course_syllabus_versions WHERE id::text=$1', [id])).rows[0];
}

export async function activeSessions(courseId: string, db: DbClient = pool) {
  return (await db.query<{ sessions: SyllabusSession[] }>(
    "SELECT sessions FROM course_syllabus_versions WHERE course_id=$1 AND status='ACTIVE' ORDER BY updated_at DESC,id LIMIT 1",
    [courseId])).rows[0]?.sessions;
}

export async function codeInUse(code: string, db: DbClient = pool) {
  await db.query('SELECT pg_advisory_xact_lock(6,hashtext($1))', [code]);
  return (await db.query('SELECT 1 FROM course_syllabus_versions WHERE upper(version_code)=$1 LIMIT 1', [code])).rowCount === 1;
}

export async function insert(input: SyllabusInput, sessions: SyllabusSession[], userId: string, db: DbClient = pool) {
  const { rows } = await db.query<{ id: string }>(`INSERT INTO course_syllabus_versions
    (course_id,version_code,effective_from,summary_note,sessions,updated_by_user_id)
    VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [input.courseId, input.versionCode, input.effectiveFrom,
    input.summaryNote, JSON.stringify(sessions), userId]);
  return rows[0]!.id;
}

export async function writeSessions(id: string, sessions: SyllabusSession[], userId: string, db: DbClient = pool) {
  await db.query('UPDATE course_syllabus_versions SET sessions=$2,updated_by_user_id=$3 WHERE id=$1',
    [id, JSON.stringify(sessions), userId]);
}

export async function activate(id: string, courseId: string, userId: string, db: DbClient = pool) {
  await db.query(`UPDATE course_syllabus_versions SET status='ARCHIVED',updated_by_user_id=$3
    WHERE course_id=$1 AND id<>$2 AND status='ACTIVE'`, [courseId, id, userId]);
  await db.query("UPDATE course_syllabus_versions SET status='ACTIVE',updated_by_user_id=$2 WHERE id=$1 AND status<>'ACTIVE'", [id, userId]);
}

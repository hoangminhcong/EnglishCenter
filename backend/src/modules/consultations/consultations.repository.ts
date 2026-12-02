import { readDirectoryPage } from '../../shared/utils/directory-page.ts';
import { pool, type DbClient } from '../../config/db.ts';
import type { Inquiry } from './consultations.schema.ts';

export async function schedule(id: string, db: DbClient) {
  return (await db.query<{ classCode: string; courseName: string; branchName: string }>(
    `SELECT c.class_code AS "classCode", k.name AS "courseName", b.name AS "branchName"
     FROM classes c JOIN course_catalogs k ON k.id=c.course_id JOIN branches b ON b.id=c.branch_id
     WHERE c.id=$1 AND c.is_active AND c.deleted_at IS NULL AND c.is_published_on_web
       AND c.status IN ('OPEN','UPCOMING') AND c.enrolled_students<c.max_students
       AND (c.registration_deadline IS NULL OR c.registration_deadline >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)
       AND k.is_active AND k.deleted_at IS NULL AND k.status IN ('ACTIVE','PAUSED')
       AND b.is_active AND b.deleted_at IS NULL AND b.show_in_schedule FOR SHARE OF c,k,b`, [id])).rows[0];
}

export async function insert(details: Inquiry & { classCode?: string }, db: DbClient) {
  await db.query('INSERT INTO consultation_requests (schedule_id, details) VALUES ($1,$2)',
    [details.scheduleId ?? null, details]);
}

export async function list(page: number, q = '', source?: Inquiry['source'], db: DbClient = pool) {
  const result = await readDirectoryPage<{ details: Inquiry; id: string; createdAt: Date }>(
    `SELECT id, created_at AS "createdAt", details FROM consultation_requests
     WHERE ($2::text IS NULL OR details->>'source'=$2)
       AND ($1='' OR strpos(directory_search_text(concat_ws(' ',details->>'fullName',details->>'phone',
             details->>'email',details->>'courseName',details->>'classCode')), directory_search_text($1))>0)`,
    [q, source ?? null], page, db);
  return { ...result, items: result.items.map(({ details, id, createdAt }) => ({ ...details, id, createdAt })) };
}

import { pool, type DbClient } from '../../config/db.ts';
import { readDirectoryPage } from '../../shared/utils/directory-page.ts';

export function listStudents(page: number, q: string, status?: string, db: DbClient = pool) {
  return readDirectoryPage(`SELECT a.id AS id, a.username, a.email, a.status,
      a.created_at AS "createdAt", a.last_login_at AS "lastLoginAt",
      p.full_name AS "fullName", p.student_code AS "studentCode", p.phone
    FROM user_accounts a LEFT JOIN student_profiles p ON p.user_id=a.id AND p.deleted_at IS NULL
    WHERE a.account_type='STUDENT' AND a.deleted_at IS NULL
      AND ($2::text IS NULL OR a.status=$2)
      AND ($1='' OR strpos(directory_search_text(concat_ws(' ',p.full_name,p.student_code,a.username,a.email,p.phone)),
                           directory_search_text($1))>0)`, [q, status ?? null], page, db);
}

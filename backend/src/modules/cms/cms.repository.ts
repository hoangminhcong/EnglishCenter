import { pool, type DbClient } from '../../config/db.ts';
import { academicParams } from '../../shared/types/academic-access.ts';
import { scopedRecords, type SalesAccess, type SalesOwner } from '../../shared/types/sales-access.ts';
import type { Center, Job, News, Achievement, ArticleQuery } from './cms.schema.ts';

const tables = { news: 'news_posts', jobs: 'job_posts', achievements: 'student_achievements' } as const;
export type Kind = keyof typeof tables;
type RecordRow = SalesOwner & { data: (News | Job | Achievement) & { id: string; updatedAt: string } };

function normalizeJobDeadline(row: RecordRow) {
  if ('deadline' in row.data && row.data.deadline === 'infinity') row.data.deadline = '';
  return row;
}
type CenterRow = Omit<Center, 'workingHours' | 'social'> & {
  hotlineHref: string;
  workingHours: { id?: string; label: string; hours?: string; time?: string; note?: string }[];
  social: Partial<Center['social']>;
  fanpage: { coverTitle?: string; coverSubtitle?: string; coverImage?: string; activityImage?: string };
  updatedAt: Date;
  updatedBy: string;
};
export async function managed(kind: Kind, access: SalesAccess, db: DbClient = pool) {
  return (await db.query<RecordRow>(`SELECT data FROM cms_${kind} WHERE ${scopedRecords} ORDER BY updated_at DESC,id`,
    academicParams(access))).rows.map(row => normalizeJobDeadline(row).data);
}
export async function record(kind: Kind, id: string, lock: boolean, db: DbClient = pool) {
  if (lock) await db.query(`SELECT id FROM ${tables[kind]} WHERE id::text=$1 FOR UPDATE`, [id]);
  const [row] = (await db.query<RecordRow>(`SELECT * FROM cms_${kind} WHERE id::text=$1`, [id])).rows;
  return row && normalizeJobDeadline(row);
}
export async function author(user: string, db: DbClient = pool) {
  return (await db.query<SalesOwner>('SELECT user_id AS owner_id,department_id,branch_id FROM employee_profiles WHERE user_id=$1', [user])).rows[0];
}
export async function branch(code: string, db: DbClient = pool) {
  return (await db.query<{ id: string; name: string }>('SELECT id,name FROM branches WHERE code=$1 AND is_active AND deleted_at IS NULL FOR SHARE', [code])).rows[0];
}
export async function course(id: string, db: DbClient = pool) {
  return !!(await db.query('SELECT id FROM course_catalogs WHERE id=$1 AND is_active AND deleted_at IS NULL FOR SHARE', [id])).rowCount;
}
// Column names come exclusively from the three local writers.
async function write(kind: Kind, id: string | undefined, columns: string[], values: unknown[], user: string, db: DbClient = pool) {
  const params = columns.map((_, i) => '$' + (i + 1));
  const last = '$' + (values.length + 1);
  const sql = id ? `UPDATE ${tables[kind]} SET ${columns.map((col, i) => col + '=' + params[i]).join(',')} WHERE id=${last}` :
    `INSERT INTO ${tables[kind]} (${columns.join(',')},created_by_user_id) VALUES (${params.join(',')},${last})`;
  return (await db.query<{ id: string }>(sql + ' RETURNING id', [...values, id ?? user])).rows[0]!.id;
}
export async function news(id: string | undefined, n: News, user: string, db: DbClient = pool) {
  return write('news', id, ['slug', 'title', 'excerpt', 'category', 'thumbnail_url', 'content_blocks', 'author_name', 'published_date', 'status'],
    [n.slug, n.title, n.excerpt, n.category, n.thumbnail, JSON.stringify(n.blocks), n.author, n.publishedDate || null, n.status.toUpperCase()], user, db);
}
const jobTypes = { 'Toàn thời gian': 'FULL_TIME', 'Bán thời gian': 'PART_TIME', 'Thực tập': 'INTERNSHIP', 'Cộng tác viên': 'COLLABORATOR' };
export async function job(id: string | undefined, j: Job, b: { id: string; name: string }, user: string, db: DbClient = pool) {
  return write('jobs', id, ['slug', 'title', 'excerpt', 'position', 'employment_type', 'quantity', 'salary_label', 'branch_id', 'location_label', 'deadline',
    'application_email', 'image_url', 'description', 'requirements', 'benefits', 'status'], [j.slug, j.title, j.excerpt, j.position, jobTypes[j.type],
    j.quantity, j.salary, b.id, b.name, j.deadline || 'infinity', j.applicationEmail, j.image ?? '', JSON.stringify(j.description), JSON.stringify(j.requirements),
    JSON.stringify(j.benefits), j.status.toUpperCase()], user, db);
}
export async function achievement(id: string | undefined, a: Achievement, user: string, db: DbClient = pool) {
  return write('achievements', id, ['slug', 'display_student_name', 'anonymize_name', 'course_id', 'exam_year', 'listening_score', 'reading_score',
    'total_score', 'certificate_image_url', 'share_quote', 'public_consent_granted', 'consent_note', 'published_date', 'status'],
    [a.slug, a.studentFullName, a.anonymizeName, a.courseId, a.examYear, a.listeningScore, a.readingScore, a.listeningScore + a.readingScore,
    a.certificateImageUrl || null, a.shareQuote, a.publicConsentGranted, a.consentNote, a.publishedDate || null, a.status.toUpperCase()], user, db);
}
export async function consentEvent(id: string, granted: boolean, reason: string, actor: string, db: DbClient = pool) {
  await db.query('UPDATE student_achievements SET consent_revoked_at=CASE WHEN $2::boolean THEN NULL ELSE now() END WHERE id=$1', [id, granted]);
  await db.query('INSERT INTO achievement_consent_events(achievement_id,granted,reason_note,changed_by_user_id) VALUES($1,$2,$3,$4)', [id, granted, reason, actor]);
}
export async function revoke(id: string, reason: string, db: DbClient = pool) {
  await db.query(`UPDATE student_achievements SET public_consent_granted=false,consent_note=$2,
    status=CASE WHEN status='PUBLISHED' THEN 'HIDDEN' ELSE status END WHERE id=$1`, [id, reason]);
}
export async function center(db: DbClient = pool) {
  return (await db.query<CenterRow>(`SELECT c.name,c.slogan,c.intro,c.hotline,c.hotline_href AS "hotlineHref",c.email,c.address,
    c.working_hours AS "workingHours",c.social_links AS social,c.fanpage_config AS fanpage,c.copyright_text AS "copyrightText",
    c.updated_at AS "updatedAt",coalesce(e.full_name,u.username,'Hệ thống') AS "updatedBy" FROM center_info c
    LEFT JOIN user_accounts u ON u.id=c.updated_by_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id WHERE singleton_key='DEFAULT'`)).rows[0]!;
}
export async function updateCenter(c: Center, user: string, db: DbClient = pool) {
  await db.query(`UPDATE center_info SET name=$1,slogan=$2,intro=$3,hotline=$4,hotline_href=$5,email=$6,address=$7,
    working_hours=$8,social_links=$9,copyright_text=$10,updated_by_user_id=$11 WHERE singleton_key='DEFAULT'`,
    [c.name, c.slogan, c.intro, c.hotline, 'tel:' + c.hotline.replace(/[^0-9+]/g, ''), c.email, c.address, JSON.stringify(c.workingHours), c.social, c.copyrightText, user]);
}
export async function publicAchievements(db: DbClient = pool) {
  return (await db.query("SELECT data FROM cms_public_achievements ORDER BY (data->>'totalScore')::int DESC,data->>'publishedDate' DESC,id")).rows.map(r => r.data);
}
export async function publicNews(id?: string, db: DbClient = pool) {
  return (await db.query<{ data: News & { id: string } }>(`SELECT data FROM cms_news WHERE data->>'status'='published'
    AND ($1::text IS NOT NULL OR data->>'category'<>'student')
    AND (data->>'publishedDate'='' OR (data->>'publishedDate')<=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text)
    AND ($1::text IS NULL OR id::text=$1) ORDER BY data->>'publishedDate' DESC,id`, [id])).rows.map(r => r.data);
}
export async function publicJobs(id?: string, db: DbClient = pool) {
  return (await db.query(`SELECT id,title,excerpt,position,data->>'type' AS type,data->>'salary' AS salary,data->>'branchId' AS "branchId",
    data->>'branchLabel' AS location,coalesce(nullif(data->>'deadline','infinity'),'') AS deadline,
    data->>'applicationEmail' AS "applicationEmail",data->>'image' AS image,data->'description' AS description,
    data->'requirements' AS requirements,data->'benefits' AS benefits,CASE WHEN (data->>'deadline')::date <
      (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date THEN 'closed' ELSE data->>'status' END AS status
    FROM (SELECT id,data,data->>'title' AS title,data->>'excerpt' AS excerpt,data->>'position' AS position FROM cms_jobs) jobs
    WHERE data->>'status' IN ('published','closed') AND ($1::text IS NULL OR id::text=$1) ORDER BY deadline DESC,id`, [id])).rows;
}
export async function articles(query: ArticleQuery, slug?: string, db: DbClient = pool) {
  return (await db.query(`SELECT data FROM catalog_public_articles WHERE ($1::text IS NULL OR data->>'category'=$1)
    AND ($2::text[] IS NULL OR data->>'category'=ANY($2)) AND ($3::boolean IS NULL OR (data->>'featured')::boolean=$3)
    AND ($4::text IS NULL OR data->>'slug'=$4) ORDER BY data->>'publishedDate' DESC,data->>'id' LIMIT $5`,
    [query.category, query.categories, query.featured, slug, query.limit])).rows.map(r => r.data);
}

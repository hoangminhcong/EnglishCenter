import { pool, type DbClient } from '../../config/db.ts';
import type { CourseContentInput, CourseInput, CourseStatus } from './courses.schema.ts';

const visible = "is_active AND deleted_at IS NULL AND status IN ('ACTIVE', 'PAUSED')";
const ordered = 'ORDER BY display_order, created_at, id';
const durationLabel = "coalesce(nullif(duration_label,''), sessions_count::text || ' buổi')";
const thumbnail = "CASE WHEN thumbnail_url LIKE 'blob:%' THEN '' ELSE thumbnail_url END";
const courseFields = `id, code, name, lower(status) AS status, coalesce(milestone_id::text,'') AS "milestoneId",
  target_score_label AS "targetScoreLabel", coalesce(level_label,'') AS level, coalesce(${durationLabel},'') AS duration,
  coalesce(sessions_count,0) AS "sessionsCount", to_jsonb(listed_tuition_vnd) AS "listedTuitionVnd",
  coalesce(short_description,'') AS "shortDescription", description, highlights, ${thumbnail} AS thumbnail`;
const managedFields = `${courseFields}, slug, schedule_title AS "scheduleTitle", schedule_subtitle AS "scheduleSubtitle",
  is_featured AS "isFeatured", display_order AS "displayOrder", updated_at AS "updatedAt"`;

export async function listPublic(featured?: boolean, slug?: string, db: DbClient = pool) {
  const { rows } = await db.query(`SELECT jsonb_strip_nulls(to_jsonb(c)) AS course FROM (
    SELECT id, slug, code, name, schedule_title AS "scheduleTitle", schedule_subtitle AS "scheduleSubtitle",
      target_score_label AS "targetScore", target_score_label AS target, short_description AS "shortDescription",
      description, highlights, ${thumbnail} AS thumbnail, ${thumbnail} AS image, banner_image_url AS "bannerImage",
      listed_tuition_vnd AS "tuitionFee", ${durationLabel} AS duration, sessions_count AS "sessionsCount", level_label AS level,
      introduction, benefits, expected_outcomes AS "expectedOutcomes", teaching_method AS "teachingMethod",
      curriculum, gallery, testimonials, faqs, lower(status) AS status, is_featured AS "isFeatured",
      display_order AS "displayOrder", created_at AS "createdAt", updated_at AS "updatedAt"
    FROM course_catalogs WHERE ${visible} AND ($1::boolean IS NULL OR is_featured=$1)
      AND ($2::text IS NULL OR slug=$2)
  ) c ORDER BY "displayOrder", "createdAt", id`, [featured ?? null, slug ?? null]);
  return rows.map(row => row.course);
}

export async function listManaged(db: DbClient = pool) {
  return (await db.query(`SELECT ${managedFields} FROM course_catalogs WHERE deleted_at IS NULL ${ordered}`)).rows;
}

export async function listLookup(db: DbClient = pool) {
  return (await db.query(`SELECT ${courseFields} FROM course_catalogs WHERE ${visible} ${ordered}`)).rows;
}

// Acquire the eventual write lock before touching a milestone. Its editor can replace
// the full set of course links in one transaction and takes the same tables in this order.
export async function lockCatalogForSave(db: DbClient = pool) {
  await db.query('LOCK TABLE course_catalogs IN ROW EXCLUSIVE MODE');
}

export async function lockCourse(id: string, db: DbClient = pool) {
  const { rows } = await db.query<{ status: CourseStatus; milestoneId: string | null }>(
    `SELECT lower(status) AS status, milestone_id AS "milestoneId" FROM course_catalogs
     WHERE id::text=$1 AND deleted_at IS NULL FOR NO KEY UPDATE`, [id]);
  return rows[0];
}

export async function findMilestone(id: string, db: DbClient = pool) {
  const { rows } = await db.query<{id: string; skill_category: string; is_active: boolean}>(
    'SELECT id, skill_category, is_active FROM toeic_milestones WHERE id::text=$1 FOR SHARE', [id]);
  return rows[0];
}

export async function save(id: string | undefined, input: CourseInput, skill: string | null, db: DbClient = pool) {
  const values = [input.code, input.slug, input.name, input.scheduleTitle, input.scheduleSubtitle,
    input.milestoneId || null, input.targetScoreLabel, input.level, input.duration, input.sessionsCount,
    input.listedTuitionVnd, input.shortDescription, input.description, JSON.stringify(input.highlights),
    input.thumbnail, input.status.toUpperCase(), input.isFeatured, skill];
  const sql = id === undefined
    ? `INSERT INTO course_catalogs (code,slug,name,schedule_title,schedule_subtitle,milestone_id,target_score_label,
       level_label,duration_label,sessions_count,listed_tuition_vnd,short_description,description,highlights,
       thumbnail_url,status,is_featured,skill_category,display_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,coalesce($18,'LISTENING_READING'),
         (SELECT coalesce(max(display_order),0)+1 FROM course_catalogs))`
    : `UPDATE course_catalogs SET code=$1,slug=$2,name=$3,schedule_title=$4,schedule_subtitle=$5,
       milestone_id=$6,target_score_label=$7,level_label=$8,
       duration_label=coalesce($9, CASE WHEN sessions_count=$10 THEN duration_label END),sessions_count=$10,
       listed_tuition_vnd=$11,short_description=$12,description=$13,highlights=$14,thumbnail_url=$15,
       status=$16,is_featured=$17,skill_category=coalesce($18,skill_category) WHERE id=$19`;
  if (id !== undefined) values.push(id);
  return (await db.query(`${sql} RETURNING ${managedFields}`, values)).rows[0];
}

export async function setStatus(id: string, status: CourseStatus, db: DbClient = pool) {
  return (await db.query(`UPDATE course_catalogs SET status=$2 WHERE id::text=$1 AND deleted_at IS NULL
    RETURNING ${managedFields}`, [id, status.toUpperCase()])).rows[0];
}

const contentFields = `updated_at::text AS revision, banner_image_url AS "bannerImage", introduction, benefits,
  expected_outcomes AS "expectedOutcomes", teaching_method AS "teachingMethod", curriculum, gallery, testimonials, faqs`;

export async function readContent(id: string, db: DbClient = pool) {
  const { rows } = await db.query(`SELECT jsonb_strip_nulls(to_jsonb(content)) AS data FROM (
    SELECT ${contentFields} FROM course_catalogs WHERE id::text=$1 AND deleted_at IS NULL) content`, [id]);
  return rows[0]?.data;
}

export async function writeContent(id: string, input: CourseContentInput, db: DbClient = pool) {
  const values = [id, input.revision, input.bannerImage || null, ...[
    input.introduction, input.benefits, input.expectedOutcomes, input.teachingMethod,
    input.curriculum, input.gallery, input.testimonials, input.faqs,
  ].map(value => value == null ? null : JSON.stringify(value))];
  return (await db.query(`UPDATE course_catalogs SET banner_image_url=$3,introduction=$4,benefits=$5,expected_outcomes=$6,
    teaching_method=$7,curriculum=$8,gallery=$9,testimonials=$10,faqs=$11
    WHERE id::text=$1 AND updated_at::text=$2 AND deleted_at IS NULL RETURNING id`, values)).rowCount;
}

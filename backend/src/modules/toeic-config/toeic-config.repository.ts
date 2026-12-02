import { pool, type DbClient } from '../../config/db.ts';
import type { ConversionInput, ConversionRow, MilestoneInput, ScaleInput } from './toeic-config.schema.ts';

const scaleFields = `id, version_code AS "versionCode", title AS name, lower(status) AS status,
  listening_min AS "listeningMin", listening_max AS "listeningMax", reading_min AS "readingMin", reading_max AS "readingMax",
  total_min AS "totalMin", total_max AS "totalMax", speaking_min AS "speakingMin", speaking_max AS "speakingMax",
  writing_min AS "writingMin", writing_max AS "writingMax", verified_source AS "verifiedSource", coalesce(note,'') AS "changeReason",
  to_char(coalesce(effective_from,(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date),'YYYY-MM-DD') AS "effectiveFrom",
  to_char(effective_to,'YYYY-MM-DD') AS "effectiveTo", updated_at AS "updatedAt"`;
const conversionFields = `id, version_code AS "versionCode", title, lower(status) AS status, scale_version_id AS "scaleVersionId",
  verified_source AS "verifiedSourceUrlOrCitation", to_char(effective_from,'YYYY-MM-DD') AS "effectiveFrom", conversion_rows AS rows`;
const milestoneFields = `m.id, m.code, m.label, m.min_score AS "minScore", m.target_score AS "maxScore", m.description,
  lower(m.applicability_scope) AS "applicabilityScope", m.is_active AS "isActive", m.updated_at AS "updatedAt",
  ARRAY(SELECT c.id FROM course_catalogs c WHERE c.milestone_id=m.id AND c.deleted_at IS NULL ORDER BY c.id) AS "linkedCourseIds"`;
const versionTables = { scales: 'score_scale_versions', conversions: 'toeic_conversion_versions' } as const;
export type VersionKind = keyof typeof versionTables;

export async function listVersions(kind: VersionKind, db: DbClient = pool) {
  const fields = kind === 'scales' ? scaleFields : conversionFields;
  return (await db.query(`SELECT ${fields} FROM ${versionTables[kind]} ORDER BY created_at DESC,id`)).rows;
}

export async function hasVersion(kind: VersionKind, id: string, db: DbClient = pool) {
  const { rowCount } = await db.query(`SELECT 1 FROM ${versionTables[kind]} WHERE id::text = $1`, [id]);
  return rowCount === 1;
}

export async function getScoringTable(id: string, db: DbClient = pool) {
  const { rows } = await db.query<{ id: string; scaleVersionId: string; rows: ConversionRow[] }>(
    `SELECT id, scale_version_id AS "scaleVersionId", conversion_rows AS rows
     FROM toeic_conversion_versions WHERE id::text = $1 AND status IN ('ACTIVE', 'ARCHIVED')`, [id]);
  return rows[0];
}

export async function getAuthoringScale(code?: string, db: DbClient = pool) {
  const { rows } = await db.query<{ id: string; code: string }>(`SELECT id,version_code AS code FROM score_scale_versions
    WHERE status='ACTIVE' AND skill_category='LISTENING_READING' AND ($1::text IS NULL OR version_code=$1)
    ORDER BY version_code LIMIT 1 FOR SHARE`, [code]);
  return rows[0];
}

export async function getActiveConversion(scaleVersionId: string, db: DbClient = pool) {
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM toeic_conversion_versions WHERE scale_version_id::text = $1 AND status = 'ACTIVE' FOR SHARE`,
    [scaleVersionId]);
  return rows[0]?.id;
}

export async function insertScale(input: ScaleInput, actorId: string, db: DbClient = pool) {
  return (await db.query(`INSERT INTO score_scale_versions
    (version_code,title,listening_min,listening_max,reading_min,reading_max,total_min,total_max,
     speaking_min,speaking_max,writing_min,writing_max,effective_from,effective_to,verified_source,note,created_by_user_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING ${scaleFields}`,
    [input.versionCode, input.name, input.listeningMin, input.listeningMax, input.readingMin, input.readingMax,
      input.totalMin, input.totalMax, input.speakingMin, input.speakingMax, input.writingMin, input.writingMax,
      input.effectiveFrom, input.effectiveTo, input.verifiedSource, input.changeReason, actorId])).rows[0];
}

export async function insertConversion(input: ConversionInput, actorId: string, db: DbClient = pool) {
  return (await db.query(`INSERT INTO toeic_conversion_versions
    (version_code,title,scale_version_id,verified_source,effective_from,conversion_rows,status,created_by_user_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${conversionFields}`, [input.versionCode, input.title, input.scaleVersionId,
      input.verifiedSourceUrlOrCitation, input.effectiveFrom, JSON.stringify(input.rows), input.status.toUpperCase(), actorId])).rows[0];
}

// Lock before reading the target or inserting an active version, including the first activation in an empty catalog.
export async function lockVersions(kind: VersionKind, db: DbClient = pool) {
  await db.query(`LOCK TABLE ${versionTables[kind]} IN SHARE ROW EXCLUSIVE MODE`);
}

export async function archiveOthers(kind: VersionKind, keepId: string | null, db: DbClient = pool) {
  const endDate = kind === 'scales'
    ? ", effective_to=coalesce(effective_to,greatest(effective_from,(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date))" : '';
  await db.query(`UPDATE ${versionTables[kind]} SET status='ARCHIVED'${endDate}
    WHERE status='ACTIVE' AND id IS DISTINCT FROM $1::uuid`, [keepId]);
}

export async function activate(kind: VersionKind, id: string, db: DbClient = pool) {
  await db.query(`UPDATE ${versionTables[kind]} SET status='ACTIVE' WHERE id=$1 AND status<>'ACTIVE'`, [id]);
}

export async function listMilestones(id?: string, db: DbClient = pool) {
  return (await db.query(`SELECT ${milestoneFields} FROM toeic_milestones m WHERE ($1::text IS NULL OR m.id::text=$1)
    ORDER BY m.display_order,m.code`, [id ?? null])).rows;
}

// Course edits lock a course before checking its milestone. Acquire this lock first so a full
// replacement also sees courses concurrently added to, or removed from, the milestone.
export async function lockCourseCatalog(db: DbClient = pool) {
  await db.query('LOCK TABLE course_catalogs IN EXCLUSIVE MODE');
}

export async function archiveMilestone(id: string, db: DbClient = pool) {
  await db.query(`INSERT INTO toeic_milestone_history (milestone_id, version_number, definition)
    SELECT m.id, m.version_number, to_jsonb(previous) FROM toeic_milestones m
    CROSS JOIN LATERAL (SELECT ${milestoneFields}) previous WHERE m.id::text = $1`, [id]);
}

export async function saveMilestone(id: string | undefined, input: MilestoneInput, db: DbClient = pool) {
  const params = [input.code, input.label, input.minScore, input.maxScore, input.description,
    input.applicabilityScope.toUpperCase(), input.isActive];
  const sql = id === undefined
    ? `INSERT INTO toeic_milestones (code,label,min_score,target_score,description,applicability_scope,is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`
    : `UPDATE toeic_milestones SET code=$1,label=$2,min_score=$3,target_score=$4,description=$5,
       applicability_scope=$6,is_active=$7,version_number=version_number+1 WHERE id::text=$8`;
  if (id !== undefined) params.push(id);
  const { rows } = await db.query<{ id: string }>(sql + ' RETURNING id', params);
  // The caller holds the catalog lock and has already verified any update target.
  return rows[0]!.id;
}

export async function findRequestedCourses(requested: string[], db: DbClient = pool) {
  return (await db.query<{ id: string }>(`SELECT id FROM course_catalogs WHERE deleted_at IS NULL AND
    id::text=ANY($1::text[])`, [requested])).rows;
}

export async function replaceLinks(id: string, requested: string[], db: DbClient = pool) {
  await db.query(`UPDATE course_catalogs SET milestone_id=NULL WHERE milestone_id=$1 AND deleted_at IS NULL
    AND NOT (id=ANY($2::uuid[]))`, [id, requested]);
  await db.query(`UPDATE course_catalogs SET milestone_id=$1,
    skill_category=(SELECT skill_category FROM toeic_milestones WHERE id=$1)
    WHERE id=ANY($2::uuid[]) AND milestone_id IS DISTINCT FROM $1::uuid`,
    [id, requested]);
}

export async function lookup(db: DbClient = pool) {
  const { rows } = await db.query(`SELECT
    (SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s."versionCode"),'[]') FROM
      (SELECT id,version_code AS "versionCode",title AS name,total_min AS "totalMin",total_max AS "totalMax",lower(status) AS status,
       (skill_category='LISTENING_READING' AND EXISTS(SELECT 1 FROM toeic_conversion_versions v
         WHERE v.scale_version_id=scale.id AND v.status='ACTIVE')) AS "publicationReady"
       FROM score_scale_versions scale WHERE status='ACTIVE') s) AS scales,
    (SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.code),'[]') FROM
      (SELECT id,code,label,min_score AS "minScore",target_score AS "maxScore" FROM toeic_milestones WHERE is_active) m) AS milestones`);
  return rows[0];
}

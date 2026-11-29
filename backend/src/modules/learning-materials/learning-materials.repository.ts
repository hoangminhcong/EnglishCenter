import { pool, type DbClient } from '../../config/db.ts';
import { academicParams } from '../../shared/types/academic-access.ts';
import { scopedRecords, type SalesAccess, type SalesOwner } from '../../shared/types/sales-access.ts';
import type { Material } from './learning-materials.schema.ts';

type MaterialRow = SalesOwner & {
  author_branch_id: string | null;
  data: Material & { id: string; updatedAt: string };
};
export async function list(access: SalesAccess, db: DbClient = pool) {
  const { rows } = await db.query<MaterialRow>(`SELECT data FROM learning_material_records WHERE ${scopedRecords}
    ORDER BY updated_at DESC,id`, academicParams(access));
  return rows.map(row => row.data);
}
export async function find(id: string, db: DbClient = pool) {
  return (await db.query<MaterialRow>('SELECT * FROM learning_material_records WHERE id::text=$1', [id])).rows[0];
}
export async function lock(id: string, db: DbClient = pool) {
  await db.query('SELECT id FROM learning_materials WHERE id::text=$1 FOR UPDATE', [id]);
  return find(id, db);
}
export async function author(userId: string, db: DbClient = pool) {
  return (await db.query<SalesOwner>(`SELECT user_id AS owner_id,department_id,branch_id FROM employee_profiles
    WHERE user_id=$1 AND is_active AND deleted_at IS NULL`, [userId])).rows[0];
}
export async function course(id: string, keepExisting: boolean, db: DbClient = pool) {
  return (await db.query<{ id: string }>(`SELECT id FROM course_catalogs WHERE id::text=$1 AND
    ($2::boolean OR (is_active AND deleted_at IS NULL AND status IN ('ACTIVE','PAUSED'))) FOR SHARE`, [id, keepExisting])).rows[0];
}
export async function targetClass(id: string, keepExisting: boolean, db: DbClient = pool) {
  return (await db.query<SalesOwner & { id: string }>(`SELECT c.id,c.branch_id,t.user_id AS owner_id,t.department_id
    FROM classes c LEFT JOIN employee_profiles t ON t.id=c.teacher_id WHERE c.id::text=$1
    AND ($2::boolean OR (c.is_active AND c.deleted_at IS NULL AND c.status<>'CANCELLED')) FOR SHARE OF c`,
    [id, keepExisting])).rows[0];
}
export async function write(id: string | undefined, input: Material, ownerId: string, db: DbClient = pool) {
  const scope = input.accessScope === 'public_web' ? 'PUBLIC' : input.accessScope.toUpperCase();
  const file = input.media;
  const metadata = file && {
    id: file.id, fileName: file.fileName, kind: file.kind, mimeType: file.mimeType,
    sizeBytes: file.sizeBytes, durationSec: file.durationSec, status: file.status
  };
  const size = file?.sizeBytes === undefined ? null : file.sizeBytes + ' B';
  const values = [input.code, input.slug, input.title, input.description, input.publicCategory, input.format.toUpperCase(),
    scope, input.courseId ?? null, input.classId ?? null, input.targetRefLabel, metadata, file?.url ?? '', size, input.status.toUpperCase()];
  const sql = id ? `UPDATE learning_materials SET code=$1,slug=$2,title=$3,description=$4,public_category=$5,file_type=$6,
    access_scope=$7,course_id=$8,class_id=$9,target_ref_label=$10,media_metadata=$11,file_url=$12,
    file_size_label=coalesce($13::varchar,CASE WHEN file_url=$12::text THEN file_size_label END),status=$14,
    published_at=CASE WHEN $14::varchar<>'PUBLISHED' THEN NULL WHEN status<>'PUBLISHED' OR
      ($7::varchar='PUBLIC' AND $5::varchar<>'internal-only' AND (access_scope<>'PUBLIC' OR public_category='internal-only'))
      THEN now() ELSE coalesce(published_at,created_at) END WHERE id=$15` :
    `INSERT INTO learning_materials(code,slug,title,description,public_category,file_type,access_scope,course_id,class_id,
      target_ref_label,media_metadata,file_url,file_size_label,status,published_at,created_by_user_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,CASE WHEN $14::varchar='PUBLISHED' THEN now() END,$15)`;
  return (await db.query<{ id: string }>(sql + ' RETURNING id', [...values, id ?? ownerId])).rows[0]!.id;
}

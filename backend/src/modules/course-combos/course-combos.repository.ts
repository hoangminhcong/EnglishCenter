import { pool, type DbClient } from '../../config/db.ts';
import type { ComboInput } from './course-combos.schema.ts';

export async function list(id?: string, db: DbClient = pool) {
  const { rows } = await db.query(`
    SELECT b.id, b.name, to_jsonb(b.tuition_vnd) AS "tuitionVnd", b.is_active AS "isActive",
      jsonb_agg(jsonb_build_object('position', i.position, 'courseId', c.id,
        'name', c.name, 'code', c.code, 'minEntryScore', c.min_entry_score)
        ORDER BY i.position) AS items
    FROM course_combos b JOIN course_combo_items i ON i.combo_id=b.id
    JOIN course_catalogs c ON c.id=i.course_id
    WHERE ($1::text IS NULL OR b.id::text=$1)
    GROUP BY b.id ORDER BY b.created_at, b.id`, [id ?? null]);
  return rows;
}

export async function lockCourses(ids: string[], db: DbClient = pool) {
  const result = await db.query(
    'SELECT id FROM course_catalogs WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY id FOR SHARE', [ids]);
  return result.rows.length;
}

export async function saveHeader(id: string | undefined, input: ComboInput, db: DbClient = pool) {
  const values = [input.name, input.tuitionVnd, input.isActive];
  const result = id === undefined
    ? await db.query<{ id: string }>('INSERT INTO course_combos(name,tuition_vnd,is_active) VALUES ($1,$2,$3) RETURNING id', values)
    : await db.query<{ id: string }>('UPDATE course_combos SET name=$1,tuition_vnd=$2,is_active=$3 WHERE id::text=$4 RETURNING id', [...values, id]);
  return result.rows[0]?.id;
}

export async function replaceItems(id: string, courseIds: string[], db: DbClient = pool) {
  await db.query('DELETE FROM course_combo_items WHERE combo_id=$1', [id]);
  await db.query(`INSERT INTO course_combo_items(combo_id,course_id,position)
    SELECT $1,course_id,position FROM unnest($2::uuid[]) WITH ORDINALITY AS steps(course_id,position)`, [id, courseIds]);
}

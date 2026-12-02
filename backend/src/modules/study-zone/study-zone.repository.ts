import { pool, type DbClient } from '../../config/db.ts';
import { contentParams } from '../../shared/types/content-access.ts';
import { scopedRecords, type ContentAccess, type ContentOwner } from '../../shared/types/content-access.ts';
import type { Topic, CategoryMeta } from './study-zone.schema.ts';

type TopicRow = ContentOwner & { id: string; data: Topic & { id: string } };

export async function categories(access: ContentAccess, db: DbClient = pool) {
  const { rows } = await db.query(`SELECT c.slug,'/study-zone/'||c.slug AS "clientRoute",c.title AS name,c.description,
    c.display_order AS "displayOrder",c.status='ACTIVE' AS "isActive", count(DISTINCT t.id)::int AS "topicsCount",
    count(e.id)::int AS "exercisesCount" FROM study_zone_categories c
    LEFT JOIN (SELECT id,category_id FROM study_topic_records WHERE ${scopedRecords}) t ON t.category_id=c.id
    LEFT JOIN study_zone_exercises e ON e.topic_id=t.id AND e.is_active GROUP BY c.id ORDER BY c.display_order,c.slug`, contentParams(access));
  return rows;
}
export async function updateCategory(slug: string, input: CategoryMeta, db: DbClient = pool) {
  const result = await db.query('UPDATE study_zone_categories SET title=$2,description=$3,status=$4 WHERE slug=$1',
    [slug, input.name, input.description, input.isActive ? 'ACTIVE' : 'INACTIVE']);
  return result.rowCount === 1;
}
export async function topics(access: ContentAccess, db: DbClient = pool) {
  const { rows } = await db.query<TopicRow>(`SELECT data FROM study_topic_records WHERE ${scopedRecords}
    ORDER BY category,order_number,title,id`, contentParams(access));
  return rows.map(r => r.data);
}
export async function publicTopics(category?: string, db: DbClient = pool) {
  const { rows } = await db.query(`SELECT t.data || t.public_fields || jsonb_build_object(
    'exercises',coalesce((SELECT jsonb_agg(e.data ORDER BY e.display_order,e.id) FROM study_public_summaries e
      WHERE e.topic_id=t.id),'[]'::jsonb),
    'subTopics',coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'exercises',
      coalesce((SELECT jsonb_agg(e.data ORDER BY e.display_order,e.id) FROM study_public_summaries e
        WHERE e.topic_id=t.id AND e.sub_topic_id=s.id),'[]'::jsonb)) ORDER BY s.display_order,s.id)
      FROM study_zone_sub_topics s WHERE s.topic_id=t.id),'[]'::jsonb)) AS data
    FROM study_topic_records t WHERE t.category_active AND t.is_published AND ($1::text IS NULL OR category=$1)
    ORDER BY order_number,category,id`, [category]);
  return rows.map(row => row.data);
}
export async function topic(id: string, lock: 'edit' | 'reference', db: DbClient = pool) {
  const clause = lock === 'edit' ? 'FOR UPDATE' : 'FOR SHARE';
  await db.query('SELECT id FROM study_zone_topics WHERE id::text=$1 ' + clause, [id]);
  return (await db.query<TopicRow>('SELECT id,owner_id,department_id,branch_id,data FROM study_topic_records WHERE id::text=$1', [id])).rows[0];
}
export async function author(userId: string, db: DbClient = pool) {
  return (await db.query<ContentOwner>(`SELECT user_id AS owner_id,department_id,branch_id FROM employee_profiles
    WHERE user_id=$1 AND is_active AND deleted_at IS NULL`, [userId])).rows[0];
}
export async function hasPublishedExerciseWithoutAudio(topicId: string, db: DbClient = pool) {
  const { rows } = await db.query<{ missing: boolean }>(`SELECT EXISTS(SELECT 1 FROM study_zone_exercises e
    JOIN study_zone_questions q ON q.exercise_id=e.id AND q.is_active WHERE e.topic_id=$1 AND e.is_active AND e.status='PUBLISHED'
    AND coalesce(q.audio_url,'')='' AND NOT jsonb_path_exists(q.content_blocks,'$[*] ? (@.type == "audio" && @.url != "")')) AS missing`, [topicId]);
  return rows[0]!.missing;
}
export async function save(id: string | undefined, input: Topic, owner: string, db: DbClient = pool) {
  const values = [input.category, input.slug, input.title, input.shortDescription, input.level, input.orderNumber, input.isPublished ? 'PUBLISHED' : 'DRAFT', id ?? owner];
  const categoryId = '(SELECT id FROM study_zone_categories WHERE slug=$1)';
  const sql = id ? `UPDATE study_zone_topics SET category_id=${categoryId},slug=$2,title=$3,short_description=$4,
    level_label=$5,order_number=$6,status=$7 WHERE id=$8` :
    `INSERT INTO study_zone_topics(category_id,slug,title,short_description,level_label,order_number,status,created_by_user_id)
      VALUES(${categoryId},$2,$3,$4,$5,$6,$7,$8)`;
  const result = await db.query<{ id: string }>(sql + ' RETURNING id', values);
  return (await db.query<TopicRow>('SELECT data FROM study_topic_records WHERE id=$1', [result.rows[0]!.id])).rows[0]!.data;
}

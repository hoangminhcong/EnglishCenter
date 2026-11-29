import { pool, type DbClient } from '../../config/db.ts';
import type { ExamOwner } from '../../shared/types/exam-session.ts';
import { publicTest } from './test-catalog.schema.ts';

export async function load(filter: { id?: string; slug?: string; owner?: ExamOwner }, db: DbClient = pool) {
  const { rows } = await db.query(`SELECT v.metadata || jsonb_build_object('id',v.id,'duration',(v.metadata->>'durationMinutes')::int,
    'totalQuestions',v.total_questions,'attemptsCount',v.attempts_count,'createdAt',v.created_at,'sampleCheckAudioUrl',v.sample_audio,
    'status','published','parts',(SELECT jsonb_agg(p.data ORDER BY p.part_number) FROM test_online_parts p WHERE p.test_version_id=v.id)) AS data
    FROM test_online_versions v WHERE ($1::uuid IS NULL OR v.id=$1) AND ($2::text IS NULL OR v.metadata->>'slug'=$2)
    AND (v.visible OR ($1 IS NOT NULL AND EXISTS(SELECT 1 FROM test_attempts a WHERE a.test_version_id=v.id
      AND (a.user_id=$3 OR (a.user_id IS NULL AND a.guest_session_hash=$4)))))
    AND v.total_questions>0 ORDER BY v.created_at DESC,v.id`,
    [filter.id, filter.slug, filter.owner?.userId, filter.owner?.guestHash]);
  return rows.map(row => publicTest.parse(row.data));
}

export async function lockPublished(id: string, db: DbClient = pool) {
  const { rows } = await db.query<{ id: string }>(`SELECT d.id FROM test_definitions d JOIN test_versions v ON v.test_id=d.id
    WHERE v.id=$1 AND d.active_version_number=v.version_number AND d.status='PUBLISHED' AND d.is_active
    AND d.deleted_at IS NULL AND v.status='PUBLISHED' FOR SHARE OF d`, [id]);
  return rows[0]?.id;
}

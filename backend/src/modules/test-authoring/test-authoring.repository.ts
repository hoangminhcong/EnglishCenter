import { randomUUID } from 'node:crypto';
import { pool, type DbClient } from '../../config/db.ts';
import { toeicParts } from '../../shared/constants/toeic-parts.ts';
import { contentParams } from '../../shared/types/content-access.ts';
import { scopedRecords, type ContentAccess, type ContentOwner } from '../../shared/types/content-access.ts';
import type { Content, Editable, Metadata, Status } from './test-authoring.schema.ts';

type History = {
  versionId: string; versionNumber: number; versionCode: string; publishedAt: string; publishedBy: string;
  totalQuestions: number; scoreScaleVersionCode: string; changeNote: string;
};
export type RecordRow = ContentOwner & {
  id: string; metadata: Metadata; authoring_draft: Editable | null; status: Status; attempts_count: number;
  active_version_number: number; version_id: string | null; next_version: number; protected: boolean;
  current_content: Content; history: History[]; updated_at: string; pinned_scoring: boolean;
};

const recordQuery = `SELECT d.id,owner_id,department_id,branch_id,coalesce(v.metadata_snapshot,d.metadata) AS metadata,
  authoring_draft,lower(d.status) AS status,attempts_count,active_version_number,v.id AS version_id,
  (v.conversion_version_id IS NOT NULL OR EXISTS(SELECT 1 FROM score_scale_versions s WHERE s.id=v.score_scale_version_id
    AND jsonb_typeof(s.conversion_table)='array' AND s.conversion_table<>'[]'::jsonb)) AS pinned_scoring,
  (d.status='PUBLISHED' OR attempts_count>0 OR jsonb_array_length(h.history)>0) AS protected,
  greatest(coalesce(h.highest,0)+1,active_version_number) AS next_version,h.history,
  to_char(d.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
  jsonb_build_object('parts',coalesce((SELECT jsonb_agg(p.data ORDER BY part_number)
    FROM test_authoring_parts p WHERE p.test_version_id=v.id),'[]'::jsonb),
    'answerKeys',coalesce((SELECT jsonb_object_agg(ref,answer_key) FROM test_authoring_questions q
    WHERE q.test_version_id=v.id AND answer_key IS NOT NULL),'{}'::jsonb)) AS current_content
  FROM test_authoring_definitions d
  LEFT JOIN test_versions v ON v.test_id=d.id AND v.version_number=d.active_version_number
  CROSS JOIN LATERAL (SELECT max(tv.version_number) AS highest,
    coalesce(jsonb_agg(jsonb_build_object('versionId',tv.id,'versionNumber',tv.version_number,'versionCode',tv.version_code,
    'publishedAt',coalesce(tv.published_at,tv.created_at),'publishedBy',coalesce(tv.publisher_label,p.full_name,''),
    'totalQuestions',tv.total_questions,'scoreScaleVersionCode',coalesce(tv.metadata_snapshot->>'scoreScaleVersionCode',''),
    'changeNote',tv.change_note) ORDER BY tv.version_number DESC) FILTER (WHERE tv.published_at IS NOT NULL OR tv.status='PUBLISHED'),'[]'::jsonb) AS history
    FROM test_versions tv LEFT JOIN employee_profiles p ON p.user_id=tv.published_by_user_id WHERE tv.test_id=d.id) h`;

export async function list(access: ContentAccess, db: DbClient = pool) {
  return (await db.query<RecordRow>(recordQuery + ' WHERE ' + scopedRecords + ' ORDER BY d.updated_at DESC,d.id', contentParams(access))).rows;
}
export async function find(id: string, db: DbClient = pool) {
  return (await db.query<RecordRow>(recordQuery + ' WHERE d.id::text=$1', [id])).rows[0];
}
export async function lock(id: string, db: DbClient = pool) {
  await db.query('SELECT id FROM test_definitions WHERE id::text=$1 FOR UPDATE', [id]);
}
export async function author(userId: string, db: DbClient = pool) {
  return (await db.query<ContentOwner>(`SELECT user_id AS owner_id,department_id,branch_id FROM employee_profiles
    WHERE user_id=$1 AND is_active AND deleted_at IS NULL`, [userId])).rows[0];
}

// A pending rename and a currently published name both reserve their place in the catalog.
export async function namesInUse(id: string | null, code: string, slug: string, db: DbClient = pool) {
  for (const name of ['test-code:' + code.toUpperCase(), 'test-slug:' + slug.toLowerCase()]) {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [name]);
  }
  const { rows } = await db.query<{ conflict: boolean }>(`SELECT EXISTS(SELECT 1 FROM test_definitions
    WHERE id IS DISTINCT FROM $1::uuid AND (upper(code)=$2 OR lower(slug)=$3 OR
    upper(authoring_draft->>'code')=$2 OR lower(authoring_draft->>'slug')=$3)) AS conflict`, [id, code, slug]);
  return rows[0]!.conflict;
}
const testTypes = { 'Full Test 7 Parts': 'FULL_TEST', 'Mini Test': 'MINI_TEST', 'Luyện chuyên sâu': 'PART_PRACTICE' } as const;

export async function create(input: Editable, ownerId: string, db: DbClient = pool) {
  const { rows } = await db.query<{ id: string }>(`INSERT INTO test_definitions
    (code,slug,title,collection_group,test_type,difficulty_label,duration_minutes,created_by_user_id,authoring_draft)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [input.code, input.slug, input.title, input.collectionGroup, testTypes[input.testType], input.difficulty, input.durationMinutes, ownerId, input]);
  return rows[0]!.id;
}
export async function saveDraft(id: string, draft: Editable | null, protectedVersion: boolean, db: DbClient = pool) {
  await db.query(`UPDATE test_definitions SET authoring_draft=$2,code=CASE WHEN $3 THEN code ELSE $2::jsonb->>'code' END,
    slug=CASE WHEN $3 THEN slug ELSE $2::jsonb->>'slug' END WHERE id=$1`, [id, draft, protectedVersion]);
}
export async function setStatus(id: string, status: Status, db: DbClient = pool) {
  await db.query('UPDATE test_definitions SET status=$2 WHERE id=$1', [id, status.toUpperCase()]);
}
export async function insertVersion(id: string, number: number, meta: Metadata, total: number, scale: string, conversion: string,
  actorId: string, note: string, db: DbClient = pool) {
  const { rows } = await db.query<{ id: string }>(`INSERT INTO test_versions(test_id,version_number,version_code,
    score_scale_version_id,conversion_version_id,total_questions,change_note,status,published_at,published_by_user_id,
    publisher_label,metadata_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,'PUBLISHED',now(),$8,
    (SELECT full_name FROM employee_profiles WHERE user_id=$8),
    $9::jsonb || jsonb_build_object('sampleCheckAudioUrl',(SELECT coalesce(sample_check_audio_url,'') FROM test_definitions WHERE id=$1))) RETURNING id`,
    [id, number, meta.code + '@v' + number, scale, conversion, total, note, actorId, meta]);
  return rows[0]!.id;
}
export async function promote(id: string, version: number, meta: Metadata, scale: string, db: DbClient = pool) {
  await db.query(`UPDATE test_definitions SET code=$2,slug=$3,title=$4,collection_group=$5,skill_category=$6,
    difficulty_label=$7,test_type=$8,duration_minutes=$9,standard_total_questions=$10,allow_part_selection=$11,
    available_duration_options=$12,thumbnail_url=$13,description=$14,general_instructions=$15,score_scale_version_id=$16,
    active_version_number=$17,status='PUBLISHED',authoring_draft=NULL WHERE id=$1`,
    [id, meta.code, meta.slug, meta.title, meta.collectionGroup, meta.skillCategory.toUpperCase(), meta.difficulty,
      testTypes[meta.testType], meta.durationMinutes, meta.standardTotalQuestions, meta.allowPartSelection, meta.availableDurationOptions,
      meta.thumbnail, meta.description, JSON.stringify(meta.generalInstructions), scale, version]);
}

const insertColumns = {
  test_parts: 'id,test_version_id,part_number,section,title,english_title,vietnamese_title,instructions,question_count,standard_toeic_count,suggested_minutes,grouped_mode,allow_standalone_selection,display_order',
  question_groups: 'id,authoring_id,test_version_id,test_part_id,part_number,group_title,passage_text,passages,audio_url,audio_duration_seconds,image_url,display_order',
  questions: 'id,authoring_id,test_version_id,question_group_id,part_number,question_number,question_text,audio_url,audio_duration_seconds,image_url,display_order',
  question_options: 'id,authoring_id,question_id,option_label,option_text,display_order',
  test_question_answer_keys: 'question_id,correct_option_id,correct_label,explanation,transcript,translation',
} as const;

export async function insertContent(versionId: string, content: Content, db: DbClient = pool) {
  const rows: Record<keyof typeof insertColumns, object[]> = {
    test_parts: [], question_groups: [], questions: [], question_options: [], test_question_answer_keys: [],
  };
  for (const part of content.parts) {
    const partId = randomUUID(), meta = toeicParts[part.partNumber - 1]!;
    rows.test_parts.push({
      id: partId, test_version_id: versionId, part_number: part.partNumber,
      section: part.section.toUpperCase(), title: part.partName, english_title: meta.english, vietnamese_title: meta.vietnamese,
      instructions: part.instructions.split('\n'), question_count: part.groups.reduce((sum, g) => sum + g.questions.length, 0),
      standard_toeic_count: meta.count, suggested_minutes: meta.minutes, grouped_mode: part.groupedMode,
      allow_standalone_selection: part.allowStandaloneSelection, display_order: part.partNumber
    });
    for (const group of part.groups) {
      const groupId = randomUUID();
      rows.question_groups.push({
        id: groupId, authoring_id: group.id, test_version_id: versionId, test_part_id: partId,
        part_number: part.partNumber, group_title: group.groupTitle, passage_text: group.passageText, passages: group.passages ?? [],
        audio_url: group.audioUrl, audio_duration_seconds: group.audioDurationSeconds, image_url: group.imageUrl, display_order: group.displayOrder
      });
      for (const question of group.questions) {
        const questionId = randomUUID();
        rows.questions.push({
          id: questionId, authoring_id: question.id, test_version_id: versionId, question_group_id: groupId,
          part_number: part.partNumber, question_number: question.questionNumber, question_text: question.questionText,
          audio_url: question.audioUrl, audio_duration_seconds: question.audioDurationSeconds, image_url: question.imageUrl, display_order: question.displayOrder
        });
        const key = content.answerKeys[question.id]!;
        for (const [index, option] of question.options.entries()) {
          const optionId = randomUUID();
          rows.question_options.push({
            id: optionId, authoring_id: option.id, question_id: questionId, option_label: option.label,
            option_text: option.text, display_order: index + 1
          });
          if (option.id === key.correctOptionId) rows.test_question_answer_keys.push({
            question_id: questionId, correct_option_id: optionId,
            correct_label: option.label, explanation: key.explanation, transcript: key.transcript, translation: key.translation
          });
        }
      }
    }
  }
  // Insert in foreign-key order, one statement per table even for a 200-question exam.
  for (const table of Object.keys(insertColumns) as (keyof typeof insertColumns)[]) {
    const cols = insertColumns[table];
    await db.query(`INSERT INTO ${table} (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::${table},$1::jsonb)`,
      [JSON.stringify(rows[table])]);
  }
}

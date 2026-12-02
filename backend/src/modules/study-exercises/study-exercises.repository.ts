import { pool, type DbClient } from '../../config/db.ts';
import { contentParams } from '../../shared/types/content-access.ts';
import { scopedRecords, type ContentAccess, type ContentOwner } from '../../shared/types/content-access.ts';
import { publicQuestion, type Exercise, type Submission, type Review } from './study-exercises.schema.ts';

type Stored = Exercise & { id: string; updatedAt: string };
type ExerciseRow = ContentOwner & { id: string; topic_id: string; status: string };
type Grade = { reviews: Record<string, Review>; totalQuestions: number; answeredCount: number; correctCount: number; scoreTen: number; accuracyPercent: number };

const questionRef = 'coalesce(q.client_id,q.id::text)';
const columns = `'id',${questionRef},'displayOrder',q.display_order,'questionText',coalesce(q.question_text,''),
  'audioUrl',coalesce(q.audio_url,''),'imageUrl',coalesce(q.image_url,''),'audioDurationSeconds',q.audio_duration_seconds`;
const publicQuestions = `(SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(${columns},
  'content',q.content_blocks,'imageAlt',q.image_alt,'difficulty',q.difficulty_label,'questionType','single_choice',
  'options',q.options)) ORDER BY q.display_order,q.id),'[]'::jsonb)
  FROM study_zone_questions q WHERE q.exercise_id=e.id AND q.is_active)`;
const revision = `to_char(e.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export async function publicDetail(id: string, db: DbClient = pool) {
  const { rows } = await db.query(`SELECT e.data || jsonb_strip_nulls(jsonb_build_object('displayOrder',e.display_order,
    'durationMinutes',e.duration_minutes,'revision',${revision})) AS data,${publicQuestions} AS questions
    FROM study_exercise_records e WHERE e.visible AND e.id::text=$1`, [id]);
  const row = rows[0];
  return row && { ...row.data, questions: publicQuestion.array().parse(row.questions) };
}

const managedData = `e.data || jsonb_build_object('code',e.code,'slug',e.slug,'topicId',e.topic_id,'topicTitle',e.topic_title,
  'durationMinutes',coalesce(e.duration_minutes,0),'status',lower(e.status),'updatedAt',${revision},
  'questions',questions.items,'answerKeys',questions.keys)`;
const managedQuestions = `CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
  ${columns},'options',coalesce((SELECT jsonb_agg(jsonb_build_object('id',opt->>'id','label',opt->>'label',
  'text',coalesce(opt->>'text','')) ORDER BY pos) FROM jsonb_array_elements(q.options) WITH ORDINALITY o(opt,pos)),'[]'::jsonb)))
  ORDER BY q.display_order,q.id),'[]'::jsonb) AS items,
  coalesce(jsonb_object_agg(${questionRef},jsonb_strip_nulls(jsonb_build_object('questionId',${questionRef},
    'correctOptionId',k.correct_option_id,'explanation',k.explanation,'audioTranscript',k.audio_transcript,
    'audioTranslation',k.audio_translation))) FILTER(WHERE k.id IS NOT NULL),'{}'::jsonb) AS keys
  FROM study_zone_questions q LEFT JOIN study_zone_answer_keys k ON k.question_id=q.id AND k.is_active
  WHERE q.exercise_id=e.id AND q.is_active) questions`;

export async function list(access: ContentAccess, db: DbClient = pool) {
  const { rows } = await db.query<{ data: Stored }>(`SELECT ${managedData} AS data FROM study_exercise_records e
    ${managedQuestions} WHERE ${scopedRecords} ORDER BY e.updated_at DESC,e.id`, contentParams(access));
  return rows.map(r => r.data);
}
export async function detail(id: string, db: DbClient = pool) {
  return (await db.query<ContentOwner & { data: Stored }>(`SELECT owner_id,department_id,branch_id,${managedData} AS data
    FROM study_exercise_records e ${managedQuestions} WHERE id::text=$1`, [id])).rows[0];
}
export async function lockExercise(id: string, db: DbClient = pool) {
  await db.query('SELECT id FROM study_zone_exercises WHERE id::text=$1 FOR UPDATE', [id]);
  return (await db.query<ExerciseRow>('SELECT id,topic_id,owner_id,department_id,branch_id,status FROM study_exercise_records WHERE id::text=$1', [id])).rows[0];
}
export async function lockVisible(id: string, db: DbClient = pool) {
  const { rowCount } = await db.query(`SELECT e.id FROM study_zone_exercises e JOIN study_zone_topics t ON t.id=e.topic_id
    JOIN study_zone_categories c ON c.id=t.category_id WHERE e.id::text=$1 AND e.is_active AND e.status='PUBLISHED'
    AND t.is_active AND t.status='PUBLISHED' AND c.status='ACTIVE' FOR SHARE OF e,t,c`, [id]);
  return rowCount === 1;
}
export async function save(id: string | undefined, input: Exercise, db: DbClient = pool) {
  const values = [input.topicId, input.code, input.slug, input.title, input.subtitle, input.description ?? '', input.level, input.durationMinutes || null,
  input.instructions, input.status.toUpperCase()];
  const sql = id ? `UPDATE study_zone_exercises SET sub_topic_id=CASE WHEN topic_id=$1 THEN sub_topic_id END,
    topic_id=$1,code=$2,slug=$3,title=$4,subtitle=$5,description=$6,level_label=$7,duration_minutes=$8,instructions=$9,status=$10
    WHERE id=$11` : `INSERT INTO study_zone_exercises(topic_id,code,slug,title,subtitle,description,level_label,duration_minutes,instructions,status)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`;
  return (await db.query<{ id: string }>(sql + ' RETURNING id', id ? [...values, id] : values)).rows[0]!.id;
}
export async function syncQuestions(id: string, input: Exercise, db: DbClient = pool) {
  const ids = input.questions.map(q => q.id);
  await db.query(`UPDATE study_zone_questions SET is_active=false WHERE exercise_id=$1 AND is_active
    AND NOT(coalesce(client_id,id::text)=ANY($2::text[]))`, [id, ids]);
  await db.query(`INSERT INTO study_zone_questions(exercise_id,client_id,display_order,question_text,audio_url,image_url,audio_duration_seconds,options)
    SELECT $1,q.id,q."displayOrder",q."questionText",q."audioUrl",q."imageUrl",q."audioDurationSeconds",q.options
    FROM jsonb_to_recordset($2::jsonb) q(id text,"displayOrder" int,"questionText" text,"audioUrl" text,"imageUrl" text,"audioDurationSeconds" int, options jsonb)
    ON CONFLICT (exercise_id,(coalesce(client_id,id::text))) DO UPDATE SET is_active=true,display_order=excluded.display_order,
      question_text=excluded.question_text,audio_url=excluded.audio_url,image_url=excluded.image_url,audio_duration_seconds=excluded.audio_duration_seconds,
      options=(SELECT coalesce(jsonb_agg(coalesce((SELECT item FROM jsonb_array_elements(study_zone_questions.options) item
        WHERE item->>'id'=opt->>'id' LIMIT 1),'{}'::jsonb) || opt ORDER BY pos),'[]'::jsonb)
        FROM jsonb_array_elements(excluded.options) WITH ORDINALITY o(opt,pos))`, [id, JSON.stringify(input.questions)]);
  await db.query(`UPDATE study_zone_answer_keys k SET is_active=false FROM study_zone_questions q WHERE q.id=k.question_id
    AND q.exercise_id=$1 AND k.is_active AND NOT(${questionRef}=ANY($2::text[]))`, [id, Object.keys(input.answerKeys)]);
  await db.query(`INSERT INTO study_zone_answer_keys(question_id,correct_option_id,explanation,audio_transcript,audio_translation)
    SELECT q.id,k."correctOptionId",k.explanation,k."audioTranscript",k."audioTranslation" FROM
    jsonb_to_recordset($2::jsonb) k("questionId" text,"correctOptionId" text,explanation text,"audioTranscript" text,"audioTranslation" text)
    JOIN study_zone_questions q ON q.exercise_id=$1 AND q.is_active AND ${questionRef}=k."questionId"
    ON CONFLICT(question_id) DO UPDATE SET is_active=true,correct_option_id=excluded.correct_option_id,explanation=excluded.explanation,
    audio_transcript=excluded.audio_transcript,audio_translation=excluded.audio_translation`, [id, JSON.stringify(Object.values(input.answerKeys))]);
}
export async function recordAttempt(input: Submission, userId: string | undefined, result: Grade, db: DbClient = pool) {
  return (await db.query<{ attemptId: string; submittedAt: Date }>(`INSERT INTO study_zone_attempts(exercise_id,user_id,answers,total_questions,
    answered_count,correct_count,score_ten,accuracy_percent,duration_seconds,reviews) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    RETURNING id AS "attemptId",submitted_at AS "submittedAt"`, [input.exerciseId, userId, input.answers, result.totalQuestions,
  result.answeredCount, result.correctCount, result.scoreTen, result.accuracyPercent, input.durationSeconds, result.reviews])).rows[0]!;
}

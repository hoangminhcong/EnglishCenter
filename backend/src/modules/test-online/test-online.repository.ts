import { pool, type DbClient } from '../../config/db.ts';
import type { ExamAttempt, ExamOwner } from '../../shared/types/exam-session.ts';
import type { HistoryQuery, Start } from './test-online.schema.ts';

const owned = '(a.user_id=$1::uuid OR (a.user_id IS NULL AND a.guest_session_hash=$2::text))';
export async function knownGuest(hash: string, db: DbClient = pool) {
  const { rowCount } = await db.query('SELECT 1 FROM test_attempts WHERE guest_session_hash=$1 AND user_id IS NULL LIMIT 1', [hash]);
  return Boolean(rowCount);
}
export async function lockStarts(owner: ExamOwner, definition: string, db: DbClient = pool) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [(owner.userId ?? owner.guestHash) + '/' + definition]);
}
export async function activeIds(owner: ExamOwner, filter: { slug?: string; definition?: string; elapsedOnly?: boolean }, db: DbClient = pool) {
  const { rows } = await db.query<{ id: string }>(`SELECT a.id FROM test_attempts a JOIN test_online_versions v ON v.id=a.test_version_id
    WHERE ${owned} AND a.status='IN_PROGRESS' AND ($3::text IS NULL OR v.current_slug=$3 OR v.metadata->>'slug'=$3)
    AND ($4::uuid IS NULL OR a.test_id=$4) AND (NOT $5 OR (a.timer_paused_at IS NULL AND a.deadline_at<=clock_timestamp()))
    ORDER BY a.started_at DESC,a.id`, [owner.userId, owner.guestHash, filter.slug, filter.definition, Boolean(filter.elapsedOnly)]);
  return rows.map(r => r.id);
}
export async function lockAttempt(id: string, owner: ExamOwner, includeParts: boolean, db: DbClient = pool) {
  const parts = includeParts ? `CASE WHEN a.status='IN_PROGRESS' THEN (
    SELECT jsonb_agg(p.data ORDER BY p.part_number) FROM test_online_parts p WHERE p.test_version_id=a.test_version_id
  ) END` : 'NULL';
  const { rows } = await db.query<{ parts: unknown }>(`SELECT ${parts} AS parts FROM test_attempts a
    WHERE ${owned} AND a.id=$3 FOR UPDATE OF a`, [owner.userId, owner.guestHash, id]);
  return rows[0];
}
const withResult = `CASE WHEN r.attempt_id IS NOT NULL THEN jsonb_build_object(
  'testSlug',a.attempt->'testSlug','testCode',a.attempt->'testCode','testTitle',a.attempt->'testTitle',
  'practiceMode',a.attempt->'practiceMode','selectedParts',a.attempt->'selectedParts',
  'selectedDuration',a.attempt->'selectedDuration','startedAt',a.attempt->'startedAt','deadlineAt',a.attempt->'deadlineAt') || r.metrics END`;
type RecordRow = { attempt: ExamAttempt; result: Record<string, unknown> | null };
export async function record(id: string, owner: ExamOwner, db: DbClient = pool) {
  const { rows } = await db.query<RecordRow & { status: string; checkedAt: Date }>(`SELECT clock_timestamp() AS "checkedAt",a.attempt,a.status,${withResult} AS result
    FROM test_online_attempt_records a LEFT JOIN test_online_result_records r ON r.attempt_id=a.id
    WHERE ${owned} AND a.id=$3`, [owner.userId, owner.guestHash, id]);
  return rows[0];
}
export async function create(owner: ExamOwner, definition: string, start: Start, parts: number[], firstQuestion: string,
  audio: ExamAttempt['audioStates'], db: DbClient = pool) {
  const { rows } = await db.query<{ id: string }>(`INSERT INTO test_attempts(user_id,student_id,guest_session_hash,test_id,test_version_id,
    practice_mode,selected_parts,selected_duration_minutes,started_at,deadline_at,timer_paused_at,
    current_part_number,current_question_id,audio_states,listening_completed)
    SELECT $1,(SELECT id FROM student_profiles WHERE user_id=$1),$2,$3,$4,$5,$6,$7,t,t+$7::int*interval '1 minute',
    t,$8,$9,$10,$11 FROM (SELECT clock_timestamp() AS t) clock RETURNING id`,
    [owner.userId, owner.guestHash, definition, start.testId, start.practiceMode.toUpperCase(), parts, start.selectedDuration,
    parts[0], firstQuestion, audio, !Object.keys(audio).length]);
  return rows[0]!.id;
}
export async function save(before: ExamAttempt, next: ExamAttempt, db: DbClient = pool) {
  const flags = new Set(next.flaggedQuestionIds), previousFlags = new Set(before.flaggedQuestionIds);
  const touched = new Set([...Object.keys(next.answers).filter(id => next.answers[id] !== before.answers[id]),
  ...next.flaggedQuestionIds.filter(id => !previousFlags.has(id)), ...before.flaggedQuestionIds.filter(id => !flags.has(id))]);
  const items = Array.from(touched, id => ({ id, choice: next.answers[id], flag: flags.has(id) }));
  await db.query(`WITH saved AS (
    UPDATE test_attempts SET current_part_number=$2,current_question_id=$3,current_stage=$4,deadline_at=$5,
    timer_paused_at=$6,introduced_parts=$7,flagged_question_ids=$8,audio_states=$9,listening_completed=$10,
    listening_just_completed_notice=$11 WHERE id=$1 RETURNING id
  )
  INSERT INTO student_answers(attempt_id,question_id,selected_option_id,is_flagged)
  SELECT saved.id,input.id,input.choice,input.flag FROM saved
  CROSS JOIN jsonb_to_recordset($12::jsonb) AS input(id uuid,choice uuid,flag boolean)
  ON CONFLICT(attempt_id,question_id) DO UPDATE SET selected_option_id=excluded.selected_option_id,is_flagged=excluded.is_flagged`,
    [next.id, next.currentPartNumber, next.currentQuestionId, next.currentStage.toUpperCase(), next.deadlineAt,
    next.timerPausedAt, next.introducedParts, next.flaggedQuestionIds, next.audioStates, next.listeningCompleted,
    !!next.listeningJustCompletedNotice, JSON.stringify(items)]);
}
export async function discard(id: string, db: DbClient = pool) {
  await db.query("UPDATE test_attempts SET status='DISCARDED',submitted_at=clock_timestamp(),timer_paused_at=NULL WHERE id=$1", [id]);
}
export async function history(owner: ExamOwner, f: HistoryQuery, db: DbClient = pool) {
  const { rows } = await db.query<RecordRow & { attemptSequenceNumber: number }>(`WITH numbered AS (
    SELECT a.*,row_number() OVER (PARTITION BY test_id ORDER BY started_at,id)::int AS seq
    FROM test_online_attempt_records a WHERE ${owned})
    SELECT a.attempt,${withResult} AS result,a.seq AS "attemptSequenceNumber"
    FROM numbered a LEFT JOIN test_online_result_records r ON r.attempt_id=a.id
    WHERE ($3::text IS NULL OR a.attempt->>'testSlug'=$3) AND ($4::text IS NULL OR a.attempt->>'status'=$4)
      AND ($5::date IS NULL OR (a.started_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date >= $5)
      AND ($6::date IS NULL OR (a.started_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date <= $6)
    ORDER BY a.started_at ${f.sortOrder === 'oldest' ? 'ASC' : 'DESC'},a.id ${f.sortOrder === 'oldest' ? 'ASC' : 'DESC'}`,
    [owner.userId, owner.guestHash, f.testSlug || null, f.status && f.status !== 'all' ? f.status : null, f.fromDate || null, f.toDate || null]);
  return rows;
}

import { pool, type DbClient } from '../../config/db.ts';

type Key = { id: string; correct: string; explanation: string; transcript: string | null; translation: string | null };
type ConversionPoint = { minRatio: number; listeningScore: number; readingScore: number };
export async function keys(version: string, parts: number[], db: DbClient = pool) {
  const { rows } = await db.query<Key>(`SELECT q.id,o.id AS correct,k.explanation,k.transcript,k.translation
    FROM questions q JOIN test_question_answer_keys k ON k.question_id=q.id
    JOIN question_options o ON o.id=k.correct_option_id AND o.question_id=q.id
    WHERE q.test_version_id=$1 AND q.part_number=ANY($2::smallint[])`, [version, parts]);
  return new Map(rows.map(key => [key.id, key]));
}
export async function scoring(version: string, db: DbClient = pool) {
  const { rows } = await db.query<{ conversion: string | null; scale: string | null; legacy: ConversionPoint[] | null }>(
    `SELECT v.conversion_version_id AS conversion,v.score_scale_version_id AS scale,s.conversion_table AS legacy
     FROM test_versions v LEFT JOIN score_scale_versions s ON s.id=v.score_scale_version_id WHERE v.id=$1`, [version]);
  return rows[0]!;
}

type Counts = { totalQuestions: number; correctCount: number; incorrectCount: number; unansweredCount: number; accuracyPercent: number };
type Metrics = Counts & {
  partStats: (Counts & { partNumber: number })[]; reviews: object; listeningCorrect: number; listeningTotal: number;
  readingCorrect: number; readingTotal: number; actualDurationSeconds: number; isFullTestScoreEligible: boolean;
  convertedListeningScore: number | null; convertedReadingScore: number | null; convertedTotalScore: number | null
};
export async function finish(id: string, version: string, scale: string | null, status: string, at: Date, metrics: Metrics, db: DbClient = pool) {
  const m = metrics;
  await db.query(`WITH finished AS (
    UPDATE test_attempts SET status=$4,submitted_at=$5,timer_paused_at=NULL WHERE id=$1
    RETURNING id,status,submitted_at
  )
  INSERT INTO test_results(attempt_id,test_version_id,score_scale_version_id,status,submitted_at,
    is_full_test_score_eligible,actual_duration_seconds,total_questions,answered_count,correct_count,incorrect_count,unanswered_count,
    accuracy_percent,listening_correct,listening_total,reading_correct,reading_total,converted_listening_score,converted_reading_score,
    converted_total_score,part_stats,strong_parts,improvement_parts,reviews)
    SELECT id,$2,$3,status,submitted_at,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24
    FROM finished`,
    [id, version, scale, status, at, m.isFullTestScoreEligible, m.actualDurationSeconds, m.totalQuestions, m.correctCount + m.incorrectCount,
      m.correctCount, m.incorrectCount, m.unansweredCount, m.accuracyPercent, m.listeningCorrect, m.listeningTotal, m.readingCorrect, m.readingTotal,
      m.convertedListeningScore, m.convertedReadingScore, m.convertedTotalScore, JSON.stringify(m.partStats),
      m.partStats.filter(p => p.accuracyPercent >= 70).map(p => p.partNumber),
      m.partStats.filter(p => p.accuracyPercent < 70).map(p => p.partNumber), m.reviews]);
}

import { pool, type DbClient, inTransaction } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import type { ExamAttempt } from '../../shared/types/exam-session.ts';
import type { PublicTest } from '../test-catalog/test-catalog.service.ts';
import { convertScores } from '../toeic-config/toeic-config.service.ts';
import * as repo from './test-grading.repository.ts';

const accuracy = (correct: number, total: number) => total ? Math.round(100 * correct / total) : 0;
export async function gradeLocked(attempt: ExamAttempt, examParts: PublicTest['parts'], status: 'SUBMITTED' | 'EXPIRED', at: Date, db: DbClient = pool) {
  return inTransaction(async client => {
    const keys = await repo.keys(attempt.testId, attempt.selectedParts, client);
    const pinned = await repo.scoring(attempt.testId, client);
    const reviews: Record<string, object> = {};
    const sections = { listening: { correct: 0, total: 0 }, reading: { correct: 0, total: 0 } };
    const parts = examParts.filter(p => attempt.selectedParts.includes(p.partNumber));
    const flags = new Set(attempt.flaggedQuestionIds);
    const partStats = parts.map(part => {
      const questions = part.questionGroups.flatMap(group => group.questions);
      let correctCount = 0, incorrectCount = 0, unansweredCount = 0;
      for (const question of questions) {
        const key = keys.get(question.id);
        if (!key) throw AppError.conflict('Phiên bản đề thiếu đáp án hợp lệ để chấm.');
        const selectedOptionId = attempt.answers[question.id] ?? null;
        const isCorrect = selectedOptionId === key.correct;
        if (!selectedOptionId) unansweredCount++;
        else if (isCorrect) correctCount++;
        else incorrectCount++;
        reviews[question.id] = {
          questionId: question.id, questionNumber: question.questionNumber, partNumber: part.partNumber,
          selectedOptionId, correctOptionId: key.correct, isCorrect, isFlagged: flags.has(question.id),
          explanation: key.explanation, transcript: key.transcript ?? undefined, translation: key.translation ?? undefined
        };
      }
      sections[part.section].correct += correctCount;
      sections[part.section].total += questions.length;
      const accuracyPercent = accuracy(correctCount, questions.length);
      return {
        partNumber: part.partNumber, partTitle: part.title, englishTitle: part.englishTitle, section: part.section,
        totalQuestions: questions.length, correctCount, incorrectCount, unansweredCount, accuracyPercent,
        evaluation: accuracyPercent >= 75 ? 'Tốt' : accuracyPercent >= 50 ? 'Khá' : 'Cần cải thiện'
      };
    });
    const { listening, reading } = sections;
    const totalQuestions = listening.total + reading.total, correctCount = listening.correct + reading.correct;
    const incorrectCount = partStats.reduce((sum, part) => sum + part.incorrectCount, 0);
    const isFullTestScoreEligible = parts.length === examParts.length;
    let convertedListeningScore: number | null = null, convertedReadingScore: number | null = null;
    if (isFullTestScoreEligible && listening.total && reading.total) {
      if (pinned.conversion) {
        const scores = await convertScores(pinned.conversion, listening, reading, client);
        convertedListeningScore = scores.listeningScore;
        convertedReadingScore = scores.readingScore;
      } else if (pinned.legacy?.length) {
        const rows = pinned.legacy.toSorted((a, b) => a.minRatio - b.minRatio);
        const lookup = (section: typeof reading) => rows.findLast(row => row.minRatio <= section.correct / section.total) ?? rows[0]!;
        convertedListeningScore = lookup(listening).listeningScore;
        convertedReadingScore = lookup(reading).readingScore;
      }
    }
    const allowed = attempt.selectedDuration * 60;
    const activeEnd = attempt.timerPausedAt ? Date.parse(attempt.timerPausedAt) : at.getTime();
    const actualDurationSeconds = Math.max(0, Math.min(allowed, allowed - Math.round((Date.parse(attempt.deadlineAt) - activeEnd) / 1000)));
    await repo.finish(attempt.id, attempt.testId, pinned.scale, status, at, {
      totalQuestions, correctCount, incorrectCount,
      unansweredCount: totalQuestions - correctCount - incorrectCount, accuracyPercent: accuracy(correctCount, totalQuestions),
      listeningCorrect: listening.correct, listeningTotal: listening.total, readingCorrect: reading.correct, readingTotal: reading.total,
      actualDurationSeconds, isFullTestScoreEligible, convertedListeningScore, convertedReadingScore,
      convertedTotalScore: convertedListeningScore !== null && convertedReadingScore !== null ? convertedListeningScore + convertedReadingScore : null,
      partStats, reviews
    }, client);
  }, db);
}

import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { requireContentAccess } from '../../shared/types/content-access.ts';
import { checkBodyId, type ContentAccess } from '../../shared/types/content-access.ts';
import { exerciseTopic } from '../study-zone/study-zone.service.ts';
import * as repo from './study-exercises.repository.ts';
import type { Exercise, Review, Submission } from './study-exercises.schema.ts';

export const { list } = repo;

function validateQuestions(input: Exercise) {
  const published = input.status === 'published';
  const questions = new Set(input.questions.map(question => question.id));
  if (questions.size !== input.questions.length) throw AppError.badRequest('Mã câu hỏi bị trùng.');
  if (published && !questions.size) throw AppError.badRequest('Cần ít nhất một câu hỏi để công bố.');
  for (const [id, key] of Object.entries(input.answerKeys)) {
    if (!questions.has(id) || key.questionId !== id) throw AppError.badRequest('Đáp án không thuộc câu hỏi trong bài.');
  }
  const optionIds = new Set<string>();
  for (const question of input.questions) {
    const key = input.answerKeys[question.id];
    const hasCorrectOption = question.options.some(option => option.id === key?.correctOptionId);
    if ((published || key?.correctOptionId) && !hasCorrectOption) {
      throw AppError.badRequest('Chọn một phương án của câu hỏi làm đáp án đúng.');
    }
    for (const option of question.options) {
      if (optionIds.has(option.id)) throw AppError.badRequest('Mã phương án bị trùng.');
      optionIds.add(option.id);
    }
    if (!published) continue;
    if (!question.questionText && !question.audioUrl) throw AppError.badRequest('Câu hỏi cần có nội dung hoặc âm thanh.');
    if (input.category === 'listening' && !question.audioUrl) throw AppError.badRequest('Câu luyện nghe cần có âm thanh.');
    if (question.options.length < 2 || question.options.some(option => !option.text)) {
      throw AppError.badRequest('Mỗi câu cần từ hai đến bốn phương án có nội dung.');
    }
    if (new Set(question.options.map(option => option.label)).size !== question.options.length) {
      throw AppError.badRequest('Nhãn phương án trong cùng một câu bị trùng.');
    }
  }
}

export async function publicExercise(id: string) {
  const exercise = await repo.publicDetail(id);
  if (!exercise) throw AppError.notFound('Không tìm thấy bài luyện tập.');
  return exercise;
}

export async function managedExercise(id: string, access: ContentAccess) {
  const exercise = await repo.detail(id);
  if (!exercise) throw AppError.notFound('Không tìm thấy bài luyện tập.');
  requireContentAccess(access, exercise);
  return exercise.data;
}

export async function save(id: string | undefined, input: Exercise, write: ContentAccess, publish: ContentAccess, db: DbClient = pool) {
  if (input.id) checkBodyId(id ?? '', input.id);
  return inTransaction(async tx => {
    const old = id ? await repo.lockExercise(id, tx) : undefined;
    if (id && !old) throw AppError.notFound('Không tìm thấy bài luyện tập.');
    if (old) requireContentAccess(write, old);
    const topic = await exerciseTopic(input.topicId, write, tx);
    if (input.status === 'published' || input.status !== (old?.status.toLowerCase() ?? 'draft')) {
      if (old) requireContentAccess(publish, old);
      requireContentAccess(publish, topic);
    }
    if (input.category !== topic.data.category) throw AppError.badRequest('Chủ đề đã chọn không thuộc danh mục của bài.');
    validateQuestions(input);
    try {
      const savedId = await repo.save(id, input, tx);
      await repo.syncQuestions(savedId, input, tx);
      return (await repo.detail(savedId, tx))!.data;
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === '23505') {
        throw AppError.conflict('Mã bài hoặc đường dẫn đã được sử dụng.');
      }
      throw err;
    }
  }, db);
}

function grade(exercise: Exercise, answers: Submission['answers']) {
  const totalQuestions = exercise.questions.length;
  const questions = new Map(exercise.questions.map(question => [question.id, question]));
  for (const [id, selected] of Object.entries(answers)) {
    if (!questions.get(id)?.options.some(option => option.id === selected)) {
      throw AppError.badRequest('Câu trả lời không thuộc các phương án của câu hỏi trong bài.');
    }
  }
  if (!totalQuestions) throw AppError.conflict('Bài chưa có câu hỏi để chấm.');
  let correctCount = 0;
  const reviews: Record<string, Review> = Object.create(null);
  for (const question of exercise.questions) {
    const key = exercise.answerKeys[question.id];
    if (!key || !question.options.some(option => option.id === key.correctOptionId)) {
      throw AppError.conflict('Bài luyện đang được cập nhật đáp án.');
    }
    const selectedOptionId = Object.hasOwn(answers, question.id) ? answers[question.id]! : null;
    const isCorrect = selectedOptionId === key.correctOptionId;
    if (isCorrect) correctCount++;
    reviews[question.id] = { ...key, selectedOptionId, isCorrect };
  }
  const answeredCount = Object.keys(answers).length;
  const accuracyPercent = Math.round(correctCount / totalQuestions * 100);
  return {
    totalQuestions, answeredCount, correctCount, unansweredCount: totalQuestions - answeredCount,
    incorrectCount: answeredCount - correctCount, accuracyPercent, scoreTen: accuracyPercent / 10, reviews,
  };
}

export async function submit(id: string, input: Submission, userId?: string, db: DbClient = pool) {
  checkBodyId(id, input.exerciseId);
  return inTransaction(async tx => {
    if (!await repo.lockVisible(id, tx)) throw AppError.notFound('Không tìm thấy bài luyện tập.');
    const exercise = (await repo.detail(id, tx))!.data;
    if (input.revision && input.revision !== exercise.updatedAt) {
      throw AppError.conflict('Bài đã thay đổi. Hãy tải lại đề để bắt đầu lượt mới.');
    }
    const result = grade(exercise, input.answers);
    const attempt = await repo.recordAttempt(input, userId, result, tx);
    return { ...attempt, exerciseId: id, durationSeconds: input.durationSeconds, ...result };
  }, db);
}

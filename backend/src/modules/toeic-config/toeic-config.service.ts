import { isDeepStrictEqual } from 'node:util';
import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import * as config from './toeic-config.repository.ts';
import type { ConversionInput, MilestoneInput, ScaleInput } from './toeic-config.schema.ts';

export const { listVersions, listMilestones, lookup, getActiveConversion, getAuthoringScale } = config;

function handleDuplicateCode(error: unknown): never {
  if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
    throw AppError.conflict('Mã cấu hình TOEIC đã tồn tại.');
  }
  throw error;
}

export async function createScale(input: ScaleInput, actorId: string, db: DbClient = pool) {
  return config.insertScale(input, actorId, db).catch(handleDuplicateCode);
}

export async function registerConversion(input: ConversionInput, actorId: string, canActivate: boolean, db: DbClient = pool) {
  if (input.status === 'active' && !canActivate) throw AppError.forbidden('Cần quyền kích hoạt bảng quy đổi.');
  return inTransaction(async client => {
    if (!await config.hasVersion('scales', input.scaleVersionId, client)) {
      throw AppError.notFound('Không tìm thấy thang điểm tham chiếu.');
    }
    if (input.status === 'active') {
      await config.lockVersions('conversions', client);
      await config.archiveOthers('conversions', null, client);
    }
    return config.insertConversion(input, actorId, client);
  }, db).catch(handleDuplicateCode);
}

export async function activateVersion(kind: config.VersionKind, id: string, db: DbClient = pool) {
  return inTransaction(async client => {
    await config.lockVersions(kind, client);
    if (!await config.hasVersion(kind, id, client)) throw AppError.notFound('Không tìm thấy phiên bản TOEIC.');
    await config.archiveOthers(kind, id, client);
    await config.activate(kind, id, client);
    return config.listVersions(kind, client);
  }, db);
}

// Sales, Teacher and TestOnline can reuse a pinned table after a newer table goes live.
type SectionAnswers = { correct: number; total: number };

export async function convertScores(conversionVersionId: string, listening: SectionAnswers, reading: SectionAnswers, db: DbClient = pool) {
  for (const { correct, total } of [listening, reading]) {
    if (!Number.isSafeInteger(total) || total < 1 || !Number.isSafeInteger(correct) || correct < 0 || correct > total) {
      throw AppError.badRequest('Mỗi kỹ năng phải có câu hỏi và số câu đúng hợp lệ.');
    }
  }
  const table = await config.getScoringTable(conversionVersionId, db);
  if (!table) throw AppError.notFound('Không tìm thấy phiên bản quy đổi dùng để tính điểm.');
  const thresholds = table.rows.map((row, index) => ({ ...row, minRatio: (row.rawCorrectCount ?? index) / 100 }))
    .sort((a, b) => a.minRatio - b.minRatio);
  // Same lower-bound lookup as TestOnline, including its first-row fallback.
  const scoreRow = ({ correct, total }: SectionAnswers) =>
    thresholds.findLast(row => row.minRatio <= correct / total) ?? thresholds[0]!;
  const listeningScore = scoreRow(listening).listeningScaledScore;
  const readingScore = scoreRow(reading).readingScaledScore;
  return { conversionVersionId: table.id, scaleVersionId: table.scaleVersionId,
    listeningScore, readingScore, totalScore: listeningScore + readingScore };
}

export async function saveMilestone(id: string | undefined, input: MilestoneInput, db: DbClient = pool) {
  if (id && input.id && id !== input.id) throw AppError.badRequest('ID mốc điểm trên URL và trong nội dung phải trùng nhau.');
  return inTransaction(async client => {
    await config.lockCourseCatalog(client);
    if (id) {
      const [current] = await config.listMilestones(id, client);
      if (!current) throw AppError.notFound('Không tìm thấy mốc TOEIC.');
      const proposed = { ...input, id, updatedAt: current.updatedAt, linkedCourseIds: [...input.linkedCourseIds].sort() };
      if (isDeepStrictEqual(current, proposed)) return current;
      await config.archiveMilestone(id, client);
    }
    const courses = await config.findRequestedCourses(input.linkedCourseIds, client);
    if (courses.length !== input.linkedCourseIds.length) throw AppError.notFound('Không tìm thấy khóa học liên kết.');
    const milestoneId = await config.saveMilestone(id, input, client);
    await config.replaceLinks(milestoneId, input.linkedCourseIds, client);
    const [saved] = await config.listMilestones(milestoneId, client);
    return saved;
  }, db).catch(handleDuplicateCode);
}

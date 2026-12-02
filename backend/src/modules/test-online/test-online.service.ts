import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { generateOpaqueToken, hashToken } from '../../shared/utils/crypto.ts';
import type { ExamOwner, ExamProgress } from '../../shared/types/exam-session.ts';
import * as catalog from '../test-catalog/test-catalog.service.ts';
import { gradeLocked } from '../test-grading/test-grading.service.ts';
import { advance, initialAudio } from '../test-progress/test-progress.service.ts';
import * as repo from './test-online.repository.ts';
import type { HistoryQuery, Start } from './test-online.schema.ts';

export { list, bySlug, byVersion } from '../test-catalog/test-catalog.service.ts';
async function read(id: string, owner: ExamOwner, db: DbClient) {
  const data = await repo.record(id, owner, db);
  if (!data) throw AppError.notFound('Không tìm thấy lượt thi.');
  return data;
}
async function lockCurrent(id: string, owner: ExamOwner, db: DbClient, includeParts = false) {
  const locked = await repo.lockAttempt(id, owner, includeParts, db);
  if (!locked) throw AppError.notFound('Không tìm thấy lượt thi.');
  // Đọc đáp án sau khi đã lấy khóa để thấy cả thao tác vừa commit từ tab khác.
  const row = await read(id, owner, db);
  const { attempt } = row;
  const parts = includeParts && row.status === 'IN_PROGRESS' ? catalog.parseTestParts(locked.parts) : null;
  if (row.status === 'IN_PROGRESS' && !attempt.timerPausedAt && Date.parse(attempt.deadlineAt) <= row.checkedAt.getTime()) {
    const examParts = parts ?? (await catalog.byVersion(attempt.testId, owner, db)).parts;
    await gradeLocked(attempt, examParts, 'EXPIRED', new Date(attempt.deadlineAt), db);
    return { ...await read(id, owner, db), parts: null };
  }
  return { ...row, parts };
}
export async function start(input: Start, requestedOwner: ExamOwner, db: DbClient = pool) {
  return inTransaction(async client => {
    const { definitionId, test } = await catalog.forStart(input.testId, input.testSlug, client);
    const parts = test.parts.filter(p => input.selectedParts.includes(p.partNumber));
    const custom = input.practiceMode === 'custom_parts';
    const validParts = parts.length === input.selectedParts.length && test.parts.every(p =>
      input.selectedParts.includes(p.partNumber) || (custom && p.allowStandaloneSelection));
    if (!validParts || (custom && !test.allowPartSelection)) throw AppError.badRequest('Các Part đã chọn không hợp lệ.');
    if (input.selectedDuration !== test.duration && !(custom && test.availableDurationOptions.includes(input.selectedDuration))) {
      throw AppError.badRequest('Thời lượng không áp dụng cho lượt thi này.');
    }
    let owner = requestedOwner, guestToken: string | undefined;
    if (!owner.userId && (!owner.guestHash || !await repo.knownGuest(owner.guestHash, client))) {
      guestToken = generateOpaqueToken();
      owner = { guestHash: hashToken(guestToken) };
    }
    await repo.lockStarts(owner, definitionId, client);
    const numbers = parts.map(p => p.partNumber);
    for (const id of await repo.activeIds(owner, { definition: definitionId }, client)) {
      const { attempt } = await lockCurrent(id, owner, client);
      if (attempt.status !== 'in_progress') continue;
      if (attempt.testId === test.id && attempt.practiceMode === input.practiceMode && attempt.selectedDuration === input.selectedDuration &&
        numbers.join(',') === attempt.selectedParts.join(',')) return { attempt, guestToken };
      throw AppError.conflict('Bạn có một lượt thi đang làm cho đề này.');
    }
    const id = await repo.create(owner, definitionId, input, numbers, parts[0]!.questionGroups[0]!.questions[0]!.id, initialAudio(parts), client);
    return { attempt: (await read(id, owner, client)).attempt, guestToken };
  }, db);
}
export async function resume(slug: string, owner: ExamOwner, db: DbClient = pool) {
  if (!owner.userId && !owner.guestHash) return null;
  return inTransaction(async client => {
    for (const id of await repo.activeIds(owner, { slug }, client)) {
      const { attempt } = await lockCurrent(id, owner, client);
      if (attempt.status === 'in_progress') return attempt;
    }
    return null;
  }, db);
}
export function current(id: string, owner: ExamOwner, db: DbClient = pool) {
  return inTransaction(client => lockCurrent(id, owner, client), db);
}
export async function progress(id: string, owner: ExamOwner, input: ExamProgress, db: DbClient = pool) {
  return inTransaction(async client => {
    const { attempt, checkedAt, parts } = await lockCurrent(id, owner, client, true);
    if (attempt.status !== 'in_progress') return attempt;
    const next = advance(attempt, parts!, input, checkedAt);
    await repo.save(attempt, next, client);
    return next;
  }, db);
}
export async function submit(id: string, owner: ExamOwner, reason: 'submitted' | 'expired', db: DbClient = pool) {
  return inTransaction(async client => {
    const { attempt, result, checkedAt, parts } = await lockCurrent(id, owner, client, true);
    if (result) return result;
    if (attempt.status !== 'in_progress') throw AppError.conflict('Lượt thi đã bị hủy.');
    if (reason === 'expired') throw AppError.conflict('Lượt thi vẫn còn thời gian.');
    await gradeLocked(attempt, parts!, 'SUBMITTED', checkedAt, client);
    return (await read(id, owner, client)).result!;
  }, db);
}
export async function discard(id: string, owner: ExamOwner, db: DbClient = pool) {
  const status = await inTransaction(async client => {
    const row = await lockCurrent(id, owner, client);
    if (row.status === 'IN_PROGRESS') await repo.discard(id, client);
    return row.status;
  }, db);
  if (status !== 'IN_PROGRESS' && status !== 'DISCARDED') throw AppError.conflict('Lượt thi đã có kết quả.');
}
export async function result(id: string, owner: ExamOwner, db: DbClient = pool) {
  const { result } = await current(id, owner, db);
  if (!result) throw AppError.notFound('Lượt thi chưa có kết quả.');
  return result;
}
export async function detail(id: string, owner: ExamOwner, db: DbClient = pool) {
  const { attempt, result } = await current(id, owner, db);
  return { attempt, result, test: await catalog.byVersion(attempt.testId, owner, db) };
}
const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd');
export async function history(owner: ExamOwner, filters: HistoryQuery, db: DbClient = pool) {
  if (!owner.userId && !owner.guestHash) return [];
  return inTransaction(async client => {
    for (const id of await repo.activeIds(owner, { elapsedOnly: true }, client)) await lockCurrent(id, owner, client);
    const list = await repo.history(owner, filters, client);
    const keyword = fold(filters.keyword ?? '');
    return keyword ? list.filter(({ attempt }) => fold([attempt.id, attempt.testTitle, attempt.testCode, attempt.testSlug].join(' ')).includes(keyword)) : list;
  }, db);
}

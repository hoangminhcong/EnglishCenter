import { pool, inTransaction, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { checkBodyId, type SalesAccess } from '../../shared/types/sales-access.ts';
import * as teaching from '../teaching-classes/teaching-classes.service.ts';
import type { GradeInput } from './teaching-grades.schema.ts';
import * as repo from './teaching-grades.repository.ts';

export { gradeBody, category } from './teaching-grades.schema.ts';
export type { Grade } from './teaching-grades.repository.ts';
export const { list, studentGrades, audits } = repo;
export async function save(id: string | undefined, input: GradeInput, access: SalesAccess, db: DbClient = pool) {
  if (input.id) checkBodyId(id ?? '', input.id);
  if (id && !input.changeReason) throw AppError.badRequest('Cần lý do sửa điểm.');
  if (input.partBreakdown && (!['mid', 'final'].includes(input.category) || input.listeningScore === null))
    throw AppError.badRequest('Chỉ ghi điểm từng phần cho bài giữa hoặc cuối khóa đã chấm.');
  return inTransaction(async tx => {
    await teaching.requireClass(input.classId, access, tx);
    const enrollment = await repo.lockStudentGrades(input.classId, input.studentId, tx);
    if (!enrollment) throw AppError.badRequest('Học viên không đang theo học lớp này.');
    const prev = id ? await repo.record(id, tx) : undefined;
    if (id && !prev) throw AppError.notFound('Không tìm thấy bản ghi điểm.');
    if (prev && (prev.classId !== input.classId || prev.studentId !== input.studentId))
      throw AppError.badRequest('Không được đổi lớp hoặc học viên của bản ghi điểm.');
    if (['mid', 'final'].includes(input.category) && await repo.duplicateMajor(input, id, tx))
      throw AppError.conflict('Học viên đã có đầu điểm này trong lớp.');
    const next = await repo.save(id, input, enrollment, await teaching.actor(access, tx), tx);
    if (prev) {
      const skills = (prev.listeningScore !== next.listeningScore || prev.readingScore !== next.readingScore)
        ? ` (LC ${prev.listeningScore ?? '—'} → ${next.listeningScore ?? '—'}, RC ${prev.readingScore ?? '—'} → ${next.readingScore ?? '—'})` : '';
      await repo.audit(prev, next, access.userId, input.changeReason! + skills, tx);
    }
    return next;
  }, db);
}

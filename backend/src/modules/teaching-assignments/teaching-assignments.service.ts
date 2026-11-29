import { pool, inTransaction, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { checkBodyId, type SalesAccess } from '../../shared/types/sales-access.ts';
import * as teaching from '../teaching-classes/teaching-classes.service.ts';
import type { Assignment, Create, Grading, Submission, Update } from './teaching-assignments.schema.ts';
import * as repo from './teaching-assignments.repository.ts';

export { createBody, updateBody, closeBody, gradingBody, submissionBody } from './teaching-assignments.schema.ts';
export const { assignments, submissions } = repo;
async function locked(id: string, db: DbClient) {
  const item = await repo.assignment(id, true, db);
  if (!item) throw AppError.notFound('Không tìm thấy bài tập.');
  return item;
}
export async function list(access: SalesAccess, classId?: string, db: DbClient = pool) {
  const ids = (await teaching.offerings(access, classId, db)).map(c => c.id);
  const [items, subs] = await Promise.all([repo.assignments(ids, db), repo.submissions(ids, db)]);
  return items.map(assignment => {
    const submissions = subs.filter(s => s.assignmentId === assignment.id);
    return { assignment, submissions, submittedCount: submissions.filter(s => s.status !== 'NotSubmitted').length,
      gradedCount: submissions.filter(s => s.status === 'Graded').length };
  });
}
async function recipients(classId: string, input: Assignment, db: DbClient) {
  const active = new Set((await teaching.members([classId], db)).map(r => r.student.id));
  if (input.targetScope === 'whole_class') return [...active];
  if (input.targetScope === 'group' && !input.targetGroupLabel) throw AppError.badRequest('Nhập tên nhóm học tập.');
  const ids = [...new Set(input.targetStudentIds)];
  if (!ids.length || ids.some(id => !active.has(id))) throw AppError.badRequest('Chọn học viên đang học trong lớp.');
  return ids;
}
export async function save(id: string | undefined, input: Create | Update, access: SalesAccess, db: DbClient = pool) {
  if ('assignmentId' in input) checkBodyId(id ?? '', input.assignmentId);
  try {
    return await inTransaction(async tx => {
      const old = id ? await locked(id, tx) : undefined;
      const classId = 'classId' in input ? input.classId : old!.classId;
      await teaching.requireClass(classId, access, tx);
      const session = await teaching.session(input.sessionId, access, tx);
      if (session.classId !== classId) throw AppError.badRequest('Buổi học phải thuộc lớp giao bài.');
      if (old?.status === 'closed') throw AppError.conflict('Bài tập đã đóng.');
      if (input.dueDate < (old?.assignedDate ?? teaching.vietnamDay())) throw AppError.badRequest('Hạn nộp sớm hơn ngày giao bài.');
      if (id && await repo.maxScore(id, tx) > input.maxScore) throw AppError.badRequest('Thang điểm thấp hơn điểm đã chấm.');
      const targets = await recipients(classId, input, tx);
      return repo.save(id, classId, input, await teaching.actor(access, tx), targets, tx);
    }, db);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') throw AppError.conflict('Mã bài tập đã tồn tại.');
    throw error;
  }
}
export async function close(id: string, reason: string | undefined, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const item = await locked(id, tx);
    await teaching.requireClass(item.classId, access, tx);
    if (item.status === 'closed') throw AppError.conflict('Bài tập đã đóng.');
    return repo.close(id, reason, tx);
  }, db);
}
export async function submit(id: string, userId: string, input: Submission, db: DbClient = pool) {
  return inTransaction(async tx => {
    const item = await locked(id, tx);
    const student = await teaching.studentAccount(userId, tx);
    if (!student || !await teaching.enrolled(item.classId, student, true, tx)
      || (item.targetScope !== 'whole_class' && !item.targetStudentIds.includes(student)))
      throw AppError.forbidden('Bài tập không thuộc danh sách được giao.');
    if (item.status !== 'open') throw AppError.conflict('Bài tập đã đóng nhận bài.');
    const previous = await repo.learnerSubmission(id, student, tx);
    if (previous?.status === 'Grading' || (previous?.status === 'Graded' && previous.evaluationOutcome !== 'failed'))
      throw AppError.conflict('Bài đang chấm hoặc đã được xác nhận.');
    if (item.isDemoTest !== (input.submissionType === 'demo')) throw AppError.badRequest('Loại bài nộp không khớp với bài được giao.');
    if (input.submissionType === 'homework') {
      if (item.submissionFormat === 'drive_link') {
        const url = input.driveLink ? new URL(input.driveLink) : null;
        if (url?.protocol !== 'https:' || !['drive.google.com', 'docs.google.com'].includes(url.hostname))
          throw AppError.badRequest('Cần liên kết Google Drive hoặc Google Docs.');
      }
      if (item.submissionFormat === 'file_url' && !input.driveLink) throw AppError.badRequest('Thiếu liên kết tệp bài nộp.');
      if (item.partMaxQuestions && (input.partScores.lc > item.partMaxQuestions.lc || input.partScores.rc > item.partMaxQuestions.rc))
        throw AppError.badRequest('Số câu đúng vượt quá số câu được giao.');
    }
    if (previous?.score != null) await repo.audit(previous.id, previous.score, null, userId, 'Học viên nộp lại bài.', tx);
    return repo.submit(id, item.classId, student, input, tx);
  }, db);
}
export async function grade(id: string, input: Grading, access: SalesAccess, db: DbClient = pool) {
  checkBodyId(id, input.submissionId);
  return inTransaction(async tx => {
    const ref = await repo.submission(id, tx);
    if (!ref) throw AppError.notFound('Không tìm thấy bài nộp.');
    const item = await locked(ref.assignmentId, tx);
    await teaching.requireClass(item.classId, access, tx);
    const sub = await repo.submission(id, tx);
    if (!sub || sub.classId !== item.classId || sub.status === 'NotSubmitted') throw AppError.conflict('Chưa có bài nộp để chấm.');
    const revision = input.decision === 'ReturnedForRevision';
    if (!await teaching.enrolled(item.classId, sub.studentId, revision, tx)) throw AppError.conflict('Ghi danh của học viên không phù hợp để xử lý bài nộp.');
    if (revision && item.targetScope !== 'whole_class' && !item.targetStudentIds.includes(sub.studentId))
      throw AppError.conflict('Học viên không còn trong nhóm có thể nộp lại bài.');
    if (revision && (item.status === 'closed' || !input.teacherFeedback)) throw AppError.badRequest('Cần bài còn mở và nhận xét để yêu cầu sửa.');
    if (!revision && (input.score === null || input.score > item.maxScore)) throw AppError.badRequest('Điểm chấm vượt ngoài thang điểm.');
    if (input.demoScores && !item.isDemoTest) throw AppError.badRequest('Bài tập này không phải Demo Test.');
    let demo = sub.demoScores;
    if (!revision && input.demoScores) demo = { ...input.demoScores, totalScore: input.demoScores.lcScore + input.demoScores.rcScore };
    const next = revision ? null : input.score;
    if (sub.status === 'Graded' && sub.score !== next)
      await repo.audit(id, sub.score, next, access.userId, input.teacherFeedback || 'Chấm lại bài.', tx);
    return repo.grade(id, input, await teaching.actor(access, tx), demo, tx);
  }, db);
}

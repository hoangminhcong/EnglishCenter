import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { requireAcademicAccess } from '../../shared/types/academic-access.ts';
import { checkBodyId, type SalesAccess } from '../../shared/types/sales-access.ts';
import { lockTeacher, unassigned } from '../classes/classes.service.ts';
import { overlaps, schedules } from '../class-schedules/class-schedules.service.ts';
import type { Review, Submission } from './teaching-requests.schema.ts';
import * as repo from './teaching-requests.repository.ts';

export const { list, pendingCount } = repo;
async function available(id: string, teacherUser: string, access: SalesAccess, db: DbClient) {
  const cls = await repo.lockOffering(id, db);
  if (!cls) throw AppError.notFound('Không tìm thấy lớp học.');
  const teacher = await lockTeacher(teacherUser, db);
  if (!teacher) throw AppError.forbidden('Cần hồ sơ giảng viên đang hoạt động.');
  requireAcademicAccess(access, { branch_id: cls.branch_id, owner_id: teacher.user_id, department_id: teacher.department_id });
  if (cls.teacher_id || !['OPEN', 'UPCOMING'].includes(cls.status)) throw AppError.conflict('Lớp hiện không còn mở nhận giảng viên.');
  const conflict = (await scheduleConflicts([id], teacher.id, db)).get(id);
  if (conflict) throw AppError.conflict('Giảng viên trùng lịch với lớp ' + conflict + '.');
  return teacher;
}
async function scheduleConflicts(open: string[], teacher: string, db: DbClient) {
  const conflicts = new Map<string, string>();
  const otherIds = await repo.assignedClasses(null, teacher, db);
  if (open.length && otherIds.length) {
    const targets = new Set(open);
    const rows = await schedules([...new Set([...open, ...otherIds])], db);
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
    // An unassigned class may already contain a substitute lesson reserved by this teacher.
    // Keep cancelled placeholders so a concrete timetable never falls back to recurrence.
    const remaining = (row: typeof rows[number], candidate: boolean) => ({
      ...row, start: row.start < today ? today : row.start, sessions: row.sessions.map(s => {
        const reserved = s.teacher === teacher || (candidate && !s.teacher);
        return reserved && s.day >= today && s.status !== 'COMPLETED' ? s : { ...s, status: 'CANCELLED' };
      })
    });
    const assigned = new Set(otherIds);
    const reserved = rows.filter(row => assigned.has(row.id)).map(row => remaining(row, false));
    for (const row of rows.filter(row => targets.has(row.id))) {
      const target = remaining(row, true);
      const conflict = reserved.find(other => other.id !== target.id && overlaps(target, other));
      if (conflict) conflicts.set(target.id, conflict.class_code);
    }
  }
  return conflicts;
}
export async function workspace(access: SalesAccess, db: DbClient = pool) {
  const open = await unassigned({ ...access, permissions: access.scopes }, db);
  const teacher = await lockTeacher(access.userId, db);
  const conflicts = teacher ? await scheduleConflicts(open.map(c => c.id), teacher.id, db) : new Map<string, string>();
  const myRequests = (await repo.list(access, undefined, db)).filter(r => r.teacherId === access.userId);
  return { myRequests, openClassesNeedingTeacher: open.map(c => ({ ...c, conflictClassCode: conflicts.get(c.id) ?? null,
    existingRequest: myRequests.find(r => r.classId === c.id && r.status !== 'Rejected' && r.status !== 'Cancelled') ?? null })) };
}
export async function submit(input: Submission, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const teacher = await available(input.classId, access.userId, access, tx);
    if (await repo.alreadyRequested(input.classId, teacher.id, tx)) throw AppError.conflict('Giảng viên đã đăng ký lớp này.');
    const id = await repo.submit(input.classId, teacher.id, input.note, tx);
    return (await repo.record(id, false, tx))!.data;
  }, db);
}
export async function cancel(id: string, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const row = await repo.record(id, true, tx);
    if (!row) throw AppError.notFound('Không tìm thấy nguyện vọng.');
    requireAcademicAccess(access, row);
    if (row.data.teacherId !== access.userId) throw AppError.forbidden('Chỉ giảng viên gửi đơn được rút nguyện vọng.');
    if (row.data.status !== 'Requested') throw AppError.conflict('Nguyện vọng đã được xử lý.');
    await repo.cancel(id, tx);
    return (await repo.record(id, false, tx))!.data;
  }, db);
}
export async function review(id: string, input: Review, access: SalesAccess, db: DbClient = pool) {
  checkBodyId(id, input.requestId);
  if (input.decision === 'Rejected' && !input.reviewNote) throw AppError.badRequest('Nhập lý do từ chối.');
  return inTransaction(async tx => {
    const row = await repo.record(id, true, tx);
    if (!row) throw AppError.notFound('Không tìm thấy nguyện vọng.');
    requireAcademicAccess(access, row);
    if (row.data.teacherId === access.userId) throw AppError.forbidden('Giảng viên không thể tự duyệt nguyện vọng.');
    if (!['Requested', 'UnderReview'].includes(row.data.status)) throw AppError.conflict('Nguyện vọng đã được xử lý.');
    if (input.decision === 'Approved') {
      const teacher = await available(row.data.classId, row.data.teacherId, access, tx);
      requireAcademicAccess(access, { branch_id: teacher.branch_id, department_id: teacher.department_id, owner_id: teacher.user_id });
      await repo.assign(row.data.classId, teacher.id, tx);
    }
    await repo.review(id, input.decision, access.userId, input.reviewNote, tx);
    return (await repo.record(id, false, tx))!.data;
  }, db);
}

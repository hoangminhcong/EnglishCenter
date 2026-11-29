import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { requireAcademicAccess } from '../../shared/types/academic-access.ts';
import { checkBodyId, type SalesAccess } from '../../shared/types/sales-access.ts';
import { lockTeacher } from '../classes/classes.service.ts';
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
  const otherIds = await repo.assignedClasses(id, teacher.id, db);
  if (otherIds.length) {
    const rows = await schedules([id, ...otherIds], db);
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
    // Keep non-reserved sessions in the array as cancelled so a concrete timetable never falls back to recurrence.
    for (const row of rows) {
      if (row.start < today) row.start = today;
      for (const s of row.sessions) {
        const reserved = row.id === id ? (!s.teacher || s.teacher === teacher.id) : s.teacher === teacher.id;
        if (!reserved || s.day < today || s.status === 'COMPLETED') s.status = 'CANCELLED';
      }
    }
    const target = rows.find(row => row.id === id)!;
    const conflict = rows.find(row => row.id !== id && overlaps(target, row));
    if (conflict) throw AppError.conflict('Giảng viên trùng lịch với lớp ' + conflict.class_code + '.');
  }
  return teacher;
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

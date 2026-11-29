import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { requireAcademicAccess } from '../../shared/types/academic-access.ts';
import { checkBodyId, type SalesAccess } from '../../shared/types/sales-access.ts';
import * as students from '../academic-students/academic-students.service.ts';
import * as enrollments from '../enrollments/enrollments.service.ts';
import type { CreateRequest, Support, Transition } from './academic-requests.schema.ts';
import * as repo from './academic-requests.repository.ts';

export const { list, forStudent } = repo;
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
const transitions: Record<Transition['toStatus'], Transition['toStatus'][]> = {
  Pending: ['Reviewing', 'Approved', 'Rejected', 'Cancelled'], Reviewing: ['Approved', 'Rejected', 'Cancelled'],
  Approved: ['Completed', 'Cancelled'], Rejected: [], Completed: [], Cancelled: []
};

async function targetClass(id: string, access: SalesAccess, db: DbClient) {
  const target = await repo.target(id, db);
  if (!target) throw AppError.notFound('Không tìm thấy lớp đích.');
  requireAcademicAccess(access, target);
  return target;
}
function validateTarget(type: CreateRequest['requestType'], id: string, target: Awaited<ReturnType<typeof targetClass>>,
  course: string, from?: string) {
  if (type === 'hold') throw AppError.badRequest('Đơn bảo lưu không có lớp đích.');
  if (target.course_id !== course) throw AppError.badRequest('Lớp đích phải thuộc khóa học của đơn.');
  if (type === 'transfer' && id === from) throw AppError.badRequest('Chọn lớp đích khác lớp đang học.');
  const sameSeat = type === 'resume' && id === from;
  if ((!['OPEN', 'ONGOING', 'UPCOMING'].includes(target.status) && !(sameSeat && target.status === 'FULL'))
    || target.seats - Number(sameSeat) >= target.max_students) throw AppError.conflict('Lớp đích đã đóng hoặc hết chỗ.');
}
type Profile = NonNullable<Awaited<ReturnType<typeof repo.profile>>>;
async function eligible(profile: Profile, type: CreateRequest['requestType'], course: string | null, db: DbClient) {
  if ((type === 'hold' || type === 'transfer') && profile.status !== 'STUDYING')
    throw AppError.conflict('Học viên chưa ở trạng thái đang học.');
  if (type === 'resume' && profile.status !== 'HOLD') throw AppError.conflict('Học viên chưa ở trạng thái bảo lưu.');
  const source = await repo.source(profile.id, type, course, profile.current_class_id, db);
  if (!source) throw AppError.conflict(type === 'retake' ? 'Học viên chưa hoàn tất khóa học này.' : 'Không còn ghi danh phù hợp với đơn.');
  return source;
}
async function submit(profile: Profile, input: CreateRequest, access: SalesAccess | undefined, contact: string | undefined, db: DbClient) {
  if (input.holdUntilDate && (input.requestType !== 'hold' || input.holdUntilDate < input.effectiveDate))
    throw AppError.badRequest('Thời hạn bảo lưu không hợp lệ.');
  const target = input.targetClassId && access ? await targetClass(input.targetClassId, access, db) : undefined;
  const course = input.requestType === 'retake' ? target?.course_id ?? profile.course : profile.course;
  const source = await eligible(profile, input.requestType, course, db);
  if (target && input.targetClassId) validateTarget(input.requestType, input.targetClassId, target, source.course_id, source.class_id);
  const id = await repo.insert(input, source, contact, db);
  return (await repo.record(id, false, db))!;
}
export async function create(input: CreateRequest, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    await students.student(input.studentId, access, true, tx);
    return submit((await repo.profile(input.studentId, undefined, tx))!, input, access, undefined, tx);
  }, db);
}
export async function support(userId: string, input: Support, db: DbClient = pool) {
  return inTransaction(async tx => {
    const profile = await repo.profile(undefined, userId, tx);
    if (!profile) throw AppError.notFound('Không tìm thấy hồ sơ học viên của tài khoản.');
    const request = await submit(profile, { studentId: profile.id, requestType: input.type, reason: input.reason,
      detailNote: input.content, effectiveDate: input.effectiveDate ?? calendar.format(new Date()),
      holdUntilDate: input.holdUntilDate }, undefined, input.contact, tx);
    return { id: request.id, requestCode: request.requestCode, studentId: profile.id, type: input.type, requestType: input.type,
      reason: request.reason, content: request.detailNote, detailNote: request.detailNote, effectiveDate: request.effectiveDate,
      holdUntilDate: request.holdUntilDate, createdAt: request.submittedAt, submittedAt: request.submittedAt,
      contact: input.contact, status: request.status };
  }, db);
}
export async function transition(id: string, input: Transition, access: SalesAccess, db: DbClient = pool) {
  checkBodyId(id, input.requestId);
  if (input.toStatus === 'Rejected' && !input.resolutionNote) throw AppError.badRequest('Nhập lý do từ chối.');
  return inTransaction(async tx => {
    const req = await repo.record(id, true, tx);
    if (!req) throw AppError.notFound('Không tìm thấy đơn học vụ.');
    await students.student(req.studentId, access, true, tx);
    if (!transitions[req.status].includes(input.toStatus)) throw AppError.conflict('Trạng thái đơn đã thay đổi hoặc không cho phép thao tác.');
    const type = req.requestType;
    const targetId = input.targetClassId ?? req.targetClassId;
    const deciding = input.toStatus === 'Approved' || input.toStatus === 'Completed';
    if (targetId && (input.targetClassId || deciding)) validateTarget(type, targetId,
      await targetClass(targetId, access, tx), req.currentCourseId, req.currentClassId);
    if (deciding) {
      if (!targetId && (type === 'transfer' || type === 'retake')) throw AppError.badRequest('Chọn lớp đích trước khi duyệt đơn.');
      const profile = (await repo.profile(req.studentId, undefined, tx))!;
      const source = await eligible(profile, type, req.currentCourseId, tx);
      if ((req.enrollmentId && source.id !== req.enrollmentId) || (req.currentClassId && source.class_id !== req.currentClassId))
        throw AppError.conflict('Ghi danh gốc đã thay đổi kể từ khi lập đơn.');
      if (type !== 'retake') await targetClass(source.class_id, access, tx);
      if (input.toStatus === 'Completed') {
        const note = req.requestCode + ' – ' + req.reason;
        if (type === 'hold') await repo.hold(source.id, profile.id, access.userId, tx);
        else if (type === 'resume' && !targetId) await repo.waitForPlacement(profile.id, req.effectiveDate, access.userId, tx);
        else if (type === 'transfer') await enrollments.transfer({ studentId: profile.id,
          fromClassId: source.class_id, toClassId: targetId!, reason: note }, access, tx);
        else if (type === 'resume') await enrollments.enroll({ studentId: profile.id, classId: targetId!, note },
          access, { kind: 'resume', enrollmentId: source.id }, tx);
        else await enrollments.enroll({ studentId: profile.id, classId: targetId!, billingExemptionReason: 'retake',
          agreedTuitionVnd: 0, note }, access, { kind: 'direct' }, tx);
      }
    }
    await repo.update(id, input, access.userId, tx);
    return repo.record(id, false, tx);
  }, db);
}

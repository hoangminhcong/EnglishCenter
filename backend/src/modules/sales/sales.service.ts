import { pool, inTransaction, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { canAccess, requireAccess, checkBodyId, dbStatus, type SalesAccess } from '../../shared/types/sales-access.ts';
import type { Intake, LeadInput, Duplicates, LeadStatus, Consultation, Interest, FollowUp, FollowStatus } from './sales.schema.ts';
import * as repo from './sales.repository.ts';

export const { listLeads, consultations, dashboard } = repo;

export async function receiveInquiry(input: Intake, db: DbClient = pool) {
  return inTransaction(async tx => {
    const refs = await repo.publicRefs(input, tx);
    if (!refs) throw AppError.notFound('Lịch khai giảng hiện không hiển thị trên website.');
    await repo.lockContacts(input.phone, input.email, tx);
    await repo.saveIntake(input, refs, tx);
    return { message: 'Đã tiếp nhận đăng ký tư vấn.' };
  }, db);
}

export async function relatedLead(id: string, access: SalesAccess, db: DbClient = pool) {
  const row = await repo.lead(id, 'share', db);
  return row && canAccess(access, row) ? row.data : null;
}
export async function accessibleLead(id: string, access: SalesAccess, lock: boolean | 'share', db: DbClient = pool) {
  const row = await repo.lead(id, lock, db);
  if (!row) throw AppError.notFound('Không tìm thấy khách hàng.');
  requireAccess(access, row);
  return row;
}
export async function detail(id: string, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const row = await accessibleLead(id, access, 'share', tx);
    return { lead: row.data, ...await repo.detailLists(id, access, tx) };
  }, db);
}
export async function duplicateWarnings(input: Duplicates, access: SalesAccess, db: DbClient = pool) {
  return (await repo.duplicates(input, db)).map(row => {
    const visible = canAccess(access, row);
    return {
      leadId: row.id, matchedBy: row.matched_by, fullName: visible ? row.data.fullName : 'Khách hàng đã tồn tại trong CRM',
      status: row.data.status, assignedSaleId: visible ? row.owner_id ?? '' : '', isAccessibleByCurrentActor: visible
    };
  });
}
async function verifyRefs(courses: string[], classId: string | undefined, branch: string | undefined, db: DbClient) {
  const refs = await repo.catalogRefs(courses, classId, branch, db);
  if (refs.found !== courses.length || (classId && !refs.class_course) || (branch && !refs.branch))
    throw AppError.notFound('Không tìm thấy khóa học, lớp hoặc cơ sở đã chọn.');
  if (classId && courses.length && !courses.includes(refs.class_course)) throw AppError.badRequest('Lớp không thuộc khóa học quan tâm.');
  return refs;
}
export async function saveLead(id: string | undefined, input: LeadInput, access: SalesAccess, db: DbClient = pool) {
  if (id && 'leadId' in input) checkBodyId(id, input.leadId);
  return inTransaction(async tx => {
    const prev = id ? await accessibleLead(id, access, true, tx) : undefined;
    const owner = await repo.seller(input.assignedSaleId, tx);
    if (!owner) throw AppError.badRequest('Chọn nhân viên Sales đang hoạt động.');
    requireAccess(access, owner);
    const selectedClass = input.interestedClassId ?? prev?.data.interestedClassId;
    const refs = await verifyRefs(input.interestedCourseIds, selectedClass, input.preferredBranchId, tx);
    requireAccess(access, { ...owner, branch_id: refs.branch });
    await repo.lockContacts(input.phone, input.email, tx);
    if (!input.allowDuplicateOverride && (await repo.duplicates({ phone: input.phone, email: input.email, excludeLeadId: id }, tx)).length)
      throw AppError.conflict('Đã có khách hàng dùng điện thoại hoặc email này.');
    const saved = await repo.saveLead(id, input, refs.branch, selectedClass || null, tx);
    if (!prev) await repo.changeLeadState(saved, null, 'NEW', access.userId, undefined, tx);
    else if (prev.owner_id !== owner.owner_id) await repo.assignFollowUps(saved, input.assignedSaleId, tx);
    return (await repo.lead(saved, false, tx))!.data;
  }, db);
}

const manual: Record<string, readonly string[]> = {
  New: ['Contacting', 'NotInterested', 'Lost'], Contacting: ['Consulting', 'FollowUp', 'NotInterested', 'Lost'],
  Consulting: ['FollowUp', 'Interested', 'NotInterested', 'Lost'], FollowUp: ['Contacting', 'Consulting', 'Interested', 'NotInterested', 'Lost'],
  Interested: ['FollowUp', 'NotInterested', 'Lost'], NotInterested: ['Contacting'], Lost: ['Contacting'], Registered: ['Contacting']
};
export async function transition(id: string, input: LeadStatus, access: SalesAccess, reopen: SalesAccess, db: DbClient = pool) {
  checkBodyId(id, input.leadId);
  return inTransaction(async tx => {
    const row = await accessibleLead(id, access, true, tx);
    const prev = row.data.status;
    if (!manual[prev]?.includes(input.toStatus)) throw AppError.badRequest('Chuyển trạng thái khách hàng không hợp lệ.');
    if (prev === 'Registered') requireAccess(reopen, row);
    if (['Registered', 'Lost', 'NotInterested'].includes(prev) && !input.reason) throw AppError.badRequest('Nhập lý do mở lại khách hàng.');
    await repo.changeLeadState(id, dbStatus(prev), dbStatus(input.toStatus), access.userId, input.reason, tx);
    return (await repo.lead(id, false, tx))!.data;
  }, db);
}
// Called while submitting a registration, inside the same client transaction.
export async function markRegistered(id: string, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const row = await accessibleLead(id, access, true, tx);
    if (row.data.status !== 'Registered') await repo.changeLeadState(id, dbStatus(row.data.status), 'REGISTERED', access.userId, 'Đã nộp hồ sơ đăng ký.', tx);
  }, db);
}
export async function addConsultation(input: Consultation, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    await accessibleLead(input.leadId, access, true, tx);
    await verifyRefs(input.advisedCourseId ? [input.advisedCourseId] : [], input.advisedClassId, undefined, tx);
    return repo.addConsultation(input, access.userId, undefined, tx);
  }, db);
}
export async function attachInterest(id: string, input: Interest, access: SalesAccess, db: DbClient = pool) {
  checkBodyId(id, input.leadId);
  return inTransaction(async tx => {
    await accessibleLead(id, access, true, tx);
    await verifyRefs([input.courseId], input.classId, undefined, tx);
    await repo.addConsultation({
      leadId: id, channel: 'phone', summary: 'Đề xuất khóa học: ' + input.proposalReason, identifiedNeed: input.identifiedNeed,
      advisedCourseId: input.courseId, advisedClassId: input.classId, outcome: 'Mục tiêu tư vấn: ' + (input.targetGoalNote || 'Theo lộ trình khóa')
    },
      access.userId, input.targetGoalNote, tx);
    return (await repo.lead(id, false, tx))!.data;
  }, db);
}
export async function addFollowUp(input: FollowUp, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const row = await accessibleLead(input.leadId, access, true, tx);
    if (!row.owner_id) throw AppError.badRequest('Phân công nhân viên trước khi đặt lịch hẹn.');
    return repo.addFollowUp(input, row.owner_id, tx);
  }, db);
}
export async function finishFollow(id: string, status: FollowStatus, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const leadId = await repo.followLead(id, tx);
    if (!leadId) throw AppError.notFound('Không tìm thấy lịch hẹn.');
    await accessibleLead(leadId, access, true, tx);
    const result = await repo.finishFollow(id, status, tx);
    if (!result) throw AppError.conflict('Lịch hẹn đã kết thúc.');
    return result;
  }, db);
}

import { pool, inTransaction, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { canAccess, requireAccess, checkBodyId, dbStatus, type SalesAccess } from '../../shared/types/sales-access.ts';
import { weekdays } from '../../shared/utils/weekdays.ts';
import * as leads from '../sales/sales.service.ts';
import type { Registration, Transition } from './sales-registrations.schema.ts';
import * as repo from './sales-registrations.repository.ts';

export const { list } = repo;
type Catalog = NonNullable<Awaited<ReturnType<typeof repo.catalog>>>;
async function existing(id: string, lock: boolean | 'share', db: DbClient) {
  const row = await repo.record(id, lock, db);
  if (!row) throw AppError.notFound('Không tìm thấy hồ sơ đăng ký.');
  return row;
}
export async function detail(id: string, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const row = await existing(id, 'share', tx);
    requireAccess(access, row);
    const lead = await leads.relatedLead(row.data.leadId, access, tx);
    return {
      registration: row.data, lead, statusHistory: await repo.history(id, tx),
      relatedConsultations: lead ? await leads.consultations(lead.id, tx) : [],
    };
  }, db);
}
async function checkSubmit(input: Registration, c: Catalog, id: string | undefined, db: DbClient) {
  if (!['OPEN', 'UPCOMING'].includes(c.status) || c.expired || c.seats >= c.max_students)
    throw AppError.conflict('Lớp đã hết hạn, đủ sĩ số hoặc ngừng nhận đăng ký.');
  if (!input.commitment.customerConfirmedInfo) throw AppError.badRequest('Cần xác nhận nội dung tư vấn với khách hàng.');
  const days = weekdays(c.study_days);
  for (const other of await repo.activeClasses(input.leadId, id, input.classId, db)) {
    if (other.course_id === input.courseId) throw AppError.conflict('Khách hàng đã có hồ sơ cho khóa học này.');
    const commonDates = (!c.end_date || other.start_date <= c.end_date) && (!other.end_date || c.start_date <= other.end_date);
    const overlap = other.actual ? other.overlaps : commonDates && c.start_time < other.end_time && other.start_time < c.end_time &&
      weekdays(other.study_days).some(d => days.includes(d));
    if (overlap) throw AppError.conflict('Lịch của lớp trùng với lớp khách hàng đã đăng ký.');
  }
}
function capture(input: Registration, c: Catalog): Registration {
  if (input.scoreGoal.skillCategory !== c.skill_category.toLowerCase()) throw AppError.badRequest('Kỹ năng điểm mục tiêu không khớp khóa học.');
  const bounds: Record<Registration['scoreGoal']['skillCategory'], [number, number]> = {
    listening_reading: [c.total_min ?? 10, c.total_max ?? 990],
    speaking: [c.speaking_min ?? 0, c.speaking_max ?? 200], writing: [c.writing_min ?? 0, c.writing_max ?? 200],
    speaking_writing: [(c.speaking_min ?? 0) + (c.writing_min ?? 0), (c.speaking_max ?? 200) + (c.writing_max ?? 200)]
  };
  const [min, max] = bounds[input.scoreGoal.skillCategory];
  if (input.scoreGoal.targetScore < min || input.scoreGoal.targetScore > max || (input.scoreGoal.currentScore ?? 0) > max)
    throw AppError.badRequest('Điểm mục tiêu hoặc điểm đầu vào ngoài thang điểm của khóa.');
  if (input.scoreGoal.milestoneId && input.scoreGoal.milestoneId !== c.milestone_id) throw AppError.conflict('Mốc đầu ra đã thay đổi.');
  if (input.estimatedTuition.policyId && input.estimatedTuition.policyId !== c.policy_id) throw AppError.conflict('Chính sách học phí đã thay đổi.');
  const listed = Number(c.policy_price ?? c.course_price);
  const discount = !!c.policy_id && input.estimatedTuition.discountAmountVnd > 0;
  const net = discount ? Number(c.net_tuition_vnd) : listed;
  return {
    ...input, scoreGoal: { ...input.scoreGoal, milestoneId: c.milestone_id ?? undefined, scaleVersionCode: c.version_code ?? 'TEMP-UNCONFIGURED-SCALE' },
    commitment: { ...input.commitment, advisedOutcomeLabel: c.milestone_label ?? c.target_score_label },
    estimatedTuition: {
      policyId: c.policy_id ?? undefined, policyCode: c.policy_code ?? undefined, hasPricingData: !!c.policy_id || listed > 0, listedTuitionVnd: listed,
      discountProgramName: discount ? c.discount_program_name ?? undefined : undefined, discountAmountVnd: listed - net, netEstimatedTuitionVnd: net
    }
  };
}
export async function save(id: string | undefined, input: Registration, access: SalesAccess, db: DbClient = pool) {
  if (input.registrationId && input.registrationId !== id) throw AppError.badRequest('ID hồ sơ không khớp URL.');
  return inTransaction(async tx => {
    const prev = id ? await existing(id, true, tx) : undefined;
    if (prev) {
      requireAccess(access, prev);
      if (!['Draft', 'NeedAdditionalInfo'].includes(prev.data.status)) throw AppError.conflict('Hồ sơ đã chuyển sang xét duyệt.');
      if (prev.data.leadId !== input.leadId) throw AppError.badRequest('Khách hàng của hồ sơ phải giữ nguyên.');
    }
    const lead = await leads.accessibleLead(input.leadId, access, true, tx);
    const owner = prev?.data.saleId ?? lead.owner_id;
    if (!owner) throw AppError.badRequest('Phân công Sales cho khách hàng trước khi lập hồ sơ.');
    const catalog = await repo.catalog(input.classId, tx);
    if (!catalog || catalog.course_id !== input.courseId || catalog.branch_code !== input.branchId)
      throw AppError.badRequest('Chọn lớp thuộc đúng khóa học và cơ sở đang hoạt động.');
    requireAccess(access, { owner_id: owner, department_id: prev?.department_id ?? lead.department_id, branch_id: catalog.branch_id });
    if (input.mode === 'submit') await checkSubmit(input, catalog, id, tx);
    const captured = capture(input, catalog);
    const status = input.mode === 'submit' ? 'SUBMITTED' : 'DRAFT';
    const saved = await repo.save(id, captured, catalog.branch_id, owner, status, tx);
    await repo.snapshot(saved, catalog, captured, tx);
    const oldStatus = prev ? dbStatus(prev.data.status) : null;
    if (oldStatus !== status) await repo.appendHistory(saved, oldStatus, status, access.userId, input.submitNote, tx);
    if (input.mode === 'submit') await leads.markRegistered(input.leadId, access, tx);
    return (await existing(saved, false, tx)).data;
  }, db);
}
const salesMoves: Partial<Record<Transition['toStatus'], string[]>> = {
  Draft: ['Submitted', 'Cancelled'], Submitted: ['Cancelled'], NeedAdditionalInfo: ['Submitted', 'Cancelled']
};
export async function convertPlaced(id: string, student: string, classId: string, actor: string, note: string | undefined, db: DbClient = pool) {
  return inTransaction(async tx => {
    if (!await repo.convert(id,student,classId,tx)) throw AppError.conflict('Hồ sơ không còn chờ xếp lớp.');
    await repo.appendHistory(id,'APPROVED','CONVERTED',actor,note,tx);
  },db);
}
const reviewMoves: Partial<Record<Transition['toStatus'], string[]>> = {
  Submitted: ['Reviewing', 'Cancelled'], Reviewing: ['NeedAdditionalInfo', 'Approved', 'Rejected'], NeedAdditionalInfo: ['Cancelled'], Approved: ['Cancelled']
};

export async function transition(id: string, input: Transition, sales: SalesAccess, review: SalesAccess, db: DbClient = pool) {
  checkBodyId(id, input.registrationId);
  return inTransaction(async tx => {
    const row = await existing(id, true, tx);
    const previous = row.data.status;
    if (!canAccess(sales, row) && !canAccess(review, row)) throw AppError.forbidden();
    const sellerMove = salesMoves[previous]?.includes(input.toStatus);
    const reviewerMove = reviewMoves[previous]?.includes(input.toStatus);
    if (!sellerMove && !reviewerMove) throw AppError.conflict('Chuyển trạng thái hồ sơ không hợp lệ.');
    const byReviewer = !!reviewerMove && canAccess(review, row);
    if (!byReviewer && !(sellerMove && canAccess(sales, row))) throw AppError.forbidden();
    if (['NeedAdditionalInfo', 'Rejected', 'Cancelled'].includes(input.toStatus) && !input.note) throw AppError.badRequest('Nhập lý do chuyển trạng thái hồ sơ.');
    if (input.toStatus === 'Submitted') return save(id, { ...row.data, registrationId: id, mode: 'submit', submitNote: input.note }, sales, tx);
    const actor = byReviewer ? review.userId : sales.userId;
    await repo.setStatus(id, dbStatus(input.toStatus), byReviewer ? actor : undefined, input.note, tx);
    await repo.appendHistory(id, dbStatus(previous), dbStatus(input.toStatus), actor, input.note, tx);
    return (await existing(id, false, tx)).data;
  }, db);
}

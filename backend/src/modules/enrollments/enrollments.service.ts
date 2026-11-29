import { pool, inTransaction, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { requireAcademicAccess } from '../../shared/types/academic-access.ts';
import type { SalesAccess } from '../../shared/types/sales-access.ts';
import { weekdays } from '../../shared/utils/weekdays.ts';
import * as students from '../academic-students/academic-students.service.ts';
import type { Enroll, Transfer } from './enrollments.schema.ts';
import * as repo from './enrollments.repository.ts';

export { enrollBody, transferBody, type Enroll, type Transfer } from './enrollments.schema.ts';
type Schedule = repo.Schedule;
type Context = { kind: 'direct' } | { kind: 'waiting'; course: string } |
{ kind: 'registration'; course: string; price: repo.Snapshot } | { kind: 'transfer'; from: string; reason: string };

function occursOn(s: Schedule, day: string) {
  return day >= s.start && (!s.end || day <= s.end) && weekdays(s.days).includes(new Date(day + 'T00:00:00Z').getUTCDay());
}
function overlaps(a: Schedule, b: Schedule): boolean {
  const intersects = (as: string, ae: string, bs: string, be: string) => as < be && bs < ae;
  if (a.sessions.length) {
    return a.sessions.some(x => x.status !== 'CANCELLED' && (b.sessions.length
      ? b.sessions.some(y => y.status !== 'CANCELLED' && x.day === y.day && intersects(x.start, x.end, y.start, y.end))
      : occursOn(b, x.day) && intersects(x.start, x.end, b.start_time, b.end_time)));
  }
  if (b.sessions.length) return overlaps(b, a);
  if (!intersects(a.start_time, a.end_time, b.start_time, b.end_time)) return false;
  const start = a.start > b.start ? a.start : b.start;
  const end = [a.end, b.end].filter((d): d is string => !!d).sort()[0];
  const first = Date.parse(start + 'T00:00:00Z');
  const days = weekdays(b.days);
  const dow = new Date(first).getUTCDay();
  return weekdays(a.days).some(d => days.includes(d) && (!end || first + ((d - dow + 7) % 7) * 86400000 <= Date.parse(end + 'T00:00:00Z')));
}

async function directPrice(input: Enroll, course: string, coursePrice: number, db: DbClient): Promise<repo.Snapshot> {
  const discount = input.discountSnapshotVnd ?? 0;
  const listed = input.listedTuitionSnapshotVnd ?? (input.agreedTuitionVnd === undefined ? coursePrice : input.agreedTuitionVnd + discount);
  if (!Number.isSafeInteger(listed) || discount > listed) throw AppError.badRequest('Học phí hoặc số tiền giảm giá không hợp lệ.');
  const price: repo.Snapshot = { listed, discount, agreed: input.agreedTuitionVnd ?? listed - discount };
  if (input.tuitionPolicyIdSnapshot || input.tuitionPolicyCodeSnapshot) {
    const policy = await repo.policy(input.tuitionPolicyIdSnapshot, input.tuitionPolicyCodeSnapshot, course, db);
    if (!policy) throw AppError.badRequest('Chính sách học phí không thuộc khóa học.');
    price.policyId = policy.id;
    price.policyCode = policy.policy_code;
  }
  return price;
}

function requireSeat(target: { status: string; seats: number; max_students: number }, sameSeat: boolean) {
  const accepting = ['OPEN', 'ONGOING', 'UPCOMING'].includes(target.status) || (sameSeat && target.status === 'FULL');
  if (!accepting || target.seats - Number(sameSeat) >= target.max_students)
    throw AppError.conflict('Lớp không nhận học viên hoặc đã đủ sĩ số.');
}

export async function checkPreferredClass(classId: string, db: DbClient = pool) {
  const [target] = await repo.lockClasses([classId], db);
  if (!target) throw AppError.notFound('Không tìm thấy lớp nguyện vọng.');
  requireSeat(target, false);
}

export async function enroll(input: Enroll, access: SalesAccess, context: Context, db: DbClient = pool) {
  return inTransaction(async tx => {
    const student = await students.student(input.studentId, access, true, tx);
    const existing = await repo.current(student.id, tx);
    const returning = context.kind === 'waiting' || input.billingExemptionReason === 'return_from_hold';
    if (context.kind === 'waiting' && student.learningStatus !== 'waiting_placement')
      throw AppError.conflict('Học viên không còn chờ xếp lớp.');
    const source = context.kind === 'transfer' ? existing.find(e => e.class_id === context.from) :
      returning ? existing.find(e => e.status === 'HOLD' && e.course_id === student.currentCourseId) : undefined;
    if (context.kind === 'transfer' && !source) throw AppError.notFound('Không tìm thấy ghi danh hiệu lực ở lớp nguồn.');

    const ids = [...new Set([input.classId, ...(source ? [source.class_id] : [])])];
    const locked = await repo.lockClasses(ids, tx);
    if (locked.length !== ids.length) throw AppError.notFound('Không tìm thấy lớp học.');
    for (const c of locked) requireAcademicAccess(access, c);
    const target = locked.find(c => c.id === input.classId)!;
    const course = context.kind === 'registration' || context.kind === 'waiting' ? context.course :
      source?.course_id ?? (['waiting_placement', 'hold'].includes(student.learningStatus) ? student.currentCourseId : undefined);
    if (course && course !== target.course_id) throw AppError.badRequest('Lớp đích không thuộc khóa học của học viên.');
    if (source && source.course_id !== target.course_id) throw AppError.badRequest('Ghi danh nguồn thuộc khóa học khác.');
    requireSeat(target, source?.class_id === target.id);
    const others = existing.filter(e => e.id !== source?.id);
    if (others.some(e => e.class_id === target.id)) throw AppError.conflict('Học viên đã ghi danh vào lớp.');
    const schedules = await repo.schedules([target.id, ...others.filter(e => e.status === 'ACTIVE').map(e => e.class_id)], tx);
    const schedule = schedules.find(s => s.id === target.id)!;
    const conflict = schedules.find(s => s.id !== target.id && overlaps(schedule, s));
    if (conflict) throw AppError.conflict('Trùng lịch học với lớp ' + conflict.class_code + '.');

    if (input.billingExemptionReason === 'return_from_hold' && !source && student.learningStatus !== 'waiting_placement')
      throw AppError.conflict('Học viên chưa ở diện xếp lại sau bảo lưu.');
    const bill = returning ? await repo.receivable(student.id, target.course_id, source?.id, tx) : undefined;
    let exemption = input.billingExemptionReason;
    if (context.kind === 'transfer') exemption = 'transfer';
    else if (exemption === 'transfer') throw AppError.badRequest('Chuyển lớp cần chỉ định ghi danh nguồn và lý do.');
    if (exemption === 'return_from_hold' && !bill) throw AppError.conflict('Chưa có khoản phải thu của khóa học để miễn thu lại.');
    if (returning && bill) exemption = 'return_from_hold';
    if (exemption === 'retake' && !await repo.hasCompleted(student.id, target.course_id, tx))
      throw AppError.conflict('Học viên chưa hoàn tất khóa học này.');
    const price = context.kind === 'registration' ? context.price :
      bill ? { ...source?.snapshot, ...bill.snapshot } : source?.snapshot ?? await directPrice(input, target.course_id, Number(target.price), tx);
    if (source) await repo.end(source.id, 'TRANSFERRED', input.note, tx);
    const previous = source?.id ?? bill?.enrollment_id;
    const result = await repo.insert(student.id, target, price, exemption, previous, input.note, access.userId, tx);
    if (previous) await repo.moveReceivables(previous, target, tx);
    if (context.kind === 'transfer' && source) await repo.logTransfer(source, target, student.id, context.reason, access.userId, tx);
    await repo.refreshSeats(ids, tx);
    return result;
  }, db);
}
export async function transfer(input: Transfer, access: SalesAccess, db: DbClient = pool) {
  if (input.fromClassId === input.toClassId) throw AppError.badRequest('Lớp nguồn và lớp đích phải khác nhau.');
  await enroll({ studentId: input.studentId, classId: input.toClassId, note: input.reason }, access,
    { kind: 'transfer', from: input.fromClassId, reason: input.reason }, db);
}
export async function finish(studentId: string, status: 'completed' | 'dropped', note: string | undefined, access: SalesAccess, db: DbClient = pool) {
  if (status === 'dropped' && !note) throw AppError.badRequest('Nhập lý do thôi học.');
  return inTransaction(async tx => {
    const student = await students.student(studentId, access, true, tx);
    if (student.learningStatus === status) throw AppError.conflict('Học viên đã ở trạng thái này.');
    const existing = await repo.current(studentId, tx);
    const ids = existing.map(e => e.class_id);
    for (const c of await repo.lockClasses(ids, tx)) requireAcademicAccess(access, c);
    for (const e of existing) await repo.end(e.id, status.toUpperCase(), note, tx);
    await repo.changeStatus(studentId, status.toUpperCase(), note, access.userId, tx);
    await repo.refreshSeats(ids, tx);
    return students.student(studentId, access, false, tx);
  }, db);
}

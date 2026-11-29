import { pool, inTransaction, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { checkBodyId, requireAccess, type SalesAccess } from '../../shared/types/sales-access.ts';
import * as classes from '../classes/classes.service.ts';
import * as students from '../academic-students/academic-students.service.ts';
import * as enrollments from '../enrollments/enrollments.service.ts';
import * as registrations from '../sales-registrations/sales-registrations.service.ts';
import type { Contact, Confirm, Review, StatusInput } from './academic.schema.ts';
import * as repo from './academic.repository.ts';
export { queueQuery } from './academic.schema.ts';

const classAccess = (a: SalesAccess): classes.Access => ({ userId: a.userId, departmentId: a.departmentId, permissions: a.scopes });
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' });
function age(since: string, today: string) {
  return Math.max(0, (Date.parse(today) - Date.parse(calendar.format(new Date(since)))) / 86_400_000);
}
export async function placementData(access: SalesAccess, today: string, strictBranch: boolean, db: DbClient = pool) {
  const all = await repo.queueRegistrations(access, strictBranch, db);
  const waiting = await students.list(access, true, db);
  const fallback = waiting.some(s => !s.currentCourseId) ? await repo.defaultCourse(db) : undefined;
  const contactLogs = await repo.contacts(access, strictBranch, db);
  const latest = new Map(contactLogs.map(log => [log.targetKey, log] as const).reverse());
  const candidates = [
    ...all.filter(r => r.status === 'Approved').map(r => ({
      candidateKey: r.id, sourceType: 'approved_sales_registration', registrationId: r.id, registrationCode: r.registrationCode,
      fullName: r.leadFullName, phone: r.leadPhone, email: r.leadEmail, courseId: r.courseId, courseName: r.courseName,
      branchId: r.branchId, branchName: r.branchName, preferredClassId: r.classId, preferredClassCode: r.classCode,
      expectedMonth: r.classStartDate.slice(0, 7), waitingSinceIso: r.submittedAt, waitingDays: age(r.submittedAt, today),
      entryScoreTotal: r.entryScoreTotal, targetScoreTotal: r.targetScoreTotal, agreedTuitionVnd: r.netEstimatedTuitionVnd,
      commitmentLabel: r.advisedOutcomeLabel, saleOwnerName: r.saleOwnerName, statusLabel: 'Hồ sơ Sale đã duyệt',
      notes: [r.reviewerNote, r.consultationNote].filter(Boolean).join(' • ') || undefined, latestContactLog: latest.get(r.id)
    })),
    ...waiting.map(s => ({
      candidateKey: s.id, sourceType: 'waiting_student', studentId: s.id, studentCode: s.studentCode, fullName: s.fullName,
      phone: s.phone, email: s.email, courseId: s.currentCourseId ?? fallback?.id ?? '', courseName: s.currentCourseName ?? fallback?.name ?? 'Chưa chọn khóa học',
      branchId: s.branchId, branchName: s.branchName, expectedMonth: s.expectedStartMonth ?? today.slice(0, 7), waitingSinceIso: s.updatedAt,
      waitingDays: age(s.updatedAt, today), entryScoreTotal: s.entryScore.total, targetScoreTotal: s.goalScore.total, agreedTuitionVnd: 0,
      commitmentLabel: s.commitmentSummary?.advisedOutcomeLabel, statusLabel: 'HV nội bộ chờ xếp lớp', notes: s.note, latestContactLog: latest.get(s.id)
    }))
  ].sort((a, b) => b.waitingDays - a.waitingDays || a.candidateKey.localeCompare(b.candidateKey));
  return { candidates, pendingRegistrations: all.filter(r => r.status !== 'Approved'), contactLogs };
}
export async function queue(access: SalesAccess, today = calendar.format(new Date()), db: DbClient = pool) {
  const openClasses = (await classes.offerings(classAccess(access), true, db))
    .filter(c => ['open', 'ongoing', 'upcoming'].includes(c.status) && c.remainingSeats > 0);
  return { ...await placementData(access, today, false, db), openClasses };
}
export async function review(id: string, input: Review, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const record = await registrations.transition(id, { registrationId: input.registrationId, toStatus: input.nextStatus, note: input.reviewerNote },
      { ...access, scopes: [] }, access, tx);
    if (input.nextStatus === 'Approved') await enrollments.checkPreferredClass(record.classId, tx);
  }, db);
}

type Registration = NonNullable<Awaited<ReturnType<typeof repo.lockRegistration>>>;
function approved(row: Registration, access: SalesAccess) {
  requireAccess(access, row);
  if (row.data.status !== 'Approved') throw AppError.conflict('Hồ sơ không còn chờ xếp lớp.');
  return row.data;
}
async function waitingStudent(id: string, access: SalesAccess, db: DbClient) {
  const s = await students.student(id, access, true, db);
  if (s.learningStatus !== 'waiting_placement') throw AppError.conflict('Học viên không còn chờ xếp lớp.');
  return s;
}
export async function logContact(input: Contact, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const row = await repo.lockRegistration(input.targetKey, false, tx);
    if (row) {
      const r = approved(row, access);
      return repo.contact(input, true, r.leadFullName, r.leadPhone, access.userId, tx);
    }
    const s = await waitingStudent(input.targetKey, access, tx);
    return repo.contact(input, false, s.fullName, s.phone, access.userId, tx);
  }, db);
}
async function placeRegistration(row: Registration, classId: string, note: string | undefined, requestedStudent: string | undefined,
  access: SalesAccess, tx: DbClient) {
  const r = approved(row, access);
  const match = await students.matchRegistration(r.leadPhone, r.leadEmail, row.student_id, access, tx);
  if (requestedStudent && requestedStudent !== match?.id) throw AppError.conflict('Hồ sơ Sales không thuộc học viên được chọn.');
  const student = match ?? await students.save(undefined, {
    fullName: r.leadFullName, phone: r.leadPhone, email: r.leadEmail, branchId: r.branchId, currentCourseId: r.courseId,
    entryLc: 0, entryRc: 0, goalLc: 0, goalRc: 0
  }, access, tx);
  const price = {
    agreed: r.netEstimatedTuitionVnd, listed: r.listedTuitionVnd, discount: r.discountAmountVnd,
    policyId: r.tuitionPolicyId, policyCode: r.tuitionPolicyCode, registrationId: r.id, registrationCode: r.registrationCode
  };
  const enrollment = await enrollments.enroll({ classId, studentId: student.id, note }, access, { kind: 'registration', course: r.courseId, price }, tx);
  await students.attachRegistration(student.id, r.id, {
    advisedOutcomeLabel: r.advisedOutcomeLabel, conditionsText: r.commitmentConditionsText, sourceRegistrationCode: r.registrationCode
  }, match ? undefined : { entry: r.entryScoreTotal, goal: r.targetScoreTotal }, tx);
  await registrations.convertPlaced(r.id, student.id, classId, access.userId, note, tx);
  return { studentCode: student.studentCode, enrollment };
}
export async function confirm(input: Confirm, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const row = await repo.lockRegistration(input.candidateKey, false, tx);
    if (row) {
      const { studentCode, enrollment } = await placeRegistration(row, input.targetClassId, input.note, undefined, access, tx);
      return { studentCode, classCode: enrollment.classCode, enrollmentCode: enrollment.enrollmentCode };
    }
    const student = await waitingStudent(input.candidateKey, access, tx);
    const course = student.currentCourseId ?? (await repo.defaultCourse(tx))?.id;
    if (!course) throw AppError.badRequest('Chọn khóa học trên hồ sơ trước khi xếp lớp.');
    const enrollment = await enrollments.enroll({ studentId: student.id, classId: input.targetClassId, note: input.note }, access, { kind: 'waiting', course }, tx);
    return { studentCode: student.studentCode, classCode: enrollment.classCode, enrollmentCode: enrollment.enrollmentCode };
  }, db);
}
export async function directEnroll(id: string, input: enrollments.Enroll, access: SalesAccess, db: DbClient = pool) {
  checkBodyId(id, input.classId);
  const code = input.sourceRegistrationCode;
  if (!code) return enrollments.enroll(input, access, { kind: 'direct' }, db);
  return inTransaction(async tx => {
    const row = await repo.lockRegistration(code, true, tx);
    if (!row) throw AppError.notFound('Không tìm thấy hồ sơ Sales.');
    return (await placeRegistration(row, id, input.note, input.studentId, access, tx)).enrollment;
  }, db);
}
export async function finish(id: string, input: StatusInput, access: SalesAccess, db: DbClient = pool) {
  checkBodyId(id, input.studentId);
  if (input.actorUserId !== access.userId) throw AppError.badRequest('Người thao tác phải khớp với phiên đăng nhập.');
  return enrollments.finish(id, input.nextStatus, input.note, access, db);
}

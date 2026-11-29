import { pool, inTransaction, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { requireAcademicAccess } from '../../shared/types/academic-access.ts';
import { checkBodyId, type SalesAccess } from '../../shared/types/sales-access.ts';
import * as classes from '../classes/classes.service.ts';
import type { StudentInput } from './academic-students.schema.ts';
import * as repo from './academic-students.repository.ts';

export { studentBody, type StudentInput } from './academic-students.schema.ts';
export type { Student } from './academic-students.repository.ts';
export const { list, attachRegistration } = repo;

export async function student(id: string, access: SalesAccess, lock: boolean, db: DbClient = pool) {
  const row = await repo.record(id, lock, db);
  if (!row) throw AppError.notFound('Không tìm thấy học viên.');
  requireAcademicAccess(access, row);
  return row.data;
}
export async function save(id: string | undefined, input: StudentInput, access: SalesAccess, db: DbClient = pool) {
  if (input.id) checkBodyId(id ?? '', input.id);
  return inTransaction(async tx => {
    const matches = await repo.contactMatches(input.phone, input.email, tx);
    const previous = id ? await repo.record(id, true, tx) : undefined;
    if (id && !previous) throw AppError.notFound('Không tìm thấy học viên.');
    if (previous) requireAcademicAccess(access, previous);
    const branch = await classes.branchRef(input.branchId, tx);
    if (!branch) throw AppError.badRequest('Cơ sở quản lý học viên không hợp lệ.');
    requireAcademicAccess(access, {
      branch_id: branch, owner_id: previous ? previous.owner_id : access.userId,
      department_id: previous ? previous.department_id : access.departmentId
    });
    if (matches.some(r => r.id !== id)) throw AppError.conflict('Điện thoại hoặc email đã gắn với học viên khác.');
    if (input.currentCourseId && !await classes.courseRef(input.currentCourseId, tx)) throw AppError.badRequest('Khóa học không hợp lệ.');
    if (previous?.data.currentClassId && ['studying', 'hold'].includes(previous.data.learningStatus) &&
      (branch !== previous.branch_id || input.currentCourseId && input.currentCourseId !== previous.data.currentCourseId))
      throw AppError.conflict('Cần thay đổi ghi danh trước khi đổi cơ sở hoặc khóa học hiện tại.');
    const saved = await repo.save(id, input, branch, access.userId, tx);
    return student(saved, access, false, tx);
  }, db);
}
export async function matchRegistration(phone: string, email: string | undefined, linkedId: string | null,
  access: SalesAccess, db: DbClient = pool) {
  if (linkedId) return student(linkedId, access, true, db);
  const rows = await repo.contactMatches(phone, email, db);
  if (!rows.length) return undefined;
  if (rows.length !== 1 || !rows[0]!.same_phone || rows[0]!.email_conflict)
    throw AppError.conflict('Thông tin liên hệ chưa xác định được một hồ sơ học viên duy nhất.');
  const matched = await student(rows[0]!.id, access, true, db);
  // A profile edit can move an existing contact away while this transaction waits for the profile lock.
  const current = await repo.contactMatches(phone, email, db);
  if (current.length !== 1 || current[0]!.id !== matched.id || !current[0]!.same_phone || current[0]!.email_conflict)
    throw AppError.conflict('Thông tin liên hệ đã thay đổi. Vui lòng kiểm tra lại hồ sơ.');
  return matched;
}

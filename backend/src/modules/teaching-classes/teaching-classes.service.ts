import { pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { requireAcademicAccess } from '../../shared/types/academic-access.ts';
import type { SalesAccess } from '../../shared/types/sales-access.ts';
import * as classes from '../classes/classes.service.ts';
import * as repo from './teaching-classes.repository.ts';

export const { members, studentAccount, enrolled } = repo;
export const vietnamDay = (date = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(date);
const classAccess = (a: SalesAccess): classes.Access => ({ ...a, permissions: a.scopes });
export async function requireClass(id: string, access: SalesAccess, db: DbClient = pool) {
  const row = await repo.classRecord(id, db);
  if (!row) throw AppError.notFound('Không tìm thấy lớp học.');
  requireAcademicAccess(access, row);
  if (!access.scopes.some(s => s.type === 'ALL') && row.owner_id !== access.userId)
    throw AppError.forbidden('Lớp nằm ngoài phân công giảng dạy.');
}
export async function session(id: string, access: SalesAccess, db: DbClient = pool) {
  const found = await repo.session(id, db);
  if (!found) throw AppError.notFound('Không tìm thấy buổi học.');
  await requireClass(found.classId, access, db);
  const current = await repo.session(id, db);
  if (!current || current.classId !== found.classId) throw AppError.conflict('Lịch học đã thay đổi.');
  return current;
}
export async function actor(access: SalesAccess, db: DbClient = pool) {
  const id = await repo.actor(access.userId, db);
  if (!id) throw AppError.forbidden('Cần hồ sơ nhân sự đang hoạt động.');
  return id;
}
export async function offerings(access: SalesAccess, classId?: string, db: DbClient = pool) {
  if (classId) {
    await requireClass(classId, access, db);
    return [await classes.academicOffering(classId, classAccess(access), db)];
  }
  const rows = await classes.offerings(classAccess(access), true, db);
  return access.scopes.some(s => s.type === 'ALL') ? rows : rows.filter(c => c.teacherId === access.userId);
}
export async function assigned(access: SalesAccess, classId?: string, db: DbClient = pool) {
  const items = await offerings(access, classId, db);
  const counts = new Map((await repo.counts(items.map(c => c.id), db)).map(r => [r.id, r]));
  return items.map(c => ({ ...c, ...counts.get(c.id), enrolledStudents: counts.get(c.id)?.activeEnrolledCount ?? 0 }));
}

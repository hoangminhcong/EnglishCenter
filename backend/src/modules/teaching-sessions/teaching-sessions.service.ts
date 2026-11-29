import { pool, inTransaction, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { checkBodyId, type SalesAccess } from '../../shared/types/sales-access.ts';
import * as teaching from '../teaching-classes/teaching-classes.service.ts';
import type { Attendance, Plan } from './teaching-sessions.schema.ts';
import * as repo from './teaching-sessions.repository.ts';

export { planBody, attendanceBody } from './teaching-sessions.schema.ts';
export const { sessions, plans, entries } = repo;
export async function planList(access: SalesAccess, classId?: string, db: DbClient = pool) {
  const ids = (await teaching.offerings(access, classId, db)).map(c => c.id);
  const [sessions, plans] = await Promise.all([repo.sessions(ids, db), repo.plans(ids, db)]);
  const bySession = new Map(plans.map(p => [p.sessionId, p]));
  return sessions.map(session => ({ session, plan: bySession.get(session.id) ?? null }));
}
export async function savePlan(id: string, data: Plan, access: SalesAccess, db: DbClient = pool) {
  checkBodyId(id, data.sessionId);
  return inTransaction(async tx => {
    const session = await teaching.session(id, access, tx);
    return repo.savePlan(data, session.classId, await teaching.actor(access, tx), tx);
  }, db);
}
export async function sheet(id: string, access: SalesAccess, today = teaching.vietnamDay(), db: DbClient = pool) {
  const session = await teaching.session(id, access, db);
  const ids = [session.classId];
  const [members, entries, auditLogs] = await Promise.all([teaching.members(ids, db), repo.entries(ids, id, db), repo.history(id, db)]);
  const byStudent = new Map(entries.map(r => [r.studentId, r]));
  const rows = members.map(({ student }) => {
    const entry = byStudent.get(student.id) ?? null;
    return { student, entry, effectiveStatus: entry?.status ?? 'Unmarked' };
  });
  return { session, isFutureSession: session.sessionDate > today, rows, auditLogs };
}
export async function saveAttendance(data: Attendance, create: SalesAccess, update: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const combined = { ...create, scopes: [...create.scopes, ...update.scopes] };
    const session = await teaching.session(data.sessionId, combined, tx);
    await repo.lockSession(session.id, tx);
    if (session.sessionDate > teaching.vietnamDay()) throw AppError.badRequest('Chưa thể điểm danh buổi học tương lai.');
    const ids = [session.classId];
    const active = new Set((await teaching.members(ids, tx)).map(r => r.student.id));
    const previous = new Map((await repo.entries(ids, session.id, tx)).map(e => [e.studentId, e]));
    const teacher = await teaching.actor(combined, tx);
    if (data.entries.some(r => !active.has(r.studentId))) throw AppError.badRequest('Chỉ điểm danh học viên đang học trong lớp.');
    const changes = data.entries.filter(row => {
      const old = previous.get(row.studentId);
      return !old || old.status !== row.status || (old.note ?? '') !== (row.note ?? '');
    });
    if (changes.some(r => previous.has(r.studentId))) await teaching.requireClass(session.classId, update, tx);
    if (changes.some(r => !previous.has(r.studentId))) await teaching.requireClass(session.classId, create, tx);
    for (const row of changes) {
      const old = previous.get(row.studentId);
      if (old && old.status !== 'Unmarked' && old.status !== row.status && !data.editReason) throw AppError.badRequest('Nhập lý do sửa điểm danh.');
      const id = await repo.mark(session.id, session.classId, row, teacher, tx);
      if (old && old.status !== 'Unmarked') {
        const noteChange = (old.note ?? '') === (row.note ?? '') ? '' : `Ghi chú “${old.note ?? ''}” → “${row.note ?? ''}”`;
        await repo.audit(id, old.status, combined.userId, [data.editReason, noteChange].filter(Boolean).join(' · '), tx);
      }
    }
  }, db);
}

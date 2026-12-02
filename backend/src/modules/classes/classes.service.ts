import { pool, inTransaction, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import type { ClassInput } from './classes.schema.ts';
import { weekdays } from '../../shared/utils/weekdays.ts';
import * as repo from './classes.repository.ts';

export type { Access } from './classes.repository.ts';
export const { publicSchedules, actualClasses, staffSchedules } = repo;
export function offerings(access: repo.Access, includeLabels: boolean, db: DbClient = pool) {
  return repo.offerings(access, includeLabels, undefined, db);
}

function buildSchedule(input: ClassInput, count: number, syllabus: Awaited<ReturnType<typeof repo.syllabus>>) {
  const days = weekdays(input.studyDays);
  if (input.status === 'cancelled' || !days.length || !/^\d{2}:/.test(input.startTime)) return [];
  const start = Date.parse(input.startDate + 'T00:00:00Z');
  const dow = new Date(start).getUTCDay();
  const offsets = days.map(day => (day - dow + 7) % 7).sort((a, b) => a - b);
  const dayOffset = (i: number) => Math.floor(i / offsets.length) * 7 + offsets[i % offsets.length]!;
  const dayMs = 86_400_000;
  const end = input.endDate ? Date.parse(input.endDate + 'T00:00:00Z') : Infinity;
  if (!input.endDate && start + dayOffset(count - 1) * dayMs > Date.parse('9999-12-31T00:00:00Z')) {
    throw AppError.badRequest('Lịch vượt quá khoảng ngày hỗ trợ.');
  }
  const templates = new Map(syllabus?.sessions.map(s => [s.sessionNumber, s]));
  const schedule: repo.ScheduledLesson[] = [];
  for (let i = 0; i < count; i++) {
    const offset = dayOffset(i);
    const timestamp = start + offset * dayMs;
    if (timestamp > end) break;
    const date = new Date(timestamp).toISOString().slice(0, 10);
    const template = templates.get(i + 1);
    schedule.push({ number: i + 1, week: 1 + Math.floor((offset - offsets[0]!) / 7), date,
      activity: template?.activityType.toUpperCase() ?? 'CLASS', title: template?.topicTitle ?? `Buổi ${i + 1} – ${input.className}` });
  }
  return schedule;
}

export async function save(id: string | undefined, input: ClassInput, access: repo.Access, db: DbClient = pool) {
  if (id && input.id && id !== input.id) throw AppError.badRequest('ID lớp trong nội dung phải trùng với URL.');
  try {
    return await inTransaction(async client => {
      const current = id ? await repo.lockClass(id, access, client) : undefined;
      if (id && !current) throw AppError.notFound('Không tìm thấy lớp trong phạm vi được phép.');
      const branch = await repo.branchRef(input.branchId, client);
      if (!branch) throw AppError.notFound('Không tìm thấy cơ sở đang hoạt động.');
      if (!access.permissions.some(s => s.type === 'ALL' || (s.type === 'BRANCH' && s.scopeIds.includes(branch)))) {
        throw AppError.forbidden('Cơ sở ngoài phạm vi quản lý.');
      }
      const course = await repo.courseRef(input.courseId, client);
      if (!course) throw AppError.notFound('Không tìm thấy khóa học đang sử dụng.');
      if (current && current.seats > 0) {
        if (input.status === 'cancelled') throw AppError.conflict('Cần chuyển hết học viên trước khi hủy lớp.');
        if (input.maxStudents < current.seats) throw AppError.badRequest('Sĩ số tối đa thấp hơn số học viên đang ghi danh.');
        if (input.courseId !== current.course_id) throw AppError.conflict('Lớp đã ghi danh học viên theo khóa học hiện tại.');
      }
      const pinned = current?.course_id === course.id ? current.syllabus_version_id : undefined;
      const syllabus = await repo.syllabus(course.id, pinned, client);
      const savedId = await repo.save(id, input, branch, syllabus?.id ?? null, client);
      const schedule = buildSchedule(input, course.sessions_count ?? (syllabus?.sessions.length || 24), syllabus);
      await repo.syncSessions(savedId, schedule, input, client);
      if (current && await repo.hasSessionsOutsideDates(savedId, input, client)) {
        throw AppError.conflict('Khoảng ngày mới không bao gồm buổi đã có lịch sử hoặc đã được dời lịch.');
      }
      return (await repo.offerings(access, false, savedId, client))[0];
    }, db);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') throw AppError.conflict('Mã lớp đã được sử dụng.');
    throw error;
  }
}

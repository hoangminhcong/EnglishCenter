import { randomUUID } from 'node:crypto';
import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import * as repo from './syllabi.repository.ts';
import type { SessionInput, SyllabusInput, SyllabusSession } from './syllabi.schema.ts';

export function list(db: DbClient = pool) {
  return repo.list(undefined, db);
}

export async function create(input: SyllabusInput, actor: string, db: DbClient = pool) {
  return inTransaction(async client => {
    const course = await repo.lockCourse(input.courseId, client);
    if (!course) throw AppError.notFound('Không tìm thấy khóa học.');
    if (await repo.codeInUse(input.versionCode, client)) throw AppError.conflict('Mã phiên bản giáo trình đã tồn tại.');
    let source: SyllabusSession[] | undefined;
    if (input.cloneFromSyllabusId) {
      const version = await repo.findVersion(input.cloneFromSyllabusId, client);
      if (!version || version.course_id !== course.id) throw AppError.notFound('Không tìm thấy giáo trình nguồn trong khóa học.');
      source = version.sessions;
    } else {
      source = await repo.activeSessions(course.id, client);
    }
    const sessions = source?.map(item => ({ ...item, id: randomUUID() })) ?? [{
      id: randomUUID(), sessionNumber: 1, activityType: 'class' as const, topicTitle: 'Định hướng lộ trình ' + course.name,
      learningObjectives: 'Nắm vững cấu trúc bài thi và phương pháp tự học.',
      lcSummary: 'Kỹ thuật nghe bắt từ khóa nền tảng.', rcSummary: 'Hệ thống ngữ pháp trọng tâm buổi đầu.', teachingMaterials: [],
    }];
    const id = await repo.insert(input, sessions, actor, client);
    return (await repo.list(id, client))[0];
  }, db);
}

// Lock the course before reading the current version so edits, cloning and activation serialize.
async function lockVersion(id: string, db: DbClient) {
  const ref = await repo.findVersion(id, db);
  if (!ref) throw AppError.notFound('Không tìm thấy phiên bản giáo trình.');
  const course = await repo.lockCourse(ref.course_id, db);
  if (!course) throw AppError.notFound('Không tìm thấy khóa học.');
  const version = await repo.findVersion(id, db);
  if (!version) throw AppError.notFound('Không tìm thấy phiên bản giáo trình.');
  if (version.status === 'ARCHIVED') throw AppError.conflict('Phiên bản giáo trình đã lưu trữ.');
  return { course, version };
}

export async function saveSession(id: string, input: SessionInput, actor: string, db: DbClient = pool) {
  return inTransaction(async client => {
    const { course, version } = await lockVersion(id, client);
    if (course.sessions_count && input.sessionNumber > course.sessions_count) throw AppError.badRequest('Số thứ tự vượt quá số buổi của khóa học.');
    const sessions = version.sessions;
    if (input.id && !sessions.some(s => s.id === input.id)) throw AppError.notFound('Không tìm thấy buổi trong phiên bản này.');
    if (sessions.some(s => s.sessionNumber === input.sessionNumber && s.id !== input.id)) throw AppError.conflict('Số thứ tự buổi học đã được sử dụng.');
    const updated = sessions.filter(s => s.id !== input.id);
    updated.push({ ...input, id: input.id ?? randomUUID() });
    await repo.writeSessions(id, updated.sort((a, b) => a.sessionNumber - b.sessionNumber), actor, client);
    return (await repo.list(id, client))[0];
  }, db);
}

export async function activate(id: string, actor: string, db: DbClient = pool) {
  return inTransaction(async client => {
    const { course } = await lockVersion(id, client);
    await repo.activate(id, course.id, actor, client);
    return (await repo.list(id, client))[0];
  }, db);
}

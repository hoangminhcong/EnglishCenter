import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import * as courses from './courses.repository.ts';
import type { CourseContentInput, CourseInput, CourseStatus } from './courses.schema.ts';

export const { listManaged, listLookup } = courses;
export function listPublic(featured?: boolean, db: DbClient = pool) {
  return courses.listPublic(featured, undefined, db);
}

export async function getPublic(slug: string, db: DbClient = pool) {
  const [course] = await courses.listPublic(undefined, slug, db);
  if (!course) throw AppError.notFound('Không tìm thấy khóa học.');
  return course;
}

export async function save(id: string | undefined, input: CourseInput, canPublish: boolean, db: DbClient = pool) {
  if (id && input.id && id !== input.id) throw AppError.badRequest('ID khóa học trên URL và trong nội dung phải trùng nhau.');
  try {
    return await inTransaction(async client => {
      await courses.lockCatalogForSave(client);
      const current = id ? await courses.lockCourse(id, client) : undefined;
      if (id && !current) throw AppError.notFound('Không tìm thấy khóa học.');
      if (input.status !== (current?.status ?? 'draft') && !canPublish) {
        throw AppError.forbidden('Đổi trạng thái khóa học cần quyền công bố.');
      }
      const milestone = input.milestoneId ? await courses.findMilestone(input.milestoneId, client) : undefined;
      if (input.milestoneId && (!milestone || (!milestone.is_active && current?.milestoneId !== milestone.id))) {
        throw AppError.notFound('Không tìm thấy mốc TOEIC đang sử dụng.');
      }
      return courses.save(id, input, milestone?.skill_category ?? null, client);
    }, db);
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === '23505') {
      throw AppError.conflict('Mã hoặc slug khóa học đã tồn tại.');
    }
    throw err;
  }
}

export async function setStatus(id: string, status: CourseStatus, db: DbClient = pool) {
  const course = await courses.setStatus(id, status, db);
  if (!course) throw AppError.notFound('Không tìm thấy khóa học.');
  return course;
}

export async function getContent(id: string, db: DbClient = pool) {
  const content = await courses.readContent(id, db);
  if (!content) throw AppError.notFound('Không tìm thấy khóa học.');
  return content;
}

export async function saveContent(id: string, input: CourseContentInput, db: DbClient = pool) {
  return inTransaction(async client => {
    if (!await courses.writeContent(id, input, client)) {
      await getContent(id, client);
      throw AppError.conflict('Khóa học vừa được cập nhật. Mở lại nội dung chi tiết để lấy bản mới nhất.');
    }
    return getContent(id, client);
  }, db);
}

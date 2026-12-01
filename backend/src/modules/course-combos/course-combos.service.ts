import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import * as combos from './course-combos.repository.ts';
import type { ComboInput } from './course-combos.schema.ts';

export function list(db: DbClient = pool) {
  return combos.list(undefined, db);
}

export async function get(id: string, db: DbClient = pool) {
  const [combo] = await combos.list(id, db);
  if (!combo) throw AppError.notFound('Không tìm thấy combo.');
  return combo;
}

export async function save(id: string | undefined, input: ComboInput, db: DbClient = pool) {
  try {
    return await inTransaction(async client => {
      if (await combos.lockCourses(input.courseIds, client) !== input.courseIds.length) {
        throw AppError.badRequest('Có khóa học không còn trong danh mục.');
      }
      const comboId = await combos.saveHeader(id, input, client);
      if (!comboId) throw AppError.notFound('Không tìm thấy combo.');
      await combos.replaceItems(comboId, input.courseIds, client);
      return get(comboId, client);
    }, db);
  } catch (error) {
    if (error && typeof error === 'object' && 'constraint' in error && error.constraint === 'uq_course_combos_name') {
      throw AppError.conflict('Tên combo đã tồn tại.');
    }
    throw error;
  }
}

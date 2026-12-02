import { pool, inTransaction, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { requireContentAccess } from '../../shared/types/content-access.ts';
import { checkBodyId, type ContentAccess } from '../../shared/types/content-access.ts';
import * as repo from './study-zone.repository.ts';
import type { Topic, CategoryMeta } from './study-zone.schema.ts';

export const { categories, topics, publicTopics } = repo;
export async function updateCategory(slug: string, input: CategoryMeta, access: ContentAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    if (!await repo.updateCategory(slug, input, tx)) throw AppError.notFound('Không tìm thấy danh mục Study Zone.');
    return repo.categories(access, tx);
  }, db);
}
export async function exerciseTopic(id: string, access: ContentAccess, db: DbClient = pool) {
  const topic = await repo.topic(id, 'reference', db);
  if (!topic) throw AppError.badRequest('Chủ đề Study Zone không tồn tại.');
  requireContentAccess(access, topic);
  return topic;
}
export async function saveTopic(id: string | undefined, input: Topic, write: ContentAccess, publish: ContentAccess, db: DbClient = pool) {
  if (input.id) checkBodyId(id ?? '', input.id);
  return inTransaction(async tx => {
    const old = id ? await repo.topic(id, 'edit', tx) : undefined;
    if (id && !old) throw AppError.notFound('Không tìm thấy chủ đề.');
    const owner = old ?? await repo.author(write.userId, tx);
    if (!owner) throw AppError.forbidden();
    requireContentAccess(write, owner);
    if (input.isPublished || old?.data.isPublished) requireContentAccess(publish, owner);
    if (old && input.category === 'listening' && old.data.category !== input.category &&
      await repo.hasPublishedExerciseWithoutAudio(old.id, tx)) {
      throw AppError.conflict('Có bài đã công bố thiếu âm thanh. Bổ sung âm thanh trước khi chuyển chủ đề sang Luyện nghe.');
    }
    try { return await repo.save(id, input, write.userId, tx); }
    catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === '23505') throw AppError.conflict('Đường dẫn chủ đề đã được sử dụng.');
      throw err;
    }
  }, db);
}

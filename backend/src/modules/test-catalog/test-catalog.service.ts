import { pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import type { ExamOwner } from '../../shared/types/exam-session.ts';
import * as catalog from './test-catalog.repository.ts';
import { publicTest } from './test-catalog.schema.ts';
export type { PublicTest } from './test-catalog.schema.ts';

export function parseTestParts(value: unknown) { return publicTest.shape.parts.parse(value); }
export function list(db: DbClient = pool) { return catalog.load({}, db); }
export async function bySlug(slug: string, db: DbClient = pool) {
  const [test] = await catalog.load({ slug }, db);
  if (!test) throw AppError.notFound('Không tìm thấy đề thi.');
  return test;
}
export async function byVersion(id: string, owner: ExamOwner, db: DbClient = pool) {
  const [test] = await catalog.load({ id, owner }, db);
  if (!test) throw AppError.notFound('Không tìm thấy phiên bản đề thi.');
  return test;
}
export async function forStart(id: string, slug: string, db: DbClient = pool) {
  const definitionId = await catalog.lockPublished(id, db);
  if (!definitionId) throw AppError.notFound('Phiên bản đề thi đã ngừng nhận lượt mới.');
  const test = await byVersion(id, {}, db);
  if (test.slug !== slug) throw AppError.badRequest('Mã phiên bản và đường dẫn đề thi không khớp.');
  return { definitionId, test };
}

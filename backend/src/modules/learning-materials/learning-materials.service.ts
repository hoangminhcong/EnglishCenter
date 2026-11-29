import { pool, inTransaction, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { requireAcademicAccess } from '../../shared/types/academic-access.ts';
import { checkBodyId, type SalesAccess } from '../../shared/types/sales-access.ts';
import type { Material } from './learning-materials.schema.ts';
import * as repo from './learning-materials.repository.ts';

export const { list } = repo;

function permanentUrl(value: string) {
  if (!value || /[\\\s\p{Cc}]/u.test(value)) return false;
  if (value.startsWith('/')) return value.length > 1 && !value.startsWith('//');
  if (!/^https?:\/\/[^/]/i.test(value) || !URL.canParse(value)) return false;
  const parsed = new URL(value);
  return Boolean(parsed.hostname) && !parsed.username && !parsed.password;
}

function mediaForSave(input: Material) {
  const file = input.media;
  if (input.status === 'published' && (!file || file.status !== 'ready' || !permanentUrl(file.url))) {
    throw AppError.badRequest('Cần gắn liên kết tệp cố định, sẵn sàng trước khi xuất bản học liệu.');
  }
  if (!file || permanentUrl(file.url)) return file;
  if (file.status !== 'ready' && (!file.url || file.url.startsWith('blob:'))) return { ...file, url: '' };
  throw AppError.badRequest('Liên kết tệp phải dùng HTTP, HTTPS hoặc đường dẫn nội bộ.');
}

export async function save(id: string | undefined, input: Material, write: SalesAccess, publish: SalesAccess, db: DbClient = pool) {
  if (input.id) checkBodyId(id ?? '', input.id);
  return inTransaction(async tx => {
    const old = id ? await repo.lock(id, tx) : undefined;
    if (id && !old) throw AppError.notFound('Không tìm thấy học liệu.');
    if (old) requireAcademicAccess(write, old);
    const owner = old ? { owner_id: old.owner_id, department_id: old.department_id, branch_id: old.author_branch_id } :
      await repo.author(write.userId, tx);
    if (!owner) throw AppError.forbidden('Thiếu hồ sơ nhân sự.');

    // Staff can withdraw an existing material even after its course or class closes.
    const withdrawing = Boolean(old && input.status !== 'published');
    const course = input.accessScope === 'by_course'
      ? await repo.course(input.courseId ?? '', withdrawing && old?.data.courseId === input.courseId, tx) : undefined;
    const target = input.accessScope === 'by_class'
      ? await repo.targetClass(input.classId ?? '', withdrawing && old?.data.classId === input.classId, tx) : undefined;
    if (input.accessScope === 'by_course' && !course) throw AppError.badRequest('Chọn khóa học đang sử dụng.');
    if (input.accessScope === 'by_class' && !target) throw AppError.badRequest('Chọn lớp học đang sử dụng.');
    const destination = { ...owner, branch_id: target?.branch_id ?? owner.branch_id };
    requireAcademicAccess(write, destination);
    if (target && (input.status === 'published' || target.id !== old?.data.classId)) requireAcademicAccess(write, target);
    if (input.status === 'published' || input.status !== (old?.data.status ?? 'draft')) {
      if (old) requireAcademicAccess(publish, old);
      requireAcademicAccess(publish, destination);
      if (target && input.status === 'published') requireAcademicAccess(publish, target);
    }

    const material = { ...input, media: mediaForSave(input), courseId: course?.id, classId: target?.id };
    try {
      const saved = await repo.write(id, material, write.userId, tx);
      return (await repo.find(saved, tx))!.data;
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === '23505') {
        throw AppError.conflict('Mã học liệu hoặc đường dẫn đã được sử dụng.');
      }
      throw err;
    }
  }, db);
}

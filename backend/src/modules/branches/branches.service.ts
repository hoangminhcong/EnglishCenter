import { pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import type { PermissionScope } from '../../shared/types/permission-scope.ts';
import * as repository from './branches.repository.ts';
import type { BranchInput, PublicBranchQuery } from './branches.schema.ts';

function allowedBranchIds(scope: PermissionScope) {
  if (scope.type === 'ALL') return null;
  if (scope.type === 'BRANCH') return scope.scopeIds;
  throw AppError.forbidden('Quyền này cần phạm vi cơ sở hoặc toàn trung tâm.');
}

export function listPublic(scope: PublicBranchQuery['scope'], db: DbClient = pool) {
  return repository.listPublic(scope, db);
}

export function listManaged(scope: PermissionScope, db: DbClient = pool) {
  return repository.listManaged(allowedBranchIds(scope), db);
}

export async function create(input: BranchInput, scope: PermissionScope, db: DbClient = pool) {
  if (scope.type !== 'ALL') throw AppError.forbidden('Tạo cơ sở mới cần quyền trên toàn trung tâm.');
  const branch = await repository.insert({ ...input, id: input.id.toLowerCase() }, db);
  if (!branch) throw AppError.conflict('Mã định danh cơ sở đã tồn tại.');
  return branch;
}

export async function update(code: string, input: BranchInput, scope: PermissionScope, db: DbClient = pool) {
  if (input.id && code !== input.id) throw AppError.badRequest('Mã cơ sở trên URL và trong nội dung phải trùng nhau.');
  const branch = await repository.update({ ...input, id: code }, allowedBranchIds(scope), db);
  if (!branch) {
    if (scope.type === 'BRANCH') throw AppError.forbidden('Cơ sở nằm ngoài phạm vi được phép cập nhật.');
    throw AppError.notFound('Không tìm thấy cơ sở.');
  }
  return branch;
}

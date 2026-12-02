import type { StaffSession } from '../../modules/user/user.service.ts';
import { AppError } from '../errors/app-error.ts';
import type { PermissionScope } from './permission-scope.ts';

export type ContentAccess = { userId: string; departmentId: string; scopes: PermissionScope[] };
export function contentAccess(session: StaffSession, ...codes: string[]): ContentAccess {
  return {
    userId: session.user.id, departmentId: session.employee.departmentId,
    scopes: codes.flatMap(code => session.permissions.includes(code) && session.scopes[code] ? [session.scopes[code]] : [])
  };
}

export type ContentOwner = { owner_id: string | null; department_id: string | null; branch_id: string | null };
export function requireContentAccess(access: ContentAccess, row: ContentOwner) {
  const allowed = access.scopes.some(s => s.type === 'ALL' ||
    (s.type === 'BRANCH' && s.scopeIds.includes(row.branch_id ?? '')) ||
    (s.type === 'OWN' && row.owner_id === access.userId) ||
    (s.type === 'TEAM' && row.department_id === access.departmentId));
  if (!allowed) throw AppError.forbidden('Dữ liệu nằm ngoài phạm vi phụ trách.');
}
export const scopedRecords = `($1::boolean OR owner_id=$2::uuid OR department_id=$3::uuid OR branch_id=ANY($4::uuid[]))`;
export function contentParams(access: ContentAccess) {
  return [access.scopes.some(s => s.type === 'ALL'), access.scopes.some(s => s.type === 'OWN') ? access.userId : null,
  access.scopes.some(s => s.type === 'TEAM') ? access.departmentId : null, access.scopes.flatMap(s => s.type === 'BRANCH' ? s.scopeIds : [])];
}
export function checkBodyId(id: string, bodyId: string) {
  if (id !== bodyId) throw AppError.badRequest('ID trong nội dung phải trùng với URL.');
}

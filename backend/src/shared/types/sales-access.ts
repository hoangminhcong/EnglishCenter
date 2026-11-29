import type { StaffSession } from '../../modules/user/user.service.ts';
import { AppError } from '../errors/app-error.ts';
import type { PermissionScope } from './permission-scope.ts';

export type SalesAccess = { userId: string; departmentId: string; scopes: PermissionScope[] };
export function salesAccess(session: StaffSession, ...codes: string[]): SalesAccess {
  return {
    userId: session.user.id, departmentId: session.employee.departmentId,
    scopes: codes.flatMap(code => session.permissions.includes(code) && session.scopes[code] ? [session.scopes[code]] : [])
  };
}

export type SalesOwner = { owner_id: string | null; department_id: string | null; branch_id: string | null };
export function canAccess(access: SalesAccess, row: SalesOwner) {
  return access.scopes.some(s => s.type === 'ALL' || (s.type === 'TEAM' && row.department_id === access.departmentId) ||
    (s.type === 'BRANCH' && (s.scopeIds.includes(row.branch_id ?? '') || row.owner_id === access.userId)) ||
    (s.type === 'OWN' && row.owner_id === access.userId));
}
export function requireAccess(access: SalesAccess, row: SalesOwner) {
  if (!canAccess(access, row)) throw AppError.forbidden('Dữ liệu nằm ngoài phạm vi phụ trách.');
}
// Bind these four parameters first. Both CRM views expose the same ownership columns.
export const scopedRecords = `($1::boolean OR owner_id=$2::uuid OR department_id=$3::uuid OR branch_id=ANY($4::uuid[]))`;
export function scopeParams(access: SalesAccess) {
  return [access.scopes.some(s => s.type === 'ALL'), access.scopes.some(s => ['OWN', 'BRANCH'].includes(s.type)) ? access.userId : null,
  access.scopes.some(s => s.type === 'TEAM') ? access.departmentId : null, access.scopes.flatMap(s => s.type === 'BRANCH' ? s.scopeIds : [])];
}
export function checkBodyId(id: string, bodyId: string) {
  if (id !== bodyId) throw AppError.badRequest('ID trong nội dung phải trùng với URL.');
}
export function dbStatus(status: string) {
  return status.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
}

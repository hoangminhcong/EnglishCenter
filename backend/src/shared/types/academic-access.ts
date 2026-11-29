import { AppError } from '../errors/app-error.ts';
import { scopeParams, type SalesAccess, type SalesOwner } from './sales-access.ts';

// Academic branch assignments are bounded by branch even for profiles created by the actor.
export function academicParams(access: SalesAccess) {
  const params = scopeParams(access);
  params[1] = access.scopes.some(s => s.type === 'OWN') ? access.userId : null;
  return params;
}
export function requireAcademicAccess(access: SalesAccess, row: SalesOwner) {
  const allowed = access.scopes.some(s => s.type === 'ALL' ||
    (s.type === 'BRANCH' && s.scopeIds.includes(row.branch_id ?? '')) ||
    (s.type === 'OWN' && row.owner_id === access.userId) ||
    (s.type === 'TEAM' && row.department_id === access.departmentId));
  if (!allowed) throw AppError.forbidden('Dữ liệu nằm ngoài phạm vi phụ trách.');
}

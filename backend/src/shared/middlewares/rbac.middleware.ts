import type { RequestHandler } from 'express';
import { AppError } from '../errors/app-error.ts';

export function requirePermission(permission: string): RequestHandler {
  return (req, res, next) => {
    if (!req.auth) throw AppError.unauthorized();
    const session = req.auth.staffSession;
    const scope = session?.scopes[permission];
    if (!scope || !session?.permissions.includes(permission)) throw AppError.forbidden();
    res.locals.permissionScope = scope;
    next();
  };
}

// These operations administer a single catalog shared by all branches.
export function requireGlobalPermission(permission: string): RequestHandler[] {
  return [requirePermission(permission), (_req, res, next) => {
    if (res.locals.permissionScope.type !== 'ALL') throw AppError.forbidden('Thao tác cần quyền trên toàn trung tâm.');
    next();
  }];
}

// Reference lists contain shared course data and no branch- or user-owned records.
export function requireAnyPermission(...permissions: string[]): RequestHandler {
  return (req, _res, next) => {
    const session = req.auth?.staffSession;
    if (!permissions.some(code => session?.scopes[code] && session.permissions.includes(code))) {
      throw AppError.forbidden();
    }
    next();
  };
}

import type { Request, Response } from 'express';
import { AppError } from '../../shared/errors/app-error.ts';
import type { PermissionScope } from '../../shared/types/permission-scope.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as accounts from './staff-accounts.service.ts';

type StaffResponse = Response<unknown, { permissionScope: PermissionScope }>;
type TargetRequest = Request<{ id: string }>;

function actor(req: Request, res: StaffResponse): accounts.Actor {
  const session = req.auth?.staffSession;
  if (!session) throw AppError.forbidden();
  return {
    userId: session.user.id, departmentId: session.employee.departmentId,
    scope: res.locals.permissionScope, grantAdmin: session.scopes['accounts.grant_admin']
  };
}

export async function list(req: Request, res: StaffResponse) {
  sendSuccess(res, await accounts.listAccounts(actor(req, res)));
}
export async function roles(req: Request, res: StaffResponse) {
  sendSuccess(res, await accounts.listRoles(actor(req, res)));
}
export async function audit(req: Request, res: StaffResponse) {
  sendSuccess(res, await accounts.listAudit(actor(req, res)));
}
export function lookup(role: 'SALES' | 'TEACHER') {
  return async (req: Request, res: StaffResponse) => sendSuccess(res, await accounts.lookup(actor(req, res), role));
}
export async function create(req: Request, res: StaffResponse) {
  sendSuccess(res, await accounts.create(req.body, actor(req, res)), 'Đã tạo tài khoản nhân sự.', 201);
}
export async function update(req: TargetRequest, res: StaffResponse) {
  sendSuccess(res, await accounts.update(req.params.id, req.body, actor(req, res)));
}
export async function status(req: TargetRequest, res: StaffResponse) {
  sendSuccess(res, await accounts.changeStatus(req.params.id, req.body.status, req.body.reason, actor(req, res)));
}
export async function reset(req: TargetRequest, res: StaffResponse) {
  sendSuccess(res, await accounts.reset(req.params.id, req.body, actor(req, res)));
}
export async function activate(req: TargetRequest, res: StaffResponse) {
  sendSuccess(res, await accounts.resendInvite(req.params.id, actor(req, res)));
}

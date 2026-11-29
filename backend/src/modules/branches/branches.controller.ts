import type { Request, Response } from 'express';
import type { PermissionScope } from '../../shared/types/permission-scope.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import type { BranchInput, PublicBranchQuery } from './branches.schema.ts';
import * as branches from './branches.service.ts';

type StaffResponse = Response<unknown, { permissionScope: PermissionScope }>;

export async function listPublic(_req: Request, res: Response<unknown, { query: PublicBranchQuery }>) {
  sendSuccess(res, await branches.listPublic(res.locals.query.scope));
}

export async function listManaged(_req: Request, res: StaffResponse) {
  sendSuccess(res, await branches.listManaged(res.locals.permissionScope));
}

export async function create(req: Request<{}, unknown, BranchInput>, res: StaffResponse) {
  const branch = await branches.create(req.body, res.locals.permissionScope);
  sendSuccess(res, branch, 'Đã tạo cơ sở.', 201);
}

export async function update(req: Request<{ id: string }, unknown, BranchInput>, res: StaffResponse) {
  sendSuccess(res, await branches.update(req.params.id, req.body, res.locals.permissionScope));
}

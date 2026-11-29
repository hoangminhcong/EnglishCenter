import type { Request, Response } from 'express';
import { sendSuccess } from '../../shared/utils/response.ts';
import { salesAccess } from '../../shared/types/sales-access.ts';
import * as service from './sales-registrations.service.ts';

export async function list(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.registrations.view');
  sendSuccess(res, await service.list(access));
}

export async function detail(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.registrations.view');
  sendSuccess(res, await service.detail(req.params.id!, access));
}

export async function create(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.registrations.create');
  sendSuccess(res, await service.save(undefined, req.body, access), undefined, 201);
}

export async function update(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.registrations.update');
  sendSuccess(res, await service.save(req.params.id!, req.body, access));
}

export async function transition(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.registrations.update');
  sendSuccess(res, await service.transition(req.params.id!, req.body, access, salesAccess(req.auth!.staffSession!, 'sales.registrations.review')));
}

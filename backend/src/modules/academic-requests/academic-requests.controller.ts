import type { Request, Response } from 'express';
import { AppError } from '../../shared/errors/app-error.ts';
import { salesAccess } from '../../shared/types/sales-access.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as requests from './academic-requests.service.ts';

export async function support(req: Request, res: Response) {
  if (req.auth!.accountType !== 'STUDENT') throw AppError.forbidden();
  sendSuccess(res, await requests.support(req.auth!.userId, req.body), undefined, 201);
}
export async function list(req: Request, res: Response) {
  sendSuccess(res, await requests.list(salesAccess(req.auth!.staffSession!, 'student-status.view')));
}
export async function create(req: Request, res: Response) {
  sendSuccess(res, await requests.create(req.body, salesAccess(req.auth!.staffSession!, 'student-status.manage')), undefined, 201);
}
export async function transition(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await requests.transition(req.params.id, req.body, salesAccess(req.auth!.staffSession!, 'student-status.manage')));
}

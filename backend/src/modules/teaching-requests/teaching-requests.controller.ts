import type { Request, Response } from 'express';
import { salesAccess } from '../../shared/types/sales-access.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as teaching from './teaching-requests.service.ts';

export async function submit(req: Request, res: Response) {
  sendSuccess(res, await teaching.submit(req.body, salesAccess(req.auth!.staffSession!, 'teacher.schedule.request')), undefined, 201);
}
export async function cancel(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await teaching.cancel(req.params.id, salesAccess(req.auth!.staffSession!, 'teacher.schedule.request')));
}
export async function list(req: Request, res: Response) {
  sendSuccess(res, await teaching.list(salesAccess(req.auth!.staffSession!, 'classes.view')));
}
export async function review(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await teaching.review(req.params.id, req.body, salesAccess(req.auth!.staffSession!, 'classes.update')));
}

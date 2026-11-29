import type { Request, Response } from 'express';
import { salesAccess } from '../../shared/types/sales-access.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as overview from './academic-overview.service.ts';

export async function detail(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await overview.detail(req.params.id, salesAccess(req.auth!.staffSession!, 'classes.view')));
}
export async function dashboard(req: Request, res: Response) {
  sendSuccess(res, await overview.dashboard(salesAccess(req.auth!.staffSession!, 'academic.dashboard.view'), res.locals.query.today));
}
export async function studentDetail(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await overview.studentDetail(req.params.id, salesAccess(req.auth!.staffSession!, 'students.view')));
}

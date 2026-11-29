import type { Request, Response } from 'express';
import { sendSuccess } from '../../shared/utils/response.ts';
import { salesAccess } from '../../shared/types/sales-access.ts';
import * as service from './sales.service.ts';

export async function receiveInquiry(req: Request, res: Response) {
  sendSuccess(res, await service.receiveInquiry(req.body), undefined, 201);
}

export async function listLeads(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.leads.view');
  sendSuccess(res, await service.listLeads(access));
}

export async function detail(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.leads.view');
  sendSuccess(res, await service.detail(req.params.id!, access));
}

export async function createLead(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.leads.create');
  sendSuccess(res, await service.saveLead(undefined, req.body, access), undefined, 201);
}

export async function updateLead(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.leads.update');
  sendSuccess(res, await service.saveLead(req.params.id!, req.body, access));
}

export async function interest(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.leads.update');
  sendSuccess(res, await service.attachInterest(req.params.id!, req.body, access));
}

export async function leadStatus(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.leads.update');
  sendSuccess(res, await service.transition(req.params.id!, req.body, access, salesAccess(req.auth!.staffSession!, 'sales.leads.reopen')));
}

export async function duplicates(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.leads.create', 'sales.leads.update');
  sendSuccess(res, await service.duplicateWarnings(res.locals.query, access));
}

export async function consultation(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.consultations.create');
  sendSuccess(res, await service.addConsultation(req.body, access), undefined, 201);
}

export async function followUp(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.followups.create');
  sendSuccess(res, await service.addFollowUp(req.body, access), undefined, 201);
}

export async function followStatus(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.followups.update');
  sendSuccess(res, await service.finishFollow(req.params.id!, req.body.status, access));
}

export async function dashboard(req: Request<{ id?: string }>, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'sales.dashboard.view');
  sendSuccess(res, await service.dashboard(res.locals.query.period, access));
}

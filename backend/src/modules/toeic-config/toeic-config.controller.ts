import type { Request, Response } from 'express';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as config from './toeic-config.service.ts';
import type { ConversionInput, MilestoneInput, ScaleInput } from './toeic-config.schema.ts';

export async function listScales(_req: Request, res: Response) {
  sendSuccess(res, await config.listVersions('scales'));
}

export async function createScale(req: Request<object, unknown, ScaleInput>, res: Response) {
  sendSuccess(res, await config.createScale(req.body, req.auth!.userId), undefined, 201);
}

export async function activateScale(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await config.activateVersion('scales', req.params.id));
}

export async function listConversions(_req: Request, res: Response) {
  sendSuccess(res, await config.listVersions('conversions'));
}

export async function registerConversion(req: Request<object, unknown, ConversionInput>, res: Response) {
  const session = req.auth!.staffSession!;
  const canActivate = session.permissions.includes('toeic_config.activate') && session.scopes['toeic_config.activate']?.type === 'ALL';
  sendSuccess(res, await config.registerConversion(req.body, req.auth!.userId, canActivate), undefined, 201);
}

export async function activateConversion(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await config.activateVersion('conversions', req.params.id));
}

export async function listMilestones(_req: Request, res: Response) {
  sendSuccess(res, await config.listMilestones());
}

export async function saveMilestone(req: Request<{ id?: string }, unknown, MilestoneInput>, res: Response) {
  sendSuccess(res, await config.saveMilestone(req.params.id, req.body), undefined, req.params.id ? 200 : 201);
}

export async function lookup(_req: Request, res: Response) {
  sendSuccess(res, await config.lookup());
}

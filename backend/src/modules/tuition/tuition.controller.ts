import type { Request, Response } from 'express';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as tuition from './tuition.service.ts';
import type { PolicyInput, PolicyStatus } from './tuition.schema.ts';

export async function listManaged(_req: Request, res: Response) {
  sendSuccess(res, await tuition.listManaged());
}
export async function listEffective(_req: Request, res: Response) {
  sendSuccess(res, await tuition.listEffective());
}
export async function save(req: Request<{ id?: string }, unknown, PolicyInput>, res: Response) {
  const policy = await tuition.save(req.params.id, req.body, req.auth!);
  sendSuccess(res, policy, undefined, req.params.id ? 200 : 201);
}
export async function setStatus(req: Request<{ id: string }, unknown, { status: PolicyStatus }>, res: Response) {
  sendSuccess(res, await tuition.setStatus(req.params.id, req.body.status, req.auth!));
}

import type { Request, Response } from 'express';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as combos from './course-combos.service.ts';
import type { ComboInput } from './course-combos.schema.ts';

export async function list(_req: Request, res: Response) {
  sendSuccess(res, await combos.list());
}

export async function get(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await combos.get(req.params.id));
}

export async function save(req: Request<{ id?: string }, unknown, ComboInput>, res: Response) {
  sendSuccess(res, await combos.save(req.params.id, req.body), undefined, req.params.id ? 200 : 201);
}

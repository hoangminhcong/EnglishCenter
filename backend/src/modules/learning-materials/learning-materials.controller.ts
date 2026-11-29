import type { Request, Response } from 'express';
import { salesAccess } from '../../shared/types/sales-access.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as materials from './learning-materials.service.ts';
import type { Material } from './learning-materials.schema.ts';

export async function list(req: Request, res: Response) {
  sendSuccess(res, await materials.list(salesAccess(req.auth!.staffSession!, 'materials.view')));
}
export async function save(req: Request<{ id?: string }, unknown, Material>, res: Response) {
  const id = req.params.id;
  const session = req.auth!.staffSession!;
  const saved = await materials.save(id, req.body, salesAccess(session, id ? 'materials.update' : 'materials.create'),
    salesAccess(session, 'materials.publish'));
  sendSuccess(res, saved, undefined, id ? 200 : 201);
}

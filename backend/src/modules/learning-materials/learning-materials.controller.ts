import type { Request, Response } from 'express';
import { contentAccess } from '../../shared/types/content-access.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as materials from './learning-materials.service.ts';
import type { Material } from './learning-materials.schema.ts';

export async function list(req: Request, res: Response) {
  sendSuccess(res, await materials.list(contentAccess(req.auth!.staffSession!, 'materials.view')));
}
export async function save(req: Request<{ id?: string }, unknown, Material>, res: Response) {
  const id = req.params.id;
  const session = req.auth!.staffSession!;
  const saved = await materials.save(id, req.body, contentAccess(session, id ? 'materials.update' : 'materials.create'),
    contentAccess(session, 'materials.publish'));
  sendSuccess(res, saved, undefined, id ? 200 : 201);
}

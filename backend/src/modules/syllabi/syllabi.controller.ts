import type { Request, Response } from 'express';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as syllabi from './syllabi.service.ts';
import type { SessionInput, SyllabusInput } from './syllabi.schema.ts';

export async function list(_req: Request, res: Response) {
  sendSuccess(res, await syllabi.list());
}
export async function create(req: Request<object, unknown, SyllabusInput>, res: Response) {
  sendSuccess(res, await syllabi.create(req.body, req.auth!.userId), undefined, 201);
}
export async function saveSession(req: Request<{ id: string }, unknown, SessionInput>, res: Response) {
  sendSuccess(res, await syllabi.saveSession(req.params.id, req.body, req.auth!.userId));
}
export async function activate(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await syllabi.activate(req.params.id, req.auth!.userId));
}

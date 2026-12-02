import type { Request, Response } from 'express';
import { contentAccess } from '../../shared/types/content-access.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as exercises from './study-exercises.service.ts';
import type { Exercise, Submission } from './study-exercises.schema.ts';

export async function publicExercise(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await exercises.publicExercise(req.params.id));
}
export async function submit(req: Request<{ id: string }, unknown, Submission>, res: Response) {
  sendSuccess(res, await exercises.submit(req.params.id, req.body, req.auth?.userId));
}
export async function list(req: Request, res: Response) {
  sendSuccess(res, await exercises.list(contentAccess(req.auth!.staffSession!, 'study_zone.view')));
}
export async function detail(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await exercises.managedExercise(req.params.id, contentAccess(req.auth!.staffSession!, 'study_zone.view')));
}
export async function save(req: Request<{ id?: string }, unknown, Exercise>, res: Response) {
  const id = req.params.id;
  const session = req.auth!.staffSession!;
  const write = contentAccess(session, id ? 'study_zone.update' : 'study_zone.create');
  const saved = await exercises.save(id, req.body, write, contentAccess(session, 'study_zone.publish'));
  sendSuccess(res, saved, undefined, id ? 200 : 201);
}

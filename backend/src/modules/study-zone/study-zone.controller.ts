import type { Request, Response } from 'express';
import { sendSuccess } from '../../shared/utils/response.ts';
import { contentAccess } from '../../shared/types/content-access.ts';
import * as zone from './study-zone.service.ts';
import type { Topic, CategoryMeta } from './study-zone.schema.ts';

export async function publicTopics(_req: Request, res: Response) {
  res.set('Cache-Control', 'no-store');
  sendSuccess(res, await zone.publicTopics(res.locals.query.category));
}
export async function categories(req: Request, res: Response) {
  sendSuccess(res, await zone.categories(contentAccess(req.auth!.staffSession!, 'study_zone.view')));
}
export async function updateCategory(req: Request<{ slug: string }, unknown, CategoryMeta>, res: Response) {
  sendSuccess(res, await zone.updateCategory(req.params.slug, req.body, contentAccess(req.auth!.staffSession!, 'study_zone.update')));
}
export async function topics(req: Request, res: Response) {
  sendSuccess(res, await zone.topics(contentAccess(req.auth!.staffSession!, 'study_zone.view')));
}
export async function saveTopic(req: Request<{ id?: string }, unknown, Topic>, res: Response) {
  const id = req.params.id, session = req.auth!.staffSession!;
  const result = await zone.saveTopic(id, req.body, contentAccess(session, id ? 'study_zone.update' : 'study_zone.create'), contentAccess(session, 'study_zone.publish'));
  sendSuccess(res, result, undefined, id ? 200 : 201);
}

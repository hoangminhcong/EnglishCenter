import type { Request, Response } from 'express';
import { contentAccess } from '../../shared/types/content-access.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as cms from './cms.service.ts';

type StaffRequest = Request<{ id?: string }>;
type Section = 'news' | 'jobs' | 'achievements';
export const list = (kind: Section) => async (req: Request, res: Response) => {
  sendSuccess(res, await cms.managed(kind, contentAccess(req.auth!.staffSession!, kind + '.view')));
};
export const save = (kind: Section) => async (req: StaffRequest, res: Response) => {
  const id = req.params.id, session = req.auth!.staffSession!;
  const grants = { write: contentAccess(session, kind + (id ? '.update' : '.create')), publish: contentAccess(session, kind + '.publish') };
  sendSuccess(res, await cms.save(id, req.body, grants), undefined, id ? 200 : 201);
};
export async function revoke(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await cms.revoke(req.params.id, req.body.reasonNote, contentAccess(req.auth!.staffSession!, 'achievements.publish')));
}
export async function center(_req: Request, res: Response) { sendSuccess(res, await cms.managedCenter()); }
export async function updateCenter(req: Request, res: Response) { sendSuccess(res, await cms.updateCenter(req.body, req.auth!.userId)); }
export async function publicCenter(_req: Request, res: Response) { sendSuccess(res, await cms.publicCenter()); }
export async function honors(_req: Request, res: Response) {
  res.set('Cache-Control', 'no-store');
  sendSuccess(res, await cms.publicAchievements());
}
export async function news(req: StaffRequest, res: Response) { sendSuccess(res, await cms.publicNews(req.params.id)); }
export async function jobs(req: StaffRequest, res: Response) { sendSuccess(res, await cms.publicJobs(req.params.id)); }
export async function articles(req: Request<{ slug?: string }>, res: Response) {
  res.set('Cache-Control', 'no-store');
  sendSuccess(res, await cms.articles(res.locals.query, req.params.slug));
}

import type { Request, Response } from 'express';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as courses from './courses.service.ts';
import type { CourseContentInput, CourseInput, CourseStatus } from './courses.schema.ts';

export async function listPublic(_req: Request, res: Response) {
  sendSuccess(res, await courses.listPublic(res.locals.query.featured));
}
export async function getPublic(req: Request<{ slug: string }>, res: Response) {
  sendSuccess(res, await courses.getPublic(req.params.slug));
}
export async function listManaged(_req: Request, res: Response) {
  sendSuccess(res, await courses.listManaged());
}
export async function listLookup(_req: Request, res: Response) {
  sendSuccess(res, await courses.listLookup());
}
export async function save(req: Request<{ id?: string }, unknown, CourseInput>, res: Response) {
  const session = req.auth?.staffSession;
  const canPublish = session?.scopes['courses.publish']?.type === 'ALL' && session.permissions.includes('courses.publish');
  const course = await courses.save(req.params.id, req.body, canPublish);
  sendSuccess(res, course, undefined, req.params.id ? 200 : 201);
}
export async function setStatus(req: Request<{ id: string }, unknown, { status: CourseStatus }>, res: Response) {
  sendSuccess(res, await courses.setStatus(req.params.id, req.body.status));
}

export async function getContent(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await courses.getContent(req.params.id));
}

export async function saveContent(req: Request<{ id: string }, unknown, CourseContentInput>, res: Response) {
  sendSuccess(res, await courses.saveContent(req.params.id, req.body));
}

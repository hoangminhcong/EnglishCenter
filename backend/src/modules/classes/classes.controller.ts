import type { Request, Response } from 'express';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as classes from './classes.service.ts';
import type { ClassInput } from './classes.schema.ts';

function access(req: Request, ...codes: string[]): classes.Access {
  const session = req.auth!.staffSession!;
  return { permissions: codes.flatMap(code => session.permissions.includes(code) && session.scopes[code] ? [session.scopes[code]] : []) };
}
export async function publicSchedules(_req: Request, res: Response) {
  sendSuccess(res, await classes.publicSchedules(res.locals.query));
}
export async function staffSchedules(req: Request, res: Response) {
  sendSuccess(res, await classes.staffSchedules(access(req, 'training.view')));
}
export async function actual(req: Request, res: Response) {
  sendSuccess(res, await classes.actualClasses(access(req, 'training.view')));
}
export async function centerClasses(req: Request, res: Response) {
  sendSuccess(res, await classes.offerings(access(req, 'training.view', 'materials.create', 'materials.update'), false));
}
export async function schedules(req: Request, res: Response) {
  sendSuccess(res, await classes.offerings(access(req, 'training.view'), true));
}
export async function save(req: Request<{ id?: string }, unknown, ClassInput>, res: Response) {
  const id = req.params.id;
  sendSuccess(res, await classes.save(id, req.body, access(req, 'training.manage')), undefined, id ? 200 : 201);
}

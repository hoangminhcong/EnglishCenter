import type { Request, Response } from 'express';
import { contentAccess } from '../../shared/types/content-access.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as tests from './test-authoring.service.ts';
import type { DraftInput, SaveInput, Status } from './test-authoring.schema.ts';

function access(req: Pick<Request, 'auth'>, permission: string) {
  return contentAccess(req.auth!.staffSession!, permission);
}
export async function list(req: Request, res: Response) {
  sendSuccess(res, await tests.list(access(req, 'tests.view')));
}
export async function detail(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await tests.detail(req.params.id, access(req, 'tests.view')));
}
export async function create(req: Request<object, unknown, DraftInput>, res: Response) {
  sendSuccess(res, await tests.create(req.body, access(req, 'tests.create')), undefined, 201);
}
export async function save(req: Request<{ id: string }, unknown, SaveInput>, res: Response) {
  sendSuccess(res, await tests.save(req.params.id, req.body, access(req, 'tests.update')));
}
export async function clone(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await tests.clone(req.params.id, access(req, 'tests.create')), undefined, 201);
}
export async function workingDraft(req: Request<{ id: string }>, res: Response) {
  sendSuccess(res, await tests.workingDraft(req.params.id, req.method === 'DELETE', access(req, 'tests.update')));
}
export async function publish(req: Request<{ id: string }, unknown, { changeNote: string; expectedUpdatedAt?: string }>, res: Response) {
  sendSuccess(res, await tests.changeStatus(req.params.id, 'published', access(req, 'tests.publish'), req.body));
}
export async function status(req: Request<{ id: string }, unknown, { status: Status }>, res: Response) {
  sendSuccess(res, await tests.changeStatus(req.params.id, req.body.status, access(req, 'tests.publish')));
}

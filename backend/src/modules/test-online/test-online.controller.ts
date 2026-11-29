import type { Request, Response } from 'express';
import { nodeEnv } from '../../config/env.ts';
import { hashToken } from '../../shared/utils/crypto.ts';
import { parseCookies, sendSuccess } from '../../shared/utils/response.ts';
import type { ExamOwner } from '../../shared/types/exam-session.ts';
import * as exams from './test-online.service.ts';

const cookie = 'ec_guest_session';
function owner(req: Request): ExamOwner {
  if (req.auth) return { userId: req.auth.userId };
  const token = parseCookies(req.headers.cookie)[cookie];
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? { guestHash: hashToken(token) } : {};
}
type IdRequest = Request<{ id: string }>;
export async function list(_req: Request, res: Response) { sendSuccess(res, await exams.list()); }
export async function slug(req: Request<{ slug: string }>, res: Response) { sendSuccess(res, await exams.bySlug(req.params.slug)); }
export async function version(req: IdRequest, res: Response) { sendSuccess(res, await exams.byVersion(req.params.id, owner(req))); }
export async function resume(req: Request, res: Response) { sendSuccess(res, await exams.resume(res.locals.query.testSlug, owner(req))); }
export async function start(req: Request, res: Response) {
  const { attempt, guestToken } = await exams.start(req.body, owner(req));
  if (guestToken) res.cookie(cookie, guestToken, { httpOnly: true, secure: nodeEnv === 'production', sameSite: 'lax', path: '/' });
  sendSuccess(res, attempt, undefined, 201);
}
export async function current(req: IdRequest, res: Response) { sendSuccess(res, (await exams.current(req.params.id, owner(req))).attempt); }
export async function progress(req: IdRequest, res: Response) { sendSuccess(res, await exams.progress(req.params.id, owner(req), req.body)); }
export async function submit(req: IdRequest, res: Response) { sendSuccess(res, await exams.submit(req.params.id, owner(req), req.body.reason)); }
export async function result(req: IdRequest, res: Response) { sendSuccess(res, await exams.result(req.params.id, owner(req))); }
export async function discard(req: IdRequest, res: Response) {
  await exams.discard(req.params.id, owner(req));
  res.sendStatus(204);
}
export async function history(req: Request, res: Response) { sendSuccess(res, await exams.history(owner(req), res.locals.query)); }
export async function detail(req: IdRequest, res: Response) { sendSuccess(res, await exams.detail(req.params.id, owner(req))); }

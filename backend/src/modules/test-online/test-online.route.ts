import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../../shared/errors/app-error.ts';
import { extractRequestToken, requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { validateBody, validateQuery } from '../../shared/middlewares/validate.middleware.ts';
import { startBody, progressBody, submitBody, discardBody, historyQuery, resumeQuery } from './test-online.schema.ts';
import * as controller from './test-online.controller.ts';

export const testOnlineRouter = Router();
const optionalAuth: RequestHandler = (req, res, next) => extractRequestToken(req) ? requireAuth(req, res, next) : next();
testOnlineRouter.use(['/tests', '/test-attempts', '/test-history'], (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
testOnlineRouter.param('id', (_req, _res, next, id) => next(z.uuid().safeParse(id).success ? undefined : AppError.notFound()));
testOnlineRouter.get('/tests', controller.list);
testOnlineRouter.get('/tests/id/:id', optionalAuth, controller.version);
testOnlineRouter.get('/tests/:slug', controller.slug);
testOnlineRouter.use(['/test-attempts', '/test-history'], optionalAuth);
testOnlineRouter.get('/test-attempts/in-progress', validateQuery(resumeQuery), controller.resume);
testOnlineRouter.post('/test-attempts/start', validateBody(startBody), controller.start);
testOnlineRouter.get('/test-attempts/:id', controller.current);
testOnlineRouter.patch('/test-attempts/:id/progress', validateBody(progressBody), controller.progress);
testOnlineRouter.post('/test-attempts/:id/submit', validateBody(submitBody), controller.submit);
testOnlineRouter.post('/test-attempts/:id/discard', validateBody(discardBody), controller.discard);
testOnlineRouter.get('/test-attempts/:id/result', controller.result);
testOnlineRouter.get('/test-history', validateQuery(historyQuery), controller.history);
testOnlineRouter.get('/test-history/:id', controller.detail);

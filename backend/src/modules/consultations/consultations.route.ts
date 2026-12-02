import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requireGlobalPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { limitRequests } from '../../shared/middlewares/rate-limit.middleware.ts';
import { validateBody, validateQuery } from '../../shared/middlewares/validate.middleware.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import { inboxQuery, intakeBody } from './consultations.schema.ts';
import { receive, list } from './consultations.service.ts';

export const consultationsRouter = Router();
consultationsRouter.post('/public/consultations', limitRequests(10, 15 * 60_000), validateBody(intakeBody),
  async (req, res) => { sendSuccess(res, await receive(req.body), undefined, 201); });
consultationsRouter.get('/staff/consultations', requireAuth, ...requireGlobalPermission('consultations.view'),
  validateQuery(inboxQuery),
  async (_req, res) => { sendSuccess(res, await list(res.locals.query.page, res.locals.query.q, res.locals.query.source)); });

import { Router } from 'express';
import { AppError } from '../../shared/errors/app-error.ts';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import { overview } from './student-portal.service.ts';

export const studentPortalRouter = Router();
studentPortalRouter.get('/students/me/portal-overview', requireAuth, async (req, res) => {
  if (req.auth!.accountType !== 'STUDENT') throw AppError.forbidden();
  sendSuccess(res, await overview(req.auth!.userId));
});

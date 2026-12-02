import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requireGlobalPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateQuery } from '../../shared/middlewares/validate.middleware.ts';
import { directoryQuery } from '../../shared/utils/directory-page.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import { listStudents } from './student-accounts.repository.ts';

const query = directoryQuery.extend({
  status: z.enum(['ACTIVE', 'PENDING_ACTIVATION', 'LOCKED', 'DISABLED', 'PASSWORD_RESET_REQUIRED']).optional(),
});

export const studentAccountsRouter = Router();
studentAccountsRouter.get('/staff/student-accounts', requireAuth, ...requireGlobalPermission('student_accounts.view'),
  validateQuery(query), async (_req, res) => {
    const { page, q, status } = res.locals.query;
    sendSuccess(res, await listStudents(page, q, status));
  });

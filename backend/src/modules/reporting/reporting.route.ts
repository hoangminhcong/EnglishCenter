import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requireGlobalPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateQuery } from '../../shared/middlewares/validate.middleware.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import { dashboardQuery, summaryQuery } from './reporting.schema.ts';
import { dashboard, summary } from './reporting.service.ts';

export const reportingRouter = Router();
reportingRouter.get('/staff/dashboard/overview', requireAuth, ...requireGlobalPermission('dashboard.view'), validateQuery(dashboardQuery),
  async (_req, res) => { sendSuccess(res, await dashboard(res.locals.query)); });
reportingRouter.get('/staff/reports/summary', requireAuth, ...requireGlobalPermission('reports.view'), validateQuery(summaryQuery),
  async (_req, res) => { sendSuccess(res, await summary(res.locals.query)); });

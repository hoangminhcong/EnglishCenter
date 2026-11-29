import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateQuery } from '../../shared/middlewares/validate.middleware.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import { dashboardQuery, summaryQuery } from './reporting.schema.ts';
import { dashboard, summary } from './reporting.service.ts';

export const reportingRouter = Router();
reportingRouter.get('/staff/dashboard/overview', requireAuth, requirePermission('dashboard.view'), validateQuery(dashboardQuery),
  async (req, res) => { sendSuccess(res, await dashboard(res.locals.query, req.auth!.staffSession!)); });
reportingRouter.get('/staff/reports/summary', requireAuth, requirePermission('reports.view'), validateQuery(summaryQuery),
  async (req, res) => { sendSuccess(res, await summary(res.locals.query, req.auth!.staffSession!)); });

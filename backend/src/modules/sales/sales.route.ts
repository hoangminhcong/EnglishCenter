import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission, requireAnyPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateQuery, validateBody } from '../../shared/middlewares/validate.middleware.ts';
import * as schema from './sales.schema.ts';
import * as controller from './sales.controller.ts';
import { limitRequests } from '../../shared/middlewares/rate-limit.middleware.ts';

export const intakeRouter = Router();
intakeRouter.post('/', limitRequests(10, 15 * 60_000), validateBody(schema.intakeBody), controller.receiveInquiry);

export const salesRouter = Router();
salesRouter.use(requireAuth);
salesRouter.get('/dashboard', requirePermission('sales.dashboard.view'), validateQuery(schema.periodQuery), controller.dashboard);
salesRouter.get('/leads', requirePermission('sales.leads.view'), controller.listLeads);
salesRouter.post('/leads', requirePermission('sales.leads.create'), validateBody(schema.createLeadBody), controller.createLead);
salesRouter.get('/leads/duplicates', requireAnyPermission('sales.leads.create', 'sales.leads.update'), validateQuery(schema.duplicateQuery), controller.duplicates);
salesRouter.get('/leads/:id', requirePermission('sales.leads.view'), controller.detail);
salesRouter.patch('/leads/:id', requirePermission('sales.leads.update'), validateBody(schema.updateLeadBody), controller.updateLead);
salesRouter.post('/leads/:id/status', requirePermission('sales.leads.update'), validateBody(schema.leadStatusBody), controller.leadStatus);
salesRouter.post('/leads/:id/course-interest', requirePermission('sales.leads.update'), validateBody(schema.interestBody), controller.interest);
salesRouter.post('/consultations', requirePermission('sales.consultations.create'), validateBody(schema.consultationBody), controller.consultation);
salesRouter.post('/follow-ups', requirePermission('sales.followups.create'), validateBody(schema.followUpBody), controller.followUp);
salesRouter.patch('/follow-ups/:id/status', requirePermission('sales.followups.update'), validateBody(schema.followStatusBody), controller.followStatus);

import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission, requireAnyPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody } from '../../shared/middlewares/validate.middleware.ts';
import { registrationBody, transitionBody } from './sales-registrations.schema.ts';
import * as controller from './sales-registrations.controller.ts';

export const registrationsRouter = Router();
registrationsRouter.use(requireAuth);
registrationsRouter.get('/', requirePermission('sales.registrations.view'), controller.list);
registrationsRouter.post('/', requirePermission('sales.registrations.create'), validateBody(registrationBody), controller.create);
registrationsRouter.get('/:id', requirePermission('sales.registrations.view'), controller.detail);
registrationsRouter.put('/:id', requirePermission('sales.registrations.update'), validateBody(registrationBody), controller.update);
registrationsRouter.post('/:id/status', requireAnyPermission('sales.registrations.update', 'sales.registrations.review'), validateBody(transitionBody), controller.transition);

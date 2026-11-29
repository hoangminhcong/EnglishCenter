import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requireAnyPermission, requireGlobalPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody } from '../../shared/middlewares/validate.middleware.ts';
import { policyBody, policyStatusBody } from './tuition.schema.ts';
import * as controller from './tuition.controller.ts';

export const tuitionRouter = Router();
tuitionRouter.use(requireAuth);
tuitionRouter.get('/', requireGlobalPermission('tuition.view'), controller.listManaged);
tuitionRouter.get('/lookup', requireAnyPermission('tuition.view', 'sales.courses.view', 'finance.receivables.view'),
  controller.listEffective);
tuitionRouter.post('/', requireGlobalPermission('tuition.create'), validateBody(policyBody), controller.save);
tuitionRouter.put('/:id', requireGlobalPermission('tuition.update'), validateBody(policyBody), controller.save);
tuitionRouter.patch('/:id/status', requireGlobalPermission('tuition.update'), validateBody(policyStatusBody), controller.setStatus);

import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requireAnyPermission, requireGlobalPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody } from '../../shared/middlewares/validate.middleware.ts';
import { conversionBody, milestoneBody, scaleBody } from './toeic-config.schema.ts';
import * as controller from './toeic-config.controller.ts';

export const toeicConfigRouter = Router();
const view = requireGlobalPermission('toeic_config.view');
const create = requireGlobalPermission('toeic_config.create');
const activate = requireGlobalPermission('toeic_config.activate');

toeicConfigRouter.use(requireAuth);
toeicConfigRouter.get('/scales', view, controller.listScales);
toeicConfigRouter.post('/scales', create, validateBody(scaleBody), controller.createScale);
toeicConfigRouter.post('/scales/:id/activate', activate, controller.activateScale);
toeicConfigRouter.get('/conversions', view, controller.listConversions);
toeicConfigRouter.post('/conversions', create, validateBody(conversionBody), controller.registerConversion);
toeicConfigRouter.post('/conversions/:id/activate', activate, controller.activateConversion);
toeicConfigRouter.get('/milestones', view, controller.listMilestones);
toeicConfigRouter.post('/milestones', create, validateBody(milestoneBody), controller.saveMilestone);
toeicConfigRouter.put('/milestones/:id', requireGlobalPermission('toeic_config.update'), validateBody(milestoneBody), controller.saveMilestone);
toeicConfigRouter.get('/lookup', requireAnyPermission('toeic_config.view', 'sales.courses.view',
  'sales.registrations.view', 'grades.view', 'tests.view'), controller.lookup);

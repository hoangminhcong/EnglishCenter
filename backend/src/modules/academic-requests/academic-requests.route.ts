import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody } from '../../shared/middlewares/validate.middleware.ts';
import * as schema from './academic-requests.schema.ts';
import * as controller from './academic-requests.controller.ts';

export const academicRequestsRouter = Router();
academicRequestsRouter.post('/support-requests', requireAuth, validateBody(schema.supportBody), controller.support);
const route = '/staff/academic/student-requests';
academicRequestsRouter.get(route, requireAuth, requirePermission('student-status.view'), controller.list);
academicRequestsRouter.post(route, requireAuth, requirePermission('student-status.manage'), validateBody(schema.createBody), controller.create);
academicRequestsRouter.post(route + '/:id/status', requireAuth, requirePermission('student-status.manage'), validateBody(schema.transitionBody), controller.transition);

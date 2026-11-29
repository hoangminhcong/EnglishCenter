import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody } from '../../shared/middlewares/validate.middleware.ts';
import * as schema from './teaching-requests.schema.ts';
import * as controller from './teaching-requests.controller.ts';

export const teachingRequestsRouter = Router();
const teacher = '/staff/teacher/teaching-requests';
const academic = '/staff/academic/teaching-requests';
teachingRequestsRouter.post(teacher, requireAuth, requirePermission('teacher.schedule.request'), validateBody(schema.submitBody), controller.submit);
teachingRequestsRouter.post(teacher + '/:id/cancel', requireAuth, requirePermission('teacher.schedule.request'), controller.cancel);
teachingRequestsRouter.get(academic, requireAuth, requirePermission('classes.view'), controller.list);
teachingRequestsRouter.post(academic + '/:id/review', requireAuth, requirePermission('classes.update'), validateBody(schema.reviewBody), controller.review);

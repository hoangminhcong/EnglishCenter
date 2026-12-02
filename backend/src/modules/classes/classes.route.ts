import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission, requireAnyPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateQuery, validateBody } from '../../shared/middlewares/validate.middleware.ts';
import * as controller from './classes.controller.ts';
import { classBody, scheduleQuery } from './classes.schema.ts';

export const classesRouter = Router();
classesRouter.get('/public/schedules', validateQuery(scheduleQuery), controller.publicSchedules);
classesRouter.get('/public/schedules/references', validateQuery(scheduleQuery.pick({ month: true })), controller.publicScheduleReferences);
classesRouter.get('/staff/training/classes', requireAuth, requirePermission('training.view'), controller.actual);
classesRouter.get('/staff/training/public-schedules', requireAuth, requirePermission('training.view'), controller.staffSchedules);
classesRouter.get('/staff/training/center-classes', requireAuth, requireAnyPermission('training.view', 'sales.classes.view',
  'materials.create', 'materials.update'), controller.centerClasses);
classesRouter.get('/staff/academic/classes', requireAuth, requirePermission('classes.view'), controller.academic);
classesRouter.post('/staff/academic/classes', requireAuth, requirePermission('classes.create'), validateBody(classBody), controller.save);
classesRouter.put('/staff/academic/classes/:id', requireAuth, requirePermission('classes.update'), validateBody(classBody), controller.save);

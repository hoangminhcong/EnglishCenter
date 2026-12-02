import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission, requireAnyPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateQuery, validateBody } from '../../shared/middlewares/validate.middleware.ts';
import * as controller from './classes.controller.ts';
import { classBody, scheduleQuery } from './classes.schema.ts';

export const classesRouter = Router();
classesRouter.get('/public/schedules', validateQuery(scheduleQuery), controller.publicSchedules);
classesRouter.get('/staff/training/classes', requireAuth, requirePermission('training.view'), controller.actual);
classesRouter.get('/staff/training/public-schedules', requireAuth, requirePermission('training.view'), controller.staffSchedules);
classesRouter.get('/staff/training/center-classes', requireAuth, requireAnyPermission('training.view',
  'materials.create', 'materials.update'), controller.centerClasses);
classesRouter.get('/staff/training/schedules', requireAuth, requirePermission('training.view'), controller.schedules);
classesRouter.post('/staff/training/schedules', requireAuth, requirePermission('training.manage'), validateBody(classBody), controller.save);
classesRouter.put('/staff/training/schedules/:id', requireAuth, requirePermission('training.manage'), validateBody(classBody), controller.save);

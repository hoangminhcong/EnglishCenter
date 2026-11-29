import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateQuery } from '../../shared/middlewares/validate.middleware.ts';
import { queueQuery } from '../academic/academic.service.ts';
import * as controller from './academic-overview.controller.ts';

export const academicOverviewRouter = Router();
academicOverviewRouter.get('/staff/academic/students/:id', requireAuth, requirePermission('students.view'), controller.studentDetail);
academicOverviewRouter.get('/staff/academic/classes/:id', requireAuth, requirePermission('classes.view'), controller.detail);
academicOverviewRouter.get('/staff/academic/dashboard', requireAuth, requirePermission('academic.dashboard.view'), validateQuery(queueQuery), controller.dashboard);

import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requireAnyPermission, requireGlobalPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody, validateQuery } from '../../shared/middlewares/validate.middleware.ts';
import { courseBody, courseStatusBody, publicCourseQuery } from './courses.schema.ts';
import * as controller from './courses.controller.ts';

export const coursesRouter = Router();
coursesRouter.get('/public/courses', validateQuery(publicCourseQuery), controller.listPublic);
coursesRouter.get('/public/courses/:slug', controller.getPublic);

const staff = Router();
staff.use(requireAuth);
staff.get('/', requireGlobalPermission('courses.view'), controller.listManaged);
staff.get('/lookup', requireAnyPermission('courses.view', 'sales.courses.view', 'classes.view', 'students.view',
  'class-placement.view', 'course-content.view', 'finance.receivables.view', 'finance.reports.view',
  'materials.create', 'materials.update'), controller.listLookup);
staff.post('/', requireGlobalPermission('courses.create'), validateBody(courseBody), controller.save);
staff.put('/:id', requireGlobalPermission('courses.update'), validateBody(courseBody), controller.save);
staff.patch('/:id/status', requireGlobalPermission('courses.publish'), validateBody(courseStatusBody), controller.setStatus);
coursesRouter.use('/staff/courses', staff);

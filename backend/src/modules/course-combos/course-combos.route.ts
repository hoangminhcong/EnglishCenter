import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requireGlobalPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody } from '../../shared/middlewares/validate.middleware.ts';
import * as controller from './course-combos.controller.ts';
import { comboBody } from './course-combos.schema.ts';

export const courseCombosRouter = Router();
courseCombosRouter.use(requireAuth);
courseCombosRouter.get('/', requireGlobalPermission('courses.view'), controller.list);
courseCombosRouter.get('/:id', requireGlobalPermission('courses.view'), controller.get);
courseCombosRouter.post('/', requireGlobalPermission('courses.create'), validateBody(comboBody), controller.save);
courseCombosRouter.put('/:id', requireGlobalPermission('courses.update'), validateBody(comboBody), controller.save);

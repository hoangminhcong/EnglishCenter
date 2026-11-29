import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody } from '../../shared/middlewares/validate.middleware.ts';
import { materialBody } from './learning-materials.schema.ts';
import * as controller from './learning-materials.controller.ts';

export const materialsRouter = Router();
materialsRouter.use(requireAuth);
materialsRouter.get('/', requirePermission('materials.view'), controller.list);
materialsRouter.post('/', requirePermission('materials.create'), validateBody(materialBody), controller.save);
materialsRouter.put('/:id', requirePermission('materials.update'), validateBody(materialBody), controller.save);

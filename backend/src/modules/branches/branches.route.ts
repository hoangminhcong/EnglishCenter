import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody, validateQuery } from '../../shared/middlewares/validate.middleware.ts';
import { branchBody, publicBranchQuery } from './branches.schema.ts';
import * as controller from './branches.controller.ts';

export const branchesRouter = Router();
branchesRouter.get('/public/branches', validateQuery(publicBranchQuery), controller.listPublic);

const staff = Router();
staff.use(requireAuth);
staff.get('/', requirePermission('branches.view'), controller.listManaged);
staff.post('/', requirePermission('branches.create'), validateBody(branchBody), controller.create);
staff.put('/:id', requirePermission('branches.update'), validateBody(branchBody), controller.update);
branchesRouter.use('/staff/cms/branches', staff);

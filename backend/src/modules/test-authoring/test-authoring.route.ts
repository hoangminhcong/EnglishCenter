import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody } from '../../shared/middlewares/validate.middleware.ts';
import { createBody, publishBody, saveBody, statusBody } from './test-authoring.schema.ts';
import * as controller from './test-authoring.controller.ts';

export const testAuthoringRouter = Router();
testAuthoringRouter.use(requireAuth, (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
const view = requirePermission('tests.view');
const create = requirePermission('tests.create');
const update = requirePermission('tests.update');
const publish = requirePermission('tests.publish');
testAuthoringRouter.get('/', view, controller.list);
testAuthoringRouter.get('/:id', view, controller.detail);
testAuthoringRouter.post('/', create, validateBody(createBody), controller.create);
testAuthoringRouter.put('/:id', update, validateBody(saveBody), controller.save);
testAuthoringRouter.post('/:id/clone', create, controller.clone);
testAuthoringRouter.post('/:id/working-draft', update, controller.workingDraft);
testAuthoringRouter.delete('/:id/working-draft', update, controller.workingDraft);
testAuthoringRouter.post('/:id/publish', publish, validateBody(publishBody), controller.publish);
testAuthoringRouter.patch('/:id/status', publish, validateBody(statusBody), controller.status);

import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requireGlobalPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody } from '../../shared/middlewares/validate.middleware.ts';
import { sessionBody, syllabusBody } from './syllabi.schema.ts';
import * as controller from './syllabi.controller.ts';

export const syllabiRouter = Router();
const edit = requireGlobalPermission('course-content.update');
syllabiRouter.use(requireAuth);
syllabiRouter.get('/', requireGlobalPermission('course-content.view'), controller.list);
syllabiRouter.post('/', edit, validateBody(syllabusBody), controller.create);
syllabiRouter.put('/:id/sessions', edit, validateBody(sessionBody), controller.saveSession);
syllabiRouter.post('/:id/activate', edit, validateBody(z.strictObject({}).optional()), controller.activate);

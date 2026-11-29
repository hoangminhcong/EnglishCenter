import { Router } from 'express';
import { extractRequestToken, requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody } from '../../shared/middlewares/validate.middleware.ts';
import { exerciseBody, submissionBody } from './study-exercises.schema.ts';
import * as controller from './study-exercises.controller.ts';

export const studyExercisesRouter = Router();
const practice = Router();
practice.get('/:id', controller.publicExercise);
practice.post('/:id/submit', (req, res, next) => extractRequestToken(req) ? requireAuth(req, res, next) : next(),
  validateBody(submissionBody), controller.submit);
const staff = Router();
staff.get('/', requirePermission('study_zone.view'), controller.list);
staff.get('/:id', requirePermission('study_zone.view'), controller.detail);
staff.post('/', requirePermission('study_zone.create'), validateBody(exerciseBody), controller.save);
staff.put('/:id', requirePermission('study_zone.update'), validateBody(exerciseBody), controller.save);
studyExercisesRouter.use(['/public/study-zone/exercises', '/staff/learning/study-zone/exercises'], (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
studyExercisesRouter.use('/public/study-zone/exercises', practice);
studyExercisesRouter.use('/staff/learning/study-zone/exercises', requireAuth, staff);

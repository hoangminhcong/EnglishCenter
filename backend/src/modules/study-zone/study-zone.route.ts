import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission, requireGlobalPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody, validateQuery } from '../../shared/middlewares/validate.middleware.ts';
import { topicsQuery, categoryBody, topicBody } from './study-zone.schema.ts';
import * as controller from './study-zone.controller.ts';

export const studyZoneRouter = Router();
studyZoneRouter.get('/public/study-zone/topics', validateQuery(topicsQuery), controller.publicTopics);
const staff = Router();
staff.get('/categories', requirePermission('study_zone.view'), controller.categories);
staff.put('/categories/:slug', requireGlobalPermission('study_zone.update'), validateBody(categoryBody), controller.updateCategory);
staff.get('/topics', requirePermission('study_zone.view'), controller.topics);
staff.post('/topics', requirePermission('study_zone.create'), validateBody(topicBody), controller.saveTopic);
staff.put('/topics/:id', requirePermission('study_zone.update'), validateBody(topicBody), controller.saveTopic);
studyZoneRouter.use('/staff/learning/study-zone', requireAuth, staff);

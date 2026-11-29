import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission, requireGlobalPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody, validateQuery } from '../../shared/middlewares/validate.middleware.ts';
import * as schema from './cms.schema.ts';
import * as c from './cms.controller.ts';

export const cmsRouter = Router();
const staff = Router();
staff.use(requireAuth);
staff.get('/center-info', requirePermission('center_info.view'), c.center);
staff.put('/center-info', requireGlobalPermission('center_info.update'), validateBody(schema.centerBody), c.updateCenter);
for (const [section, body] of [['news', schema.newsBody], ['jobs', schema.jobBody], ['achievements', schema.achievementBody]] as const) {
  staff.get('/' + section, requirePermission(section + '.view'), c.list(section));
  staff.post('/' + section, requirePermission(section + '.create'), validateBody<unknown>(body), c.save(section));
  staff.put('/' + section + '/:id', requirePermission(section + '.update'), validateBody<unknown>(body), c.save(section));
}
staff.post('/achievements/:id/revoke-consent', requirePermission('achievements.publish'), validateBody(schema.revokeBody), c.revoke);
cmsRouter.use('/staff/cms', staff);
cmsRouter.get('/public/center-info', c.publicCenter);
cmsRouter.get('/public/achievements', c.honors);
cmsRouter.get(['/public/news', '/public/news/:id'], c.news);
cmsRouter.get(['/public/careers', '/public/careers/:id'], c.jobs);
cmsRouter.get(['/public/articles', '/public/articles/:slug'], validateQuery(schema.articleQuery), c.articles);

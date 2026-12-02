import { Router } from 'express';
import { authRouter } from '../modules/auth/auth.route.js';
import { branchesRouter } from '../modules/branches/branches.route.ts';
import { coursesRouter } from '../modules/courses/courses.route.ts';
import { cmsRouter } from '../modules/cms/cms.route.ts';
import { materialsRouter } from '../modules/learning-materials/learning-materials.route.ts';
import { studyExercisesRouter } from '../modules/study-exercises/study-exercises.route.ts';
import { studyZoneRouter } from '../modules/study-zone/study-zone.route.ts';
import { testAuthoringRouter } from '../modules/test-authoring/test-authoring.route.ts';
import { testOnlineRouter } from '../modules/test-online/test-online.route.ts';
import { tuitionRouter } from '../modules/tuition/tuition.route.ts';
import { toeicConfigRouter } from '../modules/toeic-config/toeic-config.route.ts';
import { classesRouter } from '../modules/classes/classes.route.ts';
import { consultationsRouter } from '../modules/consultations/consultations.route.ts';
import { reportingRouter } from '../modules/reporting/reporting.route.ts';

import { studentAccountsRouter } from '../modules/student-accounts/student-accounts.route.ts';

export const router = Router();

router.use('/auth', authRouter);
router.use(branchesRouter);
router.use(cmsRouter);
router.use('/staff/learning/materials', materialsRouter);
router.use(studyExercisesRouter);
router.use(studyZoneRouter);
router.use('/staff/learning/tests', testAuthoringRouter);
router.use('/public', testOnlineRouter);
router.use(coursesRouter);
router.use('/staff/tuition-policies', tuitionRouter);
router.use('/staff/config/toeic', toeicConfigRouter);
router.use(classesRouter);
router.use(consultationsRouter);
router.use(studentAccountsRouter);
router.use(reportingRouter);

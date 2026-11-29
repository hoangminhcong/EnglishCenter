import { Router } from 'express';
import { authRouter } from '../modules/auth/auth.route.js';
import { branchesRouter } from '../modules/branches/branches.route.ts';
import { coursesRouter } from '../modules/courses/courses.route.ts';
import { tuitionRouter } from '../modules/tuition/tuition.route.ts';
import { toeicConfigRouter } from '../modules/toeic-config/toeic-config.route.ts';
import { classesRouter } from '../modules/classes/classes.route.ts';
import { salesRouter, intakeRouter } from '../modules/sales/sales.route.ts';
import { registrationsRouter } from '../modules/sales-registrations/sales-registrations.route.ts';
import { syllabiRouter } from '../modules/syllabi/syllabi.route.ts';
import { academicRouter } from '../modules/academic/academic.route.ts';
import { staffAccountsRouter } from '../modules/staff-accounts/staff-accounts.route.ts';

export const router = Router();

router.use('/auth', authRouter);
router.use(branchesRouter);
router.use(coursesRouter);
router.use('/staff/tuition-policies', tuitionRouter);
router.use('/staff/config/toeic', toeicConfigRouter);
router.use(classesRouter);
router.use('/public/consultations', intakeRouter);
router.use('/staff/sales/registrations', registrationsRouter);
router.use('/staff/sales', salesRouter);
router.use('/staff/academic/course-syllabi', syllabiRouter);
router.use('/staff/academic', academicRouter);
router.use('/staff', staffAccountsRouter);

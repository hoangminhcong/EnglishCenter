import { Router } from 'express';
import { limitRequests } from '../../shared/middlewares/rate-limit.middleware.ts';
import { requireAuth } from '../../shared/middlewares/auth.middleware.js';
import { validateBody } from '../../shared/middlewares/validate.middleware.js';
import * as authController from './auth.controller.js';
import { changePasswordSchema, firstPasswordSchema, loginBodySchema, registerStudentBodySchema,
  forgotPasswordSchema, resetPasswordSchema, updateProfileSchema } from './auth.schema.ts';

export const authRouter = Router();

authRouter.post('/login', validateBody(loginBodySchema), authController.login);
authRouter.post('/register', validateBody(registerStudentBodySchema), authController.register);
authRouter.get('/me', requireAuth, authController.me);
authRouter.post('/logout', authController.logout);
authRouter.get('/me/profile', requireAuth, authController.myProfile);
authRouter.patch('/me/profile', requireAuth, validateBody(updateProfileSchema), authController.updateProfile);
authRouter.post('/change-password', requireAuth, validateBody(changePasswordSchema), authController.changePassword);
authRouter.post('/first-login-password', validateBody(firstPasswordSchema), authController.firstLogin);
authRouter.post('/reset-password', limitRequests(20, 15 * 60_000), validateBody(resetPasswordSchema), authController.resetPassword);
authRouter.post('/forgot-password', limitRequests(5, 15 * 60_000), validateBody(forgotPasswordSchema), authController.forgotPassword);

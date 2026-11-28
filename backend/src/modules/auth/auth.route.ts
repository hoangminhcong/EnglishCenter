import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.js';
import { validateBody } from '../../shared/middlewares/validate.middleware.js';
import * as authController from './auth.controller.js';
import { loginBodySchema, registerStudentBodySchema } from './auth.schema.js';

export const authRouter = Router();

// [ĐĂNG NHẬP - Bước 1] Nhận POST /api/v1/auth/login -> validate body bằng loginBodySchema (sai trả 422) -> gọi controller.login
authRouter.post('/login', validateBody(loginBodySchema), authController.login);

// [ĐĂNG KÝ - Bước 1] Nhận POST /api/v1/auth/register -> validate 6 trường bằng registerStudentBodySchema
//  (sai trả 422) -> gọi controller.register
authRouter.post('/register', validateBody(registerStudentBodySchema), authController.register);

// [ĐĂNG NHẬP - Bước 6] Kiểm tra phiên đăng nhập qua cookie/Bearer token (requireAuth) rồi trả thông tin học viên
authRouter.get('/me', requireAuth, authController.me);

authRouter.post('/logout', authController.logout);

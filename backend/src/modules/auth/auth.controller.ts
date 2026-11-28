import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../shared/errors/app-error.js';
import { extractRequestToken } from '../../shared/middlewares/auth.middleware.js';
import {
  clearSessionCookie,
  sendSuccess,
  setSessionCookie,
} from '../../shared/utils/response.js';
import type { LoginBody, RegisterStudentBody } from './auth.schema.js';
import * as authService from './auth.service.js';



export async function register(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // [ĐĂNG KÝ - Bước 2] Lấy dữ liệu đã validate từ req.body và giao cho authService tạo tài khoản học viên
    const body = req.body as RegisterStudentBody;
    const user = await authService.registerStudentPortal(body);
    const message = 'Đăng ký tài khoản thành công. Bạn có thể đăng nhập ngay.';

    // [ĐĂNG KÝ - Bước 6] Trả HTTP 201 kèm thông tin user vừa tạo (không cấp cookie, user đăng nhập ở bước kế tiếp)
    sendSuccess(
      res,
      {
        success: true,
        message,
        user,
      },
      message,
      201,
    );
  } catch (err) {
    next(err);
  }
}






export async function login(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // [ĐĂNG NHẬP - Bước 2] Lấy dữ liệu đã validate kèm IP và User-Agent để chuyển xuống service xử lý
    const body = req.body as LoginBody;
    const result = await authService.loginStudentPortal(body, {
      ipAddress: req.ip,
      userAgent: req.header('user-agent'),
    });

    // [ĐĂNG NHẬP - Bước 5a] Nếu là tài khoản nhân sự đăng nhập nhầm cổng -> xóa cookie (nếu có) và báo chuyển hướng sang Staff Portal
    if (result.kind === 'portal_redirect') {
      clearSessionCookie(res);
      sendSuccess(res, result.data, result.data.outcome);
      return;
    }

    // [ĐĂNG NHẬP - Bước 5b] Gắn token phiên vào cookie HttpOnly rồi trả thông tin phiên về cho frontend
    setSessionCookie(res, result.rawToken, result.cookieMaxAgeMs);
    sendSuccess(res, result.data, 'Đăng nhập thành công.');
  } catch (err) {
    next(err);
  }
}
export async function me(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // [ĐĂNG NHẬP - Bước 6.3] Dùng req.auth do middleware requireAuth gắn sẵn để dựng DTO trả cho GET /auth/me
    if (!req.auth) {
      throw AppError.unauthorized();
    }
    const session = authService.getStudentMeSession(req.auth);
    sendSuccess(res, session, 'Khôi phục phiên đăng nhập thành công.');
  } catch (err) {
    next(err);
  }
}













export async function logout(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawToken = extractRequestToken(req);
    await authService.logoutByRawToken(rawToken);
    clearSessionCookie(res);
    sendSuccess(res, { loggedOut: true }, 'Đăng xuất thành công.');
  } catch (err) {
    next(err);
  }
}

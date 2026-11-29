import type { NextFunction, Request, Response } from 'express';
import { staffOrigins } from '../../config/env.ts';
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
    const portal = staffOrigins.includes(req.header('origin') ?? '') ? 'STAFF' : 'CLIENT';
    const result = await authService.login(body, portal, {
      ipAddress: req.ip,
      userAgent: req.header('user-agent'),
    });

    // Sai cổng hoặc cần đổi mật khẩu lần đầu: trả hướng dẫn trước khi cấp phiên.
    if (result.kind !== 'authenticated') {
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
    const session = authService.getMe(req.auth);
    sendSuccess(res, session, 'Khôi phục phiên đăng nhập thành công.');
  } catch (err) {
    next(err);
  }
}

// Express 5 forwards rejected async handlers to the shared error handler.
export async function myProfile(req: Request, res: Response) {
  if (req.auth?.accountType !== 'STAFF') throw AppError.forbidden();
  sendSuccess(res, await authService.getStaffBundle(req.auth.userId));
}

export async function updateProfile(req: Request, res: Response) {
  if (!req.auth) throw AppError.unauthorized();
  sendSuccess(res, await authService.updateStaffProfile(req.auth, req.body.phone));
}

export async function firstLogin(req: Request, res: Response) {
  const result = await authService.completeFirstLogin(req.body, { ipAddress: req.ip, userAgent: req.header('user-agent') });
  setSessionCookie(res, result.rawToken, result.cookieMaxAgeMs);
  sendSuccess(res, { session: result.data.session, accessToken: result.rawToken });
}

export async function changePassword(req: Request, res: Response) {
  if (!req.auth) throw AppError.unauthorized();
  await authService.changePassword(req.auth, req.body);
  sendSuccess(res, { success: true, message: 'Đổi mật khẩu thành công.' });
}

export async function resetPassword(req: Request, res: Response) {
  await authService.resetPassword(req.body);
  sendSuccess(res, { success: true, message: 'Đặt lại mật khẩu thành công.' });
}

export async function forgotPassword(req: Request, res: Response) {
  await authService.forgotPassword(req.body.email);
  sendSuccess(res, { success: true, message: 'Nếu email phù hợp, hướng dẫn đặt lại mật khẩu sẽ được gửi tới hộp thư.' });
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

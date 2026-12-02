import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.js';
import type { AuthenticatedContext } from '../../shared/types/express.js';
import {
  generateOpaqueToken,
  meetsStaffPasswordPolicy,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../../shared/utils/crypto.js';
import * as userService from '../user/user.service.js';
import type { UserIdentityRecord, ScopeType } from '../user/user.service.ts';
import { STAFF_ROLE_DEFAULTS } from '../../shared/constants/roles.ts';
import * as authRepository from './auth.repository.js';
import { sendPasswordLink } from '../mail/mail.service.ts';
import { logger } from '../../config/logger.ts';
import type {
  AuthenticatedClientSessionDto,
  ChangePassword,
  FirstPassword,
  ResetPassword,
  LoginBody,
  RegisteredStudentUserDto,
  RegisterStudentBody,
} from './auth.schema.js';

const REMEMBER_ME_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SHORT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_STUDENT_LANDING_ROUTE = '/student/dashboard';

type RequestMeta = { ipAddress?: string; userAgent?: string };
const scopeRank: Record<ScopeType, number> = { OWN: 1, TEAM: 2, BRANCH: 3, ALL: 4 };

function assertAccountCanAuthenticate(identity: UserIdentityRecord): void {
  if (!identity.isActive || identity.status === 'LOCKED' || identity.status === 'DISABLED') {
    throw AppError.forbidden('Tài khoản của bạn hiện đang bị khóa hoặc tạm ngừng truy cập.');
  }

  if (identity.status === 'PENDING_ACTIVATION') {
    throw AppError.forbidden('Tài khoản của bạn đang chờ kích hoạt.');
  }
}

export function buildClientSessionDto(
  identity: Pick<
    UserIdentityRecord,
    | 'id'
    | 'username'
    | 'displayName'
    | 'email'
    | 'phone'
    | 'status'
    | 'avatarUrl'
    | 'createdAt'
    | 'lastLoginAt'
  >,
): AuthenticatedClientSessionDto {
  return {
    user: {
      id: identity.id,
      username: identity.username,
      displayName: identity.displayName,
      email: identity.email,
      phone: identity.phone,
      status: identity.status,
      ...(identity.avatarUrl ? { avatarUrl: identity.avatarUrl } : {}),
      createdAt: identity.createdAt,
      lastLoginAt: identity.lastLoginAt,
    },
    accountType: 'STUDENT',
    portal: 'CLIENT',
    role: 'STUDENT',
    permissions: [],
    defaultLandingRoute: DEFAULT_STUDENT_LANDING_ROUTE,
  };
}

export async function getStaffBundle(userId: string, db: DbClient = pool) {
  const profile = await userService.getStaffProfile(userId, db);
  const grants = await userService.getStaffGrants(userId, db);
  const role = grants[0]?.role;
  if (!profile || !role) throw AppError.forbidden('Tài khoản chưa có hồ sơ hoặc vai trò nhân sự hoạt động.');
  const { account, employee } = profile;
  const scopes: Record<string, { type: ScopeType; scopeIds: string[] }> = {};
  for (const grant of grants) {
    if (!grant.permission) continue;
    // Sales selects shared offerings while its customer records retain the assigned scope.
    const sharedCatalog = grant.role === 'SALES' && grant.type === 'OWN' &&
      ['sales.courses.view', 'sales.classes.view'].includes(grant.permission);
    const effectiveType = sharedCatalog ? 'ALL' : grant.type;
    const current = scopes[grant.permission];
    if (!current || scopeRank[effectiveType] > scopeRank[current.type]) {
      scopes[grant.permission] = { type: effectiveType, scopeIds: sharedCatalog ? [] : grant.scopeIds };
    } else if (current.type === effectiveType) {
      current.scopeIds = [...new Set([...current.scopeIds, ...grant.scopeIds])];
    }
  }
  const session = {
    user: {
      id: account.id,
      username: account.username,
      displayName: employee.fullName,
      email: account.email,
      status: account.status,
      lastLoginAt: account.lastLoginAt,
    },
    accountType: 'STAFF' as const,
    portal: 'STAFF' as const,
    role,
    roles: [...new Set(grants.map(grant => grant.role))],
    employee,
    permissions: Object.keys(scopes),
    scopes,
    defaultLandingRoute: STAFF_ROLE_DEFAULTS[role].defaultLandingRoute,
  };
  return { account, employee, session };
}

async function issueSession(identity: UserIdentityRecord, remember: boolean, meta: RequestMeta, db: DbClient) {
  // [ĐĂNG NHẬP - Bước 4.1] Sinh token phiên ngẫu nhiên (opaque token) và tính thời hạn theo tùy chọn rememberMe
  const rawToken = generateOpaqueToken();
  const ttl = remember ? REMEMBER_ME_TTL_MS : SHORT_SESSION_TTL_MS;
  // [ĐĂNG NHẬP - Bước 4.2] Băm token rồi lưu phiên vào bảng auth_sessions
  await authRepository.insertSession({
    userId: identity.id, tokenHash: hashToken(rawToken), expiresAt: new Date(Date.now() + ttl), ...meta,
  }, db);
  // [ĐĂNG NHẬP - Bước 4.3] Ghi nhận thời điểm đăng nhập cuối (last_login_at) của tài khoản
  const lastLoginAt = await userService.recordLoginTimestamp(identity.id, db);
  // [ĐĂNG NHẬP - Bước 5a] Dựng DTO phiên (STAFF hoặc STUDENT/CLIENT) trả về cho controller
  const session = identity.accountType === 'STAFF'
    ? (await getStaffBundle(identity.id, db)).session
    : buildClientSessionDto({ ...identity, lastLoginAt });
  return {
    kind: 'authenticated' as const, rawToken, cookieMaxAgeMs: remember ? ttl : undefined,
    data: { outcome: 'AUTHENTICATED' as const, session, accessToken: rawToken },
  };
}

export async function login(input: LoginBody, portal: 'CLIENT' | 'STAFF', meta: RequestMeta, db: DbClient = pool) {
  // [ĐĂNG NHẬP - Bước 3.1] Tìm tài khoản theo username/email và đối chiếu mật khẩu đã băm
  // Hai cổng dùng cùng định danh. Chỉ cấp phiên khi loại tài khoản khớp cổng đăng nhập.
  const candidate = await userService.findByIdentifier(input.identifier, db);
  const invalidCredentials = () => AppError.unauthorized('Tên đăng nhập hoặc mật khẩu không chính xác.');
  if (!candidate || !await verifyPassword(input.password, candidate.passwordHash)) throw invalidCredentials();

  return inTransaction(async client => {
    // [ĐĂNG NHẬP - Bước 3.2] Khóa dòng tài khoản trong transaction và kiểm tra trạng thái hoạt động (ACTIVE)
    const identity = await userService.findByIdForUpdate(candidate.id, client);
    if (!identity || identity.passwordHash !== candidate.passwordHash) throw invalidCredentials();
    assertAccountCanAuthenticate(identity);
    // [ĐĂNG NHẬP - Bước 3.3] Kiểm tra loại tài khoản có khớp cổng đăng nhập (CLIENT vs STAFF); nếu lệch trả PORTAL_REDIRECT_REQUIRED
    const targetPortal = identity.accountType === 'STAFF' ? 'STAFF' : 'CLIENT';
    if (targetPortal !== portal) {
      return {
        kind: 'portal_redirect' as const,
        data: {
          outcome: 'PORTAL_REDIRECT_REQUIRED' as const,
          accountType: identity.accountType,
          targetPortal,
          username: identity.username,
          displayName: identity.displayName,
          message: targetPortal === 'STAFF' ? 'Vui lòng đăng nhập Cổng Nhân sự.' : 'Vui lòng đăng nhập Cổng Học viên.',
        },
      };
    }
    // [ĐĂNG NHẬP - Bước 3.4] Nếu tài khoản phải đổi mật khẩu lần đầu (STAFF), tạo PASSWORD_CHALLENGE thay vì cấp phiên
    if (identity.mustChangePassword || identity.status === 'PASSWORD_RESET_REQUIRED') {
      if (identity.accountType !== 'STAFF') throw AppError.forbidden('Vui lòng đặt lại mật khẩu để tiếp tục.');
      await getStaffBundle(identity.id, client);
      const challengeId = generateOpaqueToken();
      await authRepository.insertSession({ userId: identity.id, tokenHash: hashToken(challengeId),
        type: 'PASSWORD_CHALLENGE', expiresAt: new Date(Date.now() + 10 * 60_000), ...meta }, client);
      return {
        kind: 'challenge' as const,
        data: {
          outcome: 'PASSWORD_RESET_REQUIRED' as const,
          challengeId,
          userId: identity.id,
          username: identity.username,
          displayName: identity.displayName,
          email: identity.email,
          message: 'Vui lòng đổi mật khẩu trước khi tiếp tục.',
        },
      };
    }
    // [ĐĂNG NHẬP - Bước 4] Đạt tất cả điều kiện -> tạo phiên đăng nhập và trả token về controller
    return issueSession(identity, input.rememberMe, meta, client);
  }, db);
}

export function loginStudentPortal(input: LoginBody, meta: RequestMeta = {}) {
  return login(input, 'CLIENT', meta);
}

export async function registerStudentPortal(
  input: RegisterStudentBody,
  db: DbClient = pool,
): Promise<RegisteredStudentUserDto> {
  // Băm mật khẩu trước khi lấy khóa và mở giao dịch tạo hồ sơ học viên.
  const passwordHash = await hashPassword(input.password);
  const created = await userService.createStudentAccount({
    fullName: input.fullName, username: input.username, email: input.email, phone: input.phone, passwordHash,
  }, db);

  return {
    id: created.id,
    username: created.username,
    fullName: created.displayName,
    email: created.email,
    phone: created.phone,
    role: 'student',
    accountType: 'STUDENT',
    portal: 'CLIENT',
    accountStatus: created.status,
    defaultLandingRoute: DEFAULT_STUDENT_LANDING_ROUTE,
    ...(created.avatarUrl ? { avatarUrl: created.avatarUrl } : {}),
    createdAt: created.createdAt,
  };
}

export async function verifyAccessToken(rawToken: string): Promise<AuthenticatedContext> {
  // [ĐĂNG NHẬP - Bước 6.2] Băm token nhận được -> tra phiên còn hạn, chưa thu hồi trong auth_sessions -> kiểm tra user đang ACTIVE
  const tokenHash = hashToken(rawToken);
  const activeSession = await authRepository.findValidSessionByTokenHash(tokenHash);
  if (!activeSession) {
    throw AppError.unauthorized('Phiên đăng nhập đã hết hạn hoặc không hợp lệ.');
  }

  const identity = await userService.findById(activeSession.userId);
  if (!identity) {
    throw AppError.unauthorized('Không tìm thấy tài khoản của phiên đăng nhập.');
  }

  if (!identity.isActive || identity.status !== 'ACTIVE' || identity.mustChangePassword) {
    throw AppError.unauthorized('Tài khoản hiện không ở trạng thái hoạt động.');
  }

  const staffSession = identity.accountType === 'STAFF' ? (await getStaffBundle(identity.id)).session : undefined;
  return {
    sessionId: activeSession.sessionId,
    rawToken,
    userId: identity.id,
    username: identity.username,
    email: identity.email,
    displayName: identity.displayName,
    phone: identity.phone,
    ...(identity.avatarUrl ? { avatarUrl: identity.avatarUrl } : {}),
    accountType: identity.accountType,
    status: identity.status,
    role: staffSession?.role ?? identity.role,
    staffSession,
    createdAt: identity.createdAt,
    lastLoginAt: identity.lastLoginAt,
  };
}

// [ĐĂNG NHẬP - Bước 6.3a] Dựng lại thông tin phiên học viên cho GET /auth/me (chặn tài khoản STAFF)
export function getStudentMeSession(auth: AuthenticatedContext): AuthenticatedClientSessionDto {
  if (auth.accountType !== 'STUDENT') {
    throw AppError.forbidden('Tài khoản nhân sự không truy cập Cổng Học viên.');
  }

  return buildClientSessionDto({
    id: auth.userId,
    username: auth.username,
    displayName: auth.displayName,
    email: auth.email,
    phone: auth.phone,
    status: auth.status,
    avatarUrl: auth.avatarUrl ?? null,
    createdAt: auth.createdAt,
    lastLoginAt: auth.lastLoginAt,
  });
}

export async function logoutByRawToken(rawToken: string | undefined, db: DbClient = pool): Promise<void> {
  if (!rawToken) {
    return;
  }
  const tokenHash = hashToken(rawToken);
  await authRepository.revokeSessionByTokenHash(tokenHash, db);
}

export function getMe(auth: AuthenticatedContext) {
  return auth.staffSession ?? getStudentMeSession(auth);
}

export async function updateStaffProfile(auth: AuthenticatedContext, phone: string, db: DbClient = pool) {
  if (auth.accountType !== 'STAFF') throw AppError.forbidden();
  return inTransaction(async client => {
    await userService.updateOwnPhone(auth.userId, phone, client);
    return getStaffBundle(auth.userId, client);
  }, db);
}

async function writePassword(identity: UserIdentityRecord, password: string, keepSessionId: string | null,
  isFirst: boolean, db: DbClient) {
  if (identity.accountType === 'STAFF' && !meetsStaffPasswordPolicy(password)) {
    throw AppError.validation('Mật khẩu nhân sự cần chữ hoa, chữ thường, số và ký tự đặc biệt.',
      [{ field: 'newPassword', message: 'Mật khẩu chưa đủ độ phức tạp.' }]);
  }
  if (await verifyPassword(password, identity.passwordHash)) {
    throw AppError.badRequest('Mật khẩu mới phải khác mật khẩu hiện tại.');
  }
  await userService.replacePassword(identity.id, await hashPassword(password), isFirst, db);
  await authRepository.revokeCredentials(identity.id, keepSessionId, db);
}

export async function changePassword(auth: AuthenticatedContext, input: ChangePassword, db: DbClient = pool) {
  return inTransaction(async client => {
    const identity = await userService.findByIdForUpdate(auth.userId, client);
    if (!identity || identity.status !== 'ACTIVE' || !identity.isActive || identity.mustChangePassword ||
        !await authRepository.findValidSessionByTokenHash(hashToken(auth.rawToken), client)) throw AppError.unauthorized();
    if (!await verifyPassword(input.currentPassword, identity.passwordHash)) {
      throw AppError.badRequest('Mật khẩu hiện tại không chính xác.');
    }
    await writePassword(identity, input.newPassword, auth.sessionId, false, client);
  }, db);
}

async function consumeCredential(raw: string, type: 'PASSWORD_CHALLENGE' | 'PASSWORD_RESET' | 'INVITE', db: DbClient) {
  const hash = hashToken(raw);
  const userId = await authRepository.passwordTokenOwner(hash, type, db);
  const identity = userId && await userService.findByIdForUpdate(userId, db);
  if (!identity || !await authRepository.consumePasswordToken(hash, type, db) || !identity.isActive ||
      !(type === 'INVITE' ? identity.accountType === 'STAFF' && identity.status === 'PENDING_ACTIVATION' :
        ['ACTIVE', 'PASSWORD_RESET_REQUIRED'].includes(identity.status))) {
    throw AppError.badRequest('Liên kết hoặc yêu cầu đổi mật khẩu đã hết hiệu lực.');
  }
  return identity;
}

export async function completeFirstLogin(input: FirstPassword, meta: RequestMeta, db: DbClient = pool) {
  return inTransaction(async client => {
    const identity = await consumeCredential(input.challengeId, 'PASSWORD_CHALLENGE', client);
    if (identity.accountType !== 'STAFF' || (!identity.mustChangePassword && identity.status !== 'PASSWORD_RESET_REQUIRED')) {
      throw AppError.badRequest('Tài khoản không có yêu cầu đổi mật khẩu lần đầu.');
    }
    if (!await verifyPassword(input.currentPassword, identity.passwordHash)) {
      throw AppError.badRequest('Mật khẩu hiện tại không chính xác.');
    }
    await writePassword(identity, input.newPassword, null, true, client);
    return issueSession(identity, false, meta, client);
  }, db);
}

export async function resetPassword(input: ResetPassword, db: DbClient = pool) {
  return inTransaction(async client => {
    const invite = input.token.startsWith('invite.');
    const identity = await consumeCredential(input.token, invite ? 'INVITE' : 'PASSWORD_RESET', client);
    await writePassword(identity, input.newPassword, null, invite, client);
  }, db);
}

export async function sendStaffInvite(userId: string, recipient: string, db: DbClient = pool) {
  const token = 'invite.' + generateOpaqueToken();
  await inTransaction(async client => {
    await authRepository.revokeCredentials(userId, null, client);
    await authRepository.insertSession({ userId, tokenHash: hashToken(token), type: 'INVITE',
      expiresAt: new Date(Date.now() + 24 * 60 * 60_000) }, client);
    await sendPasswordLink(recipient, token, 'invite');
  }, db);
}

export function revokeAccountSessions(userId: string, db: DbClient = pool) {
  return authRepository.revokeCredentials(userId, null, db);
}

export async function forgotPassword(email: string) {
  // Keep account existence private, including during a mail transport outage.
  try {
    await requestStudentPasswordReset(email, (recipient, token) => sendPasswordLink(recipient, token, 'reset'));
  } catch {
    logger.error('Failed to process student password recovery');
  }
}

export async function requestStudentPasswordReset(
  email: string, deliver: (recipient: string, token: string) => Promise<void>, db: DbClient = pool,
) {
  const candidate = await userService.findByIdentifier(email, db);
  if (!candidate || candidate.accountType !== 'STUDENT') return;
  const token = generateOpaqueToken();
  const tokenHash = hashToken(token);
  const recipient = await inTransaction(async client => {
    const identity = await userService.findByIdForUpdate(candidate.id, client);
    if (!identity || identity.email.toLowerCase() !== email.trim().toLowerCase() || !identity.isActive ||
        !['ACTIVE', 'PASSWORD_RESET_REQUIRED'].includes(identity.status)) return;
    await authRepository.insertSession({
      userId: identity.id, tokenHash, type: 'PASSWORD_RESET', expiresAt: new Date(Date.now() + 30 * 60_000),
    }, client);
    return identity.email;
  }, db);
  if (recipient) {
    try {
      await deliver(recipient, token);
    } catch (error) {
      await authRepository.consumePasswordToken(tokenHash, 'PASSWORD_RESET', db);
      throw error;
    }
  }
}

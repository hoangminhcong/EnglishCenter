import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.js';
import * as userRepository from './user.repository.js';
import type { CreateStudentInput, UserIdentityRecord } from './user.schema.js';
export { existsByUsername, getStaffGrants, getStaffProfile, lockAccount, lockRegistrationIdentifiers } from './user.repository.ts';
export type { StaffRole, StaffSession, ScopeType, UserIdentityRecord } from './user.schema.ts';

export async function findByIdForUpdate(userId: string, db: DbClient = pool) {
  await userRepository.lockAccount(userId, db);
  return userRepository.findIdentityById(userId, db);
}

export async function updateOwnPhone(userId: string, phone: string, db: DbClient = pool) {
  await inTransaction(async client => {
    if (!await userRepository.updateOwnPhone(userId, phone, client)) throw AppError.forbidden();
    await userRepository.recordOwnAction(userId, 'OWN_PROFILE_UPDATED', 'Cập nhật số điện thoại cá nhân.', client);
  }, db);
}

export async function replacePassword(userId: string, passwordHash: string, isFirst: boolean, db: DbClient = pool) {
  await inTransaction(async client => {
    await userRepository.setPassword(userId, passwordHash, client);
    await userRepository.recordOwnAction(userId, isFirst ? 'FIRST_LOGIN_PASSWORD_CHANGED' : 'OWN_PASSWORD_CHANGED',
      'Đã đổi mật khẩu.', client);
  }, db);
}

/** Tìm kiếm thông tin định danh tài khoản (kèm hồ sơ và vai trò) theo username hoặc email. */
export async function findByIdentifier(
  identifier: string,
  db: DbClient = pool,
): Promise<UserIdentityRecord | null> {
  // [ĐĂNG NHẬP - Bước 3.1a] Gọi repository tìm user theo username hoặc email
  return userRepository.findIdentityByIdentifier(identifier, db);
}

/** Tìm kiếm thông tin định danh tài khoản theo userId (dùng khi xác thực phiên hoặc nạp lại user sau khi tạo). */
export async function findById(
  userId: string,
  db: DbClient = pool,
): Promise<UserIdentityRecord | null> {
  // [ĐĂNG NHẬP - Bước 6.2b / ĐĂNG KÝ - Bước 5.4] Truy vấn thông tin user đầy đủ theo UUID
  return userRepository.findIdentityById(userId, db);
}

/** Tạo trọn bộ tài khoản học viên mới (user_accounts + student_profiles + user_role_assignments). */
export async function createStudentAccount(
  input: CreateStudentInput,
  db: DbClient = pool,
): Promise<UserIdentityRecord> {
  return inTransaction(async client => {
    await userRepository.lockRegistrationIdentifiers(input.username, input.email, client);
    if (await userRepository.existsByUsername(input.username, client)) {
      throw AppError.conflict('Tên đăng nhập này đã được sử dụng. Vui lòng chọn tên đăng nhập khác.');
    }
    if (await userRepository.existsByEmail(input.email, client)) {
      throw AppError.conflict('Địa chỉ email này đã được đăng ký trong hệ thống.');
    }
    // Tạo tài khoản, hồ sơ và vai trò STUDENT trên cùng kết nối đã khóa định danh.
    const prereqs = await userRepository.ensureDefaultStudentPrerequisites(client);
    const userId = await userRepository.insertStudentAccountBundle(input, prereqs, client);
    const created = await userRepository.findIdentityById(userId, client);
    if (!created) throw new Error('Failed to load newly created student identity');
    return created;
  }, db);
}

/** Cập nhật thời điểm đăng nhập gần nhất (last_login_at) và trả về chuỗi ISO. */
export async function recordLoginTimestamp(
  userId: string,
  db: DbClient = pool,
): Promise<string> {
  // [ĐĂNG NHẬP - Bước 4.2b] Cập nhật mốc thời gian đăng nhập gần nhất của user
  return userRepository.updateLastLoginAt(userId, db);
}

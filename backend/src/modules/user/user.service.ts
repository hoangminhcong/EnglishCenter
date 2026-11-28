import { pool, type DbClient } from '../../config/db.js';
import { AppError } from '../../shared/errors/app-error.js';
import * as userRepository from './user.repository.js';
import type { CreateStudentInput, UserIdentityRecord } from './user.schema.js';

// Tìm kiếm thông tin định danh tài khoản (kèm hồ sơ và vai trò) theo username hoặc email. */
export async function findByIdentifier(
  identifier: string,
  db: DbClient = pool,
): Promise<UserIdentityRecord | null> {
  // [ĐĂNG NHẬP - Bước 3.1a] Gọi repository tìm user theo username hoặc email
  return userRepository.findIdentityByIdentifier(identifier, db);
}

// Tìm kiếm thông tin định danh tài khoản theo userId (dùng khi xác thực phiên hoặc nạp lại user sau khi tạo). */
export async function findById(
  userId: string,
  db: DbClient = pool,
): Promise<UserIdentityRecord | null> {
  // [ĐĂNG NHẬP - Bước 6.2b / ĐĂNG KÝ - Bước 5.4] Truy vấn thông tin user đầy đủ theo UUID
  return userRepository.findIdentityById(userId, db);
}





//Tạo trọn bộ tài khoản học viên mới (user_accounts + student_profiles + user_role_assignments). */
export async function createStudentAccount(
  input: CreateStudentInput,
  db: DbClient = pool,
): Promise<UserIdentityRecord> {
  // [ĐĂNG KÝ - Bước 4.1] Kiểm tra trùng username hoặc email trong DB (trả 409 CONFLICT nếu đã tồn tại)
  if (await userRepository.existsByUsername(input.username, db)) {
    throw AppError.conflict('Tên đăng nhập này đã được sử dụng. Vui lòng chọn tên đăng nhập khác.');
  }

  if (await userRepository.existsByEmail(input.email, db)) {
    throw AppError.conflict('Địa chỉ email này đã được đăng ký trong hệ thống.');
  }

  // [ĐĂNG KÝ - Bước 4.2] Lấy (hoặc tự khởi tạo) chi nhánh mặc định và vai trò STUDENT
  const prereqs = await userRepository.ensureDefaultStudentPrerequisites(db);

  // [ĐĂNG KÝ - Bước 5] Ghi tài khoản, hồ sơ học viên và phân quyền vào DB rồi nạp lại thông tin vừa tạo
  const userId = await userRepository.insertStudentAccountBundle(input, prereqs, db);
  const created = await userRepository.findIdentityById(userId, db);

  if (!created) {
    throw new Error('Failed to load newly created student identity');
  }

  return created;
}

/** Cập nhật thời điểm đăng nhập gần nhất (last_login_at) và trả về chuỗi ISO. */
export async function recordLoginTimestamp(
  userId: string,
  db: DbClient = pool,
): Promise<string> {
  // [ĐĂNG NHẬP - Bước 4.2b] Cập nhật mốc thời gian đăng nhập gần nhất của user
  return userRepository.updateLastLoginAt(userId, db);
}

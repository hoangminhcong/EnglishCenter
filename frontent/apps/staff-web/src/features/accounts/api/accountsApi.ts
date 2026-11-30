import type {
  AccountPermissionAuditLogDto,
  CreateStaffUserRequestDto,
  PermissionCode,
  StaffRole,
  UpdateStaffUserRequestDto,
} from '@english-center/contracts'
import { isValidEmail, isValidVnPhone } from '@english-center/utils'
import { evaluatePasswordPolicy } from '@/config/passwordPolicy'
import { ROLE_DEFINITIONS } from '@/services/permissions/permissions.config'
import { STAFF_API_ENDPOINTS } from '@/services/api/endpoints'
import { StaffApiClientError, staffHttpClient } from '@/services/api/httpClient'
import { normalizeVnPhone } from '@/shared/utils/staffFormatters'
import type {
  AccountActorContext,
  CreateStaffUserResult,
  ManagedAccountRecord,
  RoleMatrixItem,
  SetStaffAccountStatusInput,
  TriggerStaffPasswordResetInput,
} from '@/features/accounts/types/accounts.types'

const USERNAME_PATTERN = /^[a-z0-9._-]{3,32}$/

function validateUsernameFormat(username: string): string | null {
  const normalized = username.trim().toLowerCase()
  if (!normalized) {
    return 'Vui lòng nhập tên đăng nhập (username).'
  }
  if (!USERNAME_PATTERN.test(normalized)) {
    return 'Username gồm 3–32 ký tự chữ thường không dấu, số hoặc dấu chấm (.), gạch ngang (-), gạch dưới (_).'
  }
  return null
}

function assertActorHasPermission(
  actor: AccountActorContext,
  requiredPermission: PermissionCode,
  customMessage?: string,
): void {
  if (!actor.permissions.includes(requiredPermission)) {
    throw new StaffApiClientError(
      customMessage ?? `Bạn không có quyền thực hiện thao tác này (${requiredPermission}).`,
      403,
    )
  }
}

function assertFixedRoleTemplateAllowed(actor: AccountActorContext, role: StaffRole): void {
  const validRole = ROLE_DEFINITIONS.some((d) => d.role === role)
  if (!validRole) {
    throw new StaffApiClientError('Vai trò hệ thống không nằm trong danh mục cố định.', 400)
  }
  if (role === 'ADMIN' && !actor.permissions.includes('accounts.grant_admin')) {
    throw new StaffApiClientError(
      'Bạn không có quyền cấp Role Template Quản trị hệ thống (ADMIN).',
      403,
    )
  }
}

export function getDisplayNameForAccount(record: ManagedAccountRecord): string {
  return (
    record.staffProfile?.fullName ??
    record.employeeProfile?.fullName ??
    record.teacherProfile?.fullName ??
    record.studentProfile?.fullName ??
    record.email
  )
}

export function getProfileCodeForAccount(record: ManagedAccountRecord): string {
  return (
    record.staffProfile?.employeeCode ??
    record.employeeProfile?.employeeCode ??
    record.teacherProfile?.teacherCode ??
    record.studentProfile?.studentCode ??
    '—'
  )
}

export const accountsApi = {
  async listStaffOptions(kind: 'sales' | 'teachers'): Promise<{
    id: string; fullName: string; employeeCode: string; branchName: string
  }[]> {
    return staffHttpClient.get(STAFF_API_ENDPOINTS.staffUsers.lookup(kind))
  },

  async listAccounts(): Promise<ManagedAccountRecord[]> {
    return staffHttpClient.get<ManagedAccountRecord[]>(STAFF_API_ENDPOINTS.staffUsers.list)
  },

  async listAuditLogs(): Promise<AccountPermissionAuditLogDto[]> {
    return staffHttpClient.get<AccountPermissionAuditLogDto[]>(
      STAFF_API_ENDPOINTS.staffUsers.auditLogs,
    )
  },

  async createStaffUser(
    actor: AccountActorContext,
    input: CreateStaffUserRequestDto,
  ): Promise<CreateStaffUserResult> {
    assertActorHasPermission(actor, 'accounts.create')
    assertFixedRoleTemplateAllowed(actor, input.authorization.role)

    const fullName = input.profile.fullName.trim()
    const employeeCode = input.profile.employeeCode.trim().toUpperCase()
    const normalizedPhone = normalizeVnPhone(input.profile.phone)
    const profileEmail = input.profile.email.trim().toLowerCase()
    const loginEmail = (input.account.loginEmail.trim() || profileEmail).toLowerCase()
    const username = input.account.username.trim().toLowerCase()

    if (!fullName || !employeeCode) {
      throw new StaffApiClientError('Vui lòng nhập đầy đủ họ và tên và mã nhân viên.', 400)
    }
    const usernameErr = validateUsernameFormat(username)
    if (usernameErr) {
      throw new StaffApiClientError(usernameErr, 400)
    }
    if (!isValidEmail(profileEmail) || !isValidEmail(loginEmail)) {
      throw new StaffApiClientError('Email công vụ hoặc email đăng nhập không đúng định dạng.', 400)
    }
    if (!isValidVnPhone(normalizedPhone)) {
      throw new StaffApiClientError(
        'Số điện thoại không hợp lệ (chuẩn 10 chữ số di động Việt Nam).',
        400,
      )
    }

    if (
      input.profile.profileType === 'TEACHER' &&
      input.profile.verifiedToeicScore !== undefined &&
      (input.profile.verifiedToeicScore < 0 || input.profile.verifiedToeicScore > 990)
    ) {
      throw new StaffApiClientError('Điểm TOEIC xác minh phải nằm trong khoảng 0 – 990.', 422)
    }

    if (!input.profile.departmentId.trim()) {
      throw new StaffApiClientError('Phòng ban công tác không hợp lệ.', 400)
    }

    if (
      input.authorization.scopeType === 'BRANCH' &&
      (!input.authorization.scopeIds || input.authorization.scopeIds.length === 0)
    ) {
      throw new StaffApiClientError(
        'Vui lòng chọn ít nhất 01 cơ sở áp dụng khi phạm vi dữ liệu là Theo cơ sở (BRANCH).',
        400,
      )
    }

    let oneTimePasswordToReturn: string | undefined
    if (input.account.provisioningMethod === 'TEMPORARY_PASSWORD') {
      const tempPwd = input.account.temporaryPassword ?? ''
      const confirmPwd = input.account.confirmTemporaryPassword ?? ''
      if (tempPwd !== confirmPwd) {
        throw new StaffApiClientError('Mật khẩu tạm thời và xác nhận mật khẩu không khớp.', 400)
      }
      const policyCheck = evaluatePasswordPolicy(tempPwd)
      if (!policyCheck.isValid) {
        throw new StaffApiClientError(
          policyCheck.issues[0] ?? 'Mật khẩu tạm thời chưa đạt chuẩn an toàn.',
          400,
        )
      }
      oneTimePasswordToReturn = tempPwd
    }

    const created = await staffHttpClient.post<ManagedAccountRecord>(
      STAFF_API_ENDPOINTS.staffUsers.list,
      input,
    )
    return { record: created, oneTimeTemporaryPassword: oneTimePasswordToReturn }
  },

  async updateStaffProfile(
    actor: AccountActorContext,
    input: UpdateStaffUserRequestDto,
  ): Promise<ManagedAccountRecord> {
    assertActorHasPermission(actor, 'accounts.update')

    const fullName = input.profile.fullName.trim()
    const employeeCode = input.profile.employeeCode.trim().toUpperCase()
    const normalizedPhone = normalizeVnPhone(input.profile.phone)
    const email = input.profile.email.trim().toLowerCase()

    if (!fullName || !employeeCode) {
      throw new StaffApiClientError('Họ và tên và mã nhân viên không được để trống.', 400)
    }
    if (!isValidEmail(email)) {
      throw new StaffApiClientError('Email công vụ không hợp lệ.', 400)
    }
    if (!isValidVnPhone(normalizedPhone)) {
      throw new StaffApiClientError('Số điện thoại không hợp lệ (chuẩn 10 số Việt Nam).', 400)
    }

    if (
      input.profile.profileType === 'TEACHER' &&
      input.profile.verifiedToeicScore !== undefined &&
      (input.profile.verifiedToeicScore < 0 || input.profile.verifiedToeicScore > 990)
    ) {
      throw new StaffApiClientError('Điểm TOEIC xác minh phải nằm trong khoảng 0 – 990.', 422)
    }

    if (!input.profile.departmentId.trim()) {
      throw new StaffApiClientError('Phòng ban công tác không hợp lệ.', 400)
    }

    return staffHttpClient.patch<ManagedAccountRecord>(
      STAFF_API_ENDPOINTS.staffUsers.detail(input.userId),
      input,
    )
  },

  async setStaffAccountStatus(
    actor: AccountActorContext,
    input: SetStaffAccountStatusInput,
  ): Promise<ManagedAccountRecord> {
    assertActorHasPermission(actor, 'accounts.lock')

    if (input.userId === actor.userId && input.nextStatus !== 'ACTIVE') {
      throw new StaffApiClientError(
        'Không thể tự khóa hoặc vô hiệu hóa tài khoản đang đăng nhập trực tiếp.',
        400,
      )
    }
    if (!input.reason.trim()) {
      throw new StaffApiClientError('Vui lòng nhập lý do thay đổi trạng thái tài khoản.', 400)
    }

    const endpoint =
      input.nextStatus === 'ACTIVE'
        ? STAFF_API_ENDPOINTS.staffUsers.unlock(input.userId)
        : STAFF_API_ENDPOINTS.staffUsers.lock(input.userId)
    return staffHttpClient.post<ManagedAccountRecord>(endpoint, {
      status: input.nextStatus,
      reason: input.reason.trim(),
    })
  },

  async resendActivationInvite(
    actor: AccountActorContext,
    userId: string,
  ): Promise<ManagedAccountRecord> {
    assertActorHasPermission(actor, 'accounts.update')

    return staffHttpClient.post<ManagedAccountRecord>(
      STAFF_API_ENDPOINTS.staffUsers.activate(userId),
    )
  },

  async triggerPasswordReset(
    actor: AccountActorContext,
    input: TriggerStaffPasswordResetInput,
  ): Promise<CreateStaffUserResult> {
    assertActorHasPermission(actor, 'accounts.reset_password')
    if (!input.reason.trim()) {
      throw new StaffApiClientError('Vui lòng nhập lý do yêu cầu đặt lại mật khẩu.', 400)
    }

    let oneTimePasswordToReturn: string | undefined
    if (input.mode === 'ISSUE_TEMP_PASSWORD') {
      const tempPwd = input.temporaryPassword ?? ''
      const check = evaluatePasswordPolicy(tempPwd)
      if (!check.isValid) {
        throw new StaffApiClientError(
          check.issues[0] ?? 'Mật khẩu tạm thời chưa đạt chuẩn Password Policy.',
          400,
        )
      }
      oneTimePasswordToReturn = tempPwd
    }

    const updated = await staffHttpClient.post<ManagedAccountRecord>(
      STAFF_API_ENDPOINTS.staffUsers.passwordReset(input.userId),
      input,
    )
    return { record: updated, oneTimeTemporaryPassword: oneTimePasswordToReturn }
  },

  /**
   * GET /api/v1/staff/roles – Chỉ đọc danh sách Role cố định và bộ Permission tương ứng.
   * Hệ thống KHÔNG cung cấp API chỉnh sửa Permission của Role.
   */
  async listRolesMatrix(): Promise<RoleMatrixItem[]> {
    return staffHttpClient.get<RoleMatrixItem[]>(STAFF_API_ENDPOINTS.rbac.roles)
  },
}

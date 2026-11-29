import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { STAFF_ROLE_DEFAULTS } from '../../shared/constants/roles.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import type { PermissionScope } from '../../shared/types/permission-scope.ts';
import { generateOpaqueToken, hashPassword } from '../../shared/utils/crypto.ts';
import { revokeAccountSessions, sendStaffInvite } from '../auth/auth.service.ts';
import * as users from '../user/user.service.ts';
import * as repo from './staff-accounts.repository.ts';
import type { CreateStaff, UpdateStaff, ResetStaff, StaffProfile } from './staff-accounts.schema.ts';

export type Actor = repo.Access & { grantAdmin?: PermissionScope };

function managed(row: Awaited<ReturnType<typeof repo.accountRows>>[number]) {
  const p = row.employee;
  const main = row.assignments[0];
  const base = {
    id: row.id, username: row.username, email: row.email, phone: row.phone,
    createdAt: row.createdAt, lastLoginAt: row.lastLoginAt ?? 'Chưa đăng nhập',
    accountStatus: row.status, status: row.status === 'ACTIVE' ? 'active' : 'suspended',
    role: main?.roleId ?? (p ? (p.profileType === 'TEACHER' ? 'TEACHER' : 'SALES') : 'STUDENT'),
    roles: row.assignments.map(a => a.roleId), scopeType: main?.scopeType ?? 'OWN', scopeIds: main?.scopeIds ?? [],
  };
  if (!p) return { ...base, category: 'STUDENT', studentProfile: row.student };
  const teacher = p.profileType === 'TEACHER';
  const scope = { ALL: 'all', OWN: teacher ? 'assigned_classes_only' : 'own', BRANCH: 'branch', TEAM: 'own_department' }[base.scopeType];
  const linked = {
    profileId: p.id, fullName: p.fullName, departmentId: p.departmentId, department: p.departmentName,
    branchId: p.branchId, branchName: p.branchName, jobTitle: p.jobTitle
  };
  return {
    ...base, category: teacher ? 'TEACHER' : 'STAFF',
    userAccount: {
      id: row.id, username: row.username, email: row.email, accountType: row.accountType, status: row.status,
      provisioningMethod: row.provisioningMethod, mustChangePassword: row.mustChangePassword,
      invitationSentAt: row.invitationSentAt ?? undefined, lastLoginAt: row.lastLoginAt, createdAt: row.createdAt, updatedAt: row.updatedAt
    },
    staffProfile: p, roleAssignments: row.assignments, effectivePermissions: row.permissions,
    employeeProfile: teacher ? undefined : { ...linked, employeeCode: p.employeeCode, scope, joinedDate: row.createdAt.toISOString().slice(0, 10) },
    teacherProfile: teacher ? {
      ...linked, teacherCode: p.employeeCode, verifiedToeicScore: p.verifiedToeicScore,
      specializations: p.specializations ?? [], assignedClassCodes: p.assignedClassCodes
    } : undefined,
  };
}

export async function listAccounts(actor: Actor, db: DbClient = pool) {
  return (await repo.accountRows(actor, undefined, db)).map(managed);
}
export const listAudit = repo.listAudit;
export const lookup = repo.lookup;

export async function listRoles(actor: Actor, db: DbClient = pool) {
  return (await repo.roleMatrix(actor, db)).map(row => {
    const meta = STAFF_ROLE_DEFAULTS[row.role];
    return { ...meta, ...row, description: row.description ?? meta.description };
  });
}

async function record(actor: Actor, id: string, db: DbClient) {
  const [row] = await repo.accountRows(actor, id, db);
  if (!row) throw AppError.notFound();
  return managed(row);
}

type Location = { branchId: string; departmentId: string };
function assertLocation(actor: Actor, scope: PermissionScope, refs: Location, userId?: string) {
  if (scope.type === 'ALL' || (scope.type === 'OWN' && actor.userId === userId) ||
    (scope.type === 'BRANCH' && scope.scopeIds.includes(refs.branchId)) ||
    (scope.type === 'TEAM' && actor.departmentId === refs.departmentId)) return;
  throw AppError.forbidden('Hồ sơ nằm ngoài phạm vi được cấp.');
}

function assertDelegable(authority: PermissionScope, grant: PermissionScope) {
  if (authority.type === 'ALL' || grant.type === 'OWN' ||
    (authority.type === 'TEAM' && grant.type === 'TEAM') ||
    (authority.type === 'BRANCH' && grant.type === 'BRANCH' && grant.scopeIds.every(id => authority.scopeIds.includes(id)))) return;
  throw AppError.forbidden('Phạm vi của tài khoản vượt quá quyền quản trị được cấp.');
}

async function references(profile: StaffProfile, db: DbClient) {
  const refs = await repo.resolveProfileRefs(profile, db);
  if (!refs) throw AppError.badRequest('Cơ sở hoặc phòng ban không hoạt động hay không phù hợp loại hồ sơ.');
  return refs;
}

async function uniqueContacts(username: string, loginEmail: string, profile: StaffProfile, except: string | null, db: DbClient) {
  await users.lockRegistrationIdentifiers(username, [loginEmail, profile.email], db);
  if (await repo.checkContacts(profile, loginEmail, except, db)) throw AppError.conflict('Mã nhân sự, email hoặc số điện thoại đã được sử dụng.');
}

// Translate storage conflicts after the transaction has rolled back.
async function write<T>(db: DbClient, operation: (client: DbClient) => Promise<T>) {
  try { return await inTransaction(operation, db); }
  catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === '23505') {
      throw AppError.conflict('Tên đăng nhập, email hoặc mã nhân sự đã tồn tại.');
    }
    throw err;
  }
}

function initialStatus(account: CreateStaff['account']) {
  if (account.provisioningMethod === 'INVITE_LINK') return 'PENDING_ACTIVATION';
  if (account.initialStatus === 'LOCKED' || account.initialStatus === 'DISABLED') return account.initialStatus;
  if (account.mustChangePasswordOnFirstLogin || account.initialStatus === 'PASSWORD_RESET_REQUIRED') return 'PASSWORD_RESET_REQUIRED';
  return 'ACTIVE';
}

export async function create(input: CreateStaff, actor: Actor, db: DbClient = pool) {
  return write(db, async client => {
    const { profile, account, authorization } = input;
    const refs = await references(profile, client);
    assertLocation(actor, actor.scope, refs);
    const codes = authorization.scopeType === 'BRANCH' ? [...new Set(authorization.scopeIds)] : [];
    const ids = await repo.resolveBranchScope(codes, client);
    if (ids.length !== codes.length) throw AppError.badRequest('Danh sách phạm vi có cơ sở không hoạt động hoặc không tồn tại.');
    const grant = { type: authorization.scopeType, scopeIds: ids };
    assertDelegable(actor.scope, grant);
    if (authorization.role === 'ADMIN') {
      if (!actor.grantAdmin) throw AppError.forbidden('Thiếu quyền cấp vai trò ADMIN.');
      assertLocation(actor, actor.grantAdmin, refs);
      assertDelegable(actor.grantAdmin, grant);
    }
    await uniqueContacts(account.username, account.loginEmail, profile, null, client);
    if (await users.existsByUsername(account.username, client)) throw AppError.conflict('Tên đăng nhập đã tồn tại.');
    const invite = account.provisioningMethod === 'INVITE_LINK';
    const status = initialStatus(account);
    const id = await repo.insertAccount(account, await hashPassword(invite ? generateOpaqueToken() : account.temporaryPassword!), status, client);
    await repo.saveProfile(id, profile, refs, client);
    if (!await repo.assignRole(id, authorization, [...new Set(ids)], actor.userId, client)) throw AppError.badRequest('Vai trò chưa hoạt động.');
    await repo.audit(id, actor.userId, 'ACCOUNT_CREATED', null, `${profile.fullName} · ${authorization.role} · ${status}`, authorization.reason, client);
    const result = await record(actor, id, client);
    if (invite) await sendStaffInvite(id, account.loginEmail, client);
    return result;
  });
}

async function target(actor: Actor, id: string, db: DbClient) {
  // Serialize profile moves, management actions, login and password changes on the same account.
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw AppError.notFound();
  await users.lockAccount(id, db);
  const current = await repo.lockTarget(actor, id, db);
  if (!current) throw AppError.notFound();
  const grants = await users.getStaffGrants(id, db);
  for (const grant of grants) {
    assertDelegable(actor.scope, grant);
    if (grant.role === 'ADMIN') {
      if (!actor.grantAdmin) throw AppError.forbidden();
      assertLocation(actor, actor.grantAdmin, current, id);
      assertDelegable(actor.grantAdmin, grant);
    }
  }
  return { ...current, admin: grants.some(grant => grant.role === 'ADMIN') };
}

export async function update(id: string, input: UpdateStaff, actor: Actor, db: DbClient = pool) {
  if (id !== input.userId) throw AppError.badRequest('ID của hồ sơ phải khớp với URL.');
  return write(db, async client => {
    const current = await target(actor, id, client);
    if (current.type !== 'STAFF') throw AppError.badRequest('Chỉ cập nhật hồ sơ nhân sự.');
    const refs = await references(input.profile, client);
    assertLocation(actor, actor.scope, refs, id);
    if (current.admin && actor.grantAdmin) assertLocation(actor, actor.grantAdmin, refs, id);
    if (id === actor.userId && (input.profile.status !== 'ACTIVE' ||
      current.branchId !== refs.branchId || current.departmentId !== refs.departmentId)) {
      throw AppError.forbidden('Không thể tự thay đổi phạm vi hoặc ngừng hồ sơ đang đăng nhập.');
    }
    await uniqueContacts(current.username, input.profile.email, input.profile, id, client);
    await repo.saveProfile(id, input.profile, refs, client);
    await repo.updateLoginEmail(id, input.profile.email, client);
    if (current.email !== input.profile.email || input.profile.status === 'INACTIVE') await revokeAccountSessions(id, client);
    await repo.audit(id, actor.userId, 'PROFILE_UPDATED', current.email, `${input.profile.fullName} · ${input.profile.email} · ${input.profile.status}`, undefined, client);
    return record(actor, id, client);
  });
}

export async function changeStatus(id: string, status: 'ACTIVE' | 'LOCKED' | 'DISABLED', reason: string, actor: Actor, db: DbClient = pool) {
  if (id === actor.userId && status !== 'ACTIVE') throw AppError.badRequest('Không thể tự khóa tài khoản đang đăng nhập.');
  return write(db, async client => {
    const current = await target(actor, id, client);
    if (current.status === status || (status === 'ACTIVE' && !['LOCKED', 'DISABLED'].includes(current.status))) {
      throw AppError.conflict('Trạng thái hiện tại không phù hợp với thao tác.');
    }
    const next = status === 'ACTIVE' && current.mustChange
      ? current.method === 'INVITE_LINK' && !current.activated ? 'PENDING_ACTIVATION' : 'PASSWORD_RESET_REQUIRED'
      : status;
    await repo.changeStatus(id, next, null, client);
    await revokeAccountSessions(id, client);
    const action = { ACTIVE: 'ACCOUNT_UNLOCKED', LOCKED: 'ACCOUNT_LOCKED', DISABLED: 'ACCOUNT_DISABLED' }[status];
    await repo.audit(id, actor.userId, action, current.status, next, reason, client);
    return record(actor, id, client);
  });
}

export async function reset(id: string, input: ResetStaff, actor: Actor, db: DbClient = pool) {
  if (id !== input.userId) throw AppError.badRequest('ID tài khoản phải khớp với URL.');
  return write(db, async client => {
    const current = await target(actor, id, client);
    if (current.type !== 'STAFF' || !['ACTIVE', 'PASSWORD_RESET_REQUIRED'].includes(current.status)) {
      throw AppError.badRequest('Chỉ đặt lại mật khẩu cho tài khoản nhân sự đang hoạt động hoặc cần đổi mật khẩu.');
    }
    const hash = input.mode === 'ISSUE_TEMP_PASSWORD' ? await hashPassword(input.temporaryPassword!) : null;
    await repo.changeStatus(id, 'PASSWORD_RESET_REQUIRED', hash, client);
    await revokeAccountSessions(id, client);
    await repo.audit(id, actor.userId, 'PASSWORD_RESET_REQUESTED', current.status, 'PASSWORD_RESET_REQUIRED', input.reason, client);
    return record(actor, id, client);
  });
}

export async function resendInvite(id: string, actor: Actor, db: DbClient = pool) {
  return write(db, async client => {
    const current = await target(actor, id, client);
    if (current.status !== 'PENDING_ACTIVATION' || current.method !== 'INVITE_LINK') throw AppError.conflict('Tài khoản không chờ lời mời kích hoạt.');
    await repo.markInvited(id, client);
    await repo.audit(id, actor.userId, 'INVITATION_RESENT', current.status, current.status, undefined, client);
    const result = await record(actor, id, client);
    await sendStaffInvite(id, current.email, client);
    return result;
  });
}

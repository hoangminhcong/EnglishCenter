import { z } from 'zod';
import { ACCOUNT_STATUSES } from '../../shared/constants/roles.ts';
import { permissionScopeSchema } from '../../shared/types/permission-scope.ts';
import { meetsStaffPasswordPolicy } from '../../shared/utils/crypto.ts';

const text = (max: number) => z.string().trim().min(1).max(max);
const email = text(255).toLowerCase().pipe(z.email());
const role = z.enum(['ADMIN', 'SALES', 'ACADEMIC', 'ACCOUNTANT', 'TEACHER']);
const password = z.string().refine(meetsStaffPasswordPolicy, 'Mật khẩu cần 8–128 ký tự, chữ hoa, chữ thường, số và ký tự đặc biệt.');
const profile = z.strictObject({
  profileType: z.enum(['EMPLOYEE', 'TEACHER']), fullName: text(150), employeeCode: text(50).toUpperCase(),
  phone: text(30).transform(v => v.replace(/\s/g, '').replace(/^\+84/, '0')).pipe(z.string().regex(/^0[35789]\d{8}$/)),
  email, branchId: text(64), departmentId: text(64), jobTitle: z.string().trim().max(150).optional(),
  verifiedToeicScore: z.int().min(0).max(990).optional(), specializations: z.array(text(150)).optional(),
});
const account = z.strictObject({
  username: text(32).toLowerCase().regex(/^[a-z0-9._-]{3,32}$/), loginEmail: email,
  provisioningMethod: z.enum(['INVITE_LINK', 'TEMPORARY_PASSWORD']),
  temporaryPassword: password.optional(), confirmTemporaryPassword: z.string().optional(),
  mustChangePasswordOnFirstLogin: z.boolean(), initialStatus: z.enum(ACCOUNT_STATUSES),
}).refine(a => a.provisioningMethod !== 'TEMPORARY_PASSWORD' ||
  (!!a.temporaryPassword && a.temporaryPassword === a.confirmTemporaryPassword),
  { path: ['confirmTemporaryPassword'], message: 'Mật khẩu tạm và xác nhận phải trùng nhau.' });
const authorization = z.strictObject({
  role, scopeType: permissionScopeSchema.shape.type, scopeIds: z.array(text(64)).optional(),
  reason: z.string().trim().optional(),
}).refine(a => a.scopeType !== 'BRANCH' || !!a.scopeIds?.length,
  { path: ['scopeIds'], message: 'Chọn ít nhất một cơ sở.' });
export const createBody = z.strictObject({ profile, account, authorization });
export const updateBody = z.strictObject({ userId: text(64), profile: profile.extend({ status: z.enum(['ACTIVE', 'INACTIVE']) }) });
export const lockBody = z.strictObject({ status: z.enum(['LOCKED', 'DISABLED']), reason: text(2000) });
export const unlockBody = z.strictObject({ status: z.literal('ACTIVE'), reason: text(2000) });
export const resetBody = z.strictObject({
  userId: text(64), mode: z.enum(['REQUIRE_RESET_ONLY', 'ISSUE_TEMP_PASSWORD']),
  temporaryPassword: password.optional(), reason: text(2000),
}).refine(v => v.mode !== 'ISSUE_TEMP_PASSWORD' || !!v.temporaryPassword, { path: ['temporaryPassword'] });
export type CreateStaff = z.infer<typeof createBody>;
export type UpdateStaff = z.infer<typeof updateBody>;
export type StaffProfile = z.infer<typeof profile>;
export type ResetStaff = z.infer<typeof resetBody>;
export type StaffRole = z.infer<typeof role>;

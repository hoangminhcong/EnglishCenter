import { z } from 'zod';
import { permissionScopeSchema } from '../../shared/types/permission-scope.ts';
import { ACCOUNT_STATUSES, ACCOUNT_TYPES, ROLES } from '../../shared/constants/roles.js';

export const createStudentInputSchema = z.object({
  fullName: z.string().trim().min(2).max(150),
  username: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9._-]{4,28}$/),
  email: z.string().trim().toLowerCase().pipe(z.email()),
  phone: z.string().trim().min(9).max(20),
  passwordHash: z.string().min(20),
});

export type CreateStudentInput = z.infer<typeof createStudentInputSchema>;

export const userIdentityRecordSchema = z.object({
  id: z.string().uuid(),
  username: z.string(),
  email: z.string(),
  passwordHash: z.string(),
  accountType: z.enum(ACCOUNT_TYPES),
  status: z.enum(ACCOUNT_STATUSES),
  mustChangePassword: z.boolean(),
  isActive: z.boolean(),
  displayName: z.string(),
  phone: z.string(),
  avatarUrl: z.string().nullable(),
  role: z.enum(ROLES),
  studentProfileId: z.string().uuid().nullable(),
  studentCode: z.string().nullable(),
  createdAt: z.string(),
  lastLoginAt: z.string().nullable(),
});

export type UserIdentityRecord = z.infer<typeof userIdentityRecordSchema>;

export const staffRoleSchema = z.enum(['ADMIN', 'SALES', 'ACADEMIC', 'ACCOUNTANT', 'TEACHER']);
export type StaffRole = z.infer<typeof staffRoleSchema>;
export const scopeTypeSchema = permissionScopeSchema.shape.type;
export type ScopeType = z.infer<typeof scopeTypeSchema>;

const staffGrantSchema = permissionScopeSchema.extend({
  role: staffRoleSchema,
  permission: z.string().nullable(),
});

const staffAccountSchema = z.object({
  id: z.uuid(),
  username: z.string(),
  email: z.string(),
  accountType: z.literal('STAFF'),
  status: z.enum(ACCOUNT_STATUSES),
  provisioningMethod: z.enum(['INVITE_LINK', 'TEMPORARY_PASSWORD']),
  mustChangePassword: z.boolean(),
  invitationSentAt: z.string().optional(),
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const staffEmployeeSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  employeeCode: z.string(),
  fullName: z.string(),
  phone: z.string(),
  email: z.string(),
  profileType: z.enum(['EMPLOYEE', 'TEACHER']),
  branchId: z.uuid(),
  branchName: z.string(),
  departmentId: z.uuid(),
  departmentName: z.string(),
  jobTitle: z.string().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']),
  verifiedToeicScore: z.number().optional(),
  specializations: z.array(z.string()),
});

export type StaffGrant = z.infer<typeof staffGrantSchema>;
export type StaffAccount = z.infer<typeof staffAccountSchema>;
export type StaffEmployee = z.infer<typeof staffEmployeeSchema>;

const staffSessionSchema = z.object({
  user: staffAccountSchema.pick({ id: true, username: true, email: true, status: true, lastLoginAt: true })
    .extend({ displayName: z.string() }),
  accountType: z.literal('STAFF'),
  portal: z.literal('STAFF'),
  role: staffRoleSchema,
  roles: z.array(staffRoleSchema),
  employee: staffEmployeeSchema,
  permissions: z.array(z.string()),
  scopes: z.record(z.string(), permissionScopeSchema),
  defaultLandingRoute: z.string(),
});
export type StaffSession = z.infer<typeof staffSessionSchema>;

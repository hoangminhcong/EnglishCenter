import { z } from 'zod';

export const permissionScopeSchema = z.object({
  type: z.enum(['OWN', 'TEAM', 'BRANCH', 'ALL']),
  scopeIds: z.array(z.uuid()),
});
export type PermissionScope = z.infer<typeof permissionScopeSchema>;

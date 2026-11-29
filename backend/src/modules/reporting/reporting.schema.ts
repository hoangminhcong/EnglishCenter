import { z } from 'zod';

export const dashboardQuery = z.object({ period: z.enum(['3m', '6m']) });
export const summaryQuery = dashboardQuery.extend({ branchId: z.string().trim().min(1) });
export type DashboardQuery = z.infer<typeof dashboardQuery>;
export type SummaryQuery = z.infer<typeof summaryQuery>;

import { z } from 'zod';

const date = z.iso.date().refine(value => !value.startsWith('0000'), 'Ngày không hợp lệ.');
const required = z.string().trim().min(1);
export const dashboardQuery = z.object({ today: date.optional(), period: z.enum(['today', '30d', 'this_month', 'all']).default('this_month') });
export const reportQuery = z.object({
  fromDate: z.union([date, z.literal('')]), toDate: z.union([date, z.literal('')]),
  courseId: required, classId: required, branchId: required,
  paymentMethod: z.enum(['ALL', 'cash', 'bank_transfer']), transactionStatus: z.enum(['ALL', 'Confirmed', 'PendingVerification', 'Voided'])
}).refine(q => !q.fromDate || !q.toDate || q.fromDate <= q.toDate, 'Khoảng ngày báo cáo không hợp lệ.');
export type Dashboard = z.infer<typeof dashboardQuery>;
export type Report = z.infer<typeof reportQuery>;

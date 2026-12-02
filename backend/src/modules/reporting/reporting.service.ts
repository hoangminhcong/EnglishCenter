import type { DashboardQuery, SummaryQuery } from './reporting.schema.ts';
import * as repo from './reporting.repository.ts';

export async function dashboard({ period }: DashboardQuery) {
  const [activity, totals] = await Promise.all([repo.monthlyActivity(period === '3m' ? 3 : 6), repo.totals()]);
  const kpi = (id: string, label: string, value: number, subLabel: string, targetPath: string, requiredPermission: string) =>
    ({ id, label, value: String(value), subLabel, targetPath, requiredPermission });
  return { kpis: [
    kpi('courses','Khóa học',totals.courses,'Trong danh mục trung tâm','/courses','courses.view'),
    kpi('classes','Lịch khai giảng',totals.schedules,'Tất cả trạng thái','/training/schedules','training.view'),
    kpi('inquiries','Đăng ký tư vấn',activity.reduce((n,x) => n+x.inquiries,0),'Trong kỳ đã chọn','/consultations','consultations.view'),
    kpi('attempts','Lượt làm bài',activity.reduce((n,x) => n+x.attempts,0),'Trong kỳ đã chọn','/reports','reports.view')
  ], activity };
}
export async function summary({ period, branchId }: SummaryQuery) {
  const tests = await repo.tests(period === '3m' ? 3 : 6, branchId);
  const collections = new Map<string, number>();
  for (const test of tests) collections.set(test.collection, (collections.get(test.collection) ?? 0) + test.attempts);
  const colors = ['#2878B8','#1F7A4C','#F26522','#0284C7','#D97706'];
  return { topTestsTable: tests, testOnlineAttemptsByCollection: [...collections].map(([label,value],i) => ({label,value,color: colors[i % colors.length]})) };
}

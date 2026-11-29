import { inReadSnapshot, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { salesAccess } from '../../shared/types/sales-access.ts';
import { vietnamDay } from '../teaching-classes/teaching-classes.service.ts';
import type { StaffSession } from '../user/user.service.ts';
import type { DashboardQuery, SummaryQuery } from './reporting.schema.ts';
import * as repo from './reporting.repository.ts';

const colors = ['#2878B8', '#75BDEB', '#F26522', '#1F7A4C', '#0284C7', '#D97706'];
const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

function months() {
  const [year, month] = vietnamDay().slice(0, 7).split('-').map(Number);
  return Array.from({ length: 6 }, (_, index) => new Date(Date.UTC(year!, month! - 6 + index, 1)).toISOString().slice(0, 7));
}

function monthlySeries(calendar: string[], enrollments: { month: string; count: number }[], revenue: { month: string; amount: number }[]) {
  const enrollmentByMonth = new Map(enrollments.map(row => [row.month, row.count]));
  const revenueByMonth = new Map(revenue.map(row => [row.month, row.amount]));
  return {
    enrollments: calendar.map(month => ({ label: `T${month.slice(5)}`, value: enrollmentByMonth.get(month) ?? 0 })),
    revenue: calendar.map(month => {
      const value = Math.round(Math.max(0, revenueByMonth.get(month) ?? 0) / 100_000) / 10;
      return { label: `T${month.slice(5)}`, value, formattedValue: `${value}tr` };
    })
  };
}

function kpi(id: string, label: string, value: string, subLabel: string, targetPath: string, requiredPermission: string) {
  return { id: `kpi-${id}`, label, value, subLabel, targetPath, requiredPermission };
}

export async function dashboard({ period }: DashboardQuery, session: StaffSession, db: DbClient = pool) {
  return inReadSnapshot(async tx => {
    const access = salesAccess(session, 'dashboard.view');
    const scoped = (permission: string) => {
      const section = salesAccess(session, permission);
      return section.scopes.length ? { access, section } : undefined;
    };
    const training = scoped('training.view'), accounts = scoped('accounts.view'), reports = scoped('reports.view');
    const catalog = scoped('courses.view');
    const calendar = months();
    const range = period === '3m' ? calendar.slice(-3) : calendar;
    const since = calendar[0]! + '-01';
    const count = period === '3m' ? '3 tháng' : '6 tháng';
    const kpis: ReturnType<typeof kpi>[] = [];
    let studentsByCourse: { label: string; value: number; color: string }[] = [];
    let classStatusBreakdown: { statusLabel: string; count: number; tone: 'info' | 'success' | 'neutral' }[] = [];

    if (training) {
      const data = await repo.academicCounts(training, tx);
      kpis.push(kpi('students', 'Hồ sơ học viên', `${data.students} HV`,
        `${data.studying} đang học • ${data.waiting} chờ xếp lớp`, '/training', 'training.view'));
      kpis.push(kpi('classes', 'Lớp đào tạo', `${data.classes} lớp`,
        `${data.ongoing} đang học • ${data.recruiting} đang tuyển / sắp mở`, '/training', 'training.view'));
      studentsByCourse = data.courses.map((course, index) => ({ ...course, color: colors[index % colors.length]! }));
      classStatusBreakdown = [
        { statusLabel: 'Đang giảng dạy (Ongoing)', count: data.ongoing, tone: 'success' },
        { statusLabel: 'Đang tuyển sinh / Sắp mở', count: data.recruiting, tone: 'info' },
        { statusLabel: 'Đã hoàn thành khóa', count: data.completed, tone: 'neutral' }
      ];
    }
    if (accounts) {
      const data = await repo.accountCounts(accounts, tx);
      kpis.push(kpi('teachers', 'Giảng viên TOEIC', `${data.activeTeachers}/${data.teachers}`,
        'Tài khoản giảng viên đang hoạt động', '/accounts', 'accounts.view'));
      kpis.push(kpi('staff', 'Nhân sự vận hành', `${data.activeStaff}/${data.staff}`,
        'Tài khoản nhân sự đang hoạt động', '/accounts', 'accounts.view'));
    }
    if (catalog?.access.scopes.some(scope => scope.type === 'ALL') && catalog.section.scopes.some(scope => scope.type === 'ALL')) {
      const data = await repo.courseCounts(tx);
      kpis.push(kpi('courses', 'Khóa học niêm yết', `${data.active}/${data.total}`,
        'Đang mở tuyển sinh trên Website', '/courses', 'courses.view'));
    }

    if (!reports) return { kpis, studentsByCourse, classStatusBreakdown, monthlyEnrollments6M: [], monthlyRevenueMln6M: [] };
    const enrollments = await repo.enrollmentTrend(reports, since, tx);
    const revenue = await repo.revenueTrend(reports, since, tx);
    const registrations = await repo.registrationCounts(reports, tx);
    const finance = await repo.financeCounts(reports, tx);
    const enrollmentCount = enrollments.filter(row => range.includes(row.month)).reduce((sum, row) => sum + row.count, 0);
    const netRevenue = revenue.filter(row => range.includes(row.month)).reduce((sum, row) => sum + row.amount, 0);
    kpis.push(kpi('enrollment', `Ghi danh (${count})`, `${enrollmentCount} lượt`,
      `${registrations.approved} hồ sơ Sale duyệt • ${registrations.pending} chờ duyệt`, '/reports?tab=admissions', 'reports.view'));
    kpis.push(kpi('revenue', `Thực thu ròng (${count})`, vnd.format(netRevenue),
      `${finance.confirmed} giao dịch xác nhận • ${finance.pending} chờ đối chiếu`, '/reports?tab=finance', 'reports.view'));
    kpis.push(kpi('receivable', 'Công nợ học phí cần theo dõi', vnd.format(finance.amount),
      `${finance.open} khoản phải thu mở • ${finance.overdue} quá hạn`, '/reports?tab=finance', 'reports.view'));
    const series = monthlySeries(calendar, enrollments, revenue);
    return { kpis, studentsByCourse, classStatusBreakdown, monthlyEnrollments6M: series.enrollments, monthlyRevenueMln6M: series.revenue };
  }, db);
}

export async function summary({ period, branchId }: SummaryQuery, session: StaffSession, db: DbClient = pool) {
  return inReadSnapshot(async tx => {
    const access = salesAccess(session, 'reports.view');
    const scope: repo.Visibility = { access, section: access };
    if (branchId !== 'ALL') {
      const selected = await repo.branch(branchId, tx);
      if (!selected) throw AppError.badRequest('Cơ sở không hợp lệ.');
      if (!access.scopes.some(grant => grant.type !== 'BRANCH' || grant.scopeIds.includes(selected.id))) {
        throw AppError.forbidden('Cơ sở nằm ngoài phạm vi báo cáo.');
      }
      scope.branchId = selected.id;
    }
    const calendar = months();
    const since = calendar[0]! + '-01';
    const periodStart = (period === '3m' ? calendar[3]! : calendar[0]!) + '-01';
    const enrollment = await repo.enrollmentTrend(scope, since, tx);
    const revenue = await repo.revenueTrend(scope, since, tx);
    const attendance = await repo.attendance(scope, periodStart, tx);
    const tests = await repo.testAttempts(scope, periodStart, tx);
    const totals = new Map<string, number>();
    const topTestsTable = tests.map(({ collection, ...row }) => {
      totals.set(collection, (totals.get(collection) ?? 0) + row.attempts);
      return row;
    });
    const series = monthlySeries(calendar, enrollment, revenue);
    return {
      enrollmentTrend6M: series.enrollments, revenueByMonth6M: series.revenue,
      attendanceByBranch: attendance.map(({ label, marked, present }) => {
        const value = marked ? Math.round(100 * present / marked) : 0;
        return { label, value, formattedValue: marked ? `${value}%` : 'Chưa điểm danh' };
      }),
      testOnlineAttemptsByCollection: [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'vi'))
        .map(([label, value], index) => ({ label, value, color: colors[index % colors.length]! })),
      topTestsTable
    };
  }, db);
}

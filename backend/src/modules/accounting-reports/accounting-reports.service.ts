import { pool, type DbClient } from '../../config/db.ts';
import type { SalesAccess } from '../../shared/types/sales-access.ts';
import * as ledger from '../finance-ledger/finance-ledger.service.ts';
import type { Dashboard, Report } from './accounting-reports.schema.ts';
export { dashboardQuery, reportQuery } from './accounting-reports.schema.ts';

const sum = <T>(rows: T[], amount: (row: T) => number) => rows.reduce((n, row) => n + amount(row), 0);
const amount = (row: { amountVnd: number }) => row.amountVnd;
function point(label: string, vnd: number) {
  const formattedValue = vnd === 0 ? '0đ' : vnd >= 1_000_000 ? (vnd / 1_000_000).toFixed(1) + 'tr' : Math.round(vnd / 1000) + 'k';
  return { label, value: Math.round(vnd / 1000), formattedValue };
}
function add(map: Map<string, number>, key: string, value: number) { map.set(key, (map.get(key) ?? 0) + value); }
function shiftDay(today: string, offset: number) {
  const d = new Date(today + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
export async function dashboard(input: Dashboard, access: SalesAccess, db: DbClient = pool) {
  return ledger.snapshot(async tx => {
    const today = input.today ?? ledger.vnDate(), month = today.slice(0, 7);
    const start = shiftDay(today, -29), period = input.period;
    const matches = (ymd: string) => period === 'all' || (period === 'today' && ymd === today) ||
      (period === 'this_month' && ymd.startsWith(month)) || (period === '30d' && ymd >= start && ymd <= today);
    const bills = (await ledger.bills(access, today, tx)).filter(b => !b.isCancelled);
    const all = await ledger.records('transactions', access, {}, tx);
    const days = new Map<string, number>(), months = new Map<string, number>();
    const courses = new Map<string, number>(), classes = new Map<string, number>(), courseNames = new Map<string, string>();
    let collectedInPeriodVnd = 0, transactionsInPeriodCount = 0, transactionsTodayCount = 0, transactionsThisMonthCount = 0;
    const recentTransactions: ledger.Transaction[] = [];
    for (const t of all) {
      const day = ledger.vnDate(t.paidAt), ym = day.slice(0, 7), inPeriod = matches(day);
      if (inPeriod && recentTransactions.length < 6) recentTransactions.push(t);
      if (t.status === 'Voided') continue;
      if (day === today) transactionsTodayCount++;
      if (ym === month) transactionsThisMonthCount++;
      if (inPeriod) transactionsInPeriodCount++;
      if (t.status !== 'Confirmed') continue;
      add(days, day, t.amountVnd);
      add(months, ym, t.amountVnd);
      if (inPeriod) {
        collectedInPeriodVnd += t.amountVnd;
        add(courses, t.courseId, t.amountVnd);
        courseNames.set(t.courseId, t.courseName);
        add(classes, t.classCode, t.amountVnd);
      }
    }
    const due = bills.filter(b => b.remainingVnd > 0).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const overdueReceivables = due.filter(b => b.dueDate < today);
    const pendingTransactions = all.filter(t => t.status === 'PendingVerification').sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return {
      period, kpis: {
        collectedTodayVnd: days.get(today) ?? 0, collectedThisMonthVnd: months.get(month) ?? 0, collectedInPeriodVnd,
        totalReceivablesVnd: sum(bills, b => b.totalReceivableVnd), totalOutstandingDebtVnd: sum(due, b => b.remainingVnd),
        overdueDebtVnd: sum(overdueReceivables, b => b.remainingVnd), transactionsTodayCount, transactionsThisMonthCount, transactionsInPeriodCount,
        pendingVerificationCount: pendingTransactions.length, overdueReceivablesCount: overdueReceivables.length
      }, recentTransactions, pendingTransactions, overdueReceivables, upcomingDueReceivables: due.filter(b => b.dueDate >= today).slice(0, 6),
      dailyRevenueSeries: Array.from({ length: 7 }, (_, i) => {
        const day = shiftDay(today, i - 6);
        return point(day.slice(8) + '/' + day.slice(5, 7), days.get(day) ?? 0);
      }), monthlyRevenueSeries: Array.from({ length: 6 }, (_, i) => {
        const d = new Date(month + '-01T00:00:00Z');
        d.setUTCMonth(d.getUTCMonth() + i - 5);
        return point('T' + (d.getUTCMonth() + 1), months.get(d.toISOString().slice(0, 7)) ?? 0);
      }), revenueByCourseSeries: [...courses].map(([id, v]) => point(courseNames.get(id)!, v)),
      revenueByClassSeries: [...classes].map(([code, v]) => point(code, v)),
      debtBreakdownSlices: [['Paid', 'Đã thanh toán đủ', '#1F7A4C'], ['PartiallyPaid', 'Thanh toán một phần', '#2878B8'],
      ['Overdue', 'Quá hạn công nợ', '#D9534F'], ['Unpaid', 'Chưa thanh toán', '#E69F00']].map(([status, label, color]) => ({
        label, color, value: bills.filter(b => b.derivedStatus === status).length
      }))
    };
  }, db);
}

type Group = { name: string; receivableVnd: number; collectedVnd: number; refundedVnd: number; netVnd: number; debtVnd: number };
export async function report(filters: Report, access: SalesAccess, db: DbClient = pool) {
  const matches = (row: { courseId: string; classId: string; branchId: string }, timestamp: string) => {
    const day = ledger.vnDate(timestamp);
    return (!filters.fromDate || day >= filters.fromDate) && (!filters.toDate || day <= filters.toDate) &&
      (filters.courseId === 'ALL' || filters.courseId === row.courseId) && (filters.classId === 'ALL' || filters.classId === row.classId) &&
      (filters.branchId === 'ALL' || filters.branchId === row.branchId);
  };
  const method = (v: string) => filters.paymentMethod === 'ALL' || v === filters.paymentMethod;
  return ledger.snapshot(async tx => {
    const bills = (await ledger.bills(access, undefined, tx)).filter(b => !b.isCancelled && matches(b, b.createdAt));
    const filteredTransactions = (await ledger.records('transactions', access, {}, tx)).filter(t => method(t.paymentMethod) &&
      (filters.transactionStatus === 'ALL' || filters.transactionStatus === t.status) && matches(t, t.paidAt));
    const confirmed = filteredTransactions.filter(t => t.status === 'Confirmed');
    const filteredRefunds = (await ledger.records('refunds', access, {}, tx)).filter(r => r.status === 'Completed' &&
      method(r.paymentMethod) && matches(r, r.completedAt ?? r.requestedAt)).sort((a, b) => Date.parse(b.completedAt!) - Date.parse(a.completedAt!));
    const ids = new Set([...filteredTransactions.map(t => t.id), ...filteredRefunds.map(r => r.originalTransactionId)]);
    const auditLogs = (await ledger.records('audits', access, {}, tx)).filter(l => ids.has(l.transactionId));
    const groups = (kind: 'course' | 'branch') => {
      const rows = new Map<string, Group>();
      function row(data: { courseId: string; courseName: string; branchId: string; branchName: string }) {
        const id = data[kind === 'course' ? 'courseId' : 'branchId'];
        const existing = rows.get(id);
        if (existing) return existing;
        const fresh = { name: data[kind === 'course' ? 'courseName' : 'branchName'], receivableVnd: 0, collectedVnd: 0, refundedVnd: 0, netVnd: 0, debtVnd: 0 };
        rows.set(id, fresh);
        return fresh;
      }
      for (const b of bills) { const r = row(b); r.receivableVnd += b.totalReceivableVnd; r.debtVnd += b.remainingVnd; }
      for (const t of confirmed) row(t).collectedVnd += t.amountVnd;
      for (const f of filteredRefunds) row(f).refundedVnd += f.amountVnd;
      return [...rows].map(([id, { name, ...r }]) => ({ [kind + 'Id']: id, [kind + 'Name']: name, ...r, netVnd: r.collectedVnd - r.refundedVnd }));
    };
    const totalReceivableVnd = sum(bills, b => b.totalReceivableVnd), totalCollectedVnd = sum(confirmed, amount), totalRefundedVnd = sum(filteredRefunds, amount);
    return {
      totalReceivableVnd, totalCollectedVnd, totalRefundedVnd, netCollectedVnd: totalCollectedVnd - totalRefundedVnd,
      outstandingDebtVnd: sum(bills, b => b.remainingVnd), collectionRatePercent: totalReceivableVnd ?
        Math.min(100, Math.round(sum(bills, b => b.paidConfirmedVnd) * 100 / totalReceivableVnd)) : 0,
      byCourseRows: groups('course'), byBranchRows: groups('branch'), filteredTransactions, filteredRefunds, auditLogs
    };
  }, db);
}

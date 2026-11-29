import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import type { SalesAccess } from '../../shared/types/sales-access.ts';
import * as repo from './finance-ledger.repository.ts';

const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' });
export const vnDate = (date: string | Date = new Date()) => calendar.format(new Date(date));
export async function snapshot<T>(read: (tx: DbClient) => Promise<T>, db: DbClient = pool) {
  if ('release' in db) return read(db);
  return inTransaction(async tx => {
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    return read(tx);
  }, db);
}
function enriched(bill: repo.BillRecord, today: string) {
  const derivedStatus = bill.isCancelled ? 'Cancelled' : bill.remainingVnd === 0 ? 'Paid' :
    bill.dueDate < today ? 'Overdue' : bill.paidConfirmedVnd > 0 ? 'PartiallyPaid' : 'Unpaid';
  return { ...bill, derivedStatus };
}
export async function bills(access: SalesAccess, today = vnDate(), db: DbClient = pool) {
  return (await repo.bills(access, undefined, db)).map(b => enriched(b, today));
}
export async function bill(id: string, access: SalesAccess, db: DbClient = pool) {
  const [row] = await repo.bills(access, id, db);
  if (!row) throw AppError.notFound('Không tìm thấy khoản phải thu trong phạm vi phụ trách.');
  return enriched(row, vnDate());
}
export const { unbilled, records } = repo;
export type { Transaction, Refund, Audit } from './finance-ledger.repository.ts';
export type Bill = Awaited<ReturnType<typeof bill>>;
export async function detail(id: string, access: SalesAccess, db: DbClient = pool) {
  return snapshot(async tx => ({
    receivable: await bill(id, access, tx), transactions: await records('transactions', access, { billId: id }, tx),
    receipts: await records('receipts', access, { billId: id }, tx), refunds: await records('refunds', access, { billId: id }, tx)
  }), db);
}
export async function transactions(access: SalesAccess, db: DbClient = pool) {
  return snapshot(async tx => ({ transactions: await records('transactions', access, {}, tx), auditLogs: await records('audits', access, {}, tx) }), db);
}
export async function receipts(access: SalesAccess, db: DbClient = pool) {
  return snapshot(async tx => ({
    receipts: await records('receipts', access, {}, tx),
    eligibleConfirmedTransactions: (await records('transactions', access, {}, tx)).filter(t => t.status === 'Confirmed' && !t.receiptId)
  }), db);
}
export async function overview(userId: string, db: DbClient = pool) {
  return snapshot(async tx => {
    const data = await repo.studentLedger(userId, tx);
    if (!data) throw AppError.notFound('Chưa có hồ sơ học viên.');
    const today = vnDate();
    const items = data.bills.map(b => ({
      receivableId: b.id, receivableCode: b.receivableCode, courseId: b.courseId, courseName: b.courseName, classId: b.classId,
      classCode: b.classCode, branchName: b.branchName, listedTuitionVnd: b.listedTuitionVnd, discountAmountVnd: b.discountAmountVnd,
      discountReason: b.discountReason, totalReceivableVnd: b.totalReceivableVnd, paidConfirmedVnd: b.paidConfirmedVnd,
      pendingVerificationVnd: b.pendingVerificationVnd, remainingVnd: b.remainingVnd, refundedCompletedVnd: b.refundedCompletedVnd,
      netCollectedVnd: b.netCollectedVnd, dueDate: b.dueDate, status: enriched(b, today).derivedStatus,
      receipts: data.receipts.filter(r => r.bill_id === b.id).map(({ data: r, paid_at }) => ({
        id: r.id, receiptNumber: r.receiptNumber, transactionCode: r.transactionCode, amountVnd: r.amountVnd,
        paymentMethod: r.paymentMethod, paidAt: paid_at, issuedAt: r.issuedAt, reasonContent: r.reasonContent
      }))
    }));
    const live = items.filter(b => b.status !== 'Cancelled');
    return {
      studentId: data.student.id, studentCode: data.student.code, items,
      totalReceivableVnd: live.reduce((n, b) => n + b.totalReceivableVnd, 0), totalPaidConfirmedVnd: live.reduce((n, b) => n + b.paidConfirmedVnd, 0),
      totalRemainingVnd: live.reduce((n, b) => n + b.remainingVnd, 0)
    };
  }, db);
}

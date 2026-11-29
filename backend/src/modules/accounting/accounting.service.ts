import { createHash } from 'node:crypto';
import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { requireAcademicAccess } from '../../shared/types/academic-access.ts';
import { checkBodyId, dbStatus, type SalesAccess } from '../../shared/types/sales-access.ts';
import * as ledger from '../finance-ledger/finance-ledger.service.ts';
import type { CreateBill, Payment, Receipt, Refund, RefundChange } from './accounting.schema.ts';
import * as repo from './accounting.repository.ts';

async function write<T>(work: (tx: DbClient) => Promise<T>, db: DbClient) {
  try { return await inTransaction(work, db); }
  catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === '23505')
      throw AppError.conflict('Khoản thu, mã tham chiếu hoặc chứng từ đã được ghi nhận.');
    throw err;
  }
}
async function locked(target: Parameters<typeof repo.lockBill>[0], id: string, access: SalesAccess, tx: DbClient) {
  const billId = await repo.lockBill(target, id, tx);
  if (!billId) throw AppError.notFound();
  return ledger.bill(billId, access, tx);
}
async function record<K extends 'transactions' | 'receipts' | 'refunds'>(kind: K, id: string, access: SalesAccess, tx: DbClient) {
  const [row] = await ledger.records(kind, access, { id }, tx);
  if (!row) throw AppError.notFound();
  return row;
}
function identity(key: string | undefined, input: Payment | Refund): repo.RequestIdentity {
  if (key !== undefined && !/^[\x21-\x7e]{1,128}$/.test(key)) throw AppError.badRequest('Idempotency-Key không hợp lệ.');
  return { key, hash: createHash('sha256').update(JSON.stringify(input)).digest('hex') };
}
async function replay(kind: 'payment' | 'refund', actor: string, request: repo.RequestIdentity, db: DbClient) {
  if (!request.key) return undefined;
  const previous = await repo.previousRequest(kind, actor, request.key, db);
  if (previous && previous.request_hash !== request.hash) throw AppError.conflict('Mã gửi lại đã dùng cho nội dung khác.');
  return previous?.id;
}

export async function createBill(input: CreateBill, access: SalesAccess, db: DbClient = pool) {
  return write(async tx => {
    if (!await repo.lockEnrollment(input.enrollmentId, tx)) throw AppError.notFound('Không tìm thấy ghi danh.');
    const eligible = await repo.billableEnrollment(input.enrollmentId, tx);
    if (!eligible) throw AppError.conflict('Ghi danh đã lập công nợ hoặc không thuộc diện thu.');
    requireAcademicAccess(access, eligible);
    if (input.discountAmountVnd >= eligible.listed) throw AppError.badRequest('Học phí sau giảm phải lớn hơn 0 đồng.');
    const id = await repo.createBill(input, access.userId, tx);
    return ledger.bill(id, access, tx);
  }, db);
}
export async function cancel(id: string, reason: string, access: SalesAccess, db: DbClient = pool) {
  return write(async tx => {
    const bill = await locked('receivables', id, access, tx);
    if (bill.isCancelled || bill.paidConfirmedVnd || bill.pendingVerificationVnd)
      throw AppError.conflict('Khoản phải thu đã hủy hoặc đang có giao dịch thu tiền.');
    await repo.cancelBill(id, reason, tx);
    return ledger.bill(id, access, tx);
  }, db);
}
async function issue(input: Receipt, access: SalesAccess, tx: DbClient) {
  const payment = await record('transactions', input.transactionId, access, tx);
  if (payment.status !== 'Confirmed' || payment.receiptId) throw AppError.conflict('Giao dịch chưa xác nhận hoặc đã có phiếu thu.');
  const id = await repo.receipt(input, access.userId, tx);
  const receipt = await record('receipts', id, access, tx);
  await repo.audit(input.transactionId, 'NOTE_UPDATED', 'Phát hành phiếu thu ' + receipt.receiptNumber, access.userId, tx);
  return receipt;
}
export async function createReceipt(input: Receipt, access: SalesAccess, db: DbClient = pool) {
  return write(async tx => {
    await locked('payment_transactions', input.transactionId, access, tx);
    return issue(input, access, tx);
  }, db);
}
export async function pay(input: Payment, access: SalesAccess, receiptAccess: SalesAccess, key?: string, db: DbClient = pool) {
  const request = identity(key, input);
  return write(async tx => {
    const bill = await locked('receivables', input.receivableId, access, tx);
    if (input.issueReceiptImmediately) {
      if (!receiptAccess.scopes.length) throw AppError.forbidden('Cần quyền phát hành phiếu thu.');
      await ledger.bill(bill.id, receiptAccess, tx);
    }
    const existing = await replay('payment', access.userId, request, tx);
    if (existing) {
      const transaction = await record('transactions', existing, access, tx);
      const receipt = input.issueReceiptImmediately && transaction.receiptId ? await record('receipts', transaction.receiptId, receiptAccess, tx) : undefined;
      return { transaction, receipt };
    }
    if (bill.isCancelled) throw AppError.conflict('Khoản phải thu đã hủy.');
    if (input.amountVnd > bill.remainingVnd - bill.pendingVerificationVnd)
      throw AppError.badRequest('Số tiền vượt số còn được thu sau khi trừ các khoản đang chờ.');
    const confirmed = input.paymentMethod === 'cash' || input.markAsConfirmed;
    const id = await repo.payment(input, confirmed, access.userId, request, tx);
    await repo.audit(id, 'CREATED', confirmed ? 'Ghi nhận khoản thu đã xác nhận.' : 'Ghi nhận chuyển khoản chờ đối soát.', access.userId, tx);
    await repo.syncBalance(bill.id, bill.paidConfirmedVnd + (confirmed ? input.amountVnd : 0), tx);
    const receipt = confirmed && input.issueReceiptImmediately ? await issue({ transactionId: id, reasonContent: input.note }, receiptAccess, tx) : undefined;
    return { transaction: await record('transactions', id, access, tx), receipt };
  }, db);
}
export async function changePayment(id: string, reason: string | undefined, access: SalesAccess, db: DbClient = pool) {
  return write(async tx => {
    const bill = await locked('payment_transactions', id, access, tx);
    const payment = await record('transactions', id, access, tx);
    if (reason === undefined) {
      if (payment.status !== 'PendingVerification' || payment.paymentMethod !== 'bank_transfer' || bill.isCancelled)
        throw AppError.conflict('Giao dịch không còn chờ đối soát.');
      if (payment.amountVnd > bill.remainingVnd) throw AppError.conflict('Số dư không đủ để xác nhận giao dịch.');
      await repo.confirm(id, access.userId, tx);
      await repo.syncBalance(bill.id, bill.paidConfirmedVnd + payment.amountVnd, tx);
      await repo.audit(id, 'CONFIRMED', 'Đã đối chiếu sao kê và xác nhận chuyển khoản.', access.userId, tx);
    } else {
      if (payment.status === 'Voided' || await repo.committedRefunds(id, undefined, tx) > 0)
        throw AppError.conflict('Giao dịch đã hủy hoặc có hồ sơ hoàn tiền còn hiệu lực.');
      await repo.voidPayment(id, reason, access.userId, tx);
      await repo.syncBalance(bill.id, bill.paidConfirmedVnd - (payment.status === 'Confirmed' ? payment.amountVnd : 0), tx);
      await repo.audit(id, 'VOIDED', reason, access.userId, tx);
    }
    return record('transactions', id, access, tx);
  }, db);
}
export async function createRefund(input: Refund, access: SalesAccess, key?: string, db: DbClient = pool) {
  const request = identity(key, input);
  return write(async tx => {
    await locked('payment_transactions', input.originalTransactionId, access, tx);
    const existing = await replay('refund', access.userId, request, tx);
    if (existing) return record('refunds', existing, access, tx);
    const payment = await record('transactions', input.originalTransactionId, access, tx);
    if (payment.status !== 'Confirmed') throw AppError.conflict('Chỉ hoàn tiền cho giao dịch đã xác nhận.');
    if (input.amountVnd > payment.amountVnd - await repo.committedRefunds(payment.id, undefined, tx))
      throw AppError.badRequest('Số tiền vượt hạn mức còn được hoàn.');
    const id = await repo.refund(input, access.userId, request, tx);
    const refund = await record('refunds', id, access, tx);
    await repo.audit(payment.id, 'NOTE_UPDATED', 'Đề nghị hoàn ' + refund.refundCode + ' – ' + input.reason, access.userId, tx);
    return refund;
  }, db);
}
const moves: Record<RefundChange['toStatus'], readonly string[]> = {
  Requested: ['PendingApproval', 'Cancelled'], PendingApproval: ['Approved', 'Rejected', 'Cancelled'], Approved: ['Completed', 'Cancelled'],
  Rejected: [], Completed: [], Cancelled: []
};
export async function changeRefund(id: string, input: RefundChange, createAccess: SalesAccess, approveAccess: SalesAccess, db: DbClient = pool) {
  checkBodyId(id, input.refundId);
  const needsApproval = ['Approved', 'Rejected', 'Completed'].includes(input.toStatus);
  const access = needsApproval ? approveAccess : { ...createAccess, scopes: [...createAccess.scopes, ...approveAccess.scopes] };
  if (!access.scopes.length) throw AppError.forbidden();
  return write(async tx => {
    await locked('refund_records', id, access, tx);
    const refund = await record('refunds', id, access, tx);
    if (!moves[refund.status].includes(input.toStatus)) throw AppError.conflict('Bước xử lý hoàn tiền không hợp lệ.');
    if (input.toStatus === 'Rejected' && !input.reviewNote) throw AppError.badRequest('Nhập lý do từ chối hoàn tiền.');
    if (!['Cancelled', 'Rejected'].includes(input.toStatus)) {
      const payment = await record('transactions', refund.originalTransactionId, access, tx);
      if (payment.status !== 'Confirmed' || refund.amountVnd > payment.amountVnd - await repo.committedRefunds(payment.id, id, tx))
        throw AppError.conflict('Giao dịch gốc không còn đủ hạn mức hoàn.');
    }
    await repo.changeRefund(input, dbStatus(input.toStatus), access.userId, tx);
    await repo.audit(refund.originalTransactionId, 'NOTE_UPDATED',
      [refund.refundCode, refund.status + ' → ' + input.toStatus, input.reviewNote].filter(Boolean).join(' · '), access.userId, tx);
    return record('refunds', id, access, tx);
  }, db);
}

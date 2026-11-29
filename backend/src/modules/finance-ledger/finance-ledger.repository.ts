import { pool, type DbClient } from '../../config/db.ts';
import { academicParams } from '../../shared/types/academic-access.ts';
import { scopedRecords, type SalesAccess } from '../../shared/types/sales-access.ts';

type Context = {
  studentId: string; studentCode: string; studentName: string; courseId: string; courseName: string;
  classId: string; classCode: string; branchId: string; branchName: string;
};
type BillRecord = Context & {
  id: string; receivableCode: string; totalReceivableVnd: number; paidConfirmedVnd: number; pendingVerificationVnd: number;
  remainingVnd: number; refundedCompletedVnd: number; netCollectedVnd: number; listedTuitionVnd: number; discountAmountVnd: number;
  discountReason?: string; dueDate: string; isCancelled: boolean; createdAt: string;
};
type PaymentMethod = 'cash' | 'bank_transfer';
type Transaction = Context & {
  id: string; receivableId: string; transactionCode: string; status: 'Confirmed' | 'PendingVerification' | 'Voided';
  amountVnd: number; payerName: string; paidAt: string; createdAt: string; paymentMethod: PaymentMethod; receiptId?: string
};
type Receipt = {
  id: string; receiptNumber: string; transactionId: string; transactionCode: string; receivableId: string;
  amountVnd: number; paymentMethod: PaymentMethod; issuedAt: string; reasonContent: string; isVoided: boolean
};
type Refund = Context & {
  id: string; originalTransactionId: string; refundCode: string; amountVnd: number; paymentMethod: PaymentMethod;
  status: 'Requested' | 'PendingApproval' | 'Approved' | 'Rejected' | 'Completed' | 'Cancelled'; requestedAt: string; completedAt?: string; reviewNote?: string
};
type Audit = { id: string; transactionId: string; occurredAt: string; detail: string };
type Records = { transactions: Transaction; receipts: Receipt; refunds: Refund; audits: Audit };
type Unbilled = Context & {
  enrollmentId: string; agreedTuitionVnd: number; listedTuitionVnd: number; suggestedDiscountVnd: number;
  suggestedPolicyId?: string; suggestedPolicyCode?: string
};

export async function records<K extends keyof Records>(kind: K, access: SalesAccess, filter: { billId?: string; id?: string } = {}, db: DbClient = pool) {
  const { rows } = await db.query<{ data: Records[K] }>(`SELECT data FROM finance_${kind} WHERE ${scopedRecords}
    AND ($5::text IS NULL OR bill_id::text=$5) AND ($6::text IS NULL OR id::text=$6) ORDER BY sort_at DESC,id`,
    [...academicParams(access), filter.billId, filter.id]);
  return rows.map(r => r.data);
}
export async function bills(access: SalesAccess, id?: string, db: DbClient = pool) {
  const { rows } = await db.query<{ data: BillRecord }>(`SELECT data FROM finance_bills WHERE ${scopedRecords}
    AND ($5::text IS NULL OR id::text=$5) ORDER BY created_at DESC,id`, [...academicParams(access), id]);
  return rows.map(r => r.data);
}
export async function unbilled(access: SalesAccess, db: DbClient = pool) {
  const { rows } = await db.query<{ data: Unbilled }>(`SELECT data FROM finance_unbilled WHERE ${scopedRecords}
    ORDER BY data->>'studentName',id`, academicParams(access));
  return rows.map(r => r.data);
}
export async function studentLedger(userId: string, db: DbClient = pool) {
  const student = (await db.query<{ id: string; code: string }>(`SELECT id,student_code AS code FROM student_profiles
    WHERE user_id=$1 AND is_active AND deleted_at IS NULL`, [userId])).rows[0];
  if (!student) return undefined;
  const bills = (await db.query<{ data: BillRecord }>(`SELECT data FROM finance_bills WHERE student_id=$1 ORDER BY created_at DESC,id`, [student.id])).rows;
  const receipts = (await db.query<{ bill_id: string; data: Receipt; paid_at: Date }>(`SELECT v.bill_id,v.data,t.paid_at
    FROM finance_receipts v JOIN payment_receipts p ON p.id=v.id JOIN payment_transactions t ON t.id=p.transaction_id
    WHERE p.student_id=$1 AND p.status='ISSUED' AND t.status='CONFIRMED' ORDER BY p.issued_at DESC,p.id`, [student.id])).rows;
  return { student, bills: bills.map(r => r.data), receipts };
}
export type { BillRecord, Transaction, Receipt, Refund, Audit };

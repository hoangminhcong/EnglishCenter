import { pool, type DbClient } from '../../config/db.ts';
import type { SalesOwner } from '../../shared/types/sales-access.ts';
import type { CreateBill, Payment, Receipt, Refund, RefundChange } from './accounting.schema.ts';

type Target = 'receivables' | 'payment_transactions' | 'refund_records';
export async function lockBill(target: Target, id: string, db: DbClient = pool) {
  const column = target === 'receivables' ? 'id' : 'receivable_id';
  const row = (await db.query<{ id: string; student_id: string }>(`SELECT ${column} AS id,student_id FROM ${target} WHERE id::text=$1`, [id])).rows[0];
  if (!row) return undefined;
  // Transfers lock the student before moving the bill. Child document inserts also reference the student.
  await db.query('SELECT id FROM student_profiles WHERE id=$1 FOR KEY SHARE', [row.student_id]);
  await db.query('SELECT id FROM receivables WHERE id=$1 FOR NO KEY UPDATE', [row.id]);
  return row.id;
}
export async function lockEnrollment(id: string, db: DbClient = pool) {
  const result = await db.query('SELECT s.id FROM enrollments e JOIN student_profiles s ON s.id=e.student_id WHERE e.id=$1 FOR NO KEY UPDATE OF s', [id]);
  return result.rowCount === 1;
}
export async function billableEnrollment(id: string, db: DbClient = pool) {
  return (await db.query<SalesOwner & { listed: number }>(`SELECT owner_id,department_id,branch_id,data->'listedTuitionVnd' AS listed
    FROM finance_unbilled WHERE id=$1`, [id])).rows[0];
}
export async function createBill(input: CreateBill, actor: string, db: DbClient = pool) {
  return (await db.query<{ id: string }>(`INSERT INTO receivables(student_id,enrollment_id,course_id,class_id,branch_id,tuition_policy_id,
    tuition_policy_code,listed_tuition_vnd,discount_amount_vnd,total_receivable_vnd,discount_reason,due_date,note,created_by_user_id,status)
    SELECT (data->>'studentId')::uuid,id,(data->>'courseId')::uuid,(data->>'classId')::uuid,branch_id,(data->>'suggestedPolicyId')::uuid,
      data->>'suggestedPolicyCode',(data->>'listedTuitionVnd')::bigint,$2,(data->>'listedTuitionVnd')::bigint-$2,$3,$4,$5,$6,
      CASE WHEN $4::date < (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date THEN 'OVERDUE' ELSE 'UNPAID' END
    FROM finance_unbilled WHERE id=$1 RETURNING id`,
    [input.enrollmentId, input.discountAmountVnd, input.discountReason, input.dueDate, input.note, actor])).rows[0]!.id;
}
export async function cancelBill(id: string, reason: string, db: DbClient = pool) {
  await db.query("UPDATE receivables SET status='CANCELLED',cancel_reason=$2 WHERE id=$1", [id, reason]);
}
export async function syncBalance(id: string, paid: number, db: DbClient = pool) {
  await db.query(`UPDATE receivables SET paid_confirmed_vnd=$2,status=CASE WHEN total_receivable_vnd<=$2 THEN 'PAID'
    WHEN due_date<(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date THEN 'OVERDUE'
    WHEN $2::bigint>0 THEN 'PARTIALLY_PAID' ELSE 'UNPAID' END WHERE id=$1`, [id, paid]);
}
export type RequestIdentity = { key?: string; hash: string };
export async function previousRequest(kind: 'payment' | 'refund', actor: string, key: string, db: DbClient = pool) {
  const [table, owner] = kind === 'payment' ? ['payment_transactions', 'recorded_by_user_id'] : ['refund_records', 'requested_by_user_id'];
  return (await db.query<{ id: string; request_hash: string }>(`SELECT id,request_hash FROM ${table} WHERE ${owner}=$1 AND request_key=$2`, [actor, key])).rows[0];
}
export async function payment(input: Payment, confirmed: boolean, actor: string, request: RequestIdentity, db: DbClient = pool) {
  const meta = input.paymentMethod === 'bank_transfer' ? {
    bankName: input.bankName, referenceCode: input.referenceCode, transferContent: input.transferContent ?? ''
  } : null;
  return (await db.query<{ id: string }>(`INSERT INTO payment_transactions(receivable_id,student_id,amount_vnd,payment_method,payer_name,
    paid_at,recorded_by_user_id,bank_transfer_meta,status,note,context_snapshot,request_key,request_hash)
    SELECT b.id,b.student_id,$2,$3,$4,coalesce(($5::date + (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::time) AT TIME ZONE 'Asia/Ho_Chi_Minh',now()),$6,
      CASE WHEN $7::jsonb IS NULL THEN NULL WHEN $8::boolean THEN $7::jsonb||jsonb_build_object('verifiedAt',now(),'verifiedByName',e.full_name)
      ELSE $7::jsonb END,CASE WHEN $8 THEN 'CONFIRMED' ELSE 'PENDING_VERIFICATION' END,$9,
      b.context||jsonb_build_object('recordedByName',e.full_name),$10,$11
    FROM finance_bill_context b JOIN employee_profiles e ON e.user_id=$6 WHERE b.id=$1 RETURNING id`,
    [input.receivableId, input.amountVnd, input.paymentMethod.toUpperCase(), input.payerName, input.paidDate, actor, meta, confirmed, input.note, request.key, request.hash])).rows[0]!.id;
}
export async function audit(id: string, action: string, detail: string, actor: string, db: DbClient = pool) {
  await db.query('INSERT INTO transaction_audit_logs(transaction_id,action,detail,actor_user_id) VALUES($1,$2,$3,$4)', [id, action, detail, actor]);
}
export async function confirm(id: string, actor: string, db: DbClient = pool) {
  await db.query(`UPDATE payment_transactions t SET status='CONFIRMED',bank_transfer_meta=coalesce(bank_transfer_meta,'{}'::jsonb)||
    jsonb_build_object('verifiedAt',now(),'verifiedByName',e.full_name) FROM employee_profiles e WHERE t.id=$1 AND e.user_id=$2`, [id, actor]);
}
export async function voidPayment(id: string, reason: string, actor: string, db: DbClient = pool) {
  await db.query("UPDATE payment_transactions SET status='VOIDED',void_reason=$2,voided_at=now(),voided_by_user_id=$3 WHERE id=$1", [id, reason, actor]);
  await db.query("UPDATE payment_receipts SET status='VOIDED',void_reason=$2,voided_at=now() WHERE transaction_id=$1", [id, reason]);
}
export async function receipt(input: Receipt, actor: string, db: DbClient = pool) {
  return (await db.query<{ id: string }>(`INSERT INTO payment_receipts(transaction_id,receivable_id,student_id,payer_name,cashier_user_id,
    amount_vnd,payment_method,reason_content,note,names_snapshot)
    SELECT t.id,t.receivable_id,t.student_id,t.payer_name,$2,t.amount_vnd,t.payment_method,coalesce(nullif($3,''),
      'Thu học phí '||(v.data->>'courseName')||' – Lớp '||(v.data->>'classCode')),$4,
      jsonb_build_object('studentName',v.data->>'studentName','studentCode',v.data->>'studentCode','cashierName',e.full_name)
    FROM payment_transactions t JOIN finance_transactions v ON v.id=t.id JOIN employee_profiles e ON e.user_id=$2
    WHERE t.id=$1 RETURNING id`, [input.transactionId, actor, input.reasonContent, input.note])).rows[0]!.id;
}
export async function committedRefunds(id: string, excludeId?: string, db: DbClient = pool) {
  const { rows } = await db.query<{ amount: string }>(`SELECT coalesce(sum(amount_vnd),0) AS amount FROM refund_records
    WHERE original_transaction_id=$1 AND id IS DISTINCT FROM $2::uuid AND status NOT IN ('REJECTED','CANCELLED')`, [id, excludeId]);
  return Number(rows[0]!.amount);
}
export async function refund(input: Refund, actor: string, request: RequestIdentity, db: DbClient = pool) {
  return (await db.query<{ id: string }>(`INSERT INTO refund_records(receivable_id,original_transaction_id,student_id,amount_vnd,
    payment_method,reason,status,requested_by_user_id,request_key,request_hash)
    SELECT receivable_id,id,student_id,$2,$3,$4,'PENDING_APPROVAL',$5,$6,$7 FROM payment_transactions WHERE id=$1 RETURNING id`,
    [input.originalTransactionId, input.amountVnd, input.paymentMethod.toUpperCase(), input.reason, actor, request.key, request.hash])).rows[0]!.id;
}
export async function changeRefund(input: RefundChange, status: string, actor: string, db: DbClient = pool) {
  await db.query(`UPDATE refund_records SET status=$2::varchar,reviewed_by_user_id=CASE WHEN $2::varchar IN ('APPROVED','REJECTED') THEN $3 ELSE reviewed_by_user_id END,
    reviewed_at=CASE WHEN $2::varchar IN ('APPROVED','REJECTED') THEN now() ELSE reviewed_at END,
    completed_at=CASE WHEN $2::varchar='COMPLETED' THEN now() ELSE completed_at END,
    review_note=CASE WHEN $2::varchar='COMPLETED' AND review_note IS DISTINCT FROM $4 THEN nullif(concat_ws(' | ',review_note,$4::text),'')
      ELSE coalesce($4,review_note) END WHERE id=$1`, [input.refundId, status, actor, input.reviewNote || null]);
}

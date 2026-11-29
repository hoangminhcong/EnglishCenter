-- Accounting identifiers and immutable document fields for new transactions.
CREATE SEQUENCE receivables_number;
SELECT setval('receivables_number', coalesce(max(substring(receivable_code from '^RCV-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false) FROM receivables;
ALTER TABLE receivables ALTER COLUMN receivable_code SET DEFAULT academic_code('RCV','receivables_number',4);
CREATE SEQUENCE payment_transactions_number;
SELECT setval('payment_transactions_number', coalesce(max(substring(transaction_code from '^GD-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false) FROM payment_transactions;
ALTER TABLE payment_transactions ALTER COLUMN transaction_code SET DEFAULT academic_code('GD','payment_transactions_number',4);
CREATE SEQUENCE payment_receipts_number;
SELECT setval('payment_receipts_number', coalesce(max(substring(receipt_number from '^PT-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false) FROM payment_receipts;
ALTER TABLE payment_receipts ALTER COLUMN receipt_number SET DEFAULT academic_code('PT','payment_receipts_number',4);
CREATE SEQUENCE refund_records_number;
SELECT setval('refund_records_number', coalesce(max(substring(refund_code from '^RF-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false) FROM refund_records;
ALTER TABLE refund_records ALTER COLUMN refund_code SET DEFAULT academic_code('RF','refund_records_number',4);

ALTER TABLE payment_transactions ADD COLUMN context_snapshot JSONB, ADD COLUMN request_key VARCHAR(128), ADD COLUMN request_hash TEXT;
ALTER TABLE refund_records ADD COLUMN request_key VARCHAR(128), ADD COLUMN request_hash TEXT;
ALTER TABLE payment_receipts ADD COLUMN names_snapshot JSONB;
CREATE UNIQUE INDEX uq_payment_request ON payment_transactions(recorded_by_user_id,request_key) WHERE request_key IS NOT NULL;
CREATE UNIQUE INDEX uq_refund_request ON refund_records(requested_by_user_id,request_key) WHERE request_key IS NOT NULL;
CREATE UNIQUE INDEX uq_live_bank_reference ON payment_transactions(upper(trim(bank_transfer_meta->>'referenceCode')))
  WHERE is_active AND payment_method='BANK_TRANSFER' AND status<>'VOIDED' AND nullif(trim(bank_transfer_meta->>'referenceCode'),'') IS NOT NULL;
CREATE UNIQUE INDEX uq_live_enrollment_bill ON receivables(enrollment_id) WHERE is_active AND deleted_at IS NULL AND status<>'CANCELLED';
CREATE INDEX idx_refunds_original_transaction ON refund_records(original_transaction_id,status);
CREATE INDEX idx_enrollments_previous ON enrollments(previous_enrollment_id) WHERE previous_enrollment_id IS NOT NULL;

-- The original enrollment supplies the fee. A transfer before billing supplies its current class.
CREATE VIEW finance_unbilled AS
WITH RECURSIVE chain AS (
  SELECT id AS origin,id,student_id,course_id FROM enrollments
  WHERE previous_enrollment_id IS NULL AND billing_exemption_reason IS NULL AND agreed_tuition_vnd>0 AND is_active AND deleted_at IS NULL
  UNION
  SELECT p.origin,e.id,e.student_id,e.course_id FROM enrollments e JOIN chain p ON p.id=e.previous_enrollment_id
  WHERE e.student_id=p.student_id AND e.course_id=p.course_id AND e.is_active AND e.deleted_at IS NULL
    AND (e.billing_exemption_reason IS NULL OR e.billing_exemption_reason='TRANSFER')
)
SELECT DISTINCT ON (p.origin) p.origin AS id,e.branch_id,s.created_by_user_id AS owner_id,emp.department_id,
  jsonb_strip_nulls(jsonb_build_object('enrollmentId',p.origin,'enrollmentCode',o.enrollment_code,'studentId',s.id,
    'studentCode',s.student_code,'studentName',s.full_name,'studentPhone',s.phone,'courseId',k.id,'courseName',k.name,
    'classId',c.id,'classCode',c.class_code,'branchId',b.code,'branchName',b.name,'agreedTuitionVnd',o.agreed_tuition_vnd,
    'listedTuitionVnd',coalesce(nullif(o.listed_tuition_snapshot_vnd,0),o.agreed_tuition_vnd+o.discount_snapshot_vnd),
    'suggestedDiscountVnd',o.discount_snapshot_vnd,'suggestedPolicyId',o.tuition_policy_id_snapshot,
    'suggestedPolicyCode',o.tuition_policy_code_snapshot)) AS data
FROM chain p JOIN enrollments o ON o.id=p.origin JOIN enrollments e ON e.id=p.id
JOIN student_profiles s ON s.id=e.student_id JOIN course_catalogs k ON k.id=e.course_id
JOIN classes c ON c.id=e.class_id JOIN branches b ON b.id=e.branch_id LEFT JOIN employee_profiles emp ON emp.user_id=s.created_by_user_id
WHERE e.status IN ('ACTIVE','HOLD','COMPLETED') AND s.is_active AND s.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM chain x JOIN receivables r ON r.enrollment_id=x.id
    WHERE x.origin=p.origin AND r.is_active AND r.deleted_at IS NULL AND r.status<>'CANCELLED')
ORDER BY p.origin,e.enrolled_at DESC,e.id;

CREATE VIEW finance_bill_context AS
SELECT r.id,r.student_id,r.created_by_user_id AS owner_id,emp.department_id,r.branch_id,
  jsonb_build_object('receivableId',r.id,'receivableCode',r.receivable_code,'studentId',s.id,'studentCode',s.student_code,
    'studentName',s.full_name,'courseId',k.id,'courseName',k.name,'classId',c.id,'classCode',c.class_code,
    'branchId',b.code,'branchName',b.name) AS context,
  s.phone,coalesce(emp.full_name,u.username) AS creator
FROM receivables r JOIN student_profiles s ON s.id=r.student_id JOIN course_catalogs k ON k.id=r.course_id
JOIN classes c ON c.id=r.class_id JOIN branches b ON b.id=r.branch_id JOIN user_accounts u ON u.id=r.created_by_user_id
LEFT JOIN employee_profiles emp ON emp.user_id=u.id WHERE r.is_active AND r.deleted_at IS NULL;

CREATE VIEW finance_bills AS
SELECT b.id,b.student_id,b.owner_id,b.department_id,b.branch_id,r.created_at,
  (b.context-'receivableId') || jsonb_strip_nulls(jsonb_build_object('id',r.id,'studentPhone',b.phone,'enrollmentId',r.enrollment_id,
    'listedTuitionVnd',r.listed_tuition_vnd,'discountAmountVnd',r.discount_amount_vnd,'discountReason',r.discount_reason,
    'tuitionPolicyId',r.tuition_policy_id,'tuitionPolicyCode',r.tuition_policy_code,'totalReceivableVnd',r.total_receivable_vnd,
    'dueDate',r.due_date,'isCancelled',r.status='CANCELLED','cancelReason',r.cancel_reason,'note',r.note,
    'createdByUserId',b.owner_id,'createdByName',b.creator,'createdAt',r.created_at,'updatedAt',r.updated_at,
    'paidConfirmedVnd',p.paid,'pendingVerificationVnd',t.pending,'refundedCompletedVnd',f.refunded,
    'remainingVnd',CASE WHEN r.status='CANCELLED' THEN 0 ELSE greatest(0,r.total_receivable_vnd-p.paid) END,
    'netCollectedVnd',p.paid-f.refunded,'transactionsCount',t.count)) AS data
FROM finance_bill_context b JOIN receivables r ON r.id=b.id
CROSS JOIN LATERAL (SELECT count(*) AS count,coalesce(sum(amount_vnd) FILTER (WHERE status='CONFIRMED'),0) AS confirmed,
  coalesce(sum(amount_vnd) FILTER (WHERE status='PENDING_VERIFICATION'),0) AS pending FROM payment_transactions
  WHERE receivable_id=b.id AND is_active) t
CROSS JOIN LATERAL (SELECT greatest(r.paid_confirmed_vnd,t.confirmed) AS paid) p
CROSS JOIN LATERAL (SELECT coalesce(sum(amount_vnd),0) AS refunded FROM refund_records WHERE receivable_id=b.id AND status='COMPLETED') f;

CREATE VIEW finance_transactions AS
SELECT t.id,b.id AS bill_id,b.owner_id,b.department_id,b.branch_id,t.paid_at AS sort_at,
  coalesce(t.context_snapshot,b.context) || jsonb_strip_nulls(jsonb_build_object('id',t.id,'transactionCode',t.transaction_code,
    'amountVnd',t.amount_vnd,'paymentMethod',lower(t.payment_method),'paidAt',t.paid_at,'payerName',t.payer_name,
    'recordedByUserId',u.id,'recordedByName',coalesce(t.context_snapshot->>'recordedByName',emp.full_name,u.username),
    'status',crm_status(t.status),'bankTransferMeta',t.bank_transfer_meta,'voidReason',t.void_reason,'voidedAt',t.voided_at,
    'voidedByName',coalesce(v.full_name,vu.username),'note',t.note,'receiptId',p.id,'receiptNumber',p.receipt_number,'createdAt',t.created_at)) AS data
FROM payment_transactions t JOIN finance_bill_context b ON b.id=t.receivable_id JOIN user_accounts u ON u.id=t.recorded_by_user_id
LEFT JOIN employee_profiles emp ON emp.user_id=u.id LEFT JOIN user_accounts vu ON vu.id=t.voided_by_user_id
LEFT JOIN employee_profiles v ON v.user_id=vu.id LEFT JOIN payment_receipts p ON p.transaction_id=t.id WHERE t.is_active;

CREATE VIEW finance_receipts AS
SELECT p.id,b.id AS bill_id,b.owner_id,b.department_id,b.branch_id,p.issued_at AS sort_at,
  jsonb_strip_nulls(jsonb_build_object('id',p.id,'receiptNumber',p.receipt_number,'transactionId',t.id,'transactionCode',t.transaction_code,
    'receivableId',b.id,'receivableCode',b.context->>'receivableCode','studentId',p.student_id,'studentCode',b.context->>'studentCode',
    'studentName',b.context->>'studentName','payerName',p.payer_name,'cashierUserId',u.id,'cashierName',coalesce(emp.full_name,u.username),
    'amountVnd',p.amount_vnd,'paymentMethod',lower(p.payment_method),'reasonContent',p.reason_content,'issuedAt',p.issued_at,
    'isVoided',p.status='VOIDED','voidReason',p.void_reason,'voidedAt',p.voided_at,'note',p.note)) || coalesce(p.names_snapshot,'{}'::jsonb) AS data
FROM payment_receipts p JOIN payment_transactions t ON t.id=p.transaction_id JOIN finance_bill_context b ON b.id=p.receivable_id
JOIN user_accounts u ON u.id=p.cashier_user_id LEFT JOIN employee_profiles emp ON emp.user_id=u.id;

CREATE VIEW finance_refunds AS
SELECT f.id,b.id AS bill_id,b.owner_id,b.department_id,b.branch_id,f.requested_at AS sort_at,
  (coalesce(t.context_snapshot,b.context)-'recordedByName') || jsonb_strip_nulls(jsonb_build_object('id',f.id,'refundCode',f.refund_code,
    'originalTransactionId',t.id,'originalTransactionCode',t.transaction_code,'amountVnd',f.amount_vnd,'paymentMethod',lower(f.payment_method),
    'reason',f.reason,'status',crm_status(f.status),'requestedByUserId',u.id,'requestedByName',coalesce(e.full_name,u.username),
    'requestedAt',f.requested_at,'reviewedByUserId',v.id,'reviewedByName',coalesce(emp.full_name,v.username),
    'reviewedAt',f.reviewed_at,'reviewNote',f.review_note,'completedAt',f.completed_at)) AS data
FROM refund_records f JOIN payment_transactions t ON t.id=f.original_transaction_id JOIN finance_bill_context b ON b.id=f.receivable_id
JOIN user_accounts u ON u.id=f.requested_by_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id
LEFT JOIN user_accounts v ON v.id=f.reviewed_by_user_id LEFT JOIN employee_profiles emp ON emp.user_id=v.id;

CREATE VIEW finance_audits AS
SELECT l.id,b.id AS bill_id,b.owner_id,b.department_id,b.branch_id,l.occurred_at AS sort_at,
  jsonb_build_object('id',l.id,'transactionId',t.id,'action',lower(l.action),'actorUserId',u.id,'actorName',coalesce(e.full_name,u.username),
    'occurredAt',l.occurred_at,'detail',l.detail) AS data
FROM transaction_audit_logs l JOIN payment_transactions t ON t.id=l.transaction_id JOIN finance_bill_context b ON b.id=t.receivable_id
JOIN user_accounts u ON u.id=l.actor_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id;

-- Freeze the names and class available at upgrade for documents that predate snapshots.
UPDATE payment_transactions t
SET context_snapshot=b.context||jsonb_build_object('recordedByName',coalesce(e.full_name,u.username))
FROM finance_bill_context b,user_accounts u LEFT JOIN employee_profiles e ON e.user_id=u.id
WHERE b.id=t.receivable_id AND u.id=t.recorded_by_user_id AND t.context_snapshot IS NULL;

UPDATE payment_receipts p
SET names_snapshot=jsonb_build_object('studentName',s.full_name,'studentCode',s.student_code,'cashierName',coalesce(e.full_name,u.username))
FROM student_profiles s,user_accounts u LEFT JOIN employee_profiles e ON e.user_id=u.id
WHERE s.id=p.student_id AND u.id=p.cashier_user_id AND p.names_snapshot IS NULL;

import { z } from 'zod';

const id = z.uuid();
const date = z.iso.date().refine(value => !value.startsWith('0000'), 'Ngày không hợp lệ.');
const required = z.string().trim().min(1);
const note = z.string().trim().max(4000).optional();
const method = z.enum(['cash', 'bank_transfer']);
export const receiptBody = z.object({ transactionId: id, reasonContent: note, note });
export const billBody = z.object({
  enrollmentId: id, discountAmountVnd: z.int().nonnegative(), discountReason: note, dueDate: date, note
});
export const cancelBody = z.object({ reason: required.max(4000) });
export const voidBody = z.object({ voidReason: required.max(4000) });
export const confirmBody = z.strictObject({}).optional();
export const paymentBody = z.object({
  receivableId: id, amountVnd: z.int().positive(), paymentMethod: method, payerName: required.max(150),
  paidDate: z.union([date, z.literal('')]).optional().transform(value => value || undefined),
  markAsConfirmed: z.boolean(), issueReceiptImmediately: z.boolean(),
  bankName: note, referenceCode: z.string().trim().toUpperCase().max(160).optional(), transferContent: note, note
}).superRefine((input, ctx) => {
  if (input.paymentMethod === 'bank_transfer') {
    for (const field of ['bankName', 'referenceCode'] as const) {
      if (!input[field]) ctx.addIssue({ code: 'custom', path: [field], message: 'Chuyển khoản cần tên ngân hàng và mã tham chiếu.' });
    }
  }
});
export const refundBody = z.object({ originalTransactionId: id, amountVnd: z.int().positive(), paymentMethod: method, reason: required.max(4000) });
export const refundStatusBody = z.object({
  refundId: id, toStatus: z.enum(['Requested', 'PendingApproval', 'Approved', 'Rejected', 'Completed', 'Cancelled']), reviewNote: note
});
export type CreateBill = z.infer<typeof billBody>;
export type Payment = z.infer<typeof paymentBody>;
export type Receipt = z.infer<typeof receiptBody>;
export type Refund = z.infer<typeof refundBody>;
export type RefundChange = z.infer<typeof refundStatusBody>;

import {
  type PaymentReceiptDto,
  type PaymentTransactionDto,
  type RefundRequestDto,
  type RefundStatus,
  type TransactionAuditLogDto,
} from '@english-center/contracts'
import { getTodayIsoInVietnam } from '@english-center/utils'
import { STAFF_API_ENDPOINTS } from '@/services/api/endpoints'
import { StaffApiClientError, staffHttpClient } from '@/services/api/httpClient'
import type {
  AccountingDashboardData,
  AccountingDashboardPeriod,
  CreateReceivableInput,
  CreateRefundInput,
  EnrichedReceivableItem,
  FinancialReportFilters,
  FinancialReportSummary,
  ReceivableDetailBundle,
  RecordPaymentInput,
  UnbilledEnrollmentOption,
} from '@/features/accounting/types/accounting.types'

export interface AccountingActor {
  userId: string
  fullName: string
  canApproveRefunds: boolean
}

export function computeRefundableCeilingForTransaction(
  tx: PaymentTransactionDto,
  allRefunds: readonly RefundRequestDto[],
): number {
  if (tx.status !== 'Confirmed') return 0
  const committedRefunds = allRefunds
    .filter(
      (r) =>
        r.originalTransactionId === tx.id &&
        r.status !== 'Rejected' &&
        r.status !== 'Cancelled',
    )
    .reduce((sum, r) => sum + r.amountVnd, 0)
  return Math.max(0, tx.amountVnd - committedRefunds)
}

export const accountingApi = {
  async getDashboardData(
    todayYmdVn = getTodayIsoInVietnam(),
    period: AccountingDashboardPeriod = 'this_month',
  ): Promise<AccountingDashboardData> {
    return staffHttpClient.get<AccountingDashboardData>(
      `${STAFF_API_ENDPOINTS.accounting.dashboard}?today=${encodeURIComponent(todayYmdVn)}&period=${period}`,
    )
  },

  async listReceivables(_todayYmdVn = getTodayIsoInVietnam()): Promise<EnrichedReceivableItem[]> {
    return staffHttpClient.get<EnrichedReceivableItem[]>(
      STAFF_API_ENDPOINTS.accounting.receivables,
    )
  },

  async getReceivableDetail(
    receivableId: string,
    _todayYmdVn = getTodayIsoInVietnam(),
  ): Promise<ReceivableDetailBundle> {
    return staffHttpClient.get<ReceivableDetailBundle>(
      STAFF_API_ENDPOINTS.accounting.receivableDetail(receivableId),
    )
  },

  /**
   * Liệt kê các Enrollment hợp lệ (từ Academic) chưa được tạo Khoản phải thu để Kế toán khởi tạo.
   * Loại trừ Enrollment chuyển lớp, học lại miễn phí, khôi phục sau bảo lưu đã có công nợ hoặc học phí 0đ.
   */
  async listUnbilledEnrollments(): Promise<UnbilledEnrollmentOption[]> {
    return staffHttpClient.get<UnbilledEnrollmentOption[]>(
      STAFF_API_ENDPOINTS.accounting.unbilledEnrollments,
    )
  },

  async createReceivable(
    _actor: AccountingActor,
    input: CreateReceivableInput,
  ): Promise<EnrichedReceivableItem> {
    if (!input.enrollmentId) {
      throw new StaffApiClientError(
        'Vui lòng chọn học viên & bản ghi ghi danh (Enrollment) hợp lệ.',
        400,
      )
    }
    if (!input.dueDate) {
      throw new StaffApiClientError('Vui lòng chọn hạn thanh toán cho khoản phải thu.', 400)
    }
    if (input.discountAmountVnd < 0) {
      throw new StaffApiClientError('Mức ưu đãi giảm trừ không được là số âm.', 400)
    }

    return staffHttpClient.post<EnrichedReceivableItem>(
      STAFF_API_ENDPOINTS.accounting.receivables,
      input,
    )
  },

  async cancelReceivable(
    _actor: AccountingActor,
    input: { receivableId: string; reason: string },
  ): Promise<EnrichedReceivableItem> {
    if (!input.reason.trim()) {
      throw new StaffApiClientError(
        'Bắt buộc nhập lý do hủy khoản phải thu để lưu vết kế toán.',
        400,
      )
    }

    return staffHttpClient.post<EnrichedReceivableItem>(
      STAFF_API_ENDPOINTS.accounting.receivableCancel(input.receivableId),
      { reason: input.reason.trim() },
    )
  },

  async listTransactions(): Promise<{
    transactions: PaymentTransactionDto[]
    auditLogs: TransactionAuditLogDto[]
  }> {
    return staffHttpClient.get<{
      transactions: PaymentTransactionDto[]
      auditLogs: TransactionAuditLogDto[]
    }>(STAFF_API_ENDPOINTS.accounting.transactions)
  },

  async recordPayment(
    _actor: AccountingActor,
    input: RecordPaymentInput,
    requestKey?: string,
  ): Promise<{ transaction: PaymentTransactionDto; receipt?: PaymentReceiptDto }> {
    if (!Number.isFinite(input.amountVnd) || input.amountVnd <= 0) {
      throw new StaffApiClientError('Số tiền thanh toán phải lớn hơn 0đ (chặn số tiền âm/0đ).', 400)
    }
    if (!input.payerName.trim()) {
      throw new StaffApiClientError('Vui lòng nhập họ tên người nộp tiền.', 400)
    }
    if (input.paymentMethod === 'bank_transfer') {
      if (!input.bankName?.trim() || !input.referenceCode?.trim()) {
        throw new StaffApiClientError(
          'Thanh toán chuyển khoản bắt buộc nhập Ngân hàng nhận và Mã tham chiếu/Ủy nhiệm chi để đối chiếu thủ công.',
          400,
        )
      }
    }

    return staffHttpClient.post<{
      transaction: PaymentTransactionDto
      receipt?: PaymentReceiptDto
    }>(STAFF_API_ENDPOINTS.accounting.payments, input, requestKey ? { 'Idempotency-Key': requestKey } : undefined)
  },

  async confirmBankTransfer(
    _actor: AccountingActor,
    transactionId: string,
  ): Promise<PaymentTransactionDto> {
    return staffHttpClient.post<PaymentTransactionDto>(
      STAFF_API_ENDPOINTS.accounting.paymentConfirm(transactionId),
      {},
    )
  },

  /**
   * Giao dịch tài chính KHÔNG được xóa tùy tiện. Nếu ghi sai, thực hiện Void (Hủy nghiệp vụ) kèm lý do bắt buộc,
   * đồng thời đánh dấu hủy (isVoided) lên Phiếu thu đã cấp (nếu có) và lưu Audit Log.
   */
  async voidTransaction(
    _actor: AccountingActor,
    transactionId: string,
    voidReason: string,
  ): Promise<PaymentTransactionDto> {
    const trimmedReason = voidReason.trim()
    if (!trimmedReason) {
      throw new StaffApiClientError(
        'Bắt buộc nhập lý do hủy nghiệp vụ (Void) giao dịch để lưu vết kiểm toán.',
        400,
      )
    }

    return staffHttpClient.post<PaymentTransactionDto>(
      STAFF_API_ENDPOINTS.accounting.paymentVoid(transactionId),
      { voidReason: trimmedReason },
    )
  },

  async listReceipts(): Promise<{
    receipts: PaymentReceiptDto[]
    eligibleConfirmedTransactions: PaymentTransactionDto[]
  }> {
    return staffHttpClient.get<{
      receipts: PaymentReceiptDto[]
      eligibleConfirmedTransactions: PaymentTransactionDto[]
    }>(STAFF_API_ENDPOINTS.accounting.receipts)
  },

  async createReceiptFromTransaction(
    _actor: AccountingActor,
    input: { transactionId: string; reasonContent?: string; note?: string },
  ): Promise<PaymentReceiptDto> {
    return staffHttpClient.post<PaymentReceiptDto>(STAFF_API_ENDPOINTS.accounting.receipts, input)
  },

  async listRefunds(): Promise<RefundRequestDto[]> {
    return staffHttpClient.get<RefundRequestDto[]>(STAFF_API_ENDPOINTS.accounting.refunds)
  },

  async createRefundRequest(
    _actor: AccountingActor,
    input: CreateRefundInput,
    requestKey?: string,
  ): Promise<RefundRequestDto> {
    if (!Number.isFinite(input.amountVnd) || input.amountVnd <= 0) {
      throw new StaffApiClientError('Số tiền yêu cầu hoàn phải lớn hơn 0đ.', 400)
    }
    if (!input.reason.trim()) {
      throw new StaffApiClientError('Bắt buộc nhập lý do hoàn tiền cụ thể.', 400)
    }

    return staffHttpClient.post<RefundRequestDto>(STAFF_API_ENDPOINTS.accounting.refunds, input, requestKey ? { 'Idempotency-Key': requestKey } : undefined)
  },

  async transitionRefundStatus(
    actor: AccountingActor,
    input: { refundId: string; toStatus: RefundStatus; reviewNote?: string },
  ): Promise<RefundRequestDto> {
    if (
      (input.toStatus === 'Approved' ||
        input.toStatus === 'Rejected' ||
        input.toStatus === 'Completed') &&
      !actor.canApproveRefunds
    ) {
      throw new StaffApiClientError(
        'Bạn không có quyền phê duyệt hoặc hoàn tất yêu cầu hoàn tiền (finance.refunds.approve).',
        403,
      )
    }

    return staffHttpClient.post<RefundRequestDto>(
      STAFF_API_ENDPOINTS.accounting.refundStatus(input.refundId),
      input,
    )
  },

  async getFinancialReport(
    filters: FinancialReportFilters,
    _todayYmdVn = getTodayIsoInVietnam(),
  ): Promise<FinancialReportSummary> {
    const qs = new URLSearchParams({
      fromDate: filters.fromDate,
      toDate: filters.toDate,
      courseId: filters.courseId,
      classId: filters.classId,
      branchId: filters.branchId,
      paymentMethod: filters.paymentMethod,
      transactionStatus: filters.transactionStatus,
    }).toString()
    return staffHttpClient.get<FinancialReportSummary>(
      `${STAFF_API_ENDPOINTS.accounting.reports}?${qs}`,
    )
  },
}

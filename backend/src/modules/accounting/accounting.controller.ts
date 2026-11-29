import type { Request, Response } from 'express';
import { salesAccess } from '../../shared/types/sales-access.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as ledger from '../finance-ledger/finance-ledger.service.ts';
import * as reports from '../accounting-reports/accounting-reports.service.ts';
import * as accounting from './accounting.service.ts';

type StaffRequest = Request<{ id: string }>;
export async function overview(req: Request, res: Response) {
  if (req.auth!.accountType !== 'STUDENT') throw AppError.forbidden();
  sendSuccess(res, await ledger.overview(req.auth!.userId));
}

export async function dashboard(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.dashboard.view');
  sendSuccess(res, await reports.dashboard(res.locals.query, access));
}

export async function bills(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.receivables.view');
  sendSuccess(res, await ledger.bills(access));
}

export async function eligible(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.receivables.view');
  sendSuccess(res, await ledger.unbilled(access));
}

export async function detail(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.receivables.view');
  sendSuccess(res, await ledger.detail(req.params.id, access));
}

export async function createBill(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.receivables.create');
  sendSuccess(res, await accounting.createBill(req.body, access), undefined, 201);
}

export async function cancel(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.receivables.create');
  sendSuccess(res, await accounting.cancel(req.params.id, req.body.reason, access));
}

export async function transactions(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.transactions.view');
  sendSuccess(res, await ledger.transactions(access));
}

export async function pay(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.payments.create');
  sendSuccess(res, await accounting.pay(req.body, access, salesAccess(req.auth!.staffSession!, 'finance.receipts.create'), req.header('Idempotency-Key')), undefined, 201);
}

export async function confirm(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.payments.update');
  sendSuccess(res, await accounting.changePayment(req.params.id, undefined, access));
}

export async function voidPayment(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.payments.update');
  sendSuccess(res, await accounting.changePayment(req.params.id, req.body.voidReason, access));
}

export async function receipts(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.receipts.view');
  sendSuccess(res, await ledger.receipts(access));
}

export async function createReceipt(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.receipts.create');
  sendSuccess(res, await accounting.createReceipt(req.body, access), undefined, 201);
}

export async function refunds(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.refunds.view');
  sendSuccess(res, await ledger.records('refunds', access));
}

export async function createRefund(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.refunds.create');
  sendSuccess(res, await accounting.createRefund(req.body, access, req.header('Idempotency-Key')), undefined, 201);
}

export async function changeRefund(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.refunds.create');
  sendSuccess(res, await accounting.changeRefund(req.params.id, req.body, access, salesAccess(req.auth!.staffSession!, 'finance.refunds.approve')));
}

export async function report(req: StaffRequest, res: Response) {
  const access = salesAccess(req.auth!.staffSession!, 'finance.reports.view');
  sendSuccess(res, await reports.report(res.locals.query, access));
}

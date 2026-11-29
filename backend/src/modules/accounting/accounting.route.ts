import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.middleware.ts';
import { requirePermission, requireAnyPermission } from '../../shared/middlewares/rbac.middleware.ts';
import { validateBody, validateQuery } from '../../shared/middlewares/validate.middleware.ts';
import * as schema from './accounting.schema.ts';
import { dashboardQuery, reportQuery } from '../accounting-reports/accounting-reports.service.ts';
import * as controller from './accounting.controller.ts';

export const studentTuitionRouter = Router();
studentTuitionRouter.get('/students/me/tuition-overview', requireAuth, controller.overview);

export const accountingRouter = Router();
accountingRouter.use(requireAuth);
accountingRouter.get('/dashboard', requirePermission('finance.dashboard.view'), validateQuery(dashboardQuery), controller.dashboard);
accountingRouter.get('/receivables', requirePermission('finance.receivables.view'), controller.bills);
accountingRouter.get('/unbilled-enrollments', requirePermission('finance.receivables.view'), controller.eligible);
accountingRouter.get('/receivables/:id', requirePermission('finance.receivables.view'), controller.detail);
accountingRouter.post('/receivables', requirePermission('finance.receivables.create'), validateBody(schema.billBody), controller.createBill);
accountingRouter.post('/receivables/:id/cancel', requirePermission('finance.receivables.create'), validateBody(schema.cancelBody), controller.cancel);
accountingRouter.get('/transactions', requirePermission('finance.transactions.view'), controller.transactions);
accountingRouter.post('/payments', requirePermission('finance.payments.create'), validateBody(schema.paymentBody), controller.pay);
accountingRouter.post('/payments/:id/confirm', requirePermission('finance.payments.update'), validateBody(schema.confirmBody), controller.confirm);
accountingRouter.post('/payments/:id/void', requirePermission('finance.payments.update'), validateBody(schema.voidBody), controller.voidPayment);
accountingRouter.get('/receipts', requirePermission('finance.receipts.view'), controller.receipts);
accountingRouter.post('/receipts', requirePermission('finance.receipts.create'), validateBody(schema.receiptBody), controller.createReceipt);
accountingRouter.get('/refunds', requirePermission('finance.refunds.view'), controller.refunds);
accountingRouter.post('/refunds', requirePermission('finance.refunds.create'), validateBody(schema.refundBody), controller.createRefund);
accountingRouter.post('/refunds/:id/status', requireAnyPermission('finance.refunds.create', 'finance.refunds.approve'), validateBody(schema.refundStatusBody), controller.changeRefund);
accountingRouter.get('/reports', requirePermission('finance.reports.view'), validateQuery(reportQuery), controller.report);

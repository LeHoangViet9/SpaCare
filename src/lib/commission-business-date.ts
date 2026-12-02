import type { ClientSession } from 'mongoose';
import { Commission, InvoiceLineCommission, SaleCommission, SharedSaleCommission } from './models';
import { openCommissionEarnedAt } from './commission-period';
import { hasSettledCommissionLedgers } from './commission-settlement';
import { ensure, spaDay } from './rules';

// Invoice.createdAt is the existing business/issue date; recordedAt is entry time.
export function invoiceCommissionDate(invoice: { createdAt: Date | string }): Date {
  const date = new Date(invoice.createdAt);
  ensure(Number.isFinite(date.getTime()), 'Hóa đơn thiếu ngày nghiệp vụ hợp lệ; cần đối soát.', 409);
  return date;
}

// Caller holds the tenant Control lock and owns the transaction. Never move a
// settled ledger/snapshot, operational timestamp, receipt, or inventory entry.
export async function moveInvoiceCommissionPeriod(spaId: string, invoice: any, previousDate: Date | string, session: ClientSession, apply = true) {
  const businessDate = invoiceCommissionDate(invoice);
  const datePeriodChanged = spaDay(new Date(previousDate)).slice(0, 7) !== spaDay(businessDate).slice(0, 7);
  const scope = { spaId, invoiceId: invoice._id, cancelledAt: { $exists: false } };
  const commission = await Commission.find(scope).session(session);
  const line = await InvoiceLineCommission.find(scope).session(session);
  const sale = await SaleCommission.find(scope).session(session);
  const shared = await SharedSaleCommission.find(scope).session(session);
  const settled = await hasSettledCommissionLedgers({ spaId }, { commission, invoiceLineCommission: line, saleCommission: sale, sharedSaleCommission: shared }, session);
  ensure(!datePeriodChanged || !settled,
    'Hoa hồng hóa đơn đã thuộc lương duyệt/đã chi; cần đối soát chuyển kỳ riêng, không sửa lịch sử.', 409);
  if (settled) return [];
  const changes = [];
  for (const row of [...commission, ...line, ...sale, ...shared]) {
    const earnedAt = await openCommissionEarnedAt(spaId, row.staffId, session, businessDate);
    if (spaDay(new Date(row.earnedAt)).slice(0, 7) === spaDay(earnedAt).slice(0, 7)) continue;
    changes.push({ ledgerId: row._id, staffId: row.staffId, before: row.earnedAt, after: earnedAt });
    if (apply) {
      row.earnedAt = earnedAt;
      await row.save({ session });
    }
  }
  return changes;
}

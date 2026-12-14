import type { ClientSession } from 'mongoose';
import { Commission, InvoiceLineCommission, SaleCommission, SharedSaleCommission } from './models';
import { openCommissionEarnedAt } from './commission-period';
import { classifyCommissionSnapshotMembership, commissionSnapshotMembership, type CommissionRows } from './commission-settlement';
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
  const rows = {
    commission: await Commission.find(scope).session(session),
    invoiceLineCommission: await InvoiceLineCommission.find(scope).session(session),
    saleCommission: await SaleCommission.find(scope).session(session),
    sharedSaleCommission: await SharedSaleCommission.find(scope).session(session),
  };
  const allRows = Object.values(rows).flat();
  const { membership, linkedPayrolls } = await commissionSnapshotMembership({ spaId }, rows as CommissionRows, session);
  const isSettled = (type: keyof typeof rows, row: (typeof allRows)[number]) =>
    classifyCommissionSnapshotMembership(type, row, membership, row.payrollId == null ? undefined : linkedPayrolls.get(String(row.payrollId))) === 'SETTLED';
  const settledCount = (Object.entries(rows) as Array<[keyof typeof rows, (typeof allRows)[number][]]>)
    .reduce((count, [type, ledgerRows]) => count + ledgerRows.filter(row => isSettled(type, row)).length, 0);
  ensure(!datePeriodChanged || settledCount === 0,
    'Hoa hồng hóa đơn đã thuộc lương duyệt/đã chi; cần đối soát chuyển kỳ riêng, không sửa lịch sử.', 409);
  const moved: Array<{ ledgerId: unknown; ledgerType: keyof typeof rows; staffId: unknown; before: Date; after: Date }> = [];
  const kept: Array<{ ledgerId: unknown; ledgerType: keyof typeof rows; staffId: unknown; earnedAt: Date; reason: 'SETTLED_PAYROLL_SNAPSHOT' | 'ALREADY_AT_BUSINESS_DATE' }> = [];
  for (const [type, ledgerRows] of Object.entries(rows) as Array<[keyof typeof rows, (typeof allRows)[number][]]>) {
    for (const row of ledgerRows) {
      if (isSettled(type, row)) {
        kept.push({ ledgerId: row._id, ledgerType: type, staffId: row.staffId, earnedAt: row.earnedAt, reason: 'SETTLED_PAYROLL_SNAPSHOT' });
        continue;
      }
      const earnedAt = await openCommissionEarnedAt(spaId, row.staffId, session, businessDate);
      if (new Date(row.earnedAt).getTime() === earnedAt.getTime()) {
        kept.push({ ledgerId: row._id, ledgerType: type, staffId: row.staffId, earnedAt: row.earnedAt, reason: 'ALREADY_AT_BUSINESS_DATE' });
        continue;
      }
      moved.push({ ledgerId: row._id, ledgerType: type, staffId: row.staffId, before: row.earnedAt, after: earnedAt });
      if (apply) {
        row.earnedAt = earnedAt;
        await row.save({ session });
      }
    }
  }
  return { moved, kept, movedCount: moved.length, keptCount: kept.length, settledCount: kept.filter(row => row.reason === 'SETTLED_PAYROLL_SNAPSHOT').length };
}

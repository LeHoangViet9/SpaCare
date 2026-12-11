import type { ClientSession } from 'mongoose';
import { Commission, InvoiceLineCommission, Payroll, SaleCommission, SharedSaleCommission } from './models';
import { isSettledPayrollSnapshot, payrollSnapshotLedgerIds } from './salary-overview';
import { ensure, spaDay } from './rules';

type TenantScope = { spaId: unknown; staffId?: unknown };
type CommissionLedgerName = 'commission' | 'invoiceLineCommission' | 'saleCommission' | 'sharedSaleCommission';
export type CommissionRows = Record<CommissionLedgerName, Array<{ _id: unknown; payrollId?: unknown }>>;

type PayrollSnapshotRow = {
  _id: unknown;
  status: string;
  staffId?: unknown;
  month?: string;
  commissionIds?: unknown[];
  invoiceLineCommissionIds?: unknown[];
  saleCommissionIds?: unknown[];
  sharedSaleCommissionIds?: unknown[];
};
type CommissionSnapshotMembership = Record<CommissionLedgerName, Map<string, PayrollSnapshotRow[]>>;

function idsInPayrollSnapshot(type: CommissionLedgerName, payroll: PayrollSnapshotRow): string[] {
  const values = type === 'commission' ? payroll.commissionIds || []
    : type === 'invoiceLineCommission' ? [...(payroll.commissionIds || []), ...(payroll.invoiceLineCommissionIds || [])]
    : type === 'saleCommission' ? payroll.saleCommissionIds || []
    : payroll.sharedSaleCommissionIds || [];
  return values.map(String);
}

function snapshotMembershipCount(type: CommissionLedgerName, payroll: PayrollSnapshotRow, ledgerId: string): number {
  return idsInPayrollSnapshot(type, payroll).filter(id => id === ledgerId).length;
}

/** Keeps each matching closed payroll document so ambiguity cannot disappear into a Set. */
export function mapClosedCommissionSnapshotMembership(
  payrolls: PayrollSnapshotRow[],
  candidates: CommissionRows,
): CommissionSnapshotMembership {
  const membership: CommissionSnapshotMembership = {
    commission: new Map(), invoiceLineCommission: new Map(),
    saleCommission: new Map(), sharedSaleCommission: new Map(),
  };
  for (const payroll of payrolls) {
    if (!['APPROVED', 'PAID'].includes(String(payroll.status))) continue;
    for (const type of Object.keys(membership) as CommissionLedgerName[]) {
      const snapshotIds = idsInPayrollSnapshot(type, payroll);
      const candidateIds = new Set(candidates[type].map(row => String(row._id)));
      for (const id of snapshotIds) {
        if (!candidateIds.has(id)) continue;
        const records = membership[type].get(id) || [];
        records.push(payroll);
        membership[type].set(id, records);
      }
    }
  }
  return membership;
}

/**
 * Resolves a candidate against actual snapshot membership and its payroll link.
 * Any missing, mismatched, duplicate, or otherwise ambiguous relationship fails closed.
 */
export function classifyCommissionSnapshotMembership(
  type: CommissionLedgerName,
  ledger: { _id: unknown; payrollId?: unknown; staffId?: unknown; earnedAt?: Date | string },
  membership: CommissionSnapshotMembership,
  linkedPayroll: PayrollSnapshotRow | undefined,
): 'OPEN' | 'SETTLED' {
  const ledgerId = String(ledger._id);
  const linkedPayrollId = ledger.payrollId == null ? undefined : String(ledger.payrollId);
  const matches = membership[type].get(ledgerId) || [];
  ensure(matches.length <= 1,
    'Ledger hoa hồng xuất hiện trong nhiều snapshot lương đã chốt; cần đối soát.', 409);

  if (!linkedPayrollId) {
    ensure(matches.length === 0,
      'Snapshot lương đã chốt có ledger nhưng ledger thiếu payrollId tương ứng; cần đối soát.', 409);
    return 'OPEN';
  }

  ensure(linkedPayroll && String(linkedPayroll._id) === linkedPayrollId,
    'Ledger hoa hồng liên kết tới payroll không tồn tại; cần đối soát.', 409);
  const earnedAt = new Date(ledger.earnedAt || NaN);
  ensure(linkedPayroll!.staffId != null && ledger.staffId != null
    && String(linkedPayroll!.staffId) === String(ledger.staffId)
    && Number.isFinite(earnedAt.getTime()) && linkedPayroll!.month === spaDay(earnedAt).slice(0, 7),
  'Payroll và ledger hoa hồng không khớp nhân viên hoặc kỳ; cần đối soát.', 409);
  const linkedSnapshotMembershipCount = snapshotMembershipCount(type, linkedPayroll!, ledgerId);
  if (linkedPayroll!.status === 'DRAFT') {
    ensure(linkedSnapshotMembershipCount === 1 && matches.length === 0,
      'Ledger hoa hồng liên kết payroll DRAFT không nhất quán với snapshot; cần đối soát.', 409);
    return 'OPEN';
  }

  ensure(['APPROVED', 'PAID'].includes(String(linkedPayroll!.status))
    && matches.length === 1 && String(matches[0]._id) === linkedPayrollId && linkedSnapshotMembershipCount === 1,
  'Ledger hoa hồng không khớp duy nhất với snapshot payroll đã chốt; cần đối soát.', 409);
  return 'SETTLED';
}

export async function commissionSnapshotMembership(
  scope: TenantScope,
  candidates: CommissionRows,
  session?: ClientSession,
): Promise<{ membership: CommissionSnapshotMembership; linkedPayrolls: Map<string, PayrollSnapshotRow> }> {
  const clauses: Record<string, unknown>[] = [];
  if (candidates.commission.length) clauses.push({ commissionIds: { $in: candidates.commission.map(row => row._id) } });
  if (candidates.invoiceLineCommission.length) clauses.push(
    { commissionIds: { $in: candidates.invoiceLineCommission.map(row => row._id) } },
    { invoiceLineCommissionIds: { $in: candidates.invoiceLineCommission.map(row => row._id) } },
  );
  if (candidates.saleCommission.length) clauses.push({ saleCommissionIds: { $in: candidates.saleCommission.map(row => row._id) } });
  if (candidates.sharedSaleCommission.length) clauses.push({ sharedSaleCommissionIds: { $in: candidates.sharedSaleCommission.map(row => row._id) } });

  const snapshotFields = 'staffId month commissionIds invoiceLineCommissionIds saleCommissionIds sharedSaleCommissionIds';
  const closedSnapshots = clauses.length
    ? await Payroll.find({ ...scope, status: { $in: ['APPROVED', 'PAID'] }, $or: clauses })
      .select(`_id status ${snapshotFields}`).session(session || null).lean() as PayrollSnapshotRow[]
    : [];
  const membership = mapClosedCommissionSnapshotMembership(closedSnapshots, candidates);
  const linkedIds = [...new Set(Object.values(candidates).flatMap(rows => rows)
    .map(row => row.payrollId).filter((id): id is NonNullable<typeof id> => id != null).map(String))];
  const linkedRows = linkedIds.length
    ? await Payroll.find({ ...scope, _id: { $in: linkedIds } }).select(`_id status ${snapshotFields}`).session(session || null).lean() as PayrollSnapshotRow[]
    : [];
  return { membership, linkedPayrolls: new Map(linkedRows.map(row => [String(row._id), row])) };
}

// Legacy approved payrolls may hold InvoiceLineCommission IDs in commissionIds.
// The strict resolver below accepts that field for compatibility, but still
// requires the ledger's payrollId to identify the same unique snapshot.
export async function hasSettledInvoiceLineCommission(
  scope: TenantScope,
  rows: Array<{ _id: unknown; payrollId?: unknown }>,
  session: ClientSession,
): Promise<boolean> {
  if (!rows.length) return false;
  return (await settledCommissionLedgerIdSet(scope, {
    commission: [], invoiceLineCommission: rows, saleCommission: [], sharedSaleCommission: [],
  }, session)).size > 0;
}

export async function hasSettledCommissionLedgers(
  scope: TenantScope,
  rows: CommissionRows,
  session?: ClientSession,
): Promise<boolean> {
  return (await settledCommissionLedgerIdSet(scope, rows, session)).size > 0;
}

/** Returns the subset of ledger IDs from `rows` that belong to an actually settled snapshot. */
export async function settledCommissionLedgerIdSet(
  scope: TenantScope,
  rows: CommissionRows,
  session?: ClientSession,
): Promise<Set<string>> {
  const result = new Set<string>();
  const { membership, linkedPayrolls } = await commissionSnapshotMembership(scope, rows, session);
  for (const type of Object.keys(rows) as CommissionLedgerName[]) {
    for (const row of rows[type]) {
      if (classifyCommissionSnapshotMembership(type, row, membership,
        row.payrollId == null ? undefined : linkedPayrolls.get(String(row.payrollId))) === 'SETTLED') {
        result.add(String(row._id));
      }
    }
  }
  return result;
}

/** Identifies which APPROVED/PAID payroll documents have actual snapshot ledger evidence. */
export async function settledPayrollIdsIn(
  scope: TenantScope,
  payrolls: Array<{
    _id: unknown;
    status?: string;
    approvedBy?: unknown;
    approvedAt?: unknown;
    paidBy?: unknown;
    paidAt?: unknown;
    receiptId?: unknown;
    commissionTotal?: number;
    commissionCount?: number;
    commissionIds?: unknown[];
    invoiceLineCommissionIds?: unknown[];
    saleCommissionIds?: unknown[];
    sharedSaleCommissionIds?: unknown[];
  }>,
  session?: ClientSession,
): Promise<Set<string>> {
  const candidates = payrolls.filter(p => ['APPROVED', 'PAID'].includes(String(p.status)));
  const needLedgerLookup = candidates.filter(p => payrollSnapshotLedgerIds(p).length === 0).map(p => p._id);
  const attachedPayrollIds = new Set<string>();
  if (needLedgerLookup.length) {
    const filter = { spaId: scope.spaId, payrollId: { $in: needLedgerLookup }, cancelledAt: { $exists: false } };
    for (const model of [Commission, InvoiceLineCommission, SaleCommission, SharedSaleCommission]) {
      let query = model.find(filter).select('payrollId');
      if (session) query = query.session(session);
      const found = await query.lean();
      for (const row of found) {
        if (row.payrollId) attachedPayrollIds.add(String(row.payrollId));
      }
    }
  }
  const settled = new Set<string>();
  for (const payroll of candidates) {
    if (isSettledPayrollSnapshot(payroll, attachedPayrollIds)) settled.add(String(payroll._id));
  }
  return settled;
}

export async function settledStaffPayrollMonths(
  scope: TenantScope,
  staffId: unknown,
  session: ClientSession,
): Promise<Set<string>> {
  const payrolls = await Payroll.find({ ...scope, staffId, status: { $in: ['APPROVED', 'PAID'] } })
    .select('_id month status approvedBy approvedAt paidBy paidAt receiptId commissionTotal commissionCount commissionIds invoiceLineCommissionIds saleCommissionIds sharedSaleCommissionIds')
    .session(session)
    .lean();
  if (!payrolls.length) return new Set();
  const settledIds = await settledPayrollIdsIn(scope, payrolls, session);
  return new Set(payrolls.filter(p => settledIds.has(String(p._id))).map(p => String(p.month)));
}

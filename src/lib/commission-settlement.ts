import type { ClientSession } from 'mongoose';
import { Commission, InvoiceLineCommission, Payroll, SaleCommission, SharedSaleCommission } from './models';
import { isSettledPayrollSnapshot, payrollSnapshotLedgerIds } from './salary-overview';

type TenantScope = { spaId: unknown; staffId?: unknown };
type CommissionLedgerName = 'commission' | 'invoiceLineCommission' | 'saleCommission' | 'sharedSaleCommission';
export type CommissionRows = Record<CommissionLedgerName, Array<{ _id: unknown; payrollId?: unknown }>>;

// Legacy approved payrolls may hold InvoiceLineCommission IDs in commissionIds
// without backfilling payrollId on the ledger row. Keep that immutable history
// authoritative without mutating old payroll or commission documents.
export async function legacySettledCommissionLedgerIds(
  scope: TenantScope,
  candidates: Partial<Record<CommissionLedgerName, unknown[]>>,
  session: ClientSession,
): Promise<Record<CommissionLedgerName, Set<string>>> {
  const rawIds: Record<CommissionLedgerName, unknown[]> = {
    commission: (candidates.commission || []).filter(Boolean),
    invoiceLineCommission: (candidates.invoiceLineCommission || []).filter(Boolean),
    saleCommission: (candidates.saleCommission || []).filter(Boolean),
    sharedSaleCommission: (candidates.sharedSaleCommission || []).filter(Boolean),
  };
  const ids: Record<CommissionLedgerName, string[]> = {
    commission: rawIds.commission.map(String),
    invoiceLineCommission: rawIds.invoiceLineCommission.map(String),
    saleCommission: rawIds.saleCommission.map(String),
    sharedSaleCommission: rawIds.sharedSaleCommission.map(String),
  };
  const clauses: Record<string, unknown>[] = [];
  if (rawIds.commission.length) clauses.push({ commissionIds: { $in: rawIds.commission } });
  if (rawIds.invoiceLineCommission.length) clauses.push(
    { commissionIds: { $in: rawIds.invoiceLineCommission } },
    { invoiceLineCommissionIds: { $in: rawIds.invoiceLineCommission } },
  );
  if (rawIds.saleCommission.length) clauses.push({ saleCommissionIds: { $in: rawIds.saleCommission } });
  if (rawIds.sharedSaleCommission.length) clauses.push({ sharedSaleCommissionIds: { $in: rawIds.sharedSaleCommission } });

  const settled: Record<CommissionLedgerName, Set<string>> = {
    commission: new Set(),
    invoiceLineCommission: new Set(),
    saleCommission: new Set(),
    sharedSaleCommission: new Set(),
  };
  if (!clauses.length) return settled;

  const payrolls = await Payroll.find({ ...scope, status: { $in: ['APPROVED', 'PAID'] }, $or: clauses })
    .select('commissionIds invoiceLineCommissionIds saleCommissionIds sharedSaleCommissionIds')
    .session(session)
    .lean();
  for (const payroll of payrolls) {
    for (const id of payroll.commissionIds || []) {
      const value = String(id);
      if (ids.commission.includes(value)) settled.commission.add(value);
      if (ids.invoiceLineCommission.includes(value)) settled.invoiceLineCommission.add(value);
    }
    for (const id of payroll.invoiceLineCommissionIds || []) {
      const value = String(id);
      if (ids.invoiceLineCommission.includes(value)) settled.invoiceLineCommission.add(value);
    }
    for (const id of payroll.saleCommissionIds || []) {
      const value = String(id);
      if (ids.saleCommission.includes(value)) settled.saleCommission.add(value);
    }
    for (const id of payroll.sharedSaleCommissionIds || []) {
      const value = String(id);
      if (ids.sharedSaleCommission.includes(value)) settled.sharedSaleCommission.add(value);
    }
  }
  return settled;
}

export async function legacySettledInvoiceLineIds(
  scope: TenantScope,
  candidateIds: unknown[] = [],
  session?: ClientSession,
): Promise<Set<string>> {
  const ids = candidateIds.filter(Boolean);
  const filter: Record<string, unknown> = {
    ...scope,
    status: { $in: ['APPROVED', 'PAID'] },
    ...(ids.length ? { $or: [{ commissionIds: { $in: ids } }, { invoiceLineCommissionIds: { $in: ids } }] } : {}),
  };
  let query = Payroll.find(filter).select('commissionIds invoiceLineCommissionIds');
  if (session) query = query.session(session);
  const payrolls = await query.lean();
  const settled = new Set<string>();
  for (const payroll of payrolls) {
    for (const id of [...(payroll.commissionIds || []), ...(payroll.invoiceLineCommissionIds || [])]) {
      const value = String(id);
      if (!ids.length || ids.some(candidate => String(candidate) === value)) settled.add(value);
    }
  }
  return settled;
}

export async function hasSettledInvoiceLineCommission(
  scope: TenantScope,
  rows: Array<{ _id: unknown; payrollId?: unknown }>,
  session: ClientSession,
): Promise<boolean> {
  if (rows.some(row => row.payrollId)) return true;
  if (!rows.length) return false;
  return (await legacySettledInvoiceLineIds(scope, rows.map(row => row._id), session)).size > 0;
}

export async function hasSettledCommissionLedgers(
  scope: TenantScope,
  rows: CommissionRows,
  session: ClientSession,
): Promise<boolean> {
  return (await settledCommissionLedgerIdSet(scope, rows, session)).size > 0;
}

/** Returns the subset of ledger IDs from `rows` that belong to an actually settled snapshot. */
export async function settledCommissionLedgerIdSet(
  scope: TenantScope,
  rows: CommissionRows,
  session: ClientSession,
): Promise<Set<string>> {
  const result = new Set<string>();
  const directPayrollIds = new Map<string, string[]>();
  for (const row of Object.values(rows).flat()) {
    if (!row.payrollId) continue;
    const key = String(row.payrollId);
    const list = directPayrollIds.get(key) || [];
    list.push(String(row._id));
    directPayrollIds.set(key, list);
  }
  if (directPayrollIds.size) {
    const payrolls = await Payroll.find({ ...scope, _id: { $in: [...directPayrollIds.keys()] } })
      .select('_id status')
      .session(session)
      .lean();
    const statusById = new Map(payrolls.map(p => [String(p._id), String(p.status)]));
    for (const [payrollId, ledgerIds] of directPayrollIds) {
      if (statusById.get(payrollId) !== 'DRAFT') {
        for (const id of ledgerIds) result.add(id);
      }
    }
  }
  const settled = await legacySettledCommissionLedgerIds(
    scope,
    Object.fromEntries(Object.entries(rows).map(([name, ledgerRows]) => [name, ledgerRows.map(row => row._id)])) as Partial<Record<CommissionLedgerName, unknown[]>>,
    session,
  );
  for (const ids of Object.values(settled)) {
    for (const id of ids) result.add(id);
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

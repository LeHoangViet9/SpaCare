type Row = Record<string, any>;

export function payrollSnapshotLedgerIds(payroll: {
  commissionIds?: unknown[];
  invoiceLineCommissionIds?: unknown[];
  saleCommissionIds?: unknown[];
  sharedSaleCommissionIds?: unknown[];
}) {
  return [
    ...(payroll.commissionIds || []),
    ...(payroll.invoiceLineCommissionIds || []),
    ...(payroll.saleCommissionIds || []),
    ...(payroll.sharedSaleCommissionIds || []),
  ].map(String);
}

/**
 * Distinguishes an actual settled payroll snapshot from legacy/status-only
 * APPROVED/PAID rows that have no snapshot ledger or zero-commission approval evidence.
 */
export function isSettledPayrollSnapshot(
  payroll: {
    _id?: unknown;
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
  } | null | undefined,
  attachedPayrollIds?: ReadonlySet<string>,
) {
  if (!payroll || !['APPROVED', 'PAID'].includes(String(payroll.status))) return false;
  if (payrollSnapshotLedgerIds(payroll).length > 0) return true;
  if (payroll._id != null && attachedPayrollIds?.has(String(payroll._id))) return true;
  const hasApprovalAudit = Boolean(
    (payroll.approvedBy && payroll.approvedAt) ||
    (payroll.paidBy && payroll.paidAt) ||
    payroll.receiptId,
  );
  return hasApprovalAudit && (payroll.commissionTotal ?? 0) === 0 && (payroll.commissionCount ?? 0) === 0;
}

export function salaryOverviewRows(people:Row[], payrolls:Row[], pending:Row[], work:Row[], leaves:Row[], month:string, settledPayrollIds?: ReadonlySet<string>) {
 return people.map(person=> {
  const id=String(person._id), payroll=payrolls.find(p=>String(p.staffId)===id);
  const currentWorkdays=work.find(w=>String(w._id)===id)?.days ?? null;
  const currentLeaveStats=leaves.find(l=>String(l.staffId)===id) || null;
  const latest = pending.filter(c=>String(c._id.staffId)===id);
  const latestServiceCommission = latest.filter(c=>c._id.category==='SERVICE').reduce((n,c)=>n+c.amount,0);
  const latestSaleCommission = latest.filter(c=>['PACKAGE_SALE','PRODUCT_SALE'].includes(c._id.category)).reduce((n,c)=>n+c.amount,0);
  const sourceIds = latest.flatMap(c=>c.ids || []).map(String).sort().join(',');
  const savedIds = payroll ? ['commissionIds','invoiceLineCommissionIds','saleCommissionIds','sharedSaleCommissionIds'].flatMap(k=>payroll[k] || []).map(String).sort().join(',') : '';
  const latestCommissionTotal=latestServiceCommission+latestSaleCommission;
  const settled = payroll ? (settledPayrollIds ? settledPayrollIds.has(String(payroll._id)) : isSettledPayrollSnapshot(payroll)) : false;
  const projected = payroll && !settled ? {
    serviceCommissionTotal:latestServiceCommission,saleCommissionTotal:latestSaleCommission,commissionTotal:latestCommissionTotal,
    total:payroll.total != null
      ? (payroll.total ?? 0)-(payroll.commissionTotal ?? 0)+latestCommissionTotal
      : (payroll.baseSalary==null?null:(payroll.earnedBase ?? payroll.baseSalary)+latestCommissionTotal+(payroll.bonus || 0)-(payroll.deductions || 0)-(payroll.advance || 0)),
  } : {};
  if(payroll) return {...payroll,...projected,currentWorkdays,currentLeaveStats,latestServiceCommission,latestSaleCommission,
    latestCommissionTotal:latestServiceCommission+latestSaleCommission,
    needsRecalculation:payroll.status === 'DRAFT' && (!!payroll.needsRecalculation || sourceIds!==savedIds || latestServiceCommission!==(payroll.serviceCommissionTotal ?? payroll.commissionTotal ?? 0) || latestSaleCommission!==(payroll.saleCommissionTotal || 0))};
  const amount=(category:string)=>pending.find(c=>String(c._id.staffId)===id&&c._id.category===category)?.amount || 0;
  const commissionTotal=amount('SERVICE')+amount('PACKAGE_SALE')+amount('PRODUCT_SALE');
  return {_id:'uncreated-'+id,staffId:person._id,staffName:person.name,month,status:'NOT_CREATED',baseSalary:person.baseSalary ?? null,
    earnedBase:person.baseSalary ?? null,commissionTotal,
    serviceCommissionTotal:amount('SERVICE'),saleCommissionTotal:amount('PACKAGE_SALE')+amount('PRODUCT_SALE'),currentWorkdays,currentLeaveStats,
    total:person.baseSalary==null?null:person.baseSalary+commissionTotal};
 });
}

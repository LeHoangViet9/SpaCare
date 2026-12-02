import mongoose from 'mongoose';
import { connect, DatabaseUnavailableError } from '../src/lib/db.ts';
import { operate } from '../src/lib/operations.ts';
import { DomainError, spaDay } from '../src/lib/rules.ts';
import {
  CashEntry,
  Commission,
  Control,
  Customer,
  Idempotency,
  Invoice,
  InvoiceAdjustment,
  InvoiceLineCommission,
  Payment,
  Payroll,
  SaleCommission,
  SharedSaleCommission,
  Spa,
  StaffLeave,
  Service,
  User,
} from '../src/lib/models.ts';
import type { Actor } from '../src/lib/auth.ts';
import {
  assertConnectedPreviewDatabase,
  assertDemoSpa,
  assertInvoiceReconciliation,
  assertPayrollReconciliation,
  assertPreviewDemoEnvironment,
  buildDemoManifest,
  idempotencyKey,
  parseDemoArgs,
  PREVIEW_DEMO_DATABASE,
  PREVIEW_DEMO_SLUG_PREFIX,
  PreviewDemoSafetyError,
} from './lib/platform-preview-demo.ts';

const periods = [
  { month: '2026-09', issueDate: '2026-09-15', status: 'DRAFT' as const },
  { month: '2026-10', issueDate: '2026-10-15', status: 'APPROVED' as const },
  { month: '2026-11', issueDate: '2026-11-15', status: 'PAID' as const },
];
const serviceSpecs = [
  { suffix: 'service-commission-0', name: 'Preview demo v1 · Chăm sóc da', price: 350_000, commission: 45_000 },
  { suffix: 'service-commission-1', name: 'Preview demo v1 · Massage thư giãn', price: 500_000, commission: 65_000 },
  { suffix: 'service-adjustment', name: 'Preview demo v1 · Dịch vụ đối soát', price: 200_000, commission: 0 },
];
const baseSalary = 6_000_000;

function demoCustomerName(spaId: string) {
  return `Preview demo v1 · Khách ${spaId.slice(-6)}`;
}

function demoServiceName(spaId: string, suffix: string) {
  return `${serviceSpecs.find(spec => spec.suffix === suffix)!.name} · ${spaId.slice(-6)}`;
}

function operationKey(spaId: string, step: string) {
  return idempotencyKey(spaId, step);
}

async function perform(actor: Actor, spaId: string, step: string, action: string, input: unknown) {
  return operate(actor, action, input, operationKey(spaId, step));
}

async function assertNoUntrackedDemoCollision(spaId: string, name: string, key: string, model: typeof Customer | typeof Service) {
  const [record, operation] = await Promise.all([
    model.findOne({ spaId, name }).select('_id').lean(),
    Idempotency.exists({ spaId, key }),
  ]);
  if (record && !operation) {
    throw new PreviewDemoSafetyError('A demo-named record exists without its operation manifest; refusing to adopt or modify it.');
  }
}

async function inspectTarget(spaIds: string[]) {
  const spas = await Spa.find({ _id: { $in: spaIds } }).select('_id name slug active publicEnabled').lean();
  if (spas.length !== spaIds.length) throw new PreviewDemoSafetyError('One or more requested demo spas were not found.');

  const targets = [];
  for (const spa of spas) {
    assertDemoSpa(spa);
    if (!spa.slug.startsWith(PREVIEW_DEMO_SLUG_PREFIX)) throw new PreviewDemoSafetyError('A target spa is outside the reserved demo namespace.');
    const [control, owners, staff] = await Promise.all([
      Control.exists({ spaId: spa._id }),
      User.find({ spaId: spa._id, role: 'OWNER' }).select('_id name active').lean(),
      User.find({ spaId: spa._id, role: 'STAFF', active: true }).select('_id name cashier active +salaryPolicy').sort({ _id: 1 }).lean(),
    ]);
    if (!control || owners.length !== 1 || owners[0].active !== true) {
      throw new PreviewDemoSafetyError('Each demo spa must have Control and exactly one active OWNER.');
    }
    if (staff.length < 3 || !staff.some(user => user.cashier) || !staff.some(user => !user.cashier)) {
      throw new PreviewDemoSafetyError('Each demo spa requires at least three active STAFF accounts, including cashier and non-cashier staff.');
    }
    if (staff.some(user => user.salaryPolicy?.mode === 'DAILY')) {
      throw new PreviewDemoSafetyError('A demo STAFF account has daily attendance salary policy; no attendance is fabricated by this seed.');
    }

    const cashier = staff.find(user => user.cashier);
    const nonCashier = staff.find(user => !user.cashier);
    if (!cashier || !nonCashier) {
      throw new PreviewDemoSafetyError('Each demo spa requires active cashier and non-cashier STAFF accounts.');
    }
    const selectedStaff = [cashier, nonCashier, ...staff.filter(user => user !== cashier && user !== nonCashier)].slice(0, 3);
    const staffIds = selectedStaff.map(user => String(user._id));
    const manifest = buildDemoManifest(String(spa._id), staffIds, spaDay());
    const customerName = demoCustomerName(String(spa._id));
    const serviceNames = serviceSpecs.map(spec => demoServiceName(String(spa._id), spec.suffix));
    await assertNoUntrackedDemoCollision(String(spa._id), customerName, manifest.keys[0], Customer);
    for (const [index, name] of serviceNames.entries()) {
      await assertNoUntrackedDemoCollision(
        String(spa._id),
        name,
        manifest.keys[index + 1],
        Service,
      );
    }
    targets.push({ spa, owner: owners[0], staff, staffIds, manifest, customerName, serviceNames });
  }
  return targets;
}

async function reconcileInvoice(spaId: string, invoiceId: string) {
  const invoice = await Invoice.findOne({ spaId, _id: invoiceId }).lean();
  if (!invoice) throw new PreviewDemoSafetyError('A seeded invoice is missing from its tenant.');
  const payments = await Payment.find({ spaId, invoiceId, reversed: false }).lean();
  const receipts = payments.length
    ? await CashEntry.find({ spaId, _id: { $in: payments.map(payment => payment.receiptId) } }).lean()
    : [];
  const adjustments = await InvoiceAdjustment.find({ spaId, invoiceId, mode: 'REFUND' }).lean();
  const refundReceipts = adjustments.length
    ? await CashEntry.find({ spaId, _id: { $in: adjustments.map(adjustment => adjustment.receiptId) } }).lean()
    : [];
  assertInvoiceReconciliation({
    total: invoice.total,
    paid: invoice.paid,
    adjustmentCredit: invoice.adjustmentCredit,
    refunded: invoice.refunded,
    payments,
    receipts,
    refundReceipts,
  });
  return invoice;
}

async function reconcilePayroll(spaId: string, payrollId: string) {
  const payroll = await Payroll.findOne({ spaId, _id: payrollId }).lean();
  if (!payroll) throw new PreviewDemoSafetyError('A seeded payroll is missing from its tenant.');
  const ledgers = [
    { model: Commission, ids: payroll.commissionIds || [] },
    { model: InvoiceLineCommission, ids: payroll.invoiceLineCommissionIds || [] },
    { model: SaleCommission, ids: payroll.saleCommissionIds || [] },
    { model: SharedSaleCommission, ids: payroll.sharedSaleCommissionIds || [] },
  ];
  const rows = [];
  for (const ledger of ledgers) {
    if (ledger.ids.length) {
      const found = await ledger.model.find({ spaId, _id: { $in: ledger.ids } }).select('amount payrollId').lean();
      if (found.length !== ledger.ids.length) throw new PreviewDemoSafetyError('A payroll commission ledger reference is missing.');
      rows.push(...found);
    }
  }
  const receipt = payroll.receiptId
    ? await CashEntry.findOne({ spaId, _id: payroll.receiptId }).lean()
    : undefined;
  assertPayrollReconciliation({
    id: String(payroll._id),
    staffId: String(payroll.staffId),
    status: payroll.status,
    earnedBase: payroll.earnedBase ?? payroll.baseSalary,
    commissionTotal: payroll.commissionTotal,
    bonus: payroll.bonus || 0,
    deductions: payroll.deductions || 0,
    advance: payroll.advance || 0,
    total: payroll.total,
    ledgerAmounts: rows.map(row => row.amount),
    ledgerPayrollIds: rows.map(row => row.payrollId ? String(row.payrollId) : null),
    receipt: receipt ? {
      payrollId: receipt.payrollId ? String(receipt.payrollId) : undefined,
      employeeId: receipt.employeeId ? String(receipt.employeeId) : undefined,
      amount: receipt.amount,
      kind: receipt.kind,
      direction: receipt.direction,
      reversed: receipt.reversed,
    } : undefined,
  });
  return payroll;
}

async function seedAdjustmentCase(actor: Actor, spaId: string, customerId: string, serviceId: string, staffId: string) {
  const invoiceResult = await perform(actor, spaId, 'adjustment-invoice', 'serviceInvoice', {
    customerId,
    items: [{ serviceId, performerId: staffId }],
    issuedOn: '2026-11-20',
  });
  const invoiceId = invoiceResult.id;
  await perform(actor, spaId, 'adjustment-payment', 'payment', {
    invoiceId,
    amount: serviceSpecs[2].price,
    method: 'CASH',
    note: 'Preview demo v1 · thu hóa đơn mẫu',
    receivedConfirmation: true,
  });

  const priorPreview = await Idempotency.findOne({
    spaId,
    key: operationKey(spaId, 'adjustment-preview'),
  }).lean();
  const invoice = await Invoice.findOne({ spaId, _id: invoiceId }).lean();
  if (!invoice) throw new PreviewDemoSafetyError('The adjustment demo invoice is missing.');
  const expectedUpdatedAt = priorPreview
    ? new Date(priorPreview.result.before.updatedAt).toISOString()
    : invoice.updatedAt.toISOString();
  const adjustmentInput = {
    id: invoiceId,
    expectedUpdatedAt,
    mode: 'CORRECT' as const,
    total: serviceSpecs[2].price - 50_000,
    reason: 'Preview demo v1 · đối soát tổng hóa đơn mẫu',
  };
  const preview = await perform(actor, spaId, 'adjustment-preview', 'previewInvoiceAdjustment', adjustmentInput);
  if (typeof preview.previewToken !== 'string') throw new PreviewDemoSafetyError('The adjustment preview did not return a confirmation token.');
  await perform(actor, spaId, 'adjustment-apply', 'applyInvoiceAdjustment', {
    ...adjustmentInput,
    confirmed: true,
    expectedPreview: preview.previewToken,
  });

  const refundKey = operationKey(spaId, 'adjustment-refund');
  const priorRefund = await Idempotency.exists({ spaId, key: refundKey });
  if (!priorRefund) {
    const revisedInvoice = await Invoice.findOne({ spaId, _id: invoiceId }).lean();
    if (!revisedInvoice) throw new PreviewDemoSafetyError('The revised demo invoice is missing.');
    await perform(actor, spaId, 'adjustment-refund', 'refundInvoiceAdjustment', {
      id: invoiceId,
      expectedUpdatedAt: revisedInvoice.updatedAt.toISOString(),
      amount: 50_000,
      method: 'CASH',
      reason: 'Preview demo v1 · hoàn phần chênh lệch mẫu',
      receivedConfirmation: true,
    });
  }
  await reconcileInvoice(spaId, invoiceId);
}

async function seedSpa(target: Awaited<ReturnType<typeof inspectTarget>>[number]) {
  const spaId = String(target.spa._id);
  const owner = target.owner;
  const actor: Actor = {
    id: String(owner._id),
    spaId,
    name: owner.name || 'Preview demo OWNER',
    role: 'OWNER',
    cashier: false,
  };
  const manifest = target.manifest;
  const existingOpenDay = await perform(
    actor,
    spaId,
    `open-day-${manifest.day}`,
    'openDay',
    { day: manifest.day, opening: 0 },
  );
  if (!existingOpenDay.id) throw new PreviewDemoSafetyError('Could not open the current demo cash day.');

  const customerResult = await perform(actor, spaId, 'customer', 'customer', {
    name: target.customerName,
    notes: 'Dữ liệu tổng hợp Preview demo v1; không phải khách hàng thật.',
  });
  const customerId = customerResult.id;
  if (!await Customer.exists({ spaId, _id: customerId })) {
    throw new PreviewDemoSafetyError('The idempotent customer result does not exist in the target spa.');
  }
  const serviceIds: string[] = [];
  for (const [index, spec] of serviceSpecs.entries()) {
    const result = await perform(actor, spaId, spec.suffix, 'service', {
      name: target.serviceNames[index],
      price: spec.price,
      commission: spec.commission,
      duration: 60,
      category: 'Preview demo',
    });
    const service = await Service.findOne({ spaId, _id: result.id }).select('active').lean();
    if (!service || service.active === false) {
      throw new PreviewDemoSafetyError('The idempotent service result is missing or inactive.');
    }
    serviceIds.push(result.id);
  }

  for (const [staffIndex, staffId] of target.staffIds.entries()) {
    const leaveResult = await perform(actor, spaId, `leave-record-${staffIndex}`, 'recordStaffLeave', {
      staffId,
      day: `${periods[staffIndex].month}-10`,
      period: 'FULL',
      type: staffIndex === 1 ? 'UNPERMITTED' : 'PERMITTED',
      paid: false,
      note: `Preview demo v1 · trạng thái nghỉ mẫu ${staffIndex + 1}`,
    });
    if (staffIndex > 0) {
      await perform(actor, spaId, `leave-review-${staffIndex}`, 'reviewStaffLeave', {
        id: leaveResult.id,
        status: staffIndex === 1 ? 'APPROVED' : 'REJECTED',
        paid: false,
      });
    }

    for (const [periodIndex, period] of periods.entries()) {
      const serviceIndex = (staffIndex + periodIndex) % 2;
      const invoiceResult = await perform(actor, spaId, `invoice-${staffIndex}-${period.month}`, 'serviceInvoice', {
        customerId,
        items: [{ serviceId: serviceIds[serviceIndex], performerId: staffId }],
        issuedOn: period.issueDate,
      });
      const invoiceId = invoiceResult.id;
      await perform(actor, spaId, `payment-${staffIndex}-${period.month}`, 'payment', {
        invoiceId,
        amount: serviceSpecs[serviceIndex].price,
        method: 'CASH',
        note: `Preview demo v1 · thu kỳ ${period.month}`,
        receivedConfirmation: true,
      });
      await reconcileInvoice(spaId, invoiceId);
    }
  }

  const payrollIds: string[] = [];
  for (const [staffIndex, staffId] of target.staffIds.entries()) {
    for (const period of periods) {
      const payrollResult = await perform(actor, spaId, `payroll-save-${staffIndex}-${period.month}`, 'savePayroll', {
        staffId,
        month: period.month,
        baseSalary,
        attendanceConfirmed: false,
        advance: 0,
        bonus: staffIndex === 0 && period.month === '2026-10' ? 50_000 : 0,
        deductions: staffIndex === 1 && period.month === '2026-11' ? 25_000 : 0,
        note: 'Preview demo v1 · số liệu lương tổng hợp, không phải chính sách đã xác nhận',
      });
      const payrollId = payrollResult.id;
      let payroll = await Payroll.findOne({ spaId, _id: payrollId }).lean();
        if (!payroll) throw new PreviewDemoSafetyError('A demo payroll was not created.');

      if (period.status !== 'DRAFT') {
        await perform(actor, spaId, `payroll-approve-${staffIndex}-${period.month}`, 'approvePayroll', {
          id: payrollId,
          expectedTotal: payroll.total,
        });
        payroll = await Payroll.findOne({ spaId, _id: payrollId }).lean();
        if (!payroll) throw new PreviewDemoSafetyError('An approved demo payroll is missing.');
      }
      if (period.status === 'PAID') {
        await perform(actor, spaId, `payroll-pay-${staffIndex}-${period.month}`, 'payPayroll', {
          id: payrollId,
          method: 'CASH',
          receivedConfirmation: true,
          note: 'Preview demo v1 · chi lương mẫu',
        });
      }
      const reconciledPayroll = await reconcilePayroll(spaId, payrollId);
      payrollIds.push(String(reconciledPayroll._id));
    }
  }

  await seedAdjustmentCase(actor, spaId, customerId, serviceIds[2], target.staffIds[0]);
  return { spaId, staffCount: target.staffIds.length, payrollCount: payrollIds.length, manifestVersion: manifest.version };
}

async function main() {
  const options = parseDemoArgs(process.argv.slice(2));
  if (!options.apply) {
    console.info(JSON.stringify({
      mode: 'dry-run',
      targetDatabase: PREVIEW_DEMO_DATABASE,
      spaIds: options.spaIds,
      actions: ['linked demo customers/services/invoices/payments/commissions', 'leave and payroll states', 'reconciled invoice adjustment/refund'],
      databaseConnected: false,
    }));
    return;
  }

  assertPreviewDemoEnvironment(process.env);
  await connect();
  try {
    assertConnectedPreviewDatabase(mongoose.connection);
    const targets = await inspectTarget(options.spaIds);
    const results = [];
    for (const target of targets) results.push(await seedSpa(target));
    console.info(JSON.stringify({ mode: 'applied', targetDatabase: PREVIEW_DEMO_DATABASE, results }));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(error => {
  if (error instanceof DomainError || error instanceof DatabaseUnavailableError || error instanceof PreviewDemoSafetyError) {
    console.error(error.message);
  } else {
    console.error('Preview demo seed stopped. Sensitive connection details and raw driver errors were not printed.');
  }
  process.exitCode = 1;
});

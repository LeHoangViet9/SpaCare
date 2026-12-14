import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import mongoose from 'mongoose';
import type { Actor } from '../src/lib/auth';
import { monthBounds } from '../src/lib/payroll-rules';
import { operate } from '../src/lib/operations';
import { readPayroll, payrollQuery } from '../src/lib/payroll-read';
import { readReport } from '../src/lib/report-read';
import { spaDay } from '../src/lib/rules';
import { workspaceQuery } from '../src/lib/workspace-query';
import {
  Appointment, Audit, CashEntry, Commission, Control, Customer, Idempotency,
  Invoice, InvoiceAdjustment, InvoiceLineCommission, Payment, Payroll, SaleCommission,
  Service, SharedSaleCommission, Spa, Treatment, TreatmentUse, User,
} from '../src/lib/models';

const snapshot = (value: unknown) => JSON.parse(JSON.stringify(value));
const ledgerModels = [Commission, InvoiceLineCommission, SaleCommission, SharedSaleCommission] as const;

function monthOffset(month: string, offset: number) {
  const [year, number] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, number - 1 + offset, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthDays(month: string) {
  const { start, end } = monthBounds(month);
  return { from: spaDay(start), to: spaDay(new Date(end.getTime() - 86_400_000)) };
}

export async function invoiceAdjustmentBusinessDateIntegration(
  extraSpaIds: mongoose.Types.ObjectId[],
  t: TestContext,
) {
  const spa = await Spa.create({ name: `Invoice adjustment business date ${randomUUID()}`, active: true, publicEnabled: false });
  extraSpaIds.push(spa._id);
  const scope = { spaId: spa._id };
  await Control.create({ ...scope, revision: 0 });

  const owner = await User.create({ ...scope, name: 'Business date owner', role: 'OWNER', active: true, passwordHash: 'synthetic-unused' });
  const staff = await User.create({ ...scope, name: 'Business date employee', role: 'STAFF', active: true, passwordHash: 'synthetic-unused', baseSalary: 1_000_000 });
  const customer = await Customer.create({ ...scope, name: 'Business date customer' });
  const service = await Service.create({ ...scope, name: 'Business date service', price: 100_000, commission: 0, active: true });
  const actor: Actor = { id: String(owner._id), spaId: String(spa._id), name: owner.name, role: 'OWNER', cashier: false };
  const call = (action: string, data: unknown, key = randomUUID()) => operate(actor, action, data, key);

  const currentMonth = spaDay().slice(0, 7);
  const oldMonth = monthOffset(currentMonth, -3);
  const correctedMonth = monthOffset(currentMonth, -2);
  const thirdMonth = monthOffset(currentMonth, -1);
  const oldDay = `${oldMonth}-15`;
  const correctedDay = `${correctedMonth}-01`;
  const thirdDay = `${thirdMonth}-01`;
  const oldBusinessDate = new Date(`${oldDay}T12:00:00+07:00`);
  const correctedBusinessDate = new Date(`${correctedDay}T12:00:00+07:00`);
  const actualReceiptDay = spaDay();
  const performedAt = new Date(`${oldDay}T04:30:00.000Z`);

  const appointmentId = new mongoose.Types.ObjectId();
  const treatmentUseId = new mongoose.Types.ObjectId();
  const sessionTreatmentId = new mongoose.Types.ObjectId();
  const appointment = await Appointment.create({ ...scope, _id: appointmentId, customerId: customer._id,
    serviceId: service._id, treatmentId: sessionTreatmentId, staffId: staff._id, startAt: performedAt,
    endAt: new Date(performedAt.getTime() + 60 * 60_000), status: 'COMPLETED' });
  const purchaseInvoiceIds: mongoose.Types.ObjectId[] = [];
  const revenueInvoice = await Invoice.create({ ...scope, customerId: customer._id, serviceId: service._id,
    kind: 'SERVICE', description: 'Standalone revenue and debt date fixture', total: 100_000, paid: 25_000,
    status: 'PARTIALLY_PAID', createdAt: oldBusinessDate, recordedAt: new Date(`${actualReceiptDay}T09:00:00+07:00`),
    serviceItems: [{ lineId: new mongoose.Types.ObjectId(), serviceId: service._id, name: service.name,
      total: 100_000, paid: 25_000, commission: 0, performerId: staff._id }] });
  const revenueReceipt = await CashEntry.create({ ...scope, customerId: customer._id, actorId: owner._id,
    amount: 25_000, direction: 'IN', method: 'CASH', kind: 'PAYMENT', day: actualReceiptDay,
    note: 'Receipt for standalone revenue and debt date fixture' });
  const revenuePayment = await Payment.create({ ...scope, invoiceId: revenueInvoice._id, amount: 25_000,
    receiptId: revenueReceipt._id, receivedConfirmation: true });

  const specifications = [
    { model: Commission, name: 'legacy service commission', total: 0, paid: 0, amount: 1_000, kind: 'SESSION' },
    { model: InvoiceLineCommission, name: 'invoice line service commission', total: 100_000, paid: 25_000, amount: 2_000, kind: 'SERVICE' },
    { model: SaleCommission, name: 'single seller package commission', total: 100_000, paid: 60_000, amount: 3_000, kind: 'PACKAGE' },
    { model: SharedSaleCommission, name: 'shared package commission', total: 200_000, paid: 160_000, amount: 8_000, kind: 'PACKAGE' },
  ] as const;
  const fixtures: Array<{ model: typeof Commission | typeof InvoiceLineCommission | typeof SaleCommission | typeof SharedSaleCommission; invoice: any; ledgers: any[]; amount: number }> = [];

  for (const [index, spec] of specifications.entries()) {
    const lineId = new mongoose.Types.ObjectId();
    const planId = index >= 2 ? new mongoose.Types.ObjectId() : index === 0 ? sessionTreatmentId : undefined;
    const isSharedSale = spec.model === SharedSaleCommission;
    const treatmentPurchaseInvoice = index === 0 ? await Invoice.create({ ...scope, customerId: customer._id,
      serviceId: service._id, kind: 'PACKAGE', description: 'Purchase invoice for performed session fixture',
      total: 100_000, paid: 100_000, status: 'PAID', createdAt: new Date(`${actualReceiptDay}T09:00:00+07:00`),
      packageItems: [{ treatmentId: sessionTreatmentId, serviceId: service._id, name: 'Purchased session package',
        total: 100_000, paid: 100_000, packageType: 'SESSIONS', totalSessions: 5 }] }) : undefined;
    if (treatmentPurchaseInvoice) purchaseInvoiceIds.push(treatmentPurchaseInvoice._id);
    const invoice = await Invoice.create({ ...scope, customerId: customer._id, serviceId: service._id, kind: spec.kind,
      description: spec.name, total: spec.total, paid: spec.paid,
      status: index === 0 ? 'PAID' : 'PARTIALLY_PAID',
      createdAt: oldBusinessDate, recordedAt: new Date(`${actualReceiptDay}T09:00:00+07:00`),
      ...(index === 0 ? { appointmentId, treatmentId: sessionTreatmentId, treatmentUseId, performedBy: staff._id, performedAt } : {}),
      ...(index === 0 ? { serviceItems: [{ lineId, serviceId: service._id, name: 'Purchased session · Buổi 1',
        total: 0, paid: 0, commission: spec.amount, performerId: staff._id }],
        treatmentSessions: [{ lineId, treatmentId: sessionTreatmentId, treatmentUseId, name: 'Purchased session · Buổi 1',
          performerId: staff._id, total: 0, paid: 0 }] } : {}),
      ...(spec.model === InvoiceLineCommission ? { serviceItems: [{ lineId, serviceId: service._id, name: service.name,
        total: spec.total, paid: spec.paid, commission: spec.amount, performerId: staff._id }] } : {}),
      ...(spec.model === SaleCommission ? { sellerId: staff._id, sellerName: staff.name, saleCommissionVersion: 1,
        saleCommissionAccrued: spec.amount } : {}),
      ...(isSharedSale ? { sellerId: staff._id, sellerName: staff.name, saleCommissionVersion: 2,
        saleCommissionAccrued: spec.amount, saleParticipants: [{ staffId: staff._id, staffName: staff.name }, { staffId: owner._id, staffName: owner.name }] } : {}),
      ...(planId && index >= 2 ? { packageItems: [{ treatmentId: planId, serviceId: service._id,
        name: spec.name, total: spec.total, paid: spec.paid, packageType: 'SESSIONS', totalSessions: 5,
        sellerId: staff._id, sellerName: staff.name }] } : {}),
    });
    if (treatmentPurchaseInvoice) {
      const purchaseReceipt = await CashEntry.create({ ...scope, customerId: customer._id, actorId: owner._id,
        amount: treatmentPurchaseInvoice.paid, direction: 'IN', method: 'CASH', kind: 'PAYMENT', day: actualReceiptDay,
        note: 'Receipt for purchased session package fixture' });
      await Payment.create({ ...scope, invoiceId: treatmentPurchaseInvoice._id, amount: treatmentPurchaseInvoice.paid,
        receiptId: purchaseReceipt._id, receivedConfirmation: true });
    }

    if (planId) await Treatment.create({ ...scope, _id: planId, customerId: customer._id,
      invoiceId: index === 0 ? treatmentPurchaseInvoice!._id : invoice._id,
      serviceId: service._id, name: spec.name, packageType: 'SESSIONS', totalSessions: 5,
      remaining: index === 0 ? 4 : 5, usedSessions: index === 0 ? 1 : 0, status: 'ACTIVE' });
    if (index === 0) await TreatmentUse.create({ ...scope, _id: treatmentUseId, treatmentId: sessionTreatmentId,
      checkoutInvoiceId: invoice._id, appointmentId, customerId: customer._id, actorId: staff._id,
      staffId: staff._id, method: 'STAFF_RECORDED', sessionNumber: 1, performedAt,
      snapshot: 'Original performed service', digest: 'fixture-digest' });
    if (index === 0) {
      const purchasedTreatment = await Treatment.findById(sessionTreatmentId).lean();
      const performedUse = await TreatmentUse.findById(treatmentUseId).lean();
      assert.equal(invoice.total, 0);
      assert.equal(invoice.paid, 0);
      assert.equal(invoice.status, 'PAID');
      assert.equal(String(purchasedTreatment!.invoiceId), String(treatmentPurchaseInvoice!._id));
      assert.equal(String(invoice.treatmentId), String(sessionTreatmentId));
      assert.equal(String(invoice.treatmentUseId), String(treatmentUseId));
      assert.equal(String(invoice.treatmentSessions[0].treatmentId), String(sessionTreatmentId));
      assert.equal(String(invoice.treatmentSessions[0].treatmentUseId), String(treatmentUseId));
      assert.equal(String(performedUse!.treatmentId), String(sessionTreatmentId));
      assert.equal(String(performedUse!.checkoutInvoiceId), String(invoice._id));
    }

    let payment: any;
    if (spec.paid > 0) {
      const receipt = await CashEntry.create({ ...scope, customerId: customer._id, actorId: owner._id,
        amount: spec.paid, direction: 'IN', method: 'CASH', kind: 'PAYMENT', day: actualReceiptDay,
        note: `Actual receipt for ${spec.name}` });
      payment = await Payment.create({ ...scope, invoiceId: invoice._id, amount: spec.paid,
        receiptId: receipt._id, receivedConfirmation: true });
    }

    const commonLedger = { ...scope, staffId: staff._id, staffName: staff.name, serviceId: service._id,
      serviceName: service.name, customerId: customer._id, invoiceId: invoice._id, earnedAt: oldBusinessDate };
    let ledgers: any[];
    if (spec.model === Commission) {
      ledgers = [await Commission.create({ ...commonLedger, category: 'SERVICE', sourceType: 'TREATMENT_USE',
        sourceId: lineId, amount: spec.amount })];
    } else if (spec.model === InvoiceLineCommission) {
      ledgers = [await InvoiceLineCommission.create({ ...commonLedger, lineId, category: 'SERVICE',
        sourceType: 'INVOICE_LINE', sourceId: lineId, amount: spec.amount })];
    } else if (spec.model === SaleCommission) {
      ledgers = [await SaleCommission.create({ ...commonLedger, paymentId: payment._id, category: 'PACKAGE_SALE',
        sourceType: 'PAYMENT', sourceId: payment._id, amount: spec.amount, earnedAt: oldBusinessDate })];
    } else {
      const eachShare = spec.amount / 2;
      ledgers = await SharedSaleCommission.create([
        { ...commonLedger, paymentId: payment._id, category: 'PACKAGE_SALE', sharedSale: true, shareCount: 2,
          sourceType: 'PAYMENT', sourceId: payment._id, amount: eachShare },
        { ...commonLedger, staffId: owner._id, staffName: owner.name, paymentId: payment._id, category: 'PACKAGE_SALE',
          sharedSale: true, shareCount: 2, sourceType: 'PAYMENT', sourceId: payment._id, amount: eachShare },
      ]);
    }
    fixtures.push({ model: spec.model, invoice, ledgers, amount: spec.amount });
  }

  const fixedPayrollFields = { baseSalary: 1_000_000, earnedBase: 1_000_000, bonus: 50_000, deductions: 20_000, advance: 10_000 };
  const drafts = new Map<string, any>();
  for (const month of [oldMonth, correctedMonth, thirdMonth]) {
    const fixedTotal = fixedPayrollFields.earnedBase + fixedPayrollFields.bonus - fixedPayrollFields.deductions - fixedPayrollFields.advance;
    const draft = await Payroll.create({ ...scope, staffId: staff._id, staffName: staff.name, month, status: 'DRAFT',
      ...fixedPayrollFields, total: fixedTotal, commissionTotal: 0, serviceCommissionTotal: 0, saleCommissionTotal: 0,
      commissionCount: 0, carryoverCount: 0, commissionIds: [], invoiceLineCommissionIds: [], saleCommissionIds: [], sharedSaleCommissionIds: [] });
    drafts.set(month, draft);
  }
  const treatmentIds = [sessionTreatmentId, ...fixtures.flatMap(fixture => fixture.invoice.packageItems || [])
    .map((item: any) => item.treatmentId)];

  const assertPersistedDraftPayrolls = async () => {
    const persistedByMonth = new Map<string, any>();
    for (const month of [oldMonth, correctedMonth, thirdMonth]) {
      const { start, end } = monthBounds(month);
      const filter = { ...scope, staffId: staff._id, earnedAt: { $gte: start, $lt: end }, cancelledAt: { $exists: false } };
      const [serviceRows, lineRows, saleRows, sharedRows] = await Promise.all([
        Commission.find(filter).select('_id amount').lean(), InvoiceLineCommission.find(filter).select('_id amount').lean(),
        SaleCommission.find(filter).select('_id amount').lean(), SharedSaleCommission.find(filter).select('_id amount').lean(),
      ]);
      const payroll = await Payroll.findOne({ ...scope, staffId: staff._id, month }).lean();
      assert.ok(payroll, `persisted DRAFT payroll exists for ${month}`);
      assert.equal(String(payroll!.spaId), String(spa._id));
      assert.equal(String(payroll!.staffId), String(staff._id));
      assert.equal(payroll!.month, month);
      assert.equal(payroll!.status, 'DRAFT');
      assert.equal(payroll!.needsRecalculation, false);
      const serviceTotal = [...serviceRows, ...lineRows].reduce((sum, row) => sum + row.amount, 0);
      const saleTotal = [...saleRows, ...sharedRows].reduce((sum, row) => sum + row.amount, 0);
      assert.equal(payroll!.commissionTotal, serviceTotal + saleTotal);
      assert.equal(payroll!.serviceCommissionTotal, serviceTotal);
      assert.equal(payroll!.saleCommissionTotal, saleTotal);
      assert.equal(payroll!.commissionCount, serviceRows.length + lineRows.length + saleRows.length + sharedRows.length);
      const idList = (rows: any[]) => rows.map(row => String(row._id)).sort();
      assert.deepEqual((payroll!.commissionIds || []).map(String).sort(), idList(serviceRows));
      assert.deepEqual((payroll!.invoiceLineCommissionIds || []).map(String).sort(), idList(lineRows));
      assert.deepEqual((payroll!.saleCommissionIds || []).map(String).sort(), idList(saleRows));
      assert.deepEqual((payroll!.sharedSaleCommissionIds || []).map(String).sort(), idList(sharedRows));
      for (const field of ['baseSalary', 'earnedBase', 'bonus', 'deductions', 'advance'] as const) {
        assert.equal(payroll![field], fixedPayrollFields[field]);
      }
      assert.equal(payroll!.total, payroll!.earnedBase! + payroll!.commissionTotal! + payroll!.bonus! - payroll!.deductions! - payroll!.advance!);
      persistedByMonth.set(month, payroll);
    }
    const payrollRows = [...persistedByMonth.values()];
    assert.equal(payrollRows.reduce((sum, row) => sum + row.commissionTotal, 0), 10_000);
    const expectedIds = fixtures.flatMap(fixture => fixture.ledgers)
      .filter(row => String(row.staffId) === String(staff._id)).map(row => String(row._id)).sort();
    const storedIds = payrollRows.flatMap(row => [
      ...(row.commissionIds || []), ...(row.invoiceLineCommissionIds || []),
      ...(row.saleCommissionIds || []), ...(row.sharedSaleCommissionIds || []),
    ]).map(String).sort();
    assert.deepEqual(storedIds, expectedIds);
  };

  // This UTC timestamp is 01:00 on correctedDay in Vietnam, so a real Mongo
  // $dateToString timezone grouping must place it on the local calendar day.
  const previousUtcDay = spaDay(new Date(new Date(`${correctedDay}T00:00:00+07:00`).getTime() - 86_400_000));
  const timezoneSentinel = await Invoice.create({ ...scope, customerId: customer._id, serviceId: service._id,
    kind: 'SERVICE', description: 'Vietnam timezone aggregation sentinel', total: 17, paid: 0, status: 'OPEN',
    createdAt: new Date(`${previousUtcDay}T18:00:00.000Z`) });

  const invoiceIds = [...fixtures.map(row => row.invoice._id), revenueInvoice._id];
  const operationalInvoiceIds = [...invoiceIds, ...purchaseInvoiceIds];
  const report = (from: string, to: string) => readReport(actor, workspaceQuery(new URLSearchParams({ section: 'reports', from, to })));
  const monthReport = async (month: string) => { const range = monthDays(month); return report(range.from, range.to); };
  const commissionPayroll = (month: string) => readPayroll(actor, payrollQuery(new URLSearchParams({ month, view: 'commission', employee: String(staff._id) })));
  const salaryPayroll = (month: string) => readPayroll(actor, payrollQuery(new URLSearchParams({ month, view: 'salary', employee: String(staff._id) })));
  const getLedgers = async () => {
    const rows: any[][] = [];
    for (const fixture of fixtures) rows.push(await fixture.model.find({ ...scope, invoiceId: fixture.invoice._id }).lean());
    return rows;
  };
  const stableLedgerFields = (rows: any[][]) => rows.map(list => list.map(({ earnedAt: _earnedAt, updatedAt: _updatedAt, ...row }) => row));
  const captureOperationalState = async () => snapshot({
    invoices: await Invoice.find({ ...scope, _id: { $in: invoiceIds } })
      .select('total paid refunded adjustmentCredit status recordedAt performedAt performedBy appointmentId treatmentUseId')
      .sort({ _id: 1 }).lean(),
    payments: await Payment.find({ ...scope, invoiceId: { $in: operationalInvoiceIds } }).sort({ _id: 1 }).lean(),
    purchaseInvoices: await Invoice.find({ ...scope, _id: { $in: purchaseInvoiceIds } }).sort({ _id: 1 }).lean(),
    receipts: await CashEntry.find({ ...scope, customerId: customer._id, kind: 'PAYMENT' }).sort({ _id: 1 }).lean(),
    appointments: await Appointment.find({ ...scope, _id: appointment._id }).lean(),
    treatments: await Treatment.find({ ...scope, _id: { $in: treatmentIds } }).sort({ _id: 1 }).lean(),
    uses: await TreatmentUse.find({ ...scope, _id: treatmentUseId }).select('+signature').lean(),
  });

  const beforeLedgers = await getLedgers();
  const beforeStableLedgers = snapshot(stableLedgerFields(beforeLedgers));
  const beforeOperational = await captureOperationalState();
  const oldRange = monthDays(oldMonth);
  const oldReport = await report(oldRange.from, oldRange.to);
  const targetBefore = await report(correctedDay, correctedDay);
  // Current invoice-count semantics count every Invoice document, including the
  // zero-value SESSION record; its total and debt contribution remain zero.
  assert.equal(oldReport.summary.count, 5);
  assert.equal(oldReport.dailyInvoices.find(row => row._id === oldDay)?.count, 5);
  assert.equal(oldReport.summary.total, 500_000);
  assert.equal(oldReport.summary.debt, 230_000);
  assert.equal(oldReport.dailyInvoices.find(row => row._id === oldDay)?.total, 500_000);
  assert.equal(targetBefore.summary.count, 1);
  assert.equal(targetBefore.dailyInvoices.find(row => row._id === correctedDay)?.count, 1);
  assert.equal(targetBefore.summary.total, 17);
  assert.equal(targetBefore.dailyInvoices.find(row => row._id === correctedDay)?.total, 17);
  const oldCommissionRead = await commissionPayroll(oldMonth);
  assert.equal(oldCommissionRead.summary.commission, 10_000);
  assert.equal(oldCommissionRead.summary.serviceCommission, 3_000);
  assert.equal(oldCommissionRead.summary.saleCommission, 7_000);
  assert.equal((await commissionPayroll(correctedMonth)).summary.commission, 0);
  const oldSalary = (await salaryPayroll(oldMonth)).rows[0];
  assert.equal(oldSalary.total, 1_030_000);
  assert.equal(oldSalary.commissionTotal, 10_000);
  for (const field of ['baseSalary', 'bonus', 'deductions', 'advance'] as const) assert.equal(oldSalary[field], fixedPayrollFields[field]);

  const applyCorrections = async (issuedOn: string, reason: string) => {
    const applied: Array<{ fixture: typeof fixtures[number]; result: any; key: string }> = [];
    for (const fixture of fixtures) {
      const fresh = (await Invoice.findById(fixture.invoice._id))!;
      const input = { id: String(fresh._id), expectedUpdatedAt: fresh.updatedAt.toISOString(), mode: 'CORRECT' as const,
        total: fresh.total, issuedOn, reason };
      const preview = await call('previewInvoiceAdjustment', input);
      assert.equal(new Date(preview.before.createdAt).toISOString(), fresh.createdAt.toISOString());
      assert.equal(new Date(preview.after.createdAt).toISOString(), new Date(`${issuedOn}T12:00:00+07:00`).toISOString());
      assert.ok(preview.changedFields.includes('createdAt'));
      assert.ok(preview.changedFields.includes('commissionPeriod'));
      const payload = { ...input, confirmed: true, expectedPreview: preview.previewToken };
      const key = randomUUID();
      const result = await call('applyInvoiceAdjustment', payload, key);
      assert.deepEqual(await call('applyInvoiceAdjustment', payload, key), result);
      await assertPersistedDraftPayrolls();
      applied.push({ fixture, result, key });
    }
    const fresh = (await Invoice.findById(revenueInvoice._id))!;
    const input = { id: String(fresh._id), expectedUpdatedAt: fresh.updatedAt.toISOString(), mode: 'CORRECT' as const,
      total: fresh.total, issuedOn, reason };
    const preview = await call('previewInvoiceAdjustment', input);
    assert.equal(new Date(preview.before.createdAt).toISOString(), fresh.createdAt.toISOString());
    assert.equal(new Date(preview.after.createdAt).toISOString(), new Date(`${issuedOn}T12:00:00+07:00`).toISOString());
    assert.ok(preview.changedFields.includes('createdAt'));
    const payload = { ...input, confirmed: true, expectedPreview: preview.previewToken };
    const key = randomUUID();
    const result = await call('applyInvoiceAdjustment', payload, key);
    assert.deepEqual(await call('applyInvoiceAdjustment', payload, key), result);
    await assertPersistedDraftPayrolls();
    return applied;
  };

  const firstApplied = await applyCorrections(correctedDay, 'Correct invoice business date in integration fixture');
  for (const { fixture } of firstApplied) {
    const updated = (await Invoice.findById(fixture.invoice._id))!;
    assert.equal(spaDay(updated.createdAt), correctedDay);
    const rows = await fixture.model.find({ ...scope, invoiceId: fixture.invoice._id }).lean();
    assert.equal(rows.length, fixture.ledgers.length);
    assert.ok(rows.every(row => row.earnedAt.toISOString() === correctedBusinessDate.toISOString()));
    assert.equal(await fixture.model.countDocuments({ ...scope, invoiceId: fixture.invoice._id }), fixture.ledgers.length);
    assert.equal(await InvoiceAdjustment.countDocuments({ ...scope, invoiceId: fixture.invoice._id, mode: 'CORRECT' }), 1);
    assert.equal(await Audit.countDocuments({ ...scope, action: 'correctInvoice', targetId: fixture.invoice._id }), 1);
    assert.equal(await Idempotency.countDocuments({ ...scope, key: firstApplied.find(item => item.fixture === fixture)!.key }), 1);
  }
  assert.equal(spaDay((await Invoice.findById(revenueInvoice._id))!.createdAt), correctedDay);
  assert.equal(await InvoiceAdjustment.countDocuments({ ...scope, invoiceId: revenueInvoice._id, mode: 'CORRECT' }), 1);
  assert.equal(await Audit.countDocuments({ ...scope, action: 'correctInvoice', targetId: revenueInvoice._id }), 1);
  assert.deepEqual(snapshot(stableLedgerFields(await getLedgers())), beforeStableLedgers);

  const correctedReport = await report(correctedDay, correctedDay);
  assert.equal(correctedReport.summary.count, 6, 'five corrected invoices including zero-value SESSION plus the timezone sentinel');
  assert.equal(correctedReport.dailyInvoices.find(row => row._id === correctedDay)?.count, 6);
  assert.equal(correctedReport.summary.total, 500_017);
  assert.equal(correctedReport.summary.debt, 230_017);
  assert.equal(correctedReport.dailyInvoices.find(row => row._id === correctedDay)?.total, 500_017);
  assert.equal(correctedReport.employees.find((row: any) => String(row._id) === String(staff._id))?.commission, 3_000);
  assert.equal(correctedReport.employees.find((row: any) => String(row._id) === String(staff._id))?.saleCommission, 7_000);
  assert.equal((await monthReport(oldMonth)).summary.total, 0);
  assert.equal((await commissionPayroll(oldMonth)).summary.commission, 0);
  const correctedCommissionRead = await commissionPayroll(correctedMonth);
  assert.equal(correctedCommissionRead.summary.commission, 10_000);
  assert.equal(correctedCommissionRead.summary.serviceCommission, 3_000);
  assert.equal(correctedCommissionRead.summary.saleCommission, 7_000);
  const correctedSalary = (await salaryPayroll(correctedMonth)).rows[0];
  assert.equal(correctedSalary.total, 1_030_000);
  assert.equal(correctedSalary.commissionTotal, 10_000);
  for (const field of ['baseSalary', 'bonus', 'deductions', 'advance'] as const) assert.equal(correctedSalary[field], fixedPayrollFields[field]);
  assert.equal((await salaryPayroll(oldMonth)).rows[0].total, 1_020_000);
  assert.deepEqual(await captureOperationalState(), beforeOperational);
  const paidAndDebt = await Invoice.find({ ...scope, _id: { $in: invoiceIds } }).lean();
  assert.equal(paidAndDebt.reduce((sum, row) => sum + row.paid, 0), 270_000);
  assert.equal(paidAndDebt.reduce((sum, row) => sum + row.total - row.paid, 0), 230_000);
  assert.equal((await report(correctedDay, correctedDay)).dailyInvoices.find(row => row._id === correctedDay)?.total, 500_017,
    'MongoDB Vietnam timezone grouping includes the UTC-boundary sentinel on correctedDay');

  // Re-correct every invoice into a third month. The ledger IDs/source fields
  // stay stable, and each invoice gets one correctly linked second adjustment.
  await applyCorrections(thirdDay, 'Move the same invoice fixture into a third month');
  assert.equal(spaDay((await Invoice.findById(revenueInvoice._id))!.createdAt), thirdDay);
  for (const fixture of fixtures) {
    const history = await InvoiceAdjustment.find({ ...scope, invoiceId: fixture.invoice._id, mode: 'CORRECT' }).sort({ createdAt: 1, _id: 1 }).lean();
    assert.equal(history.length, 2);
    assert.equal(String(history[1].previousAdjustmentId), String(history[0]._id));
    assert.equal(String((await Invoice.findById(fixture.invoice._id))!.lastAdjustmentId), String(history[1]._id));
    const rows = await fixture.model.find({ ...scope, invoiceId: fixture.invoice._id }).lean();
    assert.equal(rows.length, fixture.ledgers.length);
    assert.ok(rows.every(row => spaDay(row.earnedAt) === thirdDay));
  }
  assert.deepEqual(snapshot(stableLedgerFields(await getLedgers())), beforeStableLedgers);
  assert.equal((await monthReport(correctedMonth)).summary.total, 17);
  assert.equal((await monthReport(thirdMonth)).summary.total, 500_000);
  assert.equal((await commissionPayroll(correctedMonth)).summary.commission, 0);
  assert.equal((await commissionPayroll(thirdMonth)).summary.commission, 10_000);
  const thirdSalary = (await salaryPayroll(thirdMonth)).rows[0];
  assert.equal(thirdSalary.total, 1_030_000);
  for (const field of ['baseSalary', 'bonus', 'deductions', 'advance'] as const) assert.equal(thirdSalary[field], fixedPayrollFields[field]);

  // The DRAFT payroll audit is reached after invoice, commission, adjustment,
  // and payroll writes have been attempted. Insert then throw to prove rollback.
  const rollbackFixture = fixtures[0];
  const rollbackInvoice = (await Invoice.findById(rollbackFixture.invoice._id))!;
  const rollbackInput = { id: String(rollbackInvoice._id), expectedUpdatedAt: rollbackInvoice.updatedAt.toISOString(),
    mode: 'CORRECT' as const, total: rollbackInvoice.total, issuedOn: correctedDay, reason: 'Rollback audit-stage date correction' };
  const rollbackPreview = await call('previewInvoiceAdjustment', rollbackInput);
  const rollbackPayload = { ...rollbackInput, confirmed: true, expectedPreview: rollbackPreview.previewToken };
  const rollbackKey = randomUUID();
  const draftIds = [...drafts.values()].map(row => String(row._id));
  const captureTransactionState = async () => snapshot({
    invoices: await Invoice.find({ ...scope, _id: { $in: invoiceIds } }).sort({ _id: 1 }).lean(),
    ledgers: await getLedgers(), payroll: await Payroll.find({ ...scope }).sort({ staffId: 1, month: 1 }).lean(),
    adjustments: await InvoiceAdjustment.find({ ...scope, invoiceId: { $in: invoiceIds } }).sort({ invoiceId: 1, createdAt: 1 }).lean(),
    audits: await Audit.find(scope).lean(), idempotency: await Idempotency.find(scope).lean(),
    revision: (await Control.findOne(scope).lean())?.revision,
  });
  const originalAuditCreate = Audit.create;
  const auditFailure = t.mock.method(Audit, 'create', (async function (this: unknown, ...args: any[]) {
    const docs = Array.isArray(args[0]) ? args[0] : [args[0]];
    const shouldFail = docs.some((row: any) => row?.action === 'recalculateDraftPayroll' && draftIds.includes(String(row.targetId)));
    const result = await (originalAuditCreate as any).apply(this, args);
    if (shouldFail) throw new Error('INJECT_INVOICE_DATE_AUDIT_FAILURE');
    return result;
  }) as any);
  const beforeAuditFailure = await captureTransactionState();
  try {
    await assert.rejects(call('applyInvoiceAdjustment', rollbackPayload, rollbackKey), /INJECT_INVOICE_DATE_AUDIT_FAILURE/);
  } finally {
    auditFailure.mock.restore();
  }
  assert.deepEqual(await captureTransactionState(), beforeAuditFailure);
  assert.equal(await Idempotency.countDocuments({ ...scope, key: rollbackKey }), 0,
    'operate writes its Idempotency record after adjustment and payroll audits, so it is not reached on this failure');

  // Exercise rollback of an Idempotency document after its insert was actually
  // attempted; all prior business and audit writes must also roll back.
  const originalIdempotencyCreate = Idempotency.create;
  const idempotencyKey = randomUUID();
  const idempotencyFailure = t.mock.method(Idempotency, 'create', (async function (this: unknown, ...args: any[]) {
    const result = await (originalIdempotencyCreate as any).apply(this, args);
    const docs = Array.isArray(args[0]) ? args[0] : [args[0]];
    if (docs.some((row: any) => row?.key === idempotencyKey)) throw new Error('INJECT_INVOICE_DATE_IDEMPOTENCY_FAILURE');
    return result;
  }) as any);
  const beforeIdempotencyFailure = await captureTransactionState();
  try {
    await assert.rejects(call('applyInvoiceAdjustment', rollbackPayload, idempotencyKey), /INJECT_INVOICE_DATE_IDEMPOTENCY_FAILURE/);
  } finally {
    idempotencyFailure.mock.restore();
  }
  assert.deepEqual(await captureTransactionState(), beforeIdempotencyFailure);
  assert.equal(await Idempotency.countDocuments({ ...scope, key: idempotencyKey }), 0);

  const retried = await call('applyInvoiceAdjustment', rollbackPayload, rollbackKey);
  assert.ok(retried.adjustmentId);
  assert.deepEqual(await call('applyInvoiceAdjustment', rollbackPayload, rollbackKey), retried);
  assert.equal(await InvoiceAdjustment.countDocuments({ ...scope, invoiceId: rollbackFixture.invoice._id, mode: 'CORRECT' }), 3);
  assert.equal(await Audit.countDocuments({ ...scope, action: 'correctInvoice', targetId: rollbackFixture.invoice._id }), 3);
  assert.equal(await rollbackFixture.model.countDocuments({ ...scope, invoiceId: rollbackFixture.invoice._id }), rollbackFixture.ledgers.length);

  // Actual snapshot membership is supplied by ledger IDs; status by itself is
  // deliberately not the evidence used by the production guard.
  const lockedStaff = await User.create({ ...scope, name: 'Closed snapshot employee', role: 'STAFF', active: true,
    passwordHash: 'synthetic-unused', baseSalary: 1_000_000 });
  const mixedStaff = await User.create({ ...scope, name: 'Mixed settled employee', role: 'STAFF', active: true,
    passwordHash: 'synthetic-unused', baseSalary: 1_000_000 });
  const lockedLineId = new mongoose.Types.ObjectId();
  const lockedInvoice = await Invoice.create({ ...scope, customerId: customer._id, serviceId: service._id,
    kind: 'SERVICE', description: 'Closed payroll snapshot fixture', total: 10_000, paid: 0, status: 'OPEN', createdAt: oldBusinessDate,
    serviceItems: [{ lineId: lockedLineId, serviceId: service._id, name: 'Closed payroll snapshot service',
      total: 10_000, paid: 0, commission: 500, performerId: lockedStaff._id }] });
  const lockedLedger = await InvoiceLineCommission.create({ ...scope, staffId: lockedStaff._id, staffName: lockedStaff.name,
    serviceId: service._id, serviceName: service.name, customerId: customer._id, invoiceId: lockedInvoice._id,
    lineId: lockedLineId, category: 'SERVICE', sourceType: 'INVOICE_LINE',
    sourceId: lockedLineId, amount: 500, earnedAt: oldBusinessDate });
  const lockedPayroll = await Payroll.create({ ...scope, staffId: lockedStaff._id, staffName: lockedStaff.name,
    month: oldMonth, status: 'PAID', baseSalary: 1_000_000, earnedBase: 1_000_000, bonus: 0, deductions: 0,
    advance: 0, commissionTotal: 500, serviceCommissionTotal: 500, saleCommissionTotal: 0, commissionCount: 1,
    total: 1_000_500, invoiceLineCommissionIds: [lockedLedger._id], paidBy: owner._id, paidAt: new Date() });
  lockedLedger.payrollId = lockedPayroll._id;
  await lockedLedger.save();
  assert.equal(String(lockedLedger.spaId), String(lockedPayroll.spaId));
  assert.equal(String(lockedLedger.staffId), String(lockedPayroll.staffId));
  assert.equal(spaDay(lockedLedger.earnedAt).slice(0, 7), lockedPayroll.month);
  assert.equal(lockedPayroll.status, 'PAID');
  assert.equal(lockedPayroll.invoiceLineCommissionIds.filter((id: any) => String(id) === String(lockedLedger._id)).length, 1);
  assert.equal(String(lockedLedger.payrollId), String(lockedPayroll._id));
  const lockedPayload = { id: String(lockedInvoice._id), expectedUpdatedAt: lockedInvoice.updatedAt.toISOString(),
    mode: 'CORRECT' as const, total: lockedInvoice.total, issuedOn: thirdDay, reason: 'Reject moving a paid payroll snapshot' };
  const rejectedKey = randomUUID();
  const captureLockedState = async () => snapshot({ invoice: await Invoice.findById(lockedInvoice._id).lean(),
    ledger: await InvoiceLineCommission.findById(lockedLedger._id).lean(), payroll: await Payroll.findById(lockedPayroll._id).lean(),
    adjustments: await InvoiceAdjustment.find({ ...scope, invoiceId: lockedInvoice._id }).lean(),
    audits: await Audit.find({ ...scope, targetId: lockedInvoice._id }).lean(), idempotency: await Idempotency.find(scope).lean(),
    revision: (await Control.findOne(scope).lean())?.revision });
  const beforeClosedRejection = await captureLockedState();
  await assert.rejects(call('applyInvoiceAdjustment', { ...lockedPayload, confirmed: true, expectedPreview: '0'.repeat(64) }, rejectedKey),
    (error: any) => error.status === 409 && /lương duyệt\/đã chi/.test(error.message));
  assert.deepEqual(await captureLockedState(), beforeClosedRejection);
  assert.equal(await Idempotency.countDocuments({ ...scope, key: rejectedKey }), 0);

  // A same-month correction may move open ledgers while preserving the exact
  // ledger and payroll snapshot that was already settled.
  const mixedAppointment = await Appointment.create({ ...scope, customerId: customer._id, serviceId: service._id,
    staffId: mixedStaff._id, startAt: performedAt, endAt: new Date(performedAt.getTime() + 60 * 60_000), status: 'COMPLETED' });
  const mixedLineIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  const mixedInvoice = await Invoice.create({ ...scope, customerId: customer._id, serviceId: service._id,
    appointmentId: mixedAppointment._id, kind: 'SERVICE', description: 'Mixed settled and open ledger fixture',
    total: 0, paid: 0, status: 'PAID', createdAt: oldBusinessDate,
    serviceItems: mixedLineIds.map((lineId, index) => ({ lineId, serviceId: service._id,
      name: `Mixed commission line ${index + 1}`, total: 0, paid: 0, commission: 100, performerId: staff._id })) });
  const mixedSettled = await Commission.create({ ...scope, staffId: mixedStaff._id, staffName: mixedStaff.name,
    serviceId: service._id, serviceName: 'Settled appointment commission', customerId: customer._id,
    invoiceId: mixedInvoice._id, category: 'SERVICE', sourceType: 'APPOINTMENT', sourceId: mixedAppointment._id,
    amount: 300, earnedAt: oldBusinessDate });
  const mixedOpen = await InvoiceLineCommission.create([
    ...mixedLineIds.map((lineId, index) => ({ ...scope, staffId: staff._id, staffName: staff.name,
      serviceId: service._id, serviceName: `Mixed commission line ${index + 1}`, customerId: customer._id,
      invoiceId: mixedInvoice._id, lineId, category: 'SERVICE', sourceType: 'INVOICE_LINE', sourceId: lineId,
      amount: 200, earnedAt: oldBusinessDate })),
  ]);
  const mixedPaidPayroll = await Payroll.create({ ...scope, staffId: mixedStaff._id, staffName: mixedStaff.name,
    month: oldMonth, status: 'PAID', baseSalary: 1_000_000, earnedBase: 1_000_000, bonus: 0, deductions: 0,
    advance: 0, commissionTotal: 300, serviceCommissionTotal: 300, saleCommissionTotal: 0, commissionCount: 1,
    total: 1_000_300, commissionIds: [mixedSettled._id], paidBy: owner._id, paidAt: new Date() });
  mixedSettled.payrollId = mixedPaidPayroll._id;
  await mixedSettled.save();
  assert.equal(await Payroll.countDocuments({ ...scope, staffId: mixedStaff._id, month: oldMonth }), 1);
  assert.equal(String(mixedSettled.payrollId), String(mixedPaidPayroll._id));
  assert.equal(mixedPaidPayroll.commissionIds.filter((id: any) => String(id) === String(mixedSettled._id)).length, 1);
  const mixedOpenDraftBefore = await Payroll.findOne({ ...scope, staffId: staff._id, month: oldMonth, status: 'DRAFT' });
  assert.ok(mixedOpenDraftBefore, 'open employee has its existing DRAFT for the correction month');
  assert.equal(await Payroll.countDocuments({ ...scope, staffId: staff._id, month: oldMonth }), 1);
  assert.equal(mixedOpen.length, 2);
  assert.ok(mixedOpen.every((row: any) => String(row.staffId) === String(staff._id)));
  assert.ok(mixedOpen.every((row: any) => String(row.spaId) === String(spa._id)));
  assert.equal(String(mixedAppointment.staffId), String(mixedStaff._id), 'settled appointment belongs only to the settled beneficiary');
  assert.equal(String(mixedSettled.staffId), String(mixedAppointment.staffId));
  const mixedOld = await Invoice.findById(mixedInvoice._id);
  const mixedInput = { id: String(mixedInvoice._id), expectedUpdatedAt: mixedOld!.updatedAt.toISOString(),
    mode: 'CORRECT' as const, total: mixedInvoice.total, issuedOn: `${oldMonth}-20`,
    reason: 'Move only unclosed ledgers within the same payroll month' };
  const mixedPreview = await call('previewInvoiceAdjustment', mixedInput);
  assert.equal(mixedPreview.reconciliation.commissionPeriods.movedCount, 2);
  assert.equal(mixedPreview.reconciliation.commissionPeriods.keptCount, 1);
  assert.equal(mixedPreview.reconciliation.commissionPeriods.settledCount, 1);
  const mixedPayload = { ...mixedInput, confirmed: true, expectedPreview: mixedPreview.previewToken };
  const settledLedgerBefore = snapshot((await Commission.findById(mixedSettled._id).lean())!);
  const paidPayrollBefore = snapshot((await Payroll.findById(mixedPaidPayroll._id).lean())!);
  const openLedgersBefore = snapshot(await InvoiceLineCommission.find({ ...scope, invoiceId: mixedInvoice._id }).sort({ _id: 1 }).lean());
  const openDraftBefore = snapshot((await Payroll.findById(mixedOpenDraftBefore!._id).lean())!);
  await call('applyInvoiceAdjustment', mixedPayload);
  const mixedTargetDate = new Date(`${oldMonth}-20T12:00:00+07:00`);
  assert.deepEqual(snapshot(await Commission.findById(mixedSettled._id).lean()), settledLedgerBefore);
  assert.deepEqual(snapshot(await Payroll.findById(mixedPaidPayroll._id).lean()), paidPayrollBefore);
  const openLedgersAfter = await InvoiceLineCommission.find({ ...scope, invoiceId: mixedInvoice._id }).sort({ _id: 1 }).lean();
  assert.equal(openLedgersAfter.length, 2);
  assert.ok(openLedgersAfter.every((row: any) => String(row.staffId) === String(staff._id)));
  assert.ok(openLedgersAfter.every((row: any) => String(row.spaId) === String(spa._id)));
  const timestampMillis = (value: unknown, label: string) => {
    const date = value instanceof Date ? value : new Date(value as string | number);
    assert.ok(Number.isFinite(date.getTime()), `${label} must be a valid updatedAt; received ${String(value)}`);
    return date.getTime();
  };
  for (let index = 0; index < openLedgersAfter.length; index++) {
    const { earnedAt: _earnedAt, updatedAt: _updatedAt, ...stableAfter } = openLedgersAfter[index];
    const { earnedAt: _oldEarnedAt, updatedAt: _oldUpdatedAt, ...stableBefore } = openLedgersBefore[index];
    assert.deepEqual(snapshot(stableAfter), snapshot(stableBefore));
    assert.equal(openLedgersAfter[index].earnedAt.toISOString(), mixedTargetDate.toISOString());
    const beforeUpdatedAt = timestampMillis(openLedgersBefore[index].updatedAt, `open ledger ${String(openLedgersBefore[index]._id)} before`);
    const afterUpdatedAt = timestampMillis(openLedgersAfter[index].updatedAt, `open ledger ${String(openLedgersAfter[index]._id)} after`);
    assert.ok(afterUpdatedAt >= beforeUpdatedAt,
      `Mongoose timestamps may advance updatedAt when earnedAt changes, but must not move it backwards: before=${new Date(beforeUpdatedAt).toISOString()} after=${new Date(afterUpdatedAt).toISOString()}`);
  }
  assert.equal(await Commission.countDocuments({ ...scope, invoiceId: mixedInvoice._id }), 1);
  assert.equal(await InvoiceLineCommission.countDocuments({ ...scope, invoiceId: mixedInvoice._id }), 2);
  const paidPayrollAfter = await Payroll.findById(mixedPaidPayroll._id).lean();
  const settledPayrollAudit = await Audit.findOne({ ...scope, action: 'correctInvoice', targetId: mixedInvoice._id }).lean();
  assert.ok(settledPayrollAudit);
  assert.equal(settledPayrollAudit!.details.reconciliation.commissionPeriods.movedCount, 2);
  assert.equal(settledPayrollAudit!.details.reconciliation.commissionPeriods.keptCount, 1);
  assert.deepEqual(settledPayrollAudit!.details.reconciliation.commissionPeriods.moved
    .map((row: any) => `${row.ledgerType}:${String(row.ledgerId)}`).sort(),
  mixedOpen.map((row: any) => `invoiceLineCommission:${String(row._id)}`).sort());
  assert.deepEqual(settledPayrollAudit!.details.reconciliation.commissionPeriods.kept
    .map((row: any) => `${row.ledgerType}:${String(row.ledgerId)}:${row.reason}`),
  [`commission:${String(mixedSettled._id)}:SETTLED_PAYROLL_SNAPSHOT`]);
  assert.deepEqual(snapshot(paidPayrollAfter), paidPayrollBefore);
  const recalculatedOpenDraft = await Payroll.findById(mixedOpenDraftBefore!._id).lean();
  assert.notDeepEqual(snapshot(recalculatedOpenDraft), openDraftBefore);
  assert.equal(String(recalculatedOpenDraft!.spaId), String(spa._id));
  assert.equal(String(recalculatedOpenDraft!.staffId), String(staff._id));
  assert.equal(recalculatedOpenDraft!.month, oldMonth);
  assert.equal(recalculatedOpenDraft!.status, 'DRAFT');
  assert.deepEqual(recalculatedOpenDraft!.invoiceLineCommissionIds.map(String).sort(), mixedOpen.map((row: any) => String(row._id)).sort());
  assert.equal(await Payroll.countDocuments({ ...scope, staffId: staff._id, month: oldMonth }), 1);

  // A ledger save that fails after the write was attempted must roll back all
  // invoice, commission, payroll, adjustment, audit, idempotency and revision changes.
  const rollbackLineIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  assert.equal(rollbackLineIds.some(id => mixedLineIds.some(mixedId => mixedId.equals(id))), false,
    'rollback invoice lines use source IDs independent from the mixed scenario');
  const ledgerRollbackInvoice = await Invoice.create({ ...scope, customerId: customer._id, serviceId: service._id,
    kind: 'SERVICE', description: 'Ledger update rollback fixture', total: 0, paid: 0, status: 'PAID', createdAt: oldBusinessDate,
    serviceItems: rollbackLineIds.map((lineId, index) => ({ lineId, serviceId: service._id,
      name: `Rollback line ${index + 1}`, total: 0, paid: 0, commission: 0, performerId: staff._id })) });
  const rollbackLedgers = await InvoiceLineCommission.create(rollbackLineIds.map((lineId, index) => ({ ...scope,
    staffId: staff._id, staffName: staff.name, serviceId: service._id, serviceName: `Rollback line ${index + 1}`,
    customerId: customer._id, invoiceId: ledgerRollbackInvoice._id, lineId, category: 'SERVICE',
    sourceType: 'INVOICE_LINE', sourceId: lineId, amount: 100, earnedAt: oldBusinessDate })));
  const rollbackFresh = await Invoice.findById(ledgerRollbackInvoice._id);
  const ledgerRollbackInput = { id: String(ledgerRollbackInvoice._id), expectedUpdatedAt: rollbackFresh!.updatedAt.toISOString(),
    mode: 'CORRECT' as const, total: ledgerRollbackInvoice.total, issuedOn: `${oldMonth}-21`, reason: 'Rollback failed commission move' };
  const ledgerRollbackPreview = await call('previewInvoiceAdjustment', ledgerRollbackInput);
  const ledgerRollbackKey = randomUUID();
  const ledgerRollbackPayload = { ...ledgerRollbackInput, confirmed: true, expectedPreview: ledgerRollbackPreview.previewToken };
  const captureLedgerRollbackState = async (key: string) => snapshot({
    invoice: await Invoice.findById(ledgerRollbackInvoice._id).lean(),
    ledgers: await InvoiceLineCommission.find({ ...scope, invoiceId: ledgerRollbackInvoice._id }).sort({ _id: 1 }).lean(),
    payrolls: await Payroll.find({ ...scope, staffId: staff._id }).sort({ month: 1, status: 1 }).lean(),
    adjustments: await InvoiceAdjustment.find({ ...scope, invoiceId: ledgerRollbackInvoice._id }).lean(),
    audits: await Audit.find({ ...scope, targetId: ledgerRollbackInvoice._id }).lean(),
    idempotency: await Idempotency.find({ ...scope, key }).lean(),
    revision: (await Control.findOne(scope).lean())?.revision,
  });
  const beforeLedgerRollback = await captureLedgerRollbackState(ledgerRollbackKey);
  const originalLineSave = InvoiceLineCommission.prototype.save;
  let ledgerFailureInjected = false;
  const ledgerSaveFailure = t.mock.method(InvoiceLineCommission.prototype, 'save', (async function (this: any, ...args: any[]) {
    const result = await (originalLineSave as any).apply(this, args);
    if (String(this._id) === String(rollbackLedgers[1]._id)) {
      ledgerFailureInjected = true;
      throw new Error('INJECT_INVOICE_DATE_LEDGER_SAVE_FAILURE');
    }
    return result;
  }) as any);
  try {
    await assert.rejects(call('applyInvoiceAdjustment', ledgerRollbackPayload, ledgerRollbackKey), /INJECT_INVOICE_DATE_LEDGER_SAVE_FAILURE/);
  } finally {
    ledgerSaveFailure.mock.restore();
  }
  assert.equal(ledgerFailureInjected, true);
  assert.deepEqual(await captureLedgerRollbackState(ledgerRollbackKey), beforeLedgerRollback);

  const payrollRollbackKey = randomUUID();
  const payrollRollbackPreview = await call('previewInvoiceAdjustment', { ...ledgerRollbackInput, issuedOn: `${oldMonth}-22` });
  const payrollRollbackPayload = { ...ledgerRollbackInput, issuedOn: `${oldMonth}-22`, confirmed: true,
    expectedPreview: payrollRollbackPreview.previewToken };
  const beforePayrollRollback = await captureLedgerRollbackState(payrollRollbackKey);
  const originalPayrollSave = Payroll.prototype.save;
  let payrollFailureInjected = false;
  const payrollSaveFailure = t.mock.method(Payroll.prototype, 'save', (async function (this: any, ...args: any[]) {
    const result = await (originalPayrollSave as any).apply(this, args);
    if (String(this._id) === String(drafts.get(oldMonth)._id) && this.status === 'DRAFT') {
      payrollFailureInjected = true;
      throw new Error('INJECT_INVOICE_DATE_PAYROLL_RECALC_FAILURE');
    }
    return result;
  }) as any);
  try {
    await assert.rejects(call('applyInvoiceAdjustment', payrollRollbackPayload, payrollRollbackKey), /INJECT_INVOICE_DATE_PAYROLL_RECALC_FAILURE/);
  } finally {
    payrollSaveFailure.mock.restore();
  }
  assert.equal(payrollFailureInjected, true);
  assert.deepEqual(await captureLedgerRollbackState(payrollRollbackKey), beforePayrollRollback);

  assert.equal(await InvoiceAdjustment.countDocuments({ ...scope, invoiceId: { $in: invoiceIds }, mode: 'CORRECT' }), 11);
  assert.equal(await Audit.countDocuments({ ...scope, action: 'correctInvoice', targetId: { $in: invoiceIds } }), 11);
  assert.equal(await Invoice.countDocuments({ ...scope, _id: timezoneSentinel._id }), 1);
}

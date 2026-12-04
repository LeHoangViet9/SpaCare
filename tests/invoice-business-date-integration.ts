import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { operate } from '../src/lib/operations';
import { Spa, User, Control, Customer, Service, Product, Invoice, InvoiceLineCommission, SaleCommission, Payroll, Payment, CashEntry, StockMovement, Audit } from '../src/lib/models';
import { spaDay } from '../src/lib/rules';
import { monthBounds } from '../src/lib/payroll-rules';
import { readPayroll, payrollQuery } from '../src/lib/payroll-read';
import { readReport } from '../src/lib/report-read';
import { workspaceQuery } from '../src/lib/workspace-query';

// Invoked only after the integration harness validates isolated spacare_test.
export async function invoiceBusinessDateIntegration(extraSpaIds: mongoose.Types.ObjectId[]) {
  const spa = await Spa.create({ name: 'Synthetic invoice business dates', active: true, publicEnabled: false });
  extraSpaIds.push(spa._id);
  const scope = { spaId: spa._id };
  await Control.create(scope);
  const owner = await User.create({ ...scope, name: 'Owner', role: 'OWNER', active: true, passwordHash: 'synthetic-unused' });
  const staff = await User.create({ ...scope, name: 'Staff', role: 'STAFF', active: true, passwordHash: 'synthetic-unused', baseSalary: 100000 });
  const second = await User.create({ ...scope, name: 'Second', role: 'STAFF', active: true, passwordHash: 'synthetic-unused', baseSalary: 100000 });
  const actor = { id: String(owner._id), spaId: String(spa._id), name: owner.name, role: 'OWNER' as const, cashier: false };
  const call = (action: string, data: any, key = randomUUID()) => operate(actor, action, data, key);
  const day = spaDay(), month = day.slice(0, 7);
  const previousDay = spaDay(new Date(+monthBounds(month).start - 86400000));
  const previousMonth = previousDay.slice(0, 7), issuedOn = previousMonth + '-01';
  const customer = await Customer.create({ ...scope, name: 'Synthetic customer' });
  const service = await Service.create({ ...scope, name: 'Service', price: 200000, commission: 10000, active: true });
  const products = [];
  for (let i = 0; i < 2; i++) products.push(await Product.create({ ...scope, name: 'Product ' + i, sku: 'BD' + i, unit: 'Sản phẩm', price: 50000, stock: 10, active: true }));
  await call('openDay', { day, opening: 0 });
  for (const person of [staff, second]) for (const period of [previousMonth, month]) await call('savePayroll', { staffId: String(person._id), month: period });
  const originals = await Payroll.find(scope).select('_id createdAt').lean();
  const payload = { customerId: String(customer._id), issuedOn, items: [{ serviceId: String(service._id), performerIds: [String(staff._id), String(second._id)] }],
    additionalProducts: products.map((product, i) => ({ productId: String(product._id), quantity: 1, unitPrice: 50000 + (i === 0 ? 1 : 0), productSellerId: String(i === 0 ? staff._id : second._id) })),
    payments: [{ amount: 300001, method: 'CASH', receivedOn: day, receivedConfirmation: true }] };
  const key = randomUUID(), result = await call('serviceInvoice', payload, key);
  await call('serviceInvoice', payload, key);
  let invoice = (await Invoice.findById(result.id))!;
  assert.equal(spaDay(invoice.createdAt), issuedOn); assert.equal(spaDay(invoice.recordedAt), day);
  assert.equal(spaDay(invoice.performedAt), day);
  assert.deepEqual(invoice.serviceItems[0].performerIds.map(String), [String(staff._id), String(second._id)]);
  const serviceLedger = (await InvoiceLineCommission.findOne({ ...scope, invoiceId: invoice._id }))!;
  assert.equal(String(serviceLedger.staffId), String(staff._id)); assert.equal(serviceLedger.amount, 10000);
  const productLedger = await SaleCommission.find({ ...scope, invoiceId: invoice._id });
  assert.equal(productLedger.reduce((n, row) => n + row.amount, 0), 5000);
  assert.ok([serviceLedger, ...productLedger].every(row => spaDay(row.earnedAt).startsWith(previousMonth)));
  const readSalary = (period: string) => readPayroll(actor, payrollQuery(new URLSearchParams({ month: period, view: 'salary' })));
  let salary = await readSalary(previousMonth);
  assert.equal(salary.rows.find(row => String(row.staffId) === String(staff._id))!.total, 112500);
  assert.equal(salary.rows.find(row => String(row.staffId) === String(second._id))!.total, 102500);
  const report = (from: string, to: string) => readReport(actor, workspaceQuery(new URLSearchParams({ section: 'reports', from, to })));
  assert.equal((await report(issuedOn, previousDay)).summary.total, 300001);
  assert.equal((await report(day, day)).cashIn, 300001);
  assert.equal((await report(issuedOn, previousDay)).cashIn, 0);
  const cash = await CashEntry.find(scope).lean(), payments = await Payment.find(scope).lean(), stock = await StockMovement.find(scope).lean();
  const ledgerTimes = [serviceLedger, ...productLedger].map(row => [String(row._id), row.createdAt.toISOString()]);
  const dateInput = { id: result.id, expectedUpdatedAt: invoice.updatedAt.toISOString(), issuedOn: day, reason: 'Move open business month' };
  const moveKey = randomUUID(); await call('correctInvoiceDate', dateInput, moveKey); await call('correctInvoiceDate', dateInput, moveKey);
  salary = await readSalary(previousMonth);
  assert.ok(salary.rows.every(row => row.total === 100000));
  salary = await readSalary(month);
  assert.equal(salary.rows.find(row => String(row.staffId) === String(staff._id))!.total, 112500);
  assert.equal((await report(issuedOn, previousDay)).summary.total, 0);
  assert.equal((await report(day, day)).summary.total, 300001);
  assert.deepEqual(await CashEntry.find(scope).lean(), cash); assert.deepEqual(await Payment.find(scope).lean(), payments); assert.deepEqual(await StockMovement.find(scope).lean(), stock);
  const saved = await Payroll.find(scope).select('_id createdAt').lean(); assert.deepEqual(saved, originals);
  for (const [id, createdAt] of ledgerTimes) {
    const ledger = await InvoiceLineCommission.findById(id) || await SaleCommission.findById(id);
    assert.equal(ledger!.createdAt.toISOString(), createdAt);
  }
  // An audit failure rolls back the date, ledger moves and both payroll periods.
  invoice = (await Invoice.findById(result.id))!;
  const before = await InvoiceLineCommission.find({ ...scope, invoiceId: invoice._id }).lean();
  const originalCreate = Audit.create;
  (Audit as any).create = async () => { throw new Error('synthetic audit failure'); };
  try { await assert.rejects(call('correctInvoiceDate', { id: result.id, expectedUpdatedAt: invoice.updatedAt.toISOString(), issuedOn, reason: 'Rollback' })); }
  finally { (Audit as any).create = originalCreate; }
  assert.deepEqual(await InvoiceLineCommission.find({ ...scope, invoiceId: invoice._id }).lean(), before);
  assert.equal(spaDay((await Invoice.findById(result.id))!.createdAt), day);
  const draft = (await Payroll.findOne({ ...scope, staffId: staff._id, month }))!;
  // Simulate an old DRAFT snapshot; GET projects live values without writing,
  // and approval refreshes its source arrays inside the same Control transaction.
  await Payroll.updateOne({_id:draft._id},{$set:{commissionTotal:0,serviceCommissionTotal:0,saleCommissionTotal:0,total:100000,
    commissionIds:[],invoiceLineCommissionIds:[],saleCommissionIds:[],sharedSaleCommissionIds:[],needsRecalculation:true}});
  const staleSnapshot=await Payroll.findById(draft._id).lean();
  const forecast=await readSalary(month);
  assert.equal(forecast.rows.find(row=>String(row.staffId)===String(staff._id))!.total,112500);
  assert.equal(forecast.salarySummary.find(row=>row._id==='DRAFT')!.total,215000);
  assert.deepEqual(await Payroll.findById(draft._id).lean(),staleSnapshot);
  await assert.rejects(call('approvePayroll',{id:String(draft._id),expectedTotal:100000}),(error:any)=>error.status===409);
  await call('approvePayroll', { id: String(draft._id), expectedTotal: 112500 });
  const settled = await Payroll.findById(draft._id).lean();
  invoice = (await Invoice.findById(result.id))!;
  await assert.rejects(call('correctInvoiceDate', { id: result.id, expectedUpdatedAt: invoice.updatedAt.toISOString(), issuedOn, reason: 'Locked transfer' }), (error: any) => error.status === 409);
  assert.deepEqual(await Payroll.findById(draft._id).lean(), settled);
  // New invoice in current month keeps commission in current month even when a settled snapshot exists,
  // and moving invoice date backward/forward updates unsettled commission months without altering settled snapshots.
  const currentBill = await call('serviceInvoice', { customerId: String(customer._id), issuedOn: day, items: [{ serviceId: String(service._id), performerIds: [String(staff._id)] }] });
  const currentLedger = (await InvoiceLineCommission.findOne({ ...scope, invoiceId: currentBill.id }))!;
  assert.equal(spaDay(currentLedger.earnedAt).slice(0, 7), month);
  assert.deepEqual(await Payroll.findById(draft._id).lean(), settled);
  const currentInvoice = (await Invoice.findById(currentBill.id))!;
  await call('correctInvoiceDate', { id: currentBill.id, expectedUpdatedAt: currentInvoice.updatedAt.toISOString(), issuedOn, reason: 'Move unsettled to previous month' });
  assert.equal(spaDay((await InvoiceLineCommission.findById(currentLedger._id))!.earnedAt).slice(0, 7), previousMonth);
  await call('correctInvoiceDate', { id: currentBill.id, expectedUpdatedAt: (await Invoice.findById(currentBill.id))!.updatedAt.toISOString(), issuedOn: day, reason: 'Move unsettled forward to current month' });
  assert.equal(spaDay((await InvoiceLineCommission.findById(currentLedger._id))!.earnedAt).slice(0, 7), month);
  // Status-only APPROVED/PAID payroll without snapshot ledger evidence must calculate dynamically on read without blocking edits.
  const statusOnlyStaff = await User.create({ ...scope, name: 'Status-only staff', role: 'STAFF', active: true, passwordHash: 'synthetic-unused', baseSalary: 200000 });
  const statusOnlyPayroll = await Payroll.create({ ...scope, staffId: statusOnlyStaff._id, staffName: statusOnlyStaff.name, month, status: 'PAID', baseSalary: 200000, earnedBase: 200000, commissionTotal: 5000, total: 205000, commissionIds: [] });
  const statusOnlySnapshot = await Payroll.findById(statusOnlyPayroll._id).lean();
  await call('serviceInvoice', { customerId: String(customer._id), issuedOn: day, items: [{ serviceId: String(service._id), performerIds: [String(statusOnlyStaff._id)] }] });
  const dynamicSalary = await readSalary(month);
  const dynamicRow = dynamicSalary.rows.find(row => String(row.staffId) === String(statusOnlyStaff._id))!;
  assert.equal(dynamicRow.commissionTotal, 10000);
  assert.equal(dynamicRow.total, 210000);
  assert.deepEqual(await Payroll.findById(statusOnlyPayroll._id).lean(), statusOnlySnapshot);
}

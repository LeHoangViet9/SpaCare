import {withFixtureProductSeller} from './product-seller-input';
import {invoiceBusinessDateIntegration} from './invoice-business-date-integration';
import {invoiceAdjustmentBusinessDateIntegration} from './invoice-adjustment-business-date-integration';
import {availableFixtureStaffPhone,staffPhoneIntegration} from './staff-phone-integration';
import { platformAdminIntegration } from './platform-admin-integration';
import {platformImportIntegration} from './platform-import-integration';
import {invoiceAdjustmentIntegration} from './invoice-adjustment-integration';
import {productCommissionIntegration} from './product-commission-integration';
import {invoiceContentIntegration} from './invoice-content-integration';
import {invoiceVoidReceiptsIntegration} from './invoice-void-receipts-integration';
import {receiptCreationIntegration} from './receipt-creation-integration';
import { cashFlowIntegration } from './cash-flow-integration';
import {invoiceReplacementIntegration,invoiceReplacementP2Integration} from './invoice-replacement-integration';
import { readReport } from '../src/lib/report-read';
import { parseOpening, inspectOpening, writeOpening, checkOpeningIndexes } from '../src/lib/opening-balances';
import { ServiceGroup } from '../src/lib/models';
import { CashCard, CashCardUse } from '../src/lib/models';
import { readCashCards } from '../src/lib/cash-card-read';
import { importCatalog } from '../src/lib/catalog-import';
import type { CatalogEntry } from '../src/lib/catalog-import-plan';
import test from 'node:test';
import {invoiceDiscountIntegration} from './invoice-discount-integration';
import {discountProgramIntegration} from './discount-program-integration';
import {invoicePackageProgressIntegration} from './invoice-package-progress-integration';
const signed = { version: 1, strokes: [[[0.1, 0.6], [0.3, 0.2], [0.7, 0.8]]] }; 
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { connect } from '../src/lib/db';
import { allModels, Spa, User, Control, Deposit, Invoice, CashEntry, Treatment, Appointment, Audit, TreatmentUse, Allocation, Payment, Idempotency, Day, Customer, PackageTemplate, Commission, InvoiceLineCommission, Payroll, Service, Product, ProductGroup, StockMovement, SaleCommission, SharedSaleCommission, StaffLeave, Workday } from '../src/lib/models';
import { productQuery } from '../src/lib/product-rules';
import { readProducts } from '../src/lib/product-read';
import { hashPassword } from '../src/lib/password';
import { operate } from '../src/lib/operations';
import type { Actor } from '../src/lib/auth';
import { spaDay } from '../src/lib/rules';
import { findCustomerPage } from '../src/lib/customer-search';
import { readWorkspace } from '../src/lib/workspace-read';
import { readInvoice } from '../src/lib/invoice-read';
import { readCustomerHistory } from '../src/lib/customer-history';
import { readPayroll, payrollQuery } from '../src/lib/payroll-read';
import { monthBounds, payrollCommissionPeriod } from '../src/lib/payroll-rules';
import { workspaceQuery } from '../src/lib/workspace-query';
import { reservePublicBooking } from '../src/lib/public-booking';
import { platformSpaOperation } from '../src/lib/platform-spas';
import type { PlatformActor } from '../src/lib/platform-auth';
import { GET as productImageGET } from '../src/app/api/product-images/[id]/route';
import { Notification, ActivityNotification, Session, PlatformAdmin, PlatformAudit, PlatformRequest } from '../src/lib/models';
import { assertConnectedServerIdentity, assertIntegrationEnvironment, inspectIntegrationSchema } from './integration-safety';
import { cleanupIntegrationFixtures, finalizeIntegrationRun } from './integration-cleanup';

async function scopedTransactionSnapshot(spaId:mongoose.Types.ObjectId){
  const rows:Record<string,unknown>={};
  for(const model of allModels)if(model.schema.path('spaId'))rows[model.modelName]=await model.find({spaId}).sort({_id:1}).lean();
  return rows;
}

test('transactions: idempotency, cạnh tranh cọc/lượt dùng, quyền và chốt ngày', async t => {
  // Fail closed before the MongoDB driver is allowed to create a connection.
  let spaId: mongoose.Types.ObjectId | undefined;
  const extraSpaIds: mongoose.Types.ObjectId[] = [];
  let hasPrimaryError = false;
  let primaryError: unknown;
  try {
    const target = assertIntegrationEnvironment(process.env);
    await connect();
    // Both checks are read-only and must pass before the first fixture mutation.
    await assertConnectedServerIdentity(mongoose.connection, target);
    await inspectIntegrationSchema(mongoose.connection, allModels);
    await t.test('platform administration: roles, atomic provisioning, rollback, suspension and tenant isolation', () => platformAdminIntegration(extraSpaIds));
    await t.test('platform Excel import: staged tenant binding, atomic batch, safe schemas and audit',()=>platformImportIntegration(extraSpaIds));
    const spa = await Spa.create({ name: `Integration ${randomUUID()}` }); spaId = spa._id;
    const owner = await User.create({ spaId, name: 'Owner test', email: `${randomUUID()}@example.test`, passwordHash: hashPassword(randomUUID()), role: 'OWNER', cashier: true });
    const staff = await User.create({ spaId, name: 'Staff test', email: `${randomUUID()}@example.test`, passwordHash: hashPassword(randomUUID()), role: 'STAFF', cashier: false });
    await Control.create({ spaId, revision: 0 });
    const actor: Actor = { id: String(owner._id), spaId: String(spaId), name: 'Owner test', role: 'OWNER', cashier: true };
    const employee: Actor = { ...actor, id: String(staff._id), role: 'STAFF', cashier: false };
    const call = (action: string, data: unknown, key = randomUUID()) => operate(actor, action, withFixtureProductSeller(action,data,actor.id), key);
    await call('openDay', { day: spaDay(), opening: 0 });
    await t.test('customer phone is optional and nonempty duplicates still fail', async () => {
      const a = await call('customer', { name: 'Without phone A', phone: '  ' });
      const b = await call('customer', { name: 'Without phone B' });
      assert.equal((await Customer.findOne({ spaId, _id: a.id }))?.phone, undefined);
      assert.equal((await Customer.findOne({ spaId, _id: b.id }))?.phone, undefined);
      await call('updateCustomer', { id: a.id, name: 'Edited without phone', phone: '' });
      const c = await call('customer', { name: 'With phone', phone: '+84 900 000 099' });
      await assert.rejects(call('customer', { name: 'Duplicate', phone: '0900 000 099' }), (e: any) => e.status === 409);
      await assert.rejects(call('updateCustomer', { id: b.id, name: 'Duplicate update', phone: '0900000099' }), (e: any) => e.status === 409);
      await assert.rejects(call('customer', { name: 'Invalid', phone: '123' }));
      await call('updateCustomer', { id: c.id, name: 'Removed phone', phone: '  ' });
      assert.equal((await Customer.findOne({ spaId, _id: c.id }))?.phone, undefined);
    });
    await t.test('retired programs preserve manual discounts and historical snapshots',()=>discountProgramIntegration(extraSpaIds));
    await t.test('package print reads saved sessions per package without changing stored data',()=>invoicePackageProgressIntegration(extraSpaIds));
    await t.test('new invoice discounts preserve charges, receipts, commissions and atomic retry',()=>invoiceDiscountIntegration(extraSpaIds));
    await t.test('new invoices record receipts on explicit actual days',test=>receiptCreationIntegration(extraSpaIds,test));
    await t.test('invoice content editing retains dated receipts and updates stock atomically',()=>invoiceContentIntegration(extraSpaIds));
    await t.test('invoice cancellation reverses explicit mistakes atomically and supports late cleanup',()=>invoiceVoidReceiptsIntegration(extraSpaIds));
    await t.test('owner edits used paid customer plans atomically without changing original history', async () => {
      const isolated = await Spa.create({name:'Customer plan edit integration'}); extraSpaIds.push(isolated._id);
      const spaId = isolated._id;
      const owner = await User.create({spaId,name:'Plan owner',role:'OWNER',active:true,passwordHash:hashPassword(randomUUID())});
      const staff = await User.create({spaId,name:'Plan technician',role:'STAFF',active:true,passwordHash:hashPassword(randomUUID())});
      await Control.create({spaId});
      const actor: Actor = {id:String(owner._id),spaId:String(spaId),name:owner.name,role:'OWNER',cashier:false};
      const employee: Actor = {...actor,id:String(staff._id),role:'STAFF'};
      const call = (action:string,data:unknown,key=randomUUID()) => operate(actor,action,withFixtureProductSeller(action,data,actor.id),key);
      await call('openDay',{day:spaDay(),opening:0});
      const customer = await Customer.create({spaId,name:'Edit plan customer',phone:'0900000062'});
      const service = await Service.create({spaId,name:'Old entitlement',price:100000,active:true});
      const replacement = await Service.create({spaId,name:'New entitlement',price:200000,active:true});
      const bill = await Invoice.create({spaId,customerId:customer._id,serviceId:service._id,kind:'PACKAGE',description:'Original purchase',total:100000,paid:100000,status:'PAID'});
      const plan = await Treatment.create({spaId,customerId:customer._id,invoiceId:bill._id,serviceId:service._id,name:'Original plan',packageType:'SESSIONS',totalSessions:5,remaining:3,status:'ACTIVE'});
      const use = await TreatmentUse.create({spaId,treatmentId:plan._id,actorId:staff._id,staffId:staff._id,performedAt:new Date(),sessionNumber:1,signature:signed,snapshot:'immutable original snapshot',digest:'original'});
      const cash = await CashEntry.create({spaId,customerId:customer._id,actorId:owner._id,amount:100000,direction:'IN',method:'CASH',kind:'PAYMENT',day:spaDay()});
      const receipt = await Payment.create({spaId,invoiceId:bill._id,receiptId:cash._id,amount:100000});
      const history = async () => JSON.stringify({invoice:await Invoice.findById(bill._id).lean(),payment:await Payment.findById(receipt._id).lean(),cash:await CashEntry.findById(cash._id).lean(),use:await TreatmentUse.findById(use._id).select('+signature').lean()});
      const before = await history();
      const chosen=await PackageTemplate.create({spaId,name:'Adjusted plan',serviceId:service._id,totalSessions:8,price:200000,active:true});
      const incompatible=await PackageTemplate.create({spaId,name:'Different service package',serviceId:replacement._id,totalSessions:8,price:200000,active:true});
      const payload = {id:String(plan._id),expectedUpdatedAt:plan.updatedAt.toISOString(),expectedUseCount:1,name:chosen.name,serviceId:String(service._id),templateId:String(chosen._id),totalSessions:8,notes:'Remaining rights adjusted',reason:'Owner agreement'};
      await assert.rejects(call('updateCustomerTreatment',{...payload,name:incompatible.name,serviceId:String(replacement._id),templateId:String(incompatible._id)}),(e:any)=>e.status===409);
      await assert.rejects(call('updateCustomerTreatment',{...payload,name:'Free-form tampering'}),(e:any)=>e.status===409);
      await assert.rejects(operate(employee,'updateCustomerTreatment',payload,randomUUID()),(e:any)=>e.status===403);
      const cashier = await User.create({spaId,name:'Edit cashier',role:'STAFF',cashier:true,active:true,passwordHash:hashPassword(randomUUID())});
      await assert.rejects(operate({...employee,id:String(cashier._id),cashier:true},'updateCustomerTreatment',payload,randomUUID()),(e:any)=>e.status===403);
      const key=randomUUID(), result=await call('updateCustomerTreatment',payload,key);
      assert.deepEqual(await call('updateCustomerTreatment',payload,key),result);
      assert.equal(await history(),before);
      const updated=(await Treatment.findById(plan._id))!;
      assert.equal(updated.remaining,6);assert.equal(String(updated.serviceId),String(service._id));assert.equal(String(updated.templateId),String(chosen._id));
      const audit=await Audit.findOne({spaId,action:'updateCustomerTreatment',targetId:plan._id});
      assert.equal(audit!.details.before.remaining,3);assert.equal(audit!.details.after.remaining,6);
      assert.equal(audit!.details.reason,payload.reason);assert.equal(String(audit!.actorId),actor.id);
      await assert.rejects(call('updateCustomerTreatment',payload),(e:any)=>e.status===409);
      await assert.rejects(call('updateCustomerTreatment',{...payload,expectedUpdatedAt:updated.updatedAt.toISOString(),totalSessions:1}),(e:any)=>e.status===409);
      const foreignSpa=new mongoose.Types.ObjectId();extraSpaIds.push(foreignSpa);
      const foreign=await Service.create({spaId:foreignSpa,name:'Foreign',price:1,active:true});
      await assert.rejects(call('updateCustomerTreatment',{...payload,expectedUpdatedAt:updated.updatedAt.toISOString(),serviceId:String(foreign._id)}),(e:any)=>e.status===404);
      const foreignPlan=await Treatment.create({spaId:foreignSpa,customerId:customer._id,invoiceId:bill._id,name:'Foreign plan',totalSessions:1,remaining:1});
      await assert.rejects(call('updateCustomerTreatment',{...payload,id:String(foreignPlan._id),expectedUpdatedAt:foreignPlan.updatedAt.toISOString()}),(e:any)=>e.status===404);
      const rollbackPayload={...payload,expectedUpdatedAt:updated.updatedAt.toISOString(),notes:'Must roll back'}, failedKey=randomUUID();
      const saved=JSON.stringify(updated.toObject());
      const original=Audit.create;
      const injected=t.mock.method(Audit,'create',(async(...args:any[])=>{
        if(args[0]?.[0]?.action==='updateCustomerTreatment')throw Error('TREATMENT_AUDIT_FAILURE');
        return (original as any).apply(Audit,args);
      }) as any);
      try { await assert.rejects(call('updateCustomerTreatment',rollbackPayload,failedKey),/TREATMENT_AUDIT_FAILURE/); }
      finally { injected.mock.restore(); }
      assert.equal(JSON.stringify((await Treatment.findById(plan._id))!.toObject()),saved);
      assert.equal(await Idempotency.countDocuments({spaId,key:failedKey}),0);
      assert.equal(await history(),before);
      await call('updateCustomerTreatment',rollbackPayload,failedKey);
      const profile=await readCustomerHistory(actor,String(customer._id),'treatments',1);
      assert.equal(profile.canEditTreatments,true);assert.equal(profile.rows[0].recordedUseCount,1);assert.equal(profile.rows[0].adjustments.length,2);
      assert.ok(profile.editablePackageTemplates.some(row=>String(row._id)===String(chosen._id)));
      assert.equal((await readCustomerHistory({...employee,id:String(cashier._id),cashier:true},String(customer._id),'treatments',1)).editablePackageTemplates.length,0);
      await assert.rejects(call('use',{treatmentId:String(plan._id),staffId:String(staff._id),remainingBefore:6}),(e:any)=>e.status===409&&/Counter liệu trình không khớp lịch sử/.test(e.message));
      assert.equal(await TreatmentUse.countDocuments({spaId,treatmentId:plan._id}),1,'mismatched legacy counter must not create or renumber a use');
      assert.equal((await Treatment.findById(plan._id))!.remaining,6,'the owner edit is preserved without automatic counter repair');
      assert.equal(await history(),before);
    });
    await t.test('treatment edit preview count matches historical uses when Treatment counters are stale',async()=>{
      const isolated=await Spa.create({name:'Treatment use count integration'});extraSpaIds.push(isolated._id);
      const spaId=isolated._id,scope={spaId};
      const owner=await User.create({...scope,name:'Use count owner',role:'OWNER',active:true,passwordHash:hashPassword(randomUUID())});
      const staff=await User.create({...scope,name:'Use count technician',role:'STAFF',active:true,passwordHash:hashPassword(randomUUID())});
      await Control.create(scope);
      const a:Actor={id:String(owner._id),spaId:String(spaId),name:owner.name,role:'OWNER',cashier:false};
      const call=(action:string,data:unknown,key=randomUUID())=>operate(a,action,withFixtureProductSeller(action,data,a.id),key);
      await call('openDay',{day:spaDay(),opening:0});
      const customer=await Customer.create({...scope,name:'Use count customer',phone:'0900000063'});
      const service=await Service.create({...scope,name:'Use count service',price:100000,active:true});
      const bill=await Invoice.create({...scope,customerId:customer._id,serviceId:service._id,kind:'PACKAGE',description:'Use count purchase',total:500000,paid:0,status:'OPEN'});
      const plan=await Treatment.create({...scope,customerId:customer._id,invoiceId:bill._id,serviceId:service._id,name:'Stale package counter',totalSessions:5,remaining:4,status:'ACTIVE'});
      for(let sessionNumber=1;sessionNumber<=3;sessionNumber++)await TreatmentUse.create({...scope,treatmentId:plan._id,actorId:staff._id,staffId:staff._id,performedAt:new Date(),sessionNumber,snapshot:`Historical use ${sessionNumber}`,digest:`history-${sessionNumber}`});
      const profile=await readCustomerHistory(a,String(customer._id),'treatments',1);
      assert.equal(profile.rows[0].remaining,4);
      assert.equal(profile.rows[0].recordedUseCount,3);
      const stale={id:String(plan._id),expectedUpdatedAt:plan.updatedAt.toISOString(),expectedUseCount:2,name:plan.name,serviceId:String(service._id),totalSessions:8,notes:'',reason:'Correct preview'};
      await assert.rejects(call('updateCustomerTreatment',stale),(error:any)=>error.status===409);
      const result=await call('updateCustomerTreatment',{...stale,expectedUseCount:3});
      assert.equal((await Treatment.findById(plan._id))!.remaining,5);
      assert.equal((await Audit.findOne({spaId,action:'updateCustomerTreatment',targetId:plan._id}))!.details.after.remaining,5);
      assert.equal(result.id,String(plan._id));
    });
    await t.test('product commissions: mixed allocations, payroll and exports',()=>productCommissionIntegration(extraSpaIds));
    await t.test('financial correction and void preserve real payments, used rights and settled payroll snapshots',test=>invoiceAdjustmentIntegration(extraSpaIds,test));
    await t.test('repeated service occurrences keep separate identities/commissions and invoice-level payments',async()=>{
      const spa=await Spa.create({name:'Repeated service integration'});extraSpaIds.push(spa._id);
      const scope={spaId:spa._id};
      const owner=await User.create({...scope,name:'Group owner',role:'OWNER',active:true,passwordHash:hashPassword(randomUUID())});
      const techA=await User.create({...scope,name:'Group A',role:'STAFF',active:true,passwordHash:hashPassword(randomUUID())});
      const techB=await User.create({...scope,name:'Group B',role:'STAFF',active:true,passwordHash:hashPassword(randomUUID())});
      await Control.create(scope);
      const who:Actor={id:String(owner._id),spaId:String(spa._id),name:owner.name,role:'OWNER',cashier:false};
      const perform=(action:string,data:unknown,key=randomUUID())=>operate(who,action,withFixtureProductSeller(action,data,who.id),key);
      await perform('openDay',{day:spaDay(),opening:0});
      const cashier=await User.create({...scope,name:'Group cashier',role:'STAFF',cashier:true,active:true,passwordHash:hashPassword(randomUUID())});
      const collect=(action:string,data:unknown,key=randomUUID())=>operate({...who,id:String(cashier._id),name:cashier.name,role:'STAFF',cashier:true},action,withFixtureProductSeller(action,data,String(cashier._id)),key);
      const customer=await Customer.create({...scope,name:'Group customer',phone:'0900000041'});
      const service=await Service.create({...scope,name:'Group massage',price:350000,commission:20000,duration:60,active:true});
      for(const count of [2,3])for(const different of [false,true]){
        const technicians=Array.from({length:count},(_,index)=>String(different&&index%2?techB._id:techA._id));
        const data={customerId:String(customer._id),items:technicians.map(performerId=>({serviceId:String(service._id),performerId}))};
        const action=count===3?'checkout':'serviceInvoice',payload=count===3?{customerId:data.customerId,actions:[{action:'serviceInvoice',data}]}:data;
        const key=randomUUID(),result=await collect(action,payload,key);assert.deepEqual(await collect(action,payload,key),result);
        const id=result.invoiceId||result.id,bill=await Invoice.findById(id);
        assert.equal(bill!.total,350000*count);assert.equal(bill!.serviceItems.length,count);
        assert.equal(new Set(bill!.serviceItems.map((line:any)=>String(line.lineId))).size,count);
        assert.deepEqual(bill!.serviceItems.map((line:any)=>String(line.performerId)),technicians);
        const earned=await InvoiceLineCommission.find({...scope,invoiceId:id});assert.equal(earned.length,count);
        for(const [index,line]of bill!.serviceItems.entries()){
          const commission=earned.find(row=>String(row.lineId)===String(line.lineId));
          assert.equal(String(commission!.staffId),technicians[index]);assert.equal(commission!.amount,20000);
        }
        const originalLines=bill!.serviceItems.map((line:any)=>line.toObject());
        const payment={invoiceId:String(id),payments:[{method:'CASH',amount:100000,receivedConfirmation:true},{method:'BANK_TRANSFER',amount:150000,receivedConfirmation:true}]};
        const paymentKey=randomUUID();await collect('splitPayment',payment,paymentKey);await collect('splitPayment',payment,paymentKey);
        const paid=await Invoice.findById(id);assert.equal(paid!.paid,250000);assert.equal(paid!.total-paid!.paid,350000*count-250000);
        assert.deepEqual(paid!.serviceItems.map((line:any)=>line.toObject()),originalLines);
        const receipts=await Payment.find({...scope,invoiceId:id});assert.equal(receipts.length,2);assert.ok(receipts.every(row=>!row.lineAllocations));
      }
    });
    await t.test('split payment: separate receipts, debt, allocation, retry and second-write rollback', async () => {
      const isolated = await Spa.create({ name: 'Split payment integration' }); extraSpaIds.push(isolated._id);
      const scope = { spaId: isolated._id };
      const person = await User.create({ ...scope, name: 'Owner split', email: randomUUID() + '@example.test', passwordHash: hashPassword(randomUUID()), role: 'OWNER', active: true });
      await Control.create(scope);
      const who: Actor = { id: String(person._id), spaId: String(isolated._id), name: person.name, role: 'OWNER', cashier: false };
      const perform = (action: string, data: unknown, key = randomUUID()) => operate(who, action, withFixtureProductSeller(action,data,who.id), key);
      await perform('openDay', { day: spaDay(), opening: 0 });
      const customer = await Customer.create({ ...scope, name: 'Split customer', phone: '0900000001' });
      const service = await Service.create({ ...scope, name: 'Split service', price: 1000000, duration: 60 });
      const bill = () => Invoice.create({ ...scope, customerId: customer._id, kind: 'SERVICE', total: 1500000, paid: 0 });
      const part = (method: string, amount: number, lineAllocations?: {lineId: string; amount: number}[]) => ({method, amount, receivedConfirmation: true, ...(lineAllocations ? {lineAllocations} : {})});
      const collect = (invoice: any, payments: unknown[], key = randomUUID()) => perform('splitPayment', {invoiceId: String(invoice._id), payments}, key);
      const payments = [part('BANK_TRANSFER', 500000), part('CASH', 1000000)];
      const mixed = await bill(), key = randomUUID();
      const result = await collect(mixed, payments, key);
      assert.deepEqual(await collect(mixed, payments, key), result);
      const paid = await Invoice.findById(mixed._id);
      assert.equal(paid!.paid, 1500000); assert.equal(paid!.total - paid!.paid, 0);
      const records = await Payment.find({...scope, invoiceId: mixed._id});
      assert.equal(records.length, 2);
      const receipts = await CashEntry.find({...scope, _id: {$in: records.map(row => row.receiptId)}});
      assert.deepEqual(receipts.map(row => [row.method, row.amount]).sort(), [['BANK_TRANSFER',500000],['CASH',1000000]]);
      assert.equal(await Audit.countDocuments({...scope, action: 'payment', 'details.invoiceId': String(mixed._id)}), 2);
      for (const method of ['CASH', 'BANK_TRANSFER']) {
        const single = await bill(); await collect(single, [part(method, 1500000)]);
        assert.equal(await Payment.countDocuments({...scope, invoiceId: single._id}), 1);
      }
      const partial = await bill(); await collect(partial, [part('CASH', 300000)]);
      assert.equal((await Invoice.findById(partial._id))!.paid, 300000);
      for (const invalid of [[], [part('CASH',0),part('BANK_TRANSFER',0)], payments]) await assert.rejects(collect(partial,invalid));
      await collect(partial, [part('CASH',1000000),part('BANK_TRANSFER',200000)]);
      assert.equal((await Invoice.findById(partial._id))!.paid, 1500000);
      const snapshot = async () => ({
        invoices: await Invoice.find(scope).sort({_id:1}).lean(), payments: await Payment.find(scope).sort({_id:1}).lean(),
        cash: await CashEntry.find(scope).sort({_id:1}).lean(), audit: await Audit.find(scope).sort({_id:1}).lean(),
        keys: await Idempotency.find(scope).sort({_id:1}).lean(), days: await Day.find(scope).lean(),
      });
      for (const model of [Payment, CashEntry]) {
        const rollback = await bill(), failedKey = randomUUID(), before = await snapshot();
        const create = model.create.bind(model); let count = 0;
        const injected = t.mock.method(model, 'create', (async (...args: any[]) => {
          if (++count === 2) throw new Error('SPLIT_SECOND_WRITE_FAILURE');
          return (create as any)(...args);
        }) as any);
        try { await assert.rejects(collect(rollback, payments, failedKey), /SPLIT_SECOND_WRITE_FAILURE/); }
        finally { injected.mock.restore(); }
        assert.deepEqual(await snapshot(), before);
        await collect(rollback, payments, failedKey);
        assert.equal((await Invoice.findById(rollback._id))!.paid,1500000);
      }
      const lineA = String(new mongoose.Types.ObjectId()), lineB = String(new mongoose.Types.ObjectId());
      const createLines = () => Invoice.create({...scope,customerId:customer._id,kind:'SERVICE',total:1500000,paid:0,serviceItems:[
        {lineId:lineA,serviceId:service._id,name:'Massage',total:1000000,paid:0,commission:0},
        {lineId:lineB,serviceId:service._id,name:'Gội đầu',total:500000,paid:0,commission:0},
      ]});
      const lines = await createLines();
      await collect(lines,[part('BANK_TRANSFER',500000,[{lineId:lineB,amount:500000}]),part('CASH',1000000,[{lineId:lineA,amount:1000000}])]);
      assert.deepEqual((await Invoice.findById(lines._id))!.serviceItems.map((row:any)=>row.paid),[0,0]);
      assert.ok((await Payment.find({...scope,invoiceId:lines._id})).every(row=>!row.lineAllocations));
      const badLines = await createLines(), before = await snapshot();
      await collect(badLines,[part('CASH',400000),part('BANK_TRANSFER',200000)]);
      assert.equal((await Invoice.findById(badLines._id))!.paid,600000);
      assert.ok((await Payment.find({...scope,invoiceId:badLines._id})).every(row=>!row.lineAllocations));
    });
    await t.test('STAFF security: old debt collection, day permissions and assigned customer/package/use reads', async () => {
      const spa = await Spa.create({ name: 'STAFF security ' + randomUUID() }); extraSpaIds.push(spa._id);
      const scope = { spaId: spa._id };
      await Control.create(scope);
      const owner = await User.create({ ...scope, name: 'Owner', email: randomUUID() + '@example.test', passwordHash: hashPassword(randomUUID()), role: 'OWNER' });
      const cashier = await User.create({ ...scope, name: 'Cashier', email: randomUUID() + '@example.test', passwordHash: hashPassword(randomUUID()), role: 'STAFF', cashier: true });
      const staff = await User.create({ ...scope, name: 'Staff', email: randomUUID() + '@example.test', passwordHash: hashPassword(randomUUID()), role: 'STAFF', cashier: false });
      const who = (u: any): Actor => ({ id: String(u._id), spaId: String(spa._id), name: u.name, role: u.role, cashier: u.cashier });
      const perform = (u: any, action: string, data: unknown, key = randomUUID()) => operate(who(u), action, withFixtureProductSeller(action,data,who(u).id), key);
      const denied = (e: any) => e.status === 403;
      await assert.rejects(perform(staff, 'openDay', { day: spaDay(), opening: 0 }), denied);
      await perform(cashier, 'openDay', { day: spaDay(), opening: 0 });
      const customer = await Customer.create({ ...scope, name: 'Assigned customer', phone: '0900000001' });
      const other = await Customer.create({ ...scope, name: 'Unassigned customer', phone: '0900000002' });
      const old = await Invoice.create({ ...scope, customerId: other._id, total: 100, paid: 0, createdAt: new Date('2020-01-01') });
      assert.equal((await readInvoice(who(cashier), String(old._id))).invoice.total, 100);
      await assert.rejects(readInvoice(who(staff), String(old._id)), (e: any) => e.status === 404);
      await assert.rejects(perform(staff, 'payment', { invoiceId: String(old._id), amount: 100, method: 'CASH', receivedConfirmation: true }), denied);
      const key = randomUUID(), payload = { invoiceId: String(old._id), amount: 100, method: 'CASH', receivedConfirmation: true };
      const paid = await perform(cashier, 'payment', payload, key);
      assert.deepEqual(await perform(cashier, 'payment', payload, key), paid);
      assert.equal((await readInvoice(who(cashier), String(old._id))).invoice.paid, 100);
      assert.equal((await readInvoice(who(owner), String(old._id))).invoice.paid, 100);
      await assert.rejects(readInvoice(actor, String(old._id)), (e: any) => e.status === 404);
      const historicalPaid = await Invoice.create({ ...scope, customerId: other._id, total: 100, paid: 100, createdAt: new Date('2020-01-01') });
      await assert.rejects(readInvoice(who(cashier), String(historicalPaid._id)), (e: any) => e.status === 404);
      const cancelled = await Invoice.create({ ...scope, customerId: other._id, total: 100, paid: 0, status: 'CANCELLED', createdAt: new Date('2020-01-01') });
      await assert.rejects(readInvoice(who(cashier), String(cancelled._id)), (e: any) => e.status === 404);
      await assert.rejects(perform(cashier, 'payment', { ...payload, invoiceId: String(cancelled._id) }), (e: any) => e.status === 409);
      assert.equal(await Payment.countDocuments({ ...scope, invoiceId: old._id }), 1);
      const receipt = await CashEntry.findOne({ ...scope, kind: 'PAYMENT' });
      assert.equal(receipt!.day, spaDay()); assert.equal(String(receipt!.actorId), String(cashier._id));
      const ownBill = await Invoice.create({ ...scope, customerId: customer._id, total: 0, paid: 0 });
      const service = await Service.create({ ...scope, name: 'STAFF fixture service', price: 100, duration: 30 });
      const own = await Treatment.create({ ...scope, customerId: customer._id, invoiceId: ownBill._id, serviceId: service._id, totalSessions: 2, remaining: 2 });
      const hidden = await Treatment.create({ ...scope, customerId: customer._id, invoiceId: old._id, totalSessions: 2, remaining: 2 });
      const visit = new Appointment({ ...scope, customerId: customer._id, serviceId: service._id, staffId: staff._id, treatmentId: own._id, startAt: new Date(), status: 'CONFIRMED' });
      assert.ifError(visit.validateSync());
      await visit.save();
      await TreatmentUse.create({ ...scope, customerId: customer._id, treatmentId: own._id, actorId: staff._id, staffId: staff._id });
      await TreatmentUse.create({ ...scope, customerId: other._id, treatmentId: hidden._id, actorId: owner._id, staffId: owner._id });
      const customers = await findCustomerPage(String(spa._id), { search: '', page: 1, pageSize: 20 }, who(staff));
      assert.deepEqual(customers.customers.map(c => String(c._id)), [String(customer._id)]);
      await assert.rejects(readCustomerHistory(who(staff), String(other._id), 'treatments', 1), (e: any) => e.status === 404);
      const history = await readCustomerHistory(who(staff), String(customer._id), 'treatments', 1);
      assert.deepEqual(history.rows.map(r => String(r._id)), [String(own._id)]);
      assert.equal(history.summary.activePackages, 1);
      for (const section of ['packages', 'treatment_uses']) {
        const data = await readWorkspace(who(staff), workspaceQuery(new URLSearchParams({ section })));
        assert.ok(!data.treatments.some(p => String(p._id) === String(hidden._id)));
        assert.ok(data.uses.every(u => String(u.actorId) === String(staff._id)));
      }
      for (const u of [staff, cashier]) {
        await assert.rejects(readReport(who(u), workspaceQuery(new URLSearchParams({ section: 'reports' }))), denied);
        const overview = await readWorkspace(who(u), workspaceQuery(new URLSearchParams()));
        for (const field of ['debt', 'credit', 'inflow', 'outflow']) assert.equal(overview.totals[field as keyof typeof overview.totals], 0);
        await assert.rejects(perform(u, 'closeDay', { day: spaDay(), counted: 100 }), denied);
      }
      await perform(owner, 'closeDay', { day: spaDay(), counted: 100 });
      for (const u of [staff, cashier]) await assert.rejects(perform(u, 'reopenDay', { day: spaDay(), reason: 'Denied' }), denied);
      await perform(owner, 'reopenDay', { day: spaDay(), reason: 'Synthetic regression' });
    });
    const originalDay = await Day.findOne({ spaId, day: spaDay() });
    const reusedDay = await call('openDay', { day: spaDay(), opening: 999999 });
    assert.equal(reusedDay.id, String(originalDay!._id));
    assert.equal((await Day.findById(originalDay!._id))!.opening, 0);
    assert.equal(await Day.countDocuments({ spaId, day: spaDay() }), 1);
    const filteredDays = await readWorkspace(actor, workspaceQuery(new URLSearchParams({ section: 'days', status: 'CLOSED', search: 'hidden-stale-search' })));
    assert.equal(filteredDays.pages.days.total, 0);
    assert.equal(filteredDays.todayDay!.status, 'OPEN');
    const customer = await call('customer', { name: 'Khách test', phone: '0900000000' });
    const service = await call('service', { name: 'Dịch vụ test', price: 350000, duration: 60 });
    await t.test('internal appointment creation queues one inbox notification for owners and assigned staff',async()=>{
      const otherStaff=await User.create({spaId,name:'Other appointment staff',email:randomUUID()+'@example.test',passwordHash:hashPassword(randomUUID()),role:'STAFF'});
      const startAt=spaDay(new Date(Date.now()+86400000))+'T13:00:00+07:00';
      const data={customerId:customer.id,serviceId:service.id,staffId:String(staff._id),startAt};
      const key=randomUUID();
      const created=await call('appointment',data,key);
      assert.deepEqual(await call('appointment',data,key),created);
      const rows=await Notification.find({spaId,appointmentId:created.id}).sort({userId:1}).lean();
      assert.deepEqual(rows.map(row=>String(row.userId)).sort(),[String(owner._id),String(staff._id)].sort());
      assert.ok(rows.every(row=>row.title==='Lịch hẹn mới được tạo'));
      assert.ok(rows.every(row=>row.url===`/workspace/appointments?search=${created.id}`));
      assert.ok(rows.every(row=>row.body.includes('Dịch vụ test')));
      assert.equal(await Notification.countDocuments({spaId,appointmentId:created.id,userId:otherStaff._id}),0);
      await Appointment.updateOne({ _id: created.id, spaId }, { $set: { status: 'CANCELLED' } });
    });
    await t.test('open day preview excludes linked corrections, separates bank and rejects stale closing',async()=>{
      const spa=await Spa.create({name:'Day preview test'});extraSpaIds.push(spa._id);
      const owner=await User.create({spaId:spa._id,name:'Day owner',email:randomUUID()+'@example.test',passwordHash:hashPassword(randomUUID()),role:'OWNER'});
      await Control.create({spaId:spa._id,revision:0});
      const day=await Day.create({spaId:spa._id,day:spaDay(),opening:100,status:'OPEN'});
      const a:Actor={id:String(owner._id),spaId:String(spa._id),name:'Day owner',role:'OWNER',cashier:true};
      const base={spaId:spa._id,actorId:owner._id,day:spaDay(),method:'CASH',kind:'INCOME'};
      const originalId=new mongoose.Types.ObjectId();
      await CashEntry.create([{...base,direction:'IN',amount:500},{...base,direction:'OUT',amount:200,kind:'EXPENSE'},{...base,_id:originalId,direction:'IN',amount:100,reversed:true},{...base,direction:'OUT',amount:100,kind:'REVERSAL',originalId},{...base,direction:'IN',amount:900,method:'BANK_TRANSFER'}]);
      const view=await readWorkspace(a,workspaceQuery(new URLSearchParams({section:'days',pageSize:'5'})));
      const preview=view.pages.days.rows.find((r:any)=>String(r._id)===String(day._id));
      assert.equal(preview.cashIn,500);assert.equal(preview.cashOut,200);assert.equal(preview.liveExpected,400);assert.equal(preview.liveBankNet,900);
      assert.equal((await Day.findById(day._id))!.expected,undefined);
      await assert.rejects(operate(a,'closeDay',{day:spaDay(),counted:400,expectedPreview:399},randomUUID()),/Thu chi đã thay đổi/);
      assert.equal((await Day.findById(day._id))!.status,'OPEN');
      const key=randomUUID();await operate(a,'closeDay',{day:spaDay(),counted:390,expectedPreview:400},key);
      await operate(a,'closeDay',{day:spaDay(),counted:390,expectedPreview:400},key);
      const closed=await Day.findById(day._id);assert.equal(closed!.expected,400);assert.equal(closed!.difference,-10);
    });
    await t.test('day opening correction is owner-only, audited, idempotent and rejects a competing stale value',async()=>{
      const spa=await Spa.create({name:'Day opening correction test'});extraSpaIds.push(spa._id);
      const owner=await User.create({spaId:spa._id,name:'Opening owner',email:randomUUID()+'@example.test',passwordHash:hashPassword(randomUUID()),role:'OWNER'});
      const staff=await User.create({spaId:spa._id,name:'Opening staff',email:randomUUID()+'@example.test',passwordHash:hashPassword(randomUUID()),role:'STAFF'});
      await Control.create({spaId:spa._id,revision:0});
      const day=spaDay(), opening=1_241_000;
      const record=await Day.create({spaId:spa._id,day,opening,status:'OPEN'});
      const actor:Actor={id:String(owner._id),spaId:String(spa._id),name:owner.name,role:'OWNER',cashier:false};
      const staffActor:Actor={id:String(staff._id),spaId:String(spa._id),name:staff.name,role:'STAFF',cashier:false};
      const expense={spaId:spa._id,actorId:owner._id,day,method:'CASH',direction:'OUT',kind:'EXPENSE',amount:5_000};
      await CashEntry.create(expense);
      const payload={id:String(record._id),day,expectedOpening:opening,opening:1_246_000,reason:'Correct opening count'};
      await assert.rejects(operate(staffActor,'adjustDayOpening',payload,randomUUID()),(error:any)=>error.status===403);
      await assert.rejects(operate(actor,'adjustDayOpening',{...payload,reason:''},randomUUID()));
      await assert.rejects(operate(actor,'adjustDayOpening',{...payload,opening:-1},randomUUID()));
      await operate(actor,'closeDay',{day,counted:opening-5_000,expectedPreview:opening-5_000},randomUUID());
      await assert.rejects(operate(actor,'adjustDayOpening',payload,randomUUID()),(error:any)=>error.status===409);
      await operate(actor,'reopenDay',{day,reason:'Reopen for opening correction'},randomUUID());
      const cashEntriesBefore=await CashEntry.find({spaId:spa._id}).lean();
      const variants=[
        {payload:{...payload,opening:1_246_000},key:randomUUID()},
        {payload:{...payload,opening:1_247_000},key:randomUUID()},
      ];
      const outcomes=await Promise.allSettled(variants.map(item=>operate(actor,'adjustDayOpening',item.payload,item.key)));
      const successes=outcomes.map((outcome,index)=>({outcome,index})).filter(item=>item.outcome.status==='fulfilled');
      const failures=outcomes.map(outcome=>outcome.status==='rejected'?outcome.reason:null).filter(Boolean);
      assert.equal(successes.length,1);
      assert.equal(failures.length,1);
      assert.equal(failures[0].status,409);
      const winning=variants[successes[0].index];
      const winnerResult=successes[0].outcome;
      assert.equal(winnerResult.status,'fulfilled');
      if(winnerResult.status==='fulfilled')assert.deepEqual(await operate(actor,'adjustDayOpening',winning.payload,winning.key),winnerResult.value);
      const corrected=await Day.findById(record._id);
      assert.equal(corrected!.opening,winning.payload.opening);
      assert.equal(corrected!.status,'OPEN');
      assert.deepEqual(await CashEntry.find({spaId:spa._id}).lean(),cashEntriesBefore);
      const audit=await Audit.find({spaId:spa._id,action:'adjustDayOpening'}).lean();
      assert.equal(audit.length,1);
      assert.equal(String(audit[0].targetId),String(record._id));
      assert.equal(String(audit[0].actorId),String(owner._id));
      assert.equal(audit[0].details.dayId,String(record._id));
      assert.equal(audit[0].details.before.opening,opening);
      assert.equal(audit[0].details.after.opening,winning.payload.opening);
      assert.equal(audit[0].details.reason,payload.reason);
      assert.ok(audit[0].details.adjustedAt instanceof Date);
      const overview=await readWorkspace(actor,workspaceQuery(new URLSearchParams({section:'overview'})));
      assert.equal(overview.totals.outflow,5_000);
      const days=await readWorkspace(actor,workspaceQuery(new URLSearchParams({section:'days',from:day,to:day})));
      assert.equal(days.pages.days.rows.find((row:any)=>String(row._id)===String(record._id)).liveExpected,winning.payload.opening-5_000);
    });
    await t.test('cash summary: synthetic 3880000, refund, filters, history and closing',()=>cashFlowIntegration(extraSpaIds));
    await t.test('paid mistaken invoice uses an adjustment and retains actual receipts',async()=>{
      const bill=await call('serviceInvoice',{customerId:customer.id,items:[{serviceId:service.id,total:100000,performerId:String(staff._id)}],issuedOn:'2026-10-01'});
      await call('payment',{invoiceId:bill.id,amount:100000,method:'CASH',receivedConfirmation:true});
      const fresh=(await Invoice.findById(bill.id))!;
      const legacy={id:bill.id,expectedUpdatedAt:fresh.updatedAt.toISOString(),reason:'Nhập sai hóa đơn',confirmDelete:true};
      await assert.rejects(call('deleteInvoice',legacy),(e:any)=>e.status===409);
      const input={id:bill.id,expectedUpdatedAt:fresh.updatedAt.toISOString(),mode:'VOID',total:0,reason:'Nhập sai hóa đơn'};
      const preview=await call('previewInvoiceAdjustment',input);
      const payload={...input,confirmed:true,expectedPreview:preview.previewToken};
      await assert.rejects(operate(employee,'applyInvoiceAdjustment',payload,randomUUID()),/Chỉ chủ spa/);
      const key=randomUUID();await call('applyInvoiceAdjustment',payload,key);await call('applyInvoiceAdjustment',payload,key);
      const retained=(await Invoice.findById(bill.id))!;assert.equal(retained.status,'CANCELLED');assert.equal(retained.adjustmentCredit,100000);
      const payment=(await Payment.findOne({spaId,invoiceId:bill.id}))!;assert.equal(payment.reversed,false);
      assert.equal(await CashEntry.countDocuments({spaId,kind:'REVERSAL',originalId:payment.receiptId}),0);
    });
    await t.test('voiding product invoices is single-shot across retries, new keys and concurrent requests',async()=>{
      const makeSale=async()=>{
        const product=await Product.create({spaId,name:'Void once '+randomUUID(),sku:randomUUID(),unit:'chai',price:90000,stock:10});
        const sale=await call('sellProduct',{customerId:customer.id,productId:String(product._id),quantity:2});
        return {product,invoice:(await Invoice.findById(sale.id))!,movement:(await StockMovement.findOne({spaId,invoiceId:sale.id}))!};
      };
      const first=await makeSale();
      const payload={id:String(first.invoice._id),expectedUpdatedAt:first.invoice.updatedAt.toISOString(),reason:'Void inventory once',confirmDelete:true};
      const key=randomUUID();
      await call('deleteInvoice',payload,key);
      await call('deleteInvoice',payload,key);
      assert.equal((await Product.findById(first.product._id))!.stock,10);
      const reversals=await StockMovement.find({spaId,reversalOf:first.movement._id});
      assert.equal(reversals.length,1);assert.equal(reversals[0].direction,'IN');assert.equal(reversals[0].quantity,2);
      assert.equal(await Audit.countDocuments({spaId,action:'deleteInvoice',targetId:first.invoice._id}),1);
      assert.equal(await Idempotency.countDocuments({spaId,key}),1);
      await assert.rejects(call('deleteInvoice',payload,randomUUID()),(error:any)=>error.status===409);
      const tombstone=(await Invoice.findById(first.invoice._id))!;
      await assert.rejects(call('deleteInvoice',{...payload,expectedUpdatedAt:tombstone.updatedAt.toISOString()},randomUUID()),(error:any)=>error.status===409);
      assert.equal((await Product.findById(first.product._id))!.stock,10);
      assert.equal(await StockMovement.countDocuments({spaId,reversalOf:first.movement._id}),1);

      const concurrent=await makeSale();
      const concurrentPayload={id:String(concurrent.invoice._id),expectedUpdatedAt:concurrent.invoice.updatedAt.toISOString(),reason:'Concurrent void once',confirmDelete:true};
      const keys=[randomUUID(),randomUUID()];
      const results=await Promise.allSettled(keys.map(requestKey=>call('deleteInvoice',concurrentPayload,requestKey)));
      assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
      assert.equal(results.filter(result=>result.status==='rejected').length,1);
      assert.equal((await Product.findById(concurrent.product._id))!.stock,10);
      assert.equal(await StockMovement.countDocuments({spaId,reversalOf:concurrent.movement._id}),1);
      assert.equal(await Audit.countDocuments({spaId,action:'deleteInvoice',targetId:concurrent.invoice._id}),1);
      assert.equal(await Idempotency.countDocuments({spaId,key:{$in:keys}}),1);
    });
    await t.test('invoice void preserves immutable snapshots for all commission ledgers',async()=>{
      const earners=[];
      for(let index=0;index<7;index++)earners.push(await User.create({spaId,name:`Void earner ${index}`,email:randomUUID()+'@example.test',passwordHash:hashPassword(randomUUID()),role:'STAFF'}));
      const earningService=await call('service',{name:'Void service '+randomUUID(),price:200000,commission:12000,duration:60});
      const secondService=await call('service',{name:'Void second service '+randomUUID(),price:300000,commission:18000,duration:60});
      const template=await call('packageTemplate',{serviceId:earningService.id,name:'Void package '+randomUUID(),totalSessions:5,price:2000000});
      const earnersActor=(staff:any):Actor=>({...actor,id:String(staff._id),name:staff.name,role:'STAFF',cashier:false});
      const createPackageInvoice=async(saleData:Record<string,unknown>,participants?:string[])=>{
        const sale=await call('sellPackage',{customerId:customer.id,templateId:template.id,dueDate:spaDay(),...saleData,...(participants?{participantIds:participants}:{})});
        const invoice=(await Invoice.findById(sale.invoiceId))!;
        await call('payment',{invoiceId:String(invoice._id),amount:invoice.total,method:'CASH',receivedConfirmation:true});
        return (await Invoice.findById(invoice._id))!;
      };
      // Preserve coverage for the legacy Commission ledger with an invoice created
      // before serviceItems/InvoiceLineCommission were introduced.
      const legacyAppointment=await Appointment.create({spaId,customerId:customer.id,serviceId:earningService.id,staffId:earners[0]._id,startAt:new Date(Date.now()-86400000),endAt:new Date(Date.now()-82800000),status:'CONFIRMED'});
      const legacyInvoice=await Invoice.create({spaId,appointmentId:legacyAppointment._id,customerId:customer.id,serviceId:earningService.id,description:earningService.name,total:100000,paid:0,commission:12000,kind:'SERVICE'});
      await call('completeAppointment',{id:String(legacyAppointment._id),existingInvoiceId:String(legacyInvoice._id)});
      const invoices=[
        {kind:'Commission',invoice:String(legacyInvoice._id)},
        {kind:'InvoiceLineCommission',invoice:(await call('serviceInvoice',{customerId:customer.id,items:[
          {serviceId:earningService.id,total:100000,performerId:String(earners[1]._id)},
          {serviceId:secondService.id,total:150000,performerId:String(earners[2]._id)},
        ]})).id},
        {kind:'SaleCommission',invoice:String((await createPackageInvoice({sellerId:String(earners[3]._id)}))._id)},
        {kind:'SharedSaleCommission',invoice:String((await createPackageInvoice({},[String(earners[4]._id),String(earners[5]._id)]))._id)},
      ];
      const ledgerModels={commission:Commission,invoiceLineCommission:InvoiceLineCommission,saleCommission:SaleCommission,sharedSaleCommission:SharedSaleCommission};
      const ledgerNames=Object.keys(ledgerModels) as Array<keyof typeof ledgerModels>;
      const ledgerByKind:Record<string,keyof typeof ledgerModels>={Commission:'commission',InvoiceLineCommission:'invoiceLineCommission',SaleCommission:'saleCommission',SharedSaleCommission:'sharedSaleCommission'};
      const ledgerRows=async(invoiceId:string)=>Object.fromEntries(await Promise.all(ledgerNames.map(async name=>[
        name,await ledgerModels[name].find({spaId,invoiceId}).lean(),
      ]))) as Record<keyof typeof ledgerModels,any[]>;
      const auditFor=(invoiceId:string)=>Audit.findOne({spaId,action:'deleteInvoice',targetId:new mongoose.Types.ObjectId(invoiceId)});
      const crossTenantSpa=await Spa.create({name:'Cross-tenant void '+randomUUID()});extraSpaIds.push(crossTenantSpa._id);
      await Control.create({spaId:crossTenantSpa._id,revision:0});
      const crossTenantOwner=await User.create({spaId:crossTenantSpa._id,name:'Foreign owner',email:randomUUID()+'@example.test',passwordHash:hashPassword(randomUUID()),role:'OWNER'});
      const lineInvoice=(await Invoice.findById(invoices[1].invoice))!;
      await assert.rejects(operate({...actor,id:String(crossTenantOwner._id),spaId:String(crossTenantSpa._id)},'deleteInvoice',{
        id:String(lineInvoice._id),expectedUpdatedAt:lineInvoice.updatedAt.toISOString(),reason:'Cross tenant attempt',confirmDelete:true,
      },randomUUID()),(error:any)=>error.status===404);
      assert.equal((await Invoice.findById(lineInvoice._id))!.status,'OPEN');
      assert.equal(await auditFor(String(lineInvoice._id)),null);

      for(const scenario of invoices){
        const invoice=(await Invoice.findById(scenario.invoice))!;
        const beforeRows=await ledgerRows(scenario.invoice);
        const beforeTotals=ledgerNames.reduce((sum,name)=>sum+beforeRows[name].reduce((n,row)=>n+row.amount,0),0);
        assert.ok(beforeTotals>0,`${scenario.kind} fixture must have earned commission`);
        assert.ok(beforeRows[ledgerByKind[scenario.kind]].length>0,`${scenario.kind} ledger fixture exists`);
        if(scenario.kind==='InvoiceLineCommission')assert.equal(beforeRows.invoiceLineCommission.length,2);
        if(invoice.paid){
          const input={id:String(invoice._id),expectedUpdatedAt:invoice.updatedAt.toISOString(),mode:'VOID',total:0,reason:`Void ${scenario.kind}`,entitlementHandling:'KEEP',giftHandling:'KEEP',stockHandling:'KEEP_OUT'};
          const preview=await call('previewInvoiceAdjustment',input);
          await call('applyInvoiceAdjustment',{...input,confirmed:true,expectedPreview:preview.previewToken});
          const afterRows=await ledgerRows(scenario.invoice);
          for(const name of ledgerNames)for(const original of beforeRows[name])assert.deepEqual(afterRows[name].find((row:any)=>String(row._id)===String(original._id)),original);
          assert.equal((await Invoice.findById(invoice._id))!.adjustmentCredit,invoice.paid);
          continue;
        }
        const key=randomUUID();
        const payload={id:String(invoice._id),expectedUpdatedAt:invoice.updatedAt.toISOString(),reason:`Void ${scenario.kind}`,confirmDelete:true};
        const first=await call('deleteInvoice',payload,key);
        assert.deepEqual(await call('deleteInvoice',payload,key),first);
        const audit=(await auditFor(scenario.invoice))!;
        assert.ok(audit);
        assert.equal(String(audit.actorId),actor.id);
        assert.equal(audit.details.invoiceId,scenario.invoice);
        assert.equal(audit.details.reason,payload.reason);
        assert.ok(audit.createdAt instanceof Date);
        const snapshots=audit.details.commissionLedgers;
        assert.ok(snapshots?.before && snapshots?.after);
        assert.ok(!JSON.stringify(snapshots).includes('Khách test'));
        assert.ok(!JSON.stringify(snapshots).includes('0900000000'));
        for(const name of ledgerNames){
          const before=snapshots.before[name];
          const after=snapshots.after[name];
          assert.deepEqual(before.map((row:any)=>row.ledgerId).sort(),beforeRows[name].map((row:any)=>String(row._id)).sort());
          assert.deepEqual(after.map((row:any)=>row.ledgerId).sort(),before.map((row:any)=>row.ledgerId).sort());
          for(const snapshot of before){
            const original=beforeRows[name].find((row:any)=>String(row._id)===snapshot.ledgerId)!;
            assert.equal(snapshot.spaId,String(spaId));
            assert.equal(snapshot.invoiceId,scenario.invoice);
            assert.equal(snapshot.staffId,String(original.staffId));
            assert.equal(snapshot.amount,original.amount);
            assert.equal(snapshot.customerId,String(original.customerId));
            if(original.serviceId)assert.equal(snapshot.serviceId,String(original.serviceId));
            assert.equal(snapshot.status,'PENDING');
            assert.ok(snapshot.sourceType);
            assert.ok(snapshot.sourceId);
          }
          for(const snapshot of after){
            assert.equal(snapshot.amount,0);
            assert.equal(snapshot.status,'CANCELLED');
            assert.ok(snapshot.cancelledAt instanceof Date);
          }
          const retained=await ledgerModels[name].find({spaId,invoiceId:scenario.invoice}).lean();
          assert.deepEqual(retained.map((row:any)=>({id:String(row._id),amount:row.amount,cancelled:!!row.cancelledAt})).sort((a:any,b:any)=>a.id.localeCompare(b.id)),
            beforeRows[name].map((row:any)=>({id:String(row._id),amount:0,cancelled:true})).sort((a:any,b:any)=>a.id.localeCompare(b.id)));
        }
        if(scenario.kind==='InvoiceLineCommission'){
          assert.deepEqual(new Set(snapshots.before.invoiceLineCommission.map((row:any)=>row.staffId)),new Set([String(earners[1]._id),String(earners[2]._id)]));
        }
        assert.equal(await Audit.countDocuments({spaId,action:'deleteInvoice',targetId:invoice._id}),1);
        await assert.rejects(call('deleteInvoice',payload,randomUUID()),(error:any)=>error.status===409);
        const afterNewKeyAudit=(await auditFor(scenario.invoice))!;
        assert.deepEqual(afterNewKeyAudit.details.commissionLedgers,snapshots);
        const afterNewKeyRows=await ledgerRows(scenario.invoice);
        for(const name of ledgerNames)assert.deepEqual(afterNewKeyRows[name].map((row:any)=>({id:String(row._id),amount:row.amount,cancelled:!!row.cancelledAt})).sort((a:any,b:any)=>a.id.localeCompare(b.id)),
          beforeRows[name].map((row:any)=>({id:String(row._id),amount:0,cancelled:true})).sort((a:any,b:any)=>a.id.localeCompare(b.id)));
        for(const staff of earners){
          const rows=(await readPayroll(earnersActor(staff),payrollQuery(new URLSearchParams({month:spaDay().slice(0,7),view:'commission'})))).rows;
          assert.ok(rows.every((row:any)=>String(row.invoiceId)!==scenario.invoice));
        }
      }

      const rollbackInvoice=(await call('serviceInvoice',{customerId:customer.id,items:[{serviceId:earningService.id,total:100000,performerId:String(earners[0]._id)}]}));
      await call('payment',{invoiceId:rollbackInvoice.id,amount:100000,method:'CASH',receivedConfirmation:true});
      const rollbackBill=(await Invoice.findById(rollbackInvoice.id))!;
      const rollbackCommission=await InvoiceLineCommission.findOne({spaId,invoiceId:rollbackBill._id});
      assert.ok(rollbackCommission,'rollback fixture must create a per-line commission ledger');
      const rollbackPayment=(await Payment.findOne({spaId,invoiceId:rollbackBill._id}))!;
      const originalReceipt=(await CashEntry.findById(rollbackPayment.receiptId))!;
      const product=await Product.create({spaId,name:'Rollback movement '+randomUUID(),sku:randomUUID(),unit:'chai',price:1,stock:1});
      await StockMovement.create({spaId,productId:product._id,productName:product.name,sku:product.sku,unit:product.unit,actorId:actor.id,actorName:actor.name,direction:'IN',kind:'MANUAL',quantity:1,invoiceId:rollbackBill._id});
      const rollbackPayload={id:String(rollbackBill._id),expectedUpdatedAt:rollbackBill.updatedAt.toISOString(),reason:'Must rollback',confirmDelete:true};
      await assert.rejects(call('deleteInvoice',rollbackPayload,randomUUID()),(error:any)=>error.status===409);
      assert.equal((await InvoiceLineCommission.findById(rollbackCommission._id))!.amount,rollbackCommission.amount);
      assert.equal((await InvoiceLineCommission.findById(rollbackCommission._id))!.cancelledAt,undefined);
      assert.equal((await Payment.findById(rollbackPayment._id))!.reversed,false);
      assert.equal((await CashEntry.findById(originalReceipt._id))!.reversed,false);
      assert.equal(await CashEntry.countDocuments({spaId,kind:'REVERSAL',originalId:originalReceipt._id}),0);
      assert.notEqual((await Invoice.findById(rollbackBill._id))!.status,'CANCELLED');
      assert.equal(await auditFor(String(rollbackBill._id)),null);

      const assertPayrollBlocksVoid=async(staff:any,status:'APPROVED'|'PAID'|'LEGACY')=>{
        const appointment=await Appointment.create({spaId,customerId:customer.id,serviceId:earningService.id,staffId:staff._id,startAt:new Date(Date.now()-86400000),endAt:new Date(Date.now()-82800000),status:'CONFIRMED'});
        const createdBill=await Invoice.create({spaId,appointmentId:appointment._id,customerId:customer.id,serviceId:earningService.id,description:earningService.name,total:100000,paid:0,commission:12000,kind:'SERVICE'});
        await call('completeAppointment',{id:String(appointment._id),existingInvoiceId:String(createdBill._id)});
        const bill=(await Invoice.findById(createdBill._id))!;
        const commission=await Commission.findOne({spaId,invoiceId:bill._id});
        assert.ok(commission,'legacy commission fixture must create a Commission ledger row');
        assert.equal(commission.amount,12000);
        let payroll:any;
        if(status==='LEGACY'){
          payroll=await Payroll.create({spaId,staffId:staff._id,staffName:staff.name,month:spaDay().slice(0,7),baseSalary:0,commissionTotal:commission.amount,total:commission.amount,commissionIds:[commission._id],status:'APPROVED',approvedBy:actor.id,approvedAt:new Date()});
          assert.equal(commission.payrollId,undefined,'legacy settled fixture uses the payroll snapshot without backfilling payrollId');
        }else{
          const saved=await call('savePayroll',{staffId:String(staff._id),month:spaDay().slice(0,7),baseSalary:0});
          payroll=(await Payroll.findById(saved.id))!;
          assert.ok(payroll.commissionIds.some((id:any)=>String(id)===String(commission._id)),'saved payroll must contain this Commission ID');
          assert.equal(commission.payrollId,undefined,'saving a draft must not claim the commission');
          await call('approvePayroll',{id:saved.id,expectedTotal:payroll.total});
          if(status==='PAID')await call('payPayroll',{id:saved.id,method:'CASH',receivedConfirmation:true});
          payroll=(await Payroll.findById(saved.id))!;
        }
        const expectedStatus=status==='LEGACY'?'APPROVED':status;
        assert.equal(payroll.status,expectedStatus);
        assert.ok(payroll.commissionIds.some((id:any)=>String(id)===String(commission._id)),'settled payroll snapshot must own the invoice commission ID');
        const settledCommission=(await Commission.findById(commission._id))!;
        assert.equal(String(settledCommission.payrollId || ''),status==='LEGACY'?'':String(payroll._id));
        const payload={id:String(bill._id),expectedUpdatedAt:bill.updatedAt.toISOString(),reason:`Blocked ${status}`,confirmDelete:true};
        await assert.rejects(call('deleteInvoice',payload,randomUUID()),(error:any)=>error.status===409);
        const afterRejectedDelete=(await Commission.findById(commission._id))!;
        assert.equal(afterRejectedDelete.amount,commission.amount);
        assert.equal(String(afterRejectedDelete.payrollId || ''),status==='LEGACY'?'':String(payroll._id));
        assert.equal((await Invoice.findById(bill._id))!.status,'OPEN');
        assert.equal(await auditFor(String(bill._id)),null);
      };
      await assertPayrollBlocksVoid(earners[4],'APPROVED');
      await assertPayrollBlocksVoid(earners[5],'PAID');
      await assertPayrollBlocksVoid(earners[6],'LEGACY');
    });
    await t.test('signed package visit and additional standalone service commit together and retry once',async()=>{
      const template=await call('packageTemplate',{serviceId:service.id,name:'Mixed visit',price:900000,totalSessions:3});
      const sale=await call('sellPackage',{customerId:customer.id,templateId:template.id,dueDate:spaDay(),gifts:[],promotion:''});
      const plan=await Treatment.findOne({spaId,invoiceId:sale.invoiceId});
      const product=await Product.create({spaId,name:'Product mixed',sku:randomUUID(),unit:'ml',price:80000,stock:5});
      const data={additionalProducts:[{productId:String(product._id),quantity:2,unitPrice:80000}],customerId:customer.id,serviceId:service.id,treatmentId:String(plan!._id),staffId:String(staff._id),signature:signed,remainingBefore:3,additionalServices:[{serviceId:service.id,total:60000,performerId:String(staff._id)}]};
      const key=randomUUID();const result=await call('invoice',data,key);await call('invoice',data,key);
      const invoice=await Invoice.findById(result.invoiceId);assert.equal(invoice!.total,220000);assert.equal(invoice!.kind,'SESSION');assert.equal(invoice!.serviceItems[0].total,0);
      assert.equal((await Treatment.findById(plan!._id))!.remaining,2);
      assert.equal((await Product.findById(product._id))!.stock,3);
      assert.equal(await StockMovement.countDocuments({spaId,checkoutInvoiceId:invoice!._id}),1);
      await assert.rejects(call('invoice',{...data,remainingBefore:2,additionalServices:[{serviceId:new mongoose.Types.ObjectId().toString(),total:10}]}));
      await assert.rejects(call('invoice',{...data,remainingBefore:2,additionalProducts:[{productId:String(product._id),quantity:99,unitPrice:80000}]}));
      assert.equal((await Treatment.findById(plan!._id))!.remaining,2);
      assert.equal((await Product.findById(product._id))!.stock,3);
    });
    await t.test('multiple treatments share a visit and invoice with independent signatures, atomic debit and commission',async()=>{
      const svcA=await call('service',{name:'Gội hai gói',price:100000,commission:10000});
      const svcB=await call('service',{name:'Triệt hai gói',price:300000,commission:20000});
      const a=await call('packageTemplate',{serviceId:svcA.id,name:'Gói gội',price:600000,totalSessions:5});
      const b=await call('packageTemplate',{serviceId:svcB.id,name:'Gói triệt',price:900000,totalSessions:5});
      const buy=async(templateId:string,customerId=customer.id)=>{
        const sale=await call('sellPackage',{customerId,templateId,dueDate:spaDay()});
        return (await Treatment.findOne({spaId,invoiceId:sale.invoiceId}))!;
      };
      const one=await buy(a.id),two=await buy(b.id);
      const otherCustomer=await call('customer',{name:'Khách gói khác',phone:'0900012345'});
      const foreign=await buy(b.id,otherCustomer.id);
      const uses=(left=5,right=5)=>[{treatmentId:String(one._id),remainingBefore:left,signature:signed,performerId:String(staff._id)},{treatmentId:String(two._id),remainingBefore:right,signature:signed,performerId:String(staff._id)}];
      const payload={customerId:customer.id,serviceId:svcA.id,staffId:String(staff._id),treatments:uses()};
      const beforeStaleRepeat = {
        invoices: await Invoice.countDocuments({spaId}),
        uses: await TreatmentUse.countDocuments({spaId}),
        commissions: await InvoiceLineCommission.countDocuments({spaId}),
      };
      await assert.rejects(
        call('invoice',{...payload,treatments:[uses()[0],uses()[0]]}),
        (error:any)=>error.status===409 && /Số buổi đã thay đổi/i.test(error.message)
      );
      assert.equal((await Treatment.findById(one._id))!.remaining,5);
      assert.deepEqual({
        invoices: await Invoice.countDocuments({spaId}),
        uses: await TreatmentUse.countDocuments({spaId}),
        commissions: await InvoiceLineCommission.countDocuments({spaId}),
      },beforeStaleRepeat,'stale repeated-package request must roll back every write');
      const rollbackBefore={
        invoices:await Invoice.countDocuments({spaId}),uses:await TreatmentUse.countDocuments({spaId}),
        commissions:await Commission.countDocuments({spaId}),remaining:[one,two,foreign].map(plan=>plan.remaining),
      };
      await assert.rejects(call('invoice',{...payload,treatments:[uses()[0],{...uses()[1],treatmentId:String(foreign._id)}]}),/khớp khách/);
      assert.deepEqual({
        invoices:await Invoice.countDocuments({spaId}),uses:await TreatmentUse.countDocuments({spaId}),
        commissions:await Commission.countDocuments({spaId}),remaining:(await Treatment.find({_id:{$in:[one._id,two._id,foreign._id]}}).sort({_id:1})).map(plan=>plan.remaining),
      },{...rollbackBefore,remaining:[one,two,foreign].sort((left,right)=>String(left._id).localeCompare(String(right._id))).map(plan=>plan.remaining)});
      await assert.rejects(call('invoice',{...payload,treatments:uses(5,4)}),/Số buổi đã thay đổi/);
      await assert.rejects(call('invoice',{...payload,treatments:[uses()[0],{...uses()[1],signature:{version:1,strokes:[]}}]}));
      assert.equal((await Treatment.findById(one._id))!.remaining,5);
      assert.equal(await TreatmentUse.countDocuments({spaId,treatmentId:one._id}),0);
      const key=randomUUID(),done=await call('invoice',{...payload,additionalServices:[{serviceId:svcA.id,total:70000,performerId:String(staff._id)}]},key);
      await call('invoice',{...payload,additionalServices:[{serviceId:svcA.id,total:70000,performerId:String(staff._id)}]},key);
      const invoice=await Invoice.findById(done.invoiceId);
      assert.equal(invoice!.total,70000);assert.equal(invoice!.treatmentSessions.length,2);assert.equal(invoice!.serviceItems.length,3);
      assert.equal((await Treatment.findById(one._id))!.remaining,4);assert.equal((await Treatment.findById(two._id))!.remaining,4);
      assert.equal(await TreatmentUse.countDocuments({spaId,checkoutInvoiceId:invoice!._id}),2);
      assert.equal(await TreatmentUse.countDocuments({spaId,checkoutInvoiceId:invoice!._id,signature:{$exists:true}}),1);
      assert.equal(await InvoiceLineCommission.countDocuments({spaId,invoiceId:invoice!._id}),3);
      assert.equal((await InvoiceLineCommission.find({spaId,invoiceId:invoice!._id})).reduce((sum,row)=>sum+row.amount,0),40000);
      const detail=await readInvoice(actor,String(invoice!._id));assert.equal(detail.signatureTotal,1);
      const notification=await ActivityNotification.findOne({spaId,invoiceId:invoice!._id});
      assert.ok(notification!.body.includes('Gói gội'));assert.ok(notification!.body.includes('Gói triệt'));assert.ok(notification!.body.includes('70.000'));
      const audit=await Audit.findOne({spaId,targetId:invoice!._id,action:'invoice'});
      assert.equal(audit!.details.treatments[0].signature,undefined);
      const startAt=spaDay(new Date(Date.now()+86400000))+'T10:00:00+07:00';
      const booking={customerId:customer.id,serviceId:svcA.id,serviceIds:[svcA.id,svcB.id],treatmentIds:[String(one._id),String(two._id)],startAt};
      await assert.rejects(call('appointment',{...booking,treatmentIds:[String(one._id),String(foreign._id)]}),/đúng khách/);
      const visit=await call('appointment',booking);
      assert.equal((await Appointment.findById(visit.id))!.requestedServices.length,4);
      await call('appointmentStatus',{id:visit.id,status:'POSTPONED',reason:'Hẹn ngày mới'});
      const moved=await call('rescheduleAppointment',{id:visit.id,staffId:String(staff._id),startAt,reason:'Đã chọn giờ'});
      const replacement=await Appointment.findById(moved.replacementAppointmentId);
      assert.equal(replacement!.treatmentIds.length,2);
      await Appointment.updateOne({_id:replacement!._id},{$set:{startAt:new Date(Date.now()-60000)}});
      await assert.rejects(call('completeTreatmentAppointment',{id:String(replacement!._id),treatments:[uses(4,4)[0]]}),/đủ từng/);
      await assert.rejects(call('completeTreatmentAppointment',{id:String(replacement!._id),treatments:uses(4,3)}),/Số buổi/);
      assert.equal((await Treatment.findById(one._id))!.remaining,4);
      const unsigned=uses(4,4).map(({signature,...item})=>item);
      const finished=await call('completeTreatmentAppointment',{id:String(replacement!._id),treatments:unsigned});
      await call('completeTreatmentAppointment',{id:String(replacement!._id),treatments:uses(4,4)});
      assert.equal((await Treatment.findById(one._id))!.remaining,3);assert.equal((await Treatment.findById(two._id))!.remaining,3);
      assert.equal(await Invoice.countDocuments({spaId,appointmentId:replacement!._id}),1);
      assert.equal(await TreatmentUse.countDocuments({spaId,checkoutInvoiceId:finished.invoiceId}),2);
      assert.equal((await Invoice.findById(finished.invoiceId))!.total,400000);
      assert.equal(await TreatmentUse.countDocuments({spaId,checkoutInvoiceId:finished.invoiceId,signature:{$exists:true}}),0);
    });
    await t.test('invoice-level receipts, credit/card sources, retry and historical allocation reversals',async()=>{
      const spa=await Spa.create({name:'Invoice-level payment regression'});extraSpaIds.push(spa._id);
      const spaId=spa._id;
      const owner=await User.create({spaId,name:'Invoice payment owner',role:'OWNER',passwordHash:'test'});
      await Control.create({spaId,revision:0});
      const actor:Actor={id:String(owner._id),spaId:String(spaId),name:owner.name,role:'OWNER',cashier:true};
      const call=(action:string,data:unknown,key=randomUUID())=>operate(actor,action,withFixtureProductSeller(action,data,actor.id),key);
      await call('openDay',{day:spaDay(),opening:0});
      const customer=await call('customer',{name:'Invoice payment customer',phone:'0999999991'});
      const first=await call('service',{name:'Service A',price:300000});
      const second=await call('service',{name:'Service B',price:200000});
      const created=await call('serviceInvoice',{customerId:customer.id,items:[{serviceId:first.id,performerId:actor.id},{serviceId:second.id,performerId:actor.id}]});
      const bill=await Invoice.findById(created.id), originalLines=bill!.serviceItems.map((row:any)=>row.toObject());
      const scope={spaId,invoiceId:bill!._id};
      const payment={invoiceId:created.id,amount:100000,method:'CASH',receivedConfirmation:true};
      const key=randomUUID();await call('payment',payment,key);await call('payment',payment,key);
      const receipt=await Payment.findOne(scope);assert.equal(receipt!.lineAllocations,undefined);
      assert.equal((await Invoice.findById(created.id))!.paid,100000);
      assert.deepEqual((await Invoice.findById(created.id))!.serviceItems.map((row:any)=>row.toObject()),originalLines);
      await call('reverseCash',{id:String(receipt!.receiptId),reason:'Reverse aggregate receipt'});
      assert.equal((await Invoice.findById(created.id))!.paid,0);
      const deposit=await call('deposit',{customerId:customer.id,amount:100000,method:'CASH'});
      const applied=await call('allocate',{invoiceId:created.id,depositId:deposit.id,amount:100000,reason:'Apply deposit to invoice'});
      assert.equal((await Allocation.findById(applied.id))!.lineAllocations,undefined);
      await call('reverseAllocation',{id:applied.id,reason:'Reverse deposit assignment'});
      assert.equal((await Deposit.findById(deposit.id))!.balance,100000);
      const card=await CashCard.create({spaId,customerId:customer.id,amount:300000,balance:300000,origin:'OPENING',actorId:actor.id});
      const split={cardId:String(card._id),invoiceId:created.id,amount:150000,additionalAmount:100000,method:'CASH',receivedConfirmation:true};
      const snapshot=async()=>JSON.stringify({invoice:(await Invoice.findById(created.id))!.toObject(),payments:await Payment.find(scope).lean(),uses:await CashCardUse.find(scope).lean(),cash:await CashEntry.countDocuments({spaId}),audit:await Audit.countDocuments({spaId}),keys:await Idempotency.countDocuments({spaId})});
      const before=await snapshot(),originalCreate=Payment.create;
      try{(Payment as any).create=async()=>{throw new Error('AGGREGATE_PAYMENT_ROLLBACK');};await assert.rejects(call('redeemCashCard',split),/AGGREGATE_PAYMENT_ROLLBACK/);}finally{(Payment as any).create=originalCreate;}
      assert.equal(await snapshot(),before);assert.equal((await CashCard.findById(card._id))!.balance,300000);
      const splitKey=randomUUID();await call('redeemCashCard',split,splitKey);await call('redeemCashCard',split,splitKey);
      assert.equal((await Invoice.findById(created.id))!.paid,250000);assert.equal((await CashCard.findById(card._id))!.balance,150000);
      assert.equal((await CashCardUse.findOne(scope))!.lineAllocations,undefined);
      const extra=await Payment.findOne({...scope,reversed:false});assert.equal(extra!.lineAllocations,undefined);
      const reverseKey=randomUUID();await call('reverseCash',{id:String(extra!.receiptId),reason:'Reverse extra only'},reverseKey);await call('reverseCash',{id:String(extra!.receiptId),reason:'Reverse extra only'},reverseKey);
      assert.equal((await Invoice.findById(created.id))!.paid,150000);assert.equal((await CashCard.findById(card._id))!.balance,150000);
      await call('payment',{...payment,amount:350000});assert.equal((await Invoice.findById(created.id))!.paid,500000);
      assert.deepEqual((await Invoice.findById(created.id))!.serviceItems.map((row:any)=>row.toObject()),originalLines);
      // Seed a preserved historical receipt; later aggregate receipts must not break its reversal.
      const historicalLines=originalLines.map((row:any,index:number)=>({...row,paid:index===0?100000:0}));
      const old=await Invoice.create({spaId,customerId:customer.id,total:500000,paid:100000,serviceItems:historicalLines});
      const oldReceipt=await CashEntry.create({spaId,customerId:customer.id,amount:100000,method:'CASH',kind:'PAYMENT',direction:'IN',day:spaDay(),actorId:actor.id});
      const oldAllocations=[{lineId:String(historicalLines[0].lineId),amount:100000}];
      const oldPayment=await Payment.create({spaId,invoiceId:old._id,amount:100000,receiptId:oldReceipt._id,lineAllocations:oldAllocations});
      await call('payment',{...payment,invoiceId:String(old._id)});
      await call('reverseCash',{id:String(oldReceipt._id),reason:'Reverse historical receipt after new collection'});
      assert.equal((await Invoice.findById(old._id))!.paid,100000);
      assert.deepEqual((await Invoice.findById(old._id))!.serviceItems.map((row:any)=>row.paid),[0,0]);
      assert.deepEqual((await Payment.findById(oldPayment._id))!.lineAllocations.map((row:any)=>({lineId:String(row.lineId),amount:row.amount})),oldAllocations);
      const legacy=await Invoice.create({spaId,customerId:customer.id,total:100000,paid:0});
      await call('payment',{...payment,invoiceId:String(legacy._id),amount:50000});assert.equal((await Invoice.findById(legacy._id))!.paid,50000);
    });
    await t.test('immediate lines require performers; advance invoices and future package sales do not',async()=>{
      const snapshot=async()=>({invoices:await Invoice.countDocuments({spaId}),uses:await TreatmentUse.countDocuments({spaId}),commissions:await InvoiceLineCommission.countDocuments({spaId}),audits:await Audit.countDocuments({spaId}),keys:await Idempotency.countDocuments({spaId}),control:await Control.findOne({spaId}).lean(),treatments:await Treatment.find({spaId}).sort({_id:1}).lean()});
      const firstService=await call('service',{name:'Per-line optional A',price:110000,commission:11000});
      const secondService=await call('service',{name:'Per-line optional B',price:220000,commission:22000});
      const invalid={customerId:customer.id,staffId:actor.id,items:[
        {serviceId:firstService.id,performerId:String(staff._id)},
        {serviceId:secondService.id},
      ]};
      const before=await snapshot();await assert.rejects(call('serviceInvoice',invalid),/dòng dịch vụ 2/);assert.deepEqual(await snapshot(),before);
      const lineInvoice=await call('serviceInvoice',{...invalid,items:[invalid.items[0],{serviceId:secondService.id,performerId:actor.id}]});
      const stored=await Invoice.findById(lineInvoice.id);
      assert.equal(String(stored!.performedBy),actor.id);
      assert.equal(String(stored!.serviceItems[0].performerId),String(staff._id));
      assert.equal(String(stored!.serviceItems[1].performerId),actor.id);
      assert.equal(stored!.serviceItems[0].commission,11000);
      assert.equal(stored!.serviceItems[1].commission,22000);
      const lineRows=await InvoiceLineCommission.find({spaId,invoiceId:stored!._id});
      assert.equal(lineRows.length,2);
      assert.ok(lineRows.some(row=>String(row.staffId)===String(staff._id)));

      const legacyMetadata=await call('invoice',{customerId:customer.id,serviceId:firstService.id});
      const legacyStored=await Invoice.findById(legacyMetadata.id);
      assert.equal(legacyStored!.performedBy,undefined);assert.equal(legacyStored!.performedAt,undefined);
      assert.equal(String(legacyStored!.createdBy),actor.id);
      assert.equal(legacyStored!.serviceItems[0].performerId,undefined);
      assert.equal(await InvoiceLineCommission.countDocuments({spaId,invoiceId:legacyStored!._id}),0);
      await call('updateInvoice',{id:legacyMetadata.id,expectedUpdatedAt:legacyStored!.updatedAt.toISOString(),description:'Optional performer correction',total:330000,reason:'Regression audit',items:[{serviceId:firstService.id,total:110000},{serviceId:secondService.id,total:220000}]});
      const correctedOptional=await Invoice.findById(legacyMetadata.id);
      assert.ok(correctedOptional!.serviceItems.every((item:any)=>!item.performerId));
      assert.equal(await InvoiceLineCommission.countDocuments({spaId,invoiceId:legacyStored!._id}),0);

      const template=await call('packageTemplate',{serviceId:secondService.id,name:'Per-line optional package',price:600000,totalSessions:3});
      const purchase=await call('sellPackage',{customerId:customer.id,templateId:template.id,dueDate:spaDay()});
      const treatment=await Treatment.findOne({spaId,invoiceId:purchase.invoiceId});
      const missingUse={customerId:customer.id,serviceId:secondService.id,staffId:actor.id,treatments:[{treatmentId:String(treatment!._id),remainingBefore:3}]};
      const beforeUse=await snapshot();await assert.rejects(call('invoice',missingUse),/lượt dùng gói 1/);await assert.rejects(call('use',{treatmentId:String(treatment!._id),remainingBefore:3}),/Chọn kỹ thuật viên/);assert.deepEqual(await snapshot(),beforeUse);
      const use=await call('invoice',{...missingUse,treatments:[{...missingUse.treatments[0],performerId:String(staff._id)}]});
      const useInvoice=await Invoice.findById(use.invoiceId);
      const useRecord=await TreatmentUse.findOne({spaId,checkoutInvoiceId:useInvoice!._id});
      assert.equal(String(useRecord!.staffId),String(staff._id));
      assert.equal(String(useInvoice!.performedBy),String(staff._id));
      assert.equal(String(useInvoice!.serviceItems[0].performerId),String(staff._id));
      assert.equal(String(useInvoice!.treatmentSessions[0].performerId),String(staff._id));
      assert.equal(await InvoiceLineCommission.countDocuments({spaId,invoiceId:useInvoice!._id}),1);
    });
    await t.test('checkout saves multiple products and packages atomically with one idempotency key',async()=>{
      const p1=await Product.create({spaId,name:'Cart product A',sku:randomUUID(),unit:'ml',price:80000,stock:5});
      const p2=await Product.create({spaId,name:'Cart product B',sku:randomUUID(),unit:'ml',price:50000,stock:6});
      const g1=await call('packageTemplate',{serviceId:service.id,name:'Cart package A',price:600000,totalSessions:4});
      const g2=await call('packageTemplate',{serviceId:service.id,name:'Cart package B',price:700000,totalSessions:4});
      const input={customerId:customer.id,actions:[
        {action:'productInvoice',data:{items:[{productId:String(p1._id),quantity:2,unitPrice:80000},{productId:String(p2._id),quantity:1,unitPrice:50000}]}},
        {action:'sellPackage',data:{templateId:g1.id,dueDate:spaDay()}},
        {action:'sellPackage',data:{templateId:g2.id,dueDate:spaDay()}}
      ]};
      await PackageTemplate.updateOne({_id:g2.id},{$set:{active:false}});
      const rollbackBefore={invoices:await Invoice.countDocuments({spaId}),treatments:await Treatment.countDocuments({spaId}),movements:await StockMovement.countDocuments({spaId}),audits:await Audit.countDocuments({spaId}),idempotency:await Idempotency.countDocuments({spaId})};
      await assert.rejects(call('checkout',input),/ngừng bán/);
      assert.deepEqual({invoices:await Invoice.countDocuments({spaId}),treatments:await Treatment.countDocuments({spaId}),movements:await StockMovement.countDocuments({spaId}),audits:await Audit.countDocuments({spaId}),idempotency:await Idempotency.countDocuments({spaId})},rollbackBefore);
      assert.equal((await Product.findById(p1._id))!.stock,5);
      assert.equal((await Product.findById(p2._id))!.stock,6);
      await PackageTemplate.updateOne({_id:g2.id},{$set:{active:true}});
      const key=randomUUID(),result=await call('checkout',input,key);await call('checkout',input,key);
      assert.equal(result.invoiceIds!.length,1);assert.equal(result.total,1510000);
      const combined=await Invoice.findById(result.invoiceIds![0]);
      assert.equal(combined!.packageItems.length,2);assert.equal(combined!.productItems.length,2);assert.equal(combined!.total,1510000);
      assert.equal(await Treatment.countDocuments({spaId,invoiceId:combined!._id}),2);
      const receiptKey=randomUUID();const receipt={invoiceId:String(combined!._id),amount:1300000,method:'CASH',receivedConfirmation:true,lineAllocations:combined!.packageItems.map((line:any)=>({lineId:String(line.lineId),amount:line.total}))};
      await call('payment',receipt,receiptKey);await call('payment',receipt,receiptKey);
      assert.equal((await Invoice.findById(combined!._id))!.paid,1300000);
      assert.equal(await Payment.countDocuments({spaId,invoiceId:combined!._id}),1);
      assert.equal((await SaleCommission.find({spaId,invoiceId:combined!._id,category:'PACKAGE_SALE'})).reduce((sum,row)=>sum+row.amount,0),55960);
      assert.equal((await SaleCommission.find({spaId,invoiceId:combined!._id,category:'PRODUCT_SALE'})).reduce((sum,row)=>sum+row.amount,0),9039);
      assert.equal((await Product.findById(p1._id))!.stock,3);assert.equal((await Product.findById(p2._id))!.stock,5);
      assert.equal(await Treatment.countDocuments({spaId,invoiceId:{$in:result.invoiceIds}}),2);
      assert.equal(await StockMovement.countDocuments({spaId,checkoutInvoiceId:result.invoiceIds![0]}),2);
      await assert.rejects(operate(employee,'checkout',input,randomUUID()),(e:any)=>e.status===403);
      const card=await CashCard.create({spaId,customerId:customer.id,amount:200000,balance:200000,origin:'OPENING',actorId:actor.id});
      const bill=await call('serviceInvoice',{customerId:customer.id,staffId:String(staff._id),items:[{serviceId:service.id,total:60000,performerId:String(staff._id)}],additionalProducts:[{productId:String(p1._id),quantity:1,unitPrice:80000}]});
      await assert.rejects(call('redeemCashCard',{invoiceId:bill.id,cardId:String(card._id),amount:100000}),/dịch vụ lẻ/);
      const mixed=await Invoice.findById(bill.id);assert.equal(mixed!.total,140000);
      const mixedEdit={id:bill.id,expectedUpdatedAt:mixed!.updatedAt.toISOString(),description:'Sửa sai',total:140000,reason:'Test'};
      await assert.rejects(call('updateInvoice',mixedEdit),/đối soát kho/);
    });
    await t.test('unassigned appointments: creation, retry, completion performer and rollback', async () => {
      const tomorrow = new Date(Date.now() + 86400000);
      const startAt = new Date(tomorrow.toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }) + 'T10:00:00+07:00').toISOString();
      const data = { customerId: customer.id, serviceId: service.id, startAt };
      const key = randomUUID();
      const visit = await call('appointment', data, key);
      assert.equal((await call('appointment', data, key)).id, visit.id);
      assert.equal((await Appointment.findById(visit.id))!.staffId, undefined);
      await Appointment.updateOne({ _id: visit.id }, { $set: { startAt: new Date(Date.now() - 60000) } });
      await assert.rejects(call('completeAppointment', { id: visit.id }));
      assert.equal((await Appointment.findById(visit.id))!.status, 'CONFIRMED');
      assert.equal(await Invoice.countDocuments({ spaId, appointmentId: visit.id }), 0);
      await assert.rejects(operate(employee, 'completeAppointment', { id: visit.id, staffId: String(staff._id) }, randomUUID()), (e: any) => e.status === 403);
      const doneKey = randomUUID();
      await call('completeAppointment', { id: visit.id, staffId: String(staff._id) }, doneKey);
      await call('completeAppointment', { id: visit.id, staffId: String(staff._id) }, doneKey);
      assert.equal(String((await Appointment.findById(visit.id))!.staffId), String(staff._id));
      assert.equal((await Appointment.findById(visit.id))!.status, 'COMPLETED');
      assert.equal(await Invoice.countDocuments({ spaId, appointmentId: visit.id }), 1);
    });
    await t.test('legacy appointment commissions stay on Commission; new appointments use line ledger and rollback is atomic', async () => {
      const appointmentPast = new Date(Date.now() - 2 * 3600000);
      const legacyService = await Service.create({ spaId, name: 'Legacy appointment service', price: 250000, commission: 12000 });
      const legacyInvoice = await Invoice.create({ spaId, customerId: customer.id, serviceId: legacyService._id, description: legacyService.name, total: legacyService.price, paid: 0, commission: legacyService.commission, kind: 'SERVICE' });
      const legacyVisit = await Appointment.create({ spaId, customerId: customer.id, serviceId: legacyService._id, staffId: staff._id, startAt: appointmentPast, endAt: new Date(appointmentPast.getTime() + 3600000), status: 'CONFIRMED' });
      const legacyData = { id: String(legacyVisit._id), existingInvoiceId: String(legacyInvoice._id) };
      await Promise.all([call('completeAppointment', legacyData), call('completeAppointment', legacyData)]);
      assert.equal(await Commission.countDocuments({ spaId, invoiceId: legacyInvoice._id, sourceType: 'APPOINTMENT' }), 1);
      assert.equal(await InvoiceLineCommission.countDocuments({ spaId, invoiceId: legacyInvoice._id }), 0);
      assert.equal((await Appointment.findById(legacyVisit._id))!.status, 'COMPLETED');

      const newVisit = await Appointment.create({ spaId, customerId: customer.id, serviceId: legacyService._id, staffId: staff._id, startAt: appointmentPast, endAt: new Date(appointmentPast.getTime() + 3600000), status: 'CONFIRMED' });
      const newData = { id: String(newVisit._id) };
      const newResult = await Promise.all([call('completeAppointment', newData), call('completeAppointment', newData)]);
      const newInvoice = await Invoice.findById(newResult[0].invoiceId);
      assert.equal(await InvoiceLineCommission.countDocuments({ spaId, invoiceId: newInvoice!._id, sourceType: 'APPOINTMENT_LINE' }), 1);
      assert.equal(await Commission.countDocuments({ spaId, invoiceId: newInvoice!._id }), 0);

      const rollbackInvoice = await Invoice.create({ spaId, customerId: customer.id, serviceId: legacyService._id, description: legacyService.name, total: legacyService.price, paid: 0, commission: legacyService.commission, kind: 'SERVICE' });
      const rollbackVisit = await Appointment.create({ spaId, customerId: customer.id, serviceId: legacyService._id, staffId: staff._id, startAt: appointmentPast, endAt: new Date(appointmentPast.getTime() + 3600000), status: 'CONFIRMED' });
      const injected = t.mock.method(Commission, 'create', async () => { throw new Error('LEGACY_COMMISSION_ROLLBACK'); });
      try { await assert.rejects(call('completeAppointment', { id: String(rollbackVisit._id), existingInvoiceId: String(rollbackInvoice._id) }), /LEGACY_COMMISSION_ROLLBACK/); }
      finally { injected.mock.restore(); }
      assert.equal((await Appointment.findById(rollbackVisit._id))!.status, 'CONFIRMED');
      assert.equal((await Invoice.findById(rollbackInvoice._id))!.performedAt, undefined);
      assert.equal(await Commission.countDocuments({ spaId, invoiceId: rollbackInvoice._id }), 0);
      await Appointment.updateOne({ _id: rollbackVisit._id, spaId }, { $set: { status: 'CANCELLED' } });
    });
    await t.test('cash cards: full purchase, gift, service-only split payment, concurrency, permissions and rollback', async () => {
      const status = (code:number) => (error:unknown) => (error as {status?:number}).status === code;
      const spa = await Spa.create({name:'Cash card isolation'}); extraSpaIds.push(spa._id);
      const user = await User.create({spaId:spa._id,name:'Card owner',email:randomUUID()+'@example.test',passwordHash:'test',role:'OWNER'});
      const worker = await User.create({spaId:spa._id,name:'Card staff',email:randomUUID()+'@example.test',passwordHash:'test',role:'STAFF'});
      await Control.create({spaId:spa._id,revision:0});
      const a:Actor={id:String(user._id),spaId:String(spa._id),name:'Card owner',role:'OWNER',cashier:false};
      const staffActor:Actor={...a,id:String(worker._id),role:'STAFF'};
      const op=(action:string,data:any,key=randomUUID())=>operate(a,action,withFixtureProductSeller(action,data,a.id),key);
      await op('openDay',{day:spaDay(),opening:0});
      const c=await op('customer',{name:'Card customer',phone:'0999888777'});
      const svc=await op('service',{name:'Card service',price:400000});
      const scope={spaId:spa._id};
      const groupKey=randomUUID();
      await op('serviceGroup',{name:'  Chăm   sóc da  '},groupKey);await op('serviceGroup',{name:'  Chăm   sóc da  '},groupKey);
      assert.equal(await ServiceGroup.countDocuments(scope),1);
      await assert.rejects(op('serviceGroup',{name:'CHĂM SÓC DA'}),status(409));
      await assert.rejects(operate(staffActor,'serviceGroup',{name:'Không được tạo'},randomUUID()),status(403));
      const sale={customerId:c.id,amount:800000,method:'CASH',receivedConfirmation:true};
      const key=randomUUID(); const card=await op('sellCashCard',sale,key); await op('sellCashCard',sale,key);
      assert.equal(await CashCard.countDocuments(scope),1); assert.equal(await CashEntry.countDocuments({...scope,kind:'CARD_SALE'}),1);
      await assert.rejects(op('sellCashCard',{...sale,amount:900000},key),status(409));
      await assert.rejects(operate(staffActor,'sellCashCard',sale,randomUUID()),status(403));
      const bill=await op('invoice',{customerId:c.id,serviceId:svc.id});
      const useKey=randomUUID(),use={cardId:card.id,invoiceId:bill.id,amount:400000};
      await assert.rejects(operate(staffActor,'redeemCashCard',use,randomUUID()),status(403));
      const cashBefore=await CashEntry.countDocuments(scope);
      await op('redeemCashCard',use,useKey);await op('redeemCashCard',use,useKey);
      assert.equal((await CashCard.findById(card.id))!.balance,400000);
      assert.equal((await Invoice.findById(bill.id))!.paid,400000);assert.equal((await Invoice.findById(bill.id))!.cardPaid,400000);
      assert.equal(await CashCardUse.countDocuments(scope),1);assert.equal(await CashEntry.countDocuments(scope),cashBefore);
      await assert.rejects(op('redeemCashCard',use),status(409));
      const c2=await op('customer',{name:'Other customer',phone:'0999888778'});
      const wrong=await op('invoice',{customerId:c2.id,serviceId:svc.id});
      await assert.rejects(op('redeemCashCard',{...use,invoiceId:wrong.id}),status(409));
      const other=await CashCard.create({spaId:new mongoose.Types.ObjectId(),customerId:c.id,amount:1,balance:1,origin:'GIFT',actorId:user._id});
      try {await assert.rejects(op('redeemCashCard',{...use,cardId:String(other._id),invoiceId:wrong.id,amount:1}),status(404));}finally{await CashCard.deleteOne({_id:other._id});}
      const bill1=await op('invoice',{customerId:c.id,serviceId:svc.id}),bill2=await op('invoice',{customerId:c.id,serviceId:svc.id});
      const race=await Promise.allSettled([bill1,bill2].map(b=>op('redeemCashCard',{...use,invoiceId:b.id,amount:300000})));
      assert.equal(race.filter(r=>r.status==='fulfilled').length,1);assert.equal((await CashCard.findById(card.id))!.balance,100000);
      const card2=await op('sellCashCard',{...sale,amount:200000});
      const bill3=await op('invoice',{customerId:c.id,serviceId:svc.id});
      await op('redeemCashCard',{cardId:card2.id,invoiceId:bill3.id,amount:200000,additionalAmount:200000,method:'BANK_TRANSFER',receivedConfirmation:true});
      assert.equal((await Invoice.findById(bill3.id))!.paid,400000);assert.equal((await Invoice.findById(bill3.id))!.cardPaid,200000);
      assert.equal((await Payment.findOne({...scope,invoiceId:bill3.id}))!.amount,200000);
      const template=await op('packageTemplate',{serviceId:svc.id,name:'Card gift package',totalSessions:5,price:3000000});
      const beforeGiftCash=await CashEntry.countDocuments(scope);
      const pack=await op('sellPackage',{customerId:c.id,templateId:template.id,dueDate:spaDay(),promotion:'Gift card campaign',giftCashCardAmount:800000});
      const gift=await CashCard.findOne({...scope,sourceInvoiceId:pack.invoiceId});assert.equal(gift!.amount,800000);assert.equal(gift!.origin,'GIFT');
      assert.equal(await CashEntry.countDocuments(scope),beforeGiftCash);
      await assert.rejects(op('redeemCashCard',{cardId:gift!._id.toString(),invoiceId:pack.invoiceId,amount:1}),status(409));
      for(const kind of ['PRODUCT','SESSION','GIFT']) {
        const blocked=await Invoice.create({...scope,customerId:c.id,serviceId:svc.id,description:'Blocked',total:1,paid:0,kind});
        await assert.rejects(op('redeemCashCard',{cardId:gift!._id.toString(),invoiceId:String(blocked._id),amount:1}),status(409));
      }
      const receipt=await CashEntry.findOne({...scope,kind:'CARD_SALE'});
      await assert.rejects(op('reverseCash',{id:String(receipt!._id),reason:'Not a refund'}));
      const freshBill=await op('invoice',{customerId:c.id,serviceId:svc.id});
      const oldCreate=CashCardUse.create;
      try {
        (CashCardUse as any).create=async()=>{throw new Error('CARD_LEDGER_ROLLBACK');};
        await assert.rejects(op('redeemCashCard',{cardId:gift!._id.toString(),invoiceId:freshBill.id,amount:100000,additionalAmount:300000,method:'CASH',receivedConfirmation:true}),/CARD_LEDGER_ROLLBACK/);
      } finally {(CashCardUse as any).create=oldCreate;}
      assert.equal((await CashCard.findById(gift!._id))!.balance,800000);assert.equal((await Invoice.findById(freshBill.id))!.paid,0);
      const cards=await readCashCards(a,{customerId:c.id,page:1,usePage:1});assert.equal(cards.total,3);
      await assert.rejects(readCashCards(staffActor,{customerId:c.id,page:1,usePage:1}),status(403));
      const inlineKey=randomUUID(), inlineData={customerId:c.id,serviceId:svc.id,cashCard:{cardId:gift!._id.toString(),amount:300000,additionalAmount:100000,method:'CASH',receivedConfirmation:true}};
      const inline=await op('invoice',inlineData,inlineKey);await op('invoice',inlineData,inlineKey);
      assert.equal((await Invoice.findById(inline.id))!.paid,400000);assert.equal((await Invoice.findById(inline.id))!.cardPaid,300000);
      assert.equal((await CashCard.findById(gift!._id))!.balance,500000);
      const invoiceCount=await Invoice.countDocuments(scope), useCount=await CashCardUse.countDocuments(scope);
      await assert.rejects(op('invoice',{...inlineData,customerId:c2.id}),status(409));
      assert.equal(await Invoice.countDocuments(scope),invoiceCount);assert.equal(await CashCardUse.countDocuments(scope),useCount);
      const savedCreate=Payment.create;
      try{(Payment as any).create=async()=>{throw new Error('INLINE_PAYMENT_ROLLBACK');};await assert.rejects(op('invoice',inlineData),/INLINE_PAYMENT_ROLLBACK/);}finally{(Payment as any).create=savedCreate;}
      assert.equal(await Invoice.countDocuments(scope),invoiceCount);assert.equal((await CashCard.findById(gift!._id))!.balance,500000);
      await op('closeDay',{day:spaDay(),counted:1000000});
      await assert.rejects(op('redeemCashCard',{cardId:gift!._id.toString(),invoiceId:freshBill.id,amount:100000}));
      assert.equal((await CashCard.findById(gift!._id))!.balance,500000);
    });
    await t.test('opening balances: paid historic rights, no cash, retry, usage and rollback',async()=>{
      const spa=await Spa.create({name:'Opening balance isolation'});extraSpaIds.push(spa._id);
      const password=randomUUID(), email=randomUUID()+'@example.test';
      const owner=await User.create({spaId:spa._id,name:'Opening owner',email,passwordHash:hashPassword(password),role:'OWNER'});
      await Control.create({spaId:spa._id,revision:0});const scope={spaId:spa._id};
      const a:Actor={id:String(owner._id),spaId:String(spa._id),name:owner.name,role:'OWNER',cashier:false};
      const svc=await Service.create({...scope,name:'Opening service',price:400000,commission:10000});
      const input=parseOpening({version:1,targetDatabase:'spacare_test',confirmations:{treatmentsFullyPaid:true,cosmeticsDebtSeparate:true},customers:[{name:'Opening customer',phone:'0900123456',sourceStartDate:'2024-01-07',treatments:[{serviceName:svc.name,remaining:8,historicalPaymentStatus:'FULLY_PAID',createNewReceipt:false}],cashCard:{sourceLabel:'Old card',remainingVnd:800000},debt:{sourceLabel:'Old cosmetics',outstandingVnd:7000000}}]});
      await checkOpeningIndexes();const report=await inspectOpening(owner,input);assert.deepEqual(report.errors,[]);
      const oldCreate=Treatment.create;
      try{(Treatment as any).create=async()=>{throw new Error('OPENING_ROLLBACK');};await assert.rejects(writeOpening({email,password},input,{},report.approval,'opening-integration-batch'),/OPENING_ROLLBACK/);}finally{(Treatment as any).create=oldCreate;}
      assert.equal(await Customer.countDocuments(scope),0);assert.equal(await Invoice.countDocuments(scope),0);
      const result=await writeOpening({email,password},input,{},report.approval,'opening-integration-batch');await writeOpening({email,password},input,{},report.approval,'opening-integration-batch');
      assert.equal(await Treatment.countDocuments(scope),1);assert.equal(await Invoice.countDocuments(scope),2);assert.equal(await CashEntry.countDocuments(scope),0);assert.equal(await Commission.countDocuments(scope),0);assert.equal(await SaleCommission.countDocuments(scope),0);
      const treatment=await Treatment.findOne(scope);assert.equal(treatment!.totalSessions,undefined);assert.equal(treatment!.remaining,8);
      await operate(a,'use',{treatmentId:String(treatment!._id),signature:signed,remainingBefore:8,staffId:a.id},randomUUID());
      const updated=await Treatment.findOne(scope);assert.equal(updated!.remaining,7);assert.equal(updated!.usedSessions,1);assert.equal((await TreatmentUse.findOne(scope))!.sessionNumber,1);assert.equal((await InvoiceLineCommission.findOne(scope))!.amount,10000);
      assert.equal(await CashEntry.countDocuments(scope),0);
      await assert.rejects(operate(a,'updateInvoice',{id:result.created.invoices[0],expectedUpdatedAt:(await Invoice.findById(result.created.invoices[0]))!.updatedAt.toISOString(),description:'Bad edit',total:100,reason:'Test'},randomUUID()));
    });
    await t.test('cancel unpaid invoices: owner, replay, zero debt, retained history and blocked mutations', async()=>{
      const created=await call('invoice',{customerId:customer.id,serviceId:service.id});
      const invoice=await Invoice.findById(created.id);
      const payload={id:created.id,expectedUpdatedAt:invoice!.updatedAt.toISOString(),reason:'Nhập trùng hóa đơn'};
      await assert.rejects(operate(employee,'cancelInvoice',payload,randomUUID()),/Chỉ chủ spa/);
      await assert.rejects(call('cancelInvoice',{...payload,expectedUpdatedAt:'2000-01-01T00:00:00Z'}),/đã thay đổi/);
      const key=randomUUID();await call('cancelInvoice',payload,key);await call('cancelInvoice',payload,key);
      const cancelled=await Invoice.findById(created.id);
      assert.equal(cancelled!.status,'CANCELLED');assert.equal(cancelled!.total-cancelled!.paid,0);
      assert.equal(cancelled!.cancelledTotal,invoice!.total);assert.equal(cancelled!.cancelReason,payload.reason);
      assert.equal(await Audit.countDocuments({spaId,action:'cancelInvoice',targetId:invoice!._id}),1);
      await assert.rejects(call('payment',{invoiceId:created.id,amount:1,method:'CASH',receivedConfirmation:true}),/đã hủy/);
      await assert.rejects(call('completeInvoiceService',{id:created.id,staffId:String(staff._id)}),/đã hủy/);
      await assert.rejects(call('cancelInvoice',payload),/đã hủy/);
      const paid=await call('invoice',{customerId:customer.id,serviceId:service.id});
      await call('payment',{invoiceId:paid.id,amount:1,method:'CASH',receivedConfirmation:true});
      const fresh=await Invoice.findById(paid.id);
      await assert.rejects(call('cancelInvoice',{...payload,id:paid.id,expectedUpdatedAt:fresh!.updatedAt.toISOString()}),/giao dịch/);
      assert.equal((await Invoice.findById(paid.id))!.total,fresh!.total);
      const template=await call('packageTemplate',{serviceId:service.id,name:'Gói hủy test',totalSessions:3,price:500000});
      const sale=await call('sellPackage',{customerId:customer.id,templateId:template.id,dueDate:spaDay(),gifts:[{serviceId:service.id}],promotion:'Quà test'});
      const purchase=await Invoice.findById(sale.invoiceId);
      await call('cancelInvoice',{id:sale.invoiceId,expectedUpdatedAt:purchase!.updatedAt.toISOString(),reason:'Bán nhầm gói'});
      const family=await Invoice.find({spaId,$or:[{_id:sale.invoiceId},{giftOfInvoiceId:sale.invoiceId}]});
      assert.equal(family.length,2);assert.ok(family.every(i=>i.status==='CANCELLED' && i.total===0));
      const plans=await Treatment.find({spaId,invoiceId:{$in:family.map(i=>i._id)}});
      assert.equal(plans.length,2);assert.ok(plans.every(p=>p.status==='CANCELLED'));

    });
    await t.test('owner corrects performed unpaid services; cancellation removes unapproved commission and blocks cashier', async()=>{
      let created=await call('serviceInvoice',{customerId:customer.id,staffId:String(staff._id),items:[{serviceId:service.id,total:300000,performerId:String(staff._id)}]});
      const invoice=await Invoice.findById(created.id);
      const edit={id:created.id,expectedUpdatedAt:invoice!.updatedAt.toISOString(),description:'Sửa giá nhập nhầm',total:250000,reason:'Nhập sai giá'};
      await assert.rejects(operate({...employee,cashier:true},'updateInvoice',edit,randomUUID()),/Chỉ chủ spa/);
      await call('updateInvoice',edit);
      const fresh=await Invoice.findById(created.id);
      assert.equal(fresh!.total,250000);assert.equal(fresh!.serviceItems[0].total,250000);
      assert.equal(String(fresh!.performedBy),String(staff._id));
      const replacement=await call('service',{name:'Dịch vụ sửa tự động',price:180000,commission:17000});
      await call('updateInvoice',{...edit,expectedUpdatedAt:fresh!.updatedAt.toISOString(),total:180000,items:[{serviceId:replacement.id,total:180000}]});
      let changed=await Invoice.findById(created.id);
      assert.equal(String(changed!.serviceId),replacement.id);
      assert.equal(changed!.serviceItems[0].total,180000);
      assert.equal(changed!.serviceItems[0].performerId,undefined);
      assert.equal(await InvoiceLineCommission.countDocuments({spaId,invoiceId:created.id}),0);
      created=await call('serviceInvoice',{customerId:customer.id,items:[{serviceId:replacement.id,total:180000,performerId:String(staff._id)}]});
      changed=await Invoice.findById(created.id);
      assert.equal((await InvoiceLineCommission.findOne({spaId,invoiceId:created.id}))!.amount,17000);
      const commission=await InvoiceLineCommission.findOne({spaId,invoiceId:created.id});
      const cancel={id:created.id,expectedUpdatedAt:changed!.updatedAt.toISOString(),reason:'Hóa đơn trùng'};
      await assert.rejects(operate({...employee,cashier:true},'cancelInvoice',cancel,randomUUID()),/Chỉ chủ spa/);
      const key=randomUUID();await call('cancelInvoice',cancel,key);await call('cancelInvoice',cancel,key);
      assert.equal((await Invoice.findById(created.id))!.status,'CANCELLED');
      assert.equal((await InvoiceLineCommission.findById(commission!._id))!.amount,0);
      assert.ok((await InvoiceLineCommission.findById(commission!._id))!.cancelledAt);
      const customerView=await readCustomerHistory(actor,customer.id,'invoices',1);
      assert.ok(customerView.rows.some(row=>String(row._id)===created.id && row.status==='CANCELLED'));
      const audit=await Audit.findOne({spaId,action:'cancelInvoice',targetId:changed!._id});
      assert.equal(audit!.details.before.lineCommissions[0].amount,commission!.amount);
      assert.equal(audit!.details.after.status,'CANCELLED');
    });
    await t.test('mistaken invoice correction preserves the original document, retry and references',async()=>{
      const created=await call('invoice',{customerId:customer.id,serviceId:service.id});
      const original=await Invoice.findById(created.id);
      const deletion={id:created.id,expectedUpdatedAt:original!.updatedAt.toISOString(),reason:'Nhập nhầm',confirmDelete:true};
      // Owner may void an active or paid invoice once using correction entries.
      const payload=deletion;
      await assert.rejects(operate(employee,'deleteInvoice',payload,randomUUID()),/Chỉ chủ spa/);
      await assert.rejects(call('deleteInvoice',{...payload,confirmDelete:false}));
      await assert.rejects(call('deleteInvoice',{...payload,expectedUpdatedAt:original!.createdAt.toISOString().replace('2026','2020')}),/đã thay đổi/);
      const foreign=await Invoice.create({spaId:new mongoose.Types.ObjectId(),customerId:customer.id,description:'Foreign',total:0,paid:0,status:'CANCELLED'});
      extraSpaIds.push(foreign.spaId);
      await assert.rejects(call('deleteInvoice',{...payload,id:String(foreign._id),expectedUpdatedAt:foreign.updatedAt.toISOString()}),/Không tìm thấy/);
      const key=randomUUID();await call('deleteInvoice',payload,key);await call('deleteInvoice',payload,key);
      const retained=await Invoice.findById(created.id);assert.equal(retained!.status,'CANCELLED');assert.equal(retained!.total,0);
      assert.equal(await Audit.countDocuments({spaId,action:'deleteInvoice',targetId:original!._id}),1);
      assert.equal(await ActivityNotification.countDocuments({spaId,invoiceId:created.id}),0);
      assert.ok(await Customer.findById(customer.id));
      const linked=await Invoice.create({spaId,customerId:customer.id,description:'History',total:0,paid:0,status:'CANCELLED'});
      await Commission.create({spaId,invoiceId:linked._id,staffId:staff._id,customerId:customer.id,amount:0,sourceType:'INVOICE',sourceId:linked._id,earnedAt:new Date(),cancelledAt:new Date()});
      await assert.rejects(call('deleteInvoice',{...payload,id:String(linked._id),expectedUpdatedAt:linked.updatedAt.toISOString()}),(error:any)=>error.status===409);
      assert.equal((await Invoice.findById(linked._id))!.status,'CANCELLED');
    });
    await t.test('scheduled checkout is atomic, scoped and never duplicates invoices or treatment uses',async()=>{
      const createVisit=async(extra:any={})=>Appointment.create({spaId,customerId:customer.id,serviceId:service.id,serviceIds:[service.id],staffId:owner._id,startAt:new Date(Date.now()-3600_000),endAt:new Date(Date.now()-1800_000),status:'CONFIRMED',...extra});
      const base={action:'serviceInvoice',data:{staffId:actor.id,items:[{serviceId:service.id,total:350000,performerId:actor.id}]}};
      const visit=await createVisit();
      const data={customerId:customer.id,appointmentId:String(visit._id),actions:[base]};
      await assert.rejects(operate(employee,'checkout',data,randomUUID()),/thu ngân/);
      const key=randomUUID();const first=await call('checkout',data,key);const replay=await call('checkout',data,key);
      assert.equal(first.invoiceId,replay.invoiceId);
      assert.equal(await Invoice.countDocuments({spaId,appointmentId:visit._id}),1);
      assert.equal((await Appointment.findById(visit._id))!.status,'COMPLETED');
      assert.equal(await InvoiceLineCommission.countDocuments({spaId,invoiceId:first.invoiceId}),0);
      await assert.rejects(call('checkout',data),/không còn chờ|đã có hóa đơn/);
      const complete=await call('completeAppointment',{id:String(visit._id)});
      assert.equal(complete.invoiceId,first.invoiceId);
      assert.equal(await Invoice.countDocuments({spaId,appointmentId:visit._id}),1);
      const concurrent=await createVisit();
      const races=await Promise.allSettled([call('checkout',{...data,appointmentId:String(concurrent._id)}),call('checkout',{...data,appointmentId:String(concurrent._id)})]);
      assert.equal(races.filter(r=>r.status==='fulfilled').length,1);
      assert.equal(await Invoice.countDocuments({spaId,appointmentId:concurrent._id}),1);
      const bad=await createVisit();
      const invoiceCount=await Invoice.countDocuments({spaId});
      await assert.rejects(call('checkout',{...data,appointmentId:String(bad._id),actions:[base,{action:'sellPackage',data:{templateId:String(new mongoose.Types.ObjectId()),dueDate:spaDay(),gifts:[],promotion:''}}]}));
      assert.equal(await Invoice.countDocuments({spaId}),invoiceCount);
      assert.equal((await Appointment.findById(bad._id))!.status,'CONFIRMED');
      const cancelled=await createVisit({status:'CANCELLED'});
      await assert.rejects(call('checkout',{...data,appointmentId:String(cancelled._id)}),/hủy hoặc hoãn/);
      const future=await createVisit({startAt:new Date(Date.now()+3600_000),endAt:new Date(Date.now()+7200_000)});
      await assert.rejects(call('checkout',{...data,appointmentId:String(future._id)}),/Chưa tới/);
      await assert.rejects(call('checkout',{...data,appointmentId:String(new mongoose.Types.ObjectId())}),/trong spa/);
      const other=await call('customer',{name:'Other checkout customer',phone:'0900000098'});
      await assert.rejects(call('checkout',{...data,appointmentId:String(bad._id),customerId:other.id}),/đúng khách/);
      const template=await call('packageTemplate',{serviceId:service.id,name:'Checkout sessions',totalSessions:5,price:500000});
      const sale=await call('sellPackage',{customerId:customer.id,templateId:template.id,dueDate:spaDay(),gifts:[],promotion:''});
      const plan=await Treatment.findOne({spaId,invoiceId:sale.invoiceId});
      const packageVisit=await createVisit({serviceIds:[],treatmentId:plan!._id,treatmentIds:[plan!._id]});
      const packageData={customerId:customer.id,appointmentId:String(packageVisit._id),actions:[{action:'invoice',data:{serviceId:service.id,staffId:actor.id,treatments:[{treatmentId:String(plan!._id),remainingBefore:5,performerId:actor.id}]}}]};
      const usesBefore=await TreatmentUse.countDocuments({spaId});
      await assert.rejects(call('checkout',{...packageData,actions:[...packageData.actions,{action:'sellPackage',data:{templateId:String(new mongoose.Types.ObjectId()),dueDate:spaDay(),gifts:[],promotion:''}}]}));
      assert.equal((await Treatment.findById(plan!._id))!.remaining,5);
      assert.equal(await TreatmentUse.countDocuments({spaId}),usesBefore);
      assert.equal(await Invoice.countDocuments({spaId,appointmentId:packageVisit._id}),0);
      assert.equal((await Appointment.findById(packageVisit._id))!.status,'CONFIRMED');
      const packageKey=randomUUID();const result=await call('checkout',packageData,packageKey);await call('checkout',packageData,packageKey);
      assert.equal((await Treatment.findById(plan!._id))!.remaining,4);
      assert.equal(await TreatmentUse.countDocuments({spaId,appointmentId:packageVisit._id}),1);
      assert.equal((await Invoice.findById(result.invoiceId))!.total,0);
      assert.equal((await call('completeTreatmentAppointment',{id:String(packageVisit._id)})).invoiceId,result.invoiceId);
      assert.equal((await Treatment.findById(plan!._id))!.remaining,4);
      const loose=await call('serviceInvoice',{customerId:customer.id,staffId:actor.id,items:[{serviceId:service.id,total:350000,performerId:actor.id}]});
      const toLink=await createVisit();const commissionCount=await Commission.countDocuments({spaId,invoiceId:loose.invoiceId});
      await assert.rejects(operate(employee,'linkAppointmentInvoice',{appointmentId:String(toLink._id),invoiceId:loose.invoiceId,reason:'Đối chiếu'},randomUUID()),/Chỉ chủ spa/);
      const linkKey=randomUUID();const link={appointmentId:String(toLink._id),invoiceId:loose.invoiceId,reason:'Đối chiếu đúng lần làm'};
      await call('linkAppointmentInvoice',link,linkKey);await call('linkAppointmentInvoice',link,linkKey);
      assert.equal((await Appointment.findById(toLink._id))!.status,'COMPLETED');
      assert.equal(await Commission.countDocuments({spaId,invoiceId:loose.invoiceId}),commissionCount);
    });
    await t.test('owner date-only correction preserves paid and signed session history, validates books and retries',async()=>{
      const template=await call('packageTemplate',{serviceId:service.id,name:'Date-only correction',totalSessions:3,price:500000});
      const sale=await call('sellPackage',{customerId:customer.id,templateId:template.id,dueDate:spaDay(),gifts:[],promotion:''});
      const plan=await Treatment.findOne({spaId,invoiceId:sale.invoiceId});
      const visit=await call('invoice',{customerId:customer.id,serviceId:service.id,staffId:actor.id,treatments:[{treatmentId:String(plan!._id),remainingBefore:3,performerId:actor.id}],signature:signed});
      const bill=await Invoice.findById(visit.invoiceId).lean();
      const usesBefore=JSON.stringify(await TreatmentUse.find({spaId,checkoutInvoiceId:bill!._id}).lean());
      const planBefore=JSON.stringify(await Treatment.findById(plan!._id).lean());
      const commissionBefore=JSON.stringify(await Commission.find({spaId,invoiceId:bill!._id}).lean());
      const data={id:String(bill!._id),expectedUpdatedAt:bill!.updatedAt.toISOString(),issuedOn:'2000-01-02',reason:'Sửa ngày nhập nhầm'};
      await assert.rejects(operate(employee,'correctInvoiceDate',data,randomUUID()),/Chỉ chủ spa/);
      await assert.rejects(call('correctInvoiceDate',{...data,issuedOn:'2026-02-30'}),/Ngày không hợp lệ/);
      await assert.rejects(call('correctInvoiceDate',{...data,issuedOn:'2999-01-01'}),/tương lai/);
      await assert.rejects(call('correctInvoiceDate',{...data,total:999}));
      await Day.create({spaId,day:'2000-01-01',opening:0,status:'CLOSED'});
      await assert.rejects(call('correctInvoiceDate',{...data,issuedOn:'2000-01-01'}),/đã chốt sổ/);
      const key=randomUUID();await call('correctInvoiceDate',data,key);await call('correctInvoiceDate',data,key);
      const fresh=await Invoice.findById(bill!._id).lean();
      assert.equal(spaDay(fresh!.createdAt),'2000-01-02');
      assert.equal(fresh!.recordedAt.toISOString(),bill!.recordedAt.toISOString());
      const unchanged=(row:any)=>Object.fromEntries(Object.entries(row).filter(([key])=>!['createdAt','updatedAt','recordedAt'].includes(key)));
      assert.deepEqual(unchanged(fresh),unchanged(bill));
      assert.equal(JSON.stringify(await TreatmentUse.find({spaId,checkoutInvoiceId:bill!._id}).lean()),usesBefore);
      assert.equal(JSON.stringify(await Treatment.findById(plan!._id).lean()),planBefore);
      assert.equal(JSON.stringify(await Commission.find({spaId,invoiceId:bill!._id}).lean()),commissionBefore);
      assert.equal(await Audit.countDocuments({spaId,action:'correctInvoiceDate',targetId:bill!._id}),1);
      await assert.rejects(call('correctInvoiceDate',data),/đã thay đổi/);
      await Day.create({spaId,day:'2000-01-02',opening:0,status:'CLOSED'});
      await assert.rejects(call('correctInvoiceDate',{...data,expectedUpdatedAt:fresh!.updatedAt.toISOString(),issuedOn:spaDay()}),/đã chốt sổ/);
      const paid=await call('serviceInvoice',{customerId:customer.id,staffId:actor.id,items:[{serviceId:service.id,total:350000,performerId:actor.id}]});
      await call('payment',{invoiceId:paid.invoiceId,amount:350000,method:'CASH',receivedConfirmation:true,note:'Test thực nhận'});
      const paidBefore=await Invoice.findById(paid.invoiceId).lean();
      const payments=JSON.stringify(await Payment.find({spaId,invoiceId:paid.invoiceId}).lean());
      const cash=JSON.stringify(await CashEntry.find({spaId}).lean());
      await call('correctInvoiceDate',{id:paid.invoiceId,expectedUpdatedAt:paidBefore!.updatedAt.toISOString(),issuedOn:'2000-01-03',reason:'Chỉ sửa ngày hóa đơn'});
      const paidAfter=await Invoice.findById(paid.invoiceId).lean();
      assert.deepEqual(unchanged(paidAfter),unchanged(paidBefore));
      assert.equal(JSON.stringify(await Payment.find({spaId,invoiceId:paid.invoiceId}).lean()),payments);
      assert.equal(JSON.stringify(await CashEntry.find({spaId}).lean()),cash);
    });
    await t.test('explicit receipt date correction requires open books, preserves money and retries once',async()=>{
      const sale=await call('serviceInvoice',{customerId:customer.id,staffId:actor.id,items:[{serviceId:service.id,total:350000,performerId:actor.id}]});
      await call('payment',{invoiceId:sale.invoiceId,amount:150000,method:'CASH',receivedConfirmation:true,note:'Actual receipt'});
      await call('payment',{invoiceId:sale.invoiceId,amount:200000,method:'BANK_TRANSFER',receivedConfirmation:true,note:'Actual receipt'});
      const before=await Invoice.findById(sale.invoiceId).lean();
      const payments=await Payment.find({spaId,invoiceId:sale.invoiceId}).lean();const ids=payments.map(p=>p.receiptId);
      const cashBefore=await CashEntry.find({spaId,_id:{$in:ids}}).lean();
      const input={id:sale.invoiceId,expectedUpdatedAt:before!.updatedAt.toISOString(),issuedOn:'2000-01-04',reason:'Forgot to enter yesterday',adjustPaymentDates:true};
      await assert.rejects(operate(employee,'correctInvoiceDate',input,randomUUID()),/Chỉ chủ spa/);
      await assert.rejects(call('correctInvoiceDate',input),/chưa mở/);
      assert.equal(spaDay((await Invoice.findById(sale.invoiceId))!.createdAt),spaDay(before!.createdAt));
      await Day.create({spaId,day:input.issuedOn,opening:0,status:'CLOSED'});
      await assert.rejects(call('correctInvoiceDate',input),/đã chốt sổ/);
      await Day.updateOne({spaId,day:input.issuedOn},{$set:{status:'OPEN'}});
      await call('correctInvoiceDate',{...input,adjustPaymentDates:false});
      input.expectedUpdatedAt=(await Invoice.findById(sale.invoiceId))!.updatedAt.toISOString();
      const revision=(await Day.findOne({spaId,day:spaDay()}))!.revision;
      const key=randomUUID();await call('correctInvoiceDate',input,key);await call('correctInvoiceDate',input,key);
      const after=await Invoice.findById(sale.invoiceId).lean();assert.equal(after!.paid,before!.paid);assert.equal(after!.total,before!.total);
      assert.deepEqual(await Payment.find({spaId,invoiceId:sale.invoiceId}).lean(),payments);
      const receipts=await CashEntry.find({spaId,_id:{$in:ids}}).lean();
      assert.equal(receipts.reduce((sum,r)=>sum+(r.day===input.issuedOn?r.amount:0),0),350000);
      assert.equal(receipts.filter(r=>r.day===spaDay()).length,0);
      for(const original of cashBefore) assert.equal(receipts.find(r=>String(r._id)===String(original._id))!.createdAt.toISOString(),original.createdAt.toISOString());
      assert.equal((await Day.findOne({spaId,day:spaDay()}))!.revision,revision+1);
      assert.equal((await Day.findOne({spaId,day:input.issuedOn}))!.revision,1);
      const audit=await Audit.findOne({spaId,targetId:before!._id,'details.adjustPaymentDates':true}).lean();assert.equal(audit!.details.receiptChanges.length,2);
    });
    await t.test('owner edits untouched invoices and linked package atomically; history, stale writes and staff are protected', async()=>{
      const template=await call('packageTemplate',{serviceId:service.id,name:'Gói sửa test',totalSessions:5,price:500000});
      const sale=await call('sellPackage',{customerId:customer.id,templateId:template.id,dueDate:spaDay(),gifts:[],promotion:''});
      const invoice=await Invoice.findById(sale.invoiceId);
      const payload={id:String(invoice!._id),expectedUpdatedAt:invoice!.updatedAt.toISOString(),description:'Gói đã sửa',total:600000,packageName:'Liệu trình đã sửa',packageType:'SESSIONS',totalSessions:8,reason:'Nhập nhầm số buổi'};
      await assert.rejects(operate(employee,'updateInvoice',payload,randomUUID()),/Chỉ chủ spa/);
      const originalRecordedAt=invoice!.recordedAt;
      const originalCreatedAt=invoice!.createdAt;
      const issuedOn=spaDay(new Date(Date.now()-86400_000));
      Object.assign(payload,{issuedOn});
      await assert.rejects(call('updateInvoice',{...payload,issuedOn:'2026-02-30'}),/Ngày không hợp lệ/);
      await assert.rejects(call('updateInvoice',{...payload,issuedOn:'2999-01-01'}),/tương lai/);
      assert.equal((await Invoice.findById(invoice!._id))!.createdAt.toISOString(),originalCreatedAt.toISOString());
      const key=randomUUID();await call('updateInvoice',payload,key);await call('updateInvoice',payload,key);
      const datedInvoice=await Invoice.findById(invoice!._id);
      assert.equal(datedInvoice!.createdAt.toISOString(),new Date(issuedOn+'T12:00:00+07:00').toISOString());
      assert.equal(datedInvoice!.recordedAt.toISOString(),originalRecordedAt.toISOString());
      assert.equal((await Invoice.findById(invoice!._id))!.total,600000);
      const plan=await Treatment.findOne({spaId,invoiceId:invoice!._id});assert.equal(plan!.remaining,8);assert.equal(plan!.name,'Liệu trình đã sửa');
      assert.equal(await Audit.countDocuments({spaId,action:'updateInvoice',targetId:invoice!._id}),1);
      await assert.rejects(call('updateInvoice',payload),/đã thay đổi/);
      const fresh=await Invoice.findById(invoice!._id);
      await Payment.create({spaId,invoiceId:invoice!._id,amount:1,receiptId:new mongoose.Types.ObjectId(),reversed:true});
      await assert.rejects(call('updateInvoice',{...payload,expectedUpdatedAt:fresh!.updatedAt.toISOString(),total:700000}),/lịch sử giao dịch/);
      assert.equal((await Invoice.findById(invoice!._id))!.total,600000);assert.equal((await Treatment.findById(plan!._id))!.remaining,8);
      const second=await call('sellPackage',{customerId:customer.id,templateId:template.id,dueDate:spaDay(),gifts:[],promotion:''});
      const secondInvoice=await Invoice.findById(second.invoiceId);
      const secondPayload={...payload,id:String(secondInvoice!._id),expectedUpdatedAt:secondInvoice!.updatedAt.toISOString()};
      const secondPlan=await Treatment.findOne({spaId,invoiceId:secondInvoice!._id});
      await assert.rejects(call('updateInvoice',{...secondPayload,packageType:'TIME',totalSessions:undefined,durationMonths:24,startsOn:'2026-02-30'}),/không hợp lệ/);
      assert.equal((await Treatment.findById(secondPlan!._id))!.remaining,5);
      assert.equal(await Audit.countDocuments({spaId,action:'updateInvoice',targetId:secondInvoice!._id}),0);
      await call('updateInvoice',{...secondPayload,packageType:'TIME',totalSessions:undefined,durationMonths:24,startsOn:spaDay()});
      const timePlan=await Treatment.findById(secondPlan!._id);assert.equal(timePlan!.packageType,'TIME');assert.equal(timePlan!.remaining,undefined);assert.equal(timePlan!.durationMonths,24);
      await Commission.create({spaId,staffId:staff._id,staffName:'Staff',serviceId:service.id,customerId:customer.id,invoiceId:secondInvoice!._id,sourceType:'INVOICE',sourceId:secondInvoice!._id,amount:0,earnedAt:new Date()});
      const secondFresh=await Invoice.findById(secondInvoice!._id);
      await assert.rejects(call('updateInvoice',{...secondPayload,expectedUpdatedAt:secondFresh!.updatedAt.toISOString()}),/đã có hoa hồng, không thể sửa trực tiếp/);
      const other=await Spa.create({name:'Edit isolation'});extraSpaIds.push(other._id);
      const foreign=await Invoice.create({spaId:other._id,customerId:new mongoose.Types.ObjectId(),description:'foreign',total:1,paid:0,kind:'SERVICE'});
      await assert.rejects(call('updateInvoice',{id:String(foreign._id),expectedUpdatedAt:foreign.updatedAt.toISOString(),description:'bad',total:2,reason:'test'}),/Không tìm thấy/);
    });
    await t.test('salary privacy: staff including cashier see only themselves; other employee filters return 403',async()=>{
      const colleague=await User.create({spaId,name:'Private salary colleague',email:`${randomUUID()}@example.test`,passwordHash:hashPassword(randomUUID()),role:'STAFF',baseSalary:9876543});
      const query=payrollQuery(new URLSearchParams({month:spaDay().slice(0,7),view:'salary'}));
      for(const cashier of [false,true]) {
        const result=await readPayroll({...employee,cashier},query);
        assert.equal(result.total,1);assert.equal(result.rows.length,1);
        assert.ok(result.rows.every(r=>String(r.staffId)===employee.id));
        assert.ok(result.people.every(p=>String(p._id)===employee.id));
        assert.ok(!JSON.stringify(result).includes('Private salary colleague'));
        await assert.rejects(readPayroll({...employee,cashier},{...query,employee:String(colleague._id)}),(e:any)=>e.status===403);
      }
      const management=await readPayroll(actor,{...query,employee:String(colleague._id)});
      assert.equal(management.rows[0].baseSalary,9876543);
    });
    await t.test('arrival bookings allow shared times and preserve transactional retries', async () => {
      const publicSpa = await Spa.create({ name: 'Public booking fixture', publicEnabled: true });
      extraSpaIds.push(publicSpa._id);
      const otherPublicSpa = await Spa.create({ name: 'Other active public spa', active: true, publicEnabled: true });
      extraSpaIds.push(otherPublicSpa._id);
      const scope = { spaId: publicSpa._id };
      const otherScope = { spaId: otherPublicSpa._id };
      const person = await User.create({ ...scope, name: 'Only staff', email: `${randomUUID()}@example.test`, passwordHash: hashPassword(randomUUID()), role: 'OWNER' });
      await Control.create({ ...scope, revision: 0 });
      const svc = await Service.create({ ...scope, name: 'Service', price: 100000, duration: 60, active: true });
      await User.create({ ...otherScope, name: 'Other spa owner', email: `${randomUUID()}@example.test`, passwordHash: hashPassword(randomUUID()), role: 'OWNER' });
      await Control.create({ ...otherScope, revision: 0 });
      const otherSvc = await Service.create({ ...otherScope, name: 'Other spa service', price: 150000, duration: 60, active: true });
      const previousPublicSpa = process.env.PUBLIC_SPA_ID;
      process.env.PUBLIC_SPA_ID = String(publicSpa._id);
      try {
        const day = spaDay(new Date(Date.now() + 86400000));
        const atHour = (hour: number) => `${day}T${hour}:00:00+07:00`;
        const requests = ['0912345678', '0912345679'].map(phone => ({ key: randomUUID(), data: { serviceId: String(svc._id), name: 'Guest', phone, startAt: atHour(10) } }));
        const results = await Promise.allSettled(requests.map(r => reservePublicBooking(r.data, null, r.key)));
        assert.equal(results.filter(r => r.status === 'fulfilled').length, 2);
        assert.equal(await Appointment.countDocuments(scope), 2);
        assert.equal(await Customer.countDocuments(scope), 2);
        assert.equal(await Audit.countDocuments(scope), 2);
        assert.equal(await Idempotency.countDocuments(scope), 2);
        const index = results.findIndex(r => r.status === 'fulfilled');
        const winner = (results[index] as PromiseFulfilledResult<any>).value;
        assert.deepEqual(await reservePublicBooking(requests[index].data, null, requests[index].key), winner);
        assert.equal(await Notification.countDocuments({ ...scope, userId: person._id }), 2);
        const notification = await Notification.findOne({ ...scope, appointmentId: winner.appointmentId });
        assert.equal(String(notification!.appointmentId), winner.appointmentId);
        assert.equal(notification!.url, `/workspace/appointments?search=${winner.appointmentId}`);
        await assert.rejects(reservePublicBooking({ ...requests[index].data, startAt: atHour(11) }, null, requests[index].key), (e: any) => e.status === 409);
        await reservePublicBooking({ ...requests[index].data, startAt: `${day}T10:30:00+07:00` }, null, randomUUID());
        await reservePublicBooking({ ...requests[index].data, startAt: atHour(11) }, null, randomUUID());
        await Appointment.updateOne({ ...scope, _id: winner.appointmentId }, { status: 'POSTPONED' });
        const replacement = await reservePublicBooking(requests[index].data, null, randomUUID());
        await Appointment.updateOne({ ...scope, _id: replacement!.appointmentId }, { status: 'CANCELLED' });
        await reservePublicBooking(requests[index].data, null, randomUUID());
        const cust = await Customer.findOne(scope);
        const publicActor: Actor = { id: String(person._id), spaId: String(publicSpa._id), name: person.name, role: 'OWNER', cashier: false };
        const race = await Promise.allSettled([
          reservePublicBooking({ ...requests[index].data, startAt: atHour(12) }, null, randomUUID()),
          operate(publicActor, 'appointment', { serviceId: String(svc._id), customerId: String(cust!._id), staffId: String(person._id), startAt: atHour(12) }, randomUUID()),
        ]);
        assert.equal(race.filter(r => r.status === 'fulfilled').length, 2);
        assert.equal(await Appointment.countDocuments({ ...scope, status: 'CONFIRMED', startAt: new Date(atHour(12)) }), 2);
        const secondStaff = await User.create({ ...scope, name: 'Available staff', email: `${randomUUID()}@example.test`, passwordHash: hashPassword(randomUUID()), role: 'STAFF' });
        const parallelVisit = await reservePublicBooking(requests[index].data, null, randomUUID());
        assert.equal(String((await Appointment.findById(parallelVisit!.appointmentId))!.staffId), String(person._id));
        void secondStaff;

        const controlABefore = (await Control.findOne(scope).lean())!.revision;
        const appointmentsABefore = await Appointment.countDocuments(scope);
        await assert.rejects(
          reservePublicBooking({ serviceId: String(otherSvc._id), name: 'Foreign guest', phone: '0988888888', startAt: atHour(13) }, null, randomUUID()),
          (e: any) => e.status === 404,
        );
        await assert.rejects(
          reservePublicBooking({ serviceIds: [String(svc._id), String(otherSvc._id)], name: 'Mixed guest', phone: '0977777777', startAt: atHour(13) }, null, randomUUID()),
          (e: any) => e.status === 404,
        );
        assert.equal((await Control.findOne(otherScope).lean())!.revision, 0);
        assert.equal(await Customer.countDocuments(otherScope), 0);
        assert.equal(await Appointment.countDocuments(otherScope), 0);
        assert.equal(await Audit.countDocuments(otherScope), 0);
        assert.equal(await Notification.countDocuments(otherScope), 0);
        assert.equal(await Idempotency.countDocuments(otherScope), 0);
        assert.equal((await Control.findOne(scope).lean())!.revision, controlABefore);
        assert.equal(await Appointment.countDocuments(scope), appointmentsABefore);

        await Spa.updateOne({ _id: publicSpa._id }, { $set: { publicEnabled: false } });
        await assert.rejects(
          reservePublicBooking({ serviceId: String(svc._id), name: 'Disabled guest', phone: '0966666666', startAt: atHour(13) }, null, randomUUID()),
          (e: any) => e.status === 403,
        );
        await Spa.updateOne({ _id: publicSpa._id }, { $set: { publicEnabled: true } });

        const adminUser = await PlatformAdmin.create({
          name: 'Public booking lock race admin',
          email: `${randomUUID()}@example.test`,
          role: 'PLATFORM_ADMIN',
          active: true,
          passwordHash: hashPassword(randomUUID()),
        });
        const raceAdmin: PlatformActor = { id: String(adminUser._id), name: adminUser.name, role: 'PLATFORM_ADMIN' };
        const deferredSignal = () => {
          let resolve!: () => void;
          const promise = new Promise<void>(res => { resolve = res; });
          return { promise, resolve };
        };
        const pauseOnceAfterFindOne = <M extends { findOne: (...args: any[]) => any }>(
          model: M,
          match: (args: any[]) => boolean,
        ) => {
          const original = model.findOne;
          const entered = deferredSignal();
          const proceed = deferredSignal();
          let triggered = false;
          (model as any).findOne = function (this: any, ...args: any[]) {
            const query = original.apply(this, args);
            if (!triggered && match(args)) {
              const originalThen = query.then.bind(query);
              query.then = (onFulfilled: any, onRejected: any) =>
                originalThen(async (doc: any) => {
                  if (!triggered) {
                    triggered = true;
                    entered.resolve();
                    await proceed.promise;
                  }
                  return doc;
                }, onRejected).then(onFulfilled, onRejected);
            }
            return query;
          };
          return {
            entered: entered.promise,
            release: () => proceed.resolve(),
            restore: () => { model.findOne = original; },
          };
        };
        try {
          // 1a. Controlled Order A (setSpaStatus active=false commits first while booking already passed publicSpaScope/Service).
          const lockOrderABefore = await Appointment.countDocuments(scope);
          const lockOrderAKey = randomUUID();
          const lockBookingPause = pauseOnceAfterFindOne(
            Service,
            args => String(args[0]?._id) === String(svc._id) && String(args[0]?.spaId) === String(publicSpa._id),
          );
          try {
            const bookingPromise = reservePublicBooking(
              { serviceId: String(svc._id), name: 'Lock order A guest', phone: '0944444441', startAt: atHour(14) },
              null,
              lockOrderAKey,
            );
            void bookingPromise.catch(() => {});
            await lockBookingPause.entered;
            const lockResult = await platformSpaOperation(raceAdmin, 'setSpaStatus', { spaId: String(publicSpa._id), active: false }, randomUUID());
            assert.equal(lockResult.ok, true);
            assert.equal((await Spa.findById(publicSpa._id))!.active, false);
            lockBookingPause.release();
            await assert.rejects(bookingPromise, (e: any) => e.status === 403);
            assert.equal(await Customer.countDocuments({ ...scope, phone: '0944444441' }), 0);
            assert.equal(await Appointment.countDocuments(scope), lockOrderABefore);
            assert.equal(await Idempotency.countDocuments({ ...scope, key: lockOrderAKey }), 0);
          } finally {
            lockBookingPause.release();
            lockBookingPause.restore();
          }

          // 1b. Controlled Order B (booking commits first while setSpaStatus tx is open before Control lock; then lock revokes sessions and skips pending notifications).
          await platformSpaOperation(raceAdmin, 'setSpaStatus', { spaId: String(publicSpa._id), active: true }, randomUUID());
          await Session.create({
            spaId: publicSpa._id,
            userId: person._id,
            tokenHash: randomUUID(),
            expiresAt: new Date(Date.now() + 60000),
          });
          const lockOrderBBefore = await Appointment.countDocuments(scope);
          const lockOrderBKey = randomUUID();
          const adminLockKey = randomUUID();
          const adminLockPause = pauseOnceAfterFindOne(
            PlatformRequest,
            args => String(args[0]?.actorId) === raceAdmin.id && args[0]?.key === adminLockKey,
          );
          try {
            const adminLockPromise = platformSpaOperation(raceAdmin, 'setSpaStatus', { spaId: String(publicSpa._id), active: false }, adminLockKey);
            void adminLockPromise.catch(() => {});
            await adminLockPause.entered;
            const committedBooking = await reservePublicBooking(
              { serviceId: String(svc._id), name: 'Lock order B guest', phone: '0944444442', startAt: atHour(14) },
              null,
              lockOrderBKey,
            );
            assert.ok(committedBooking!.appointmentId);
            assert.equal(await Customer.countDocuments({ ...scope, phone: '0944444442' }), 1);
            assert.equal(await Appointment.countDocuments(scope), lockOrderBBefore + 1);
            assert.equal(await Idempotency.countDocuments({ ...scope, key: lockOrderBKey }), 1);
            assert.ok((await Session.countDocuments(scope)) >= 1);
            assert.ok((await Notification.countDocuments({ ...scope, appointmentId: committedBooking!.appointmentId, pushState: 'PENDING' })) >= 1);
            adminLockPause.release();
            const adminLockResult = await adminLockPromise;
            assert.equal(adminLockResult.ok, true);
            assert.equal((await Spa.findById(publicSpa._id))!.active, false);
            assert.equal(await Session.countDocuments(scope), 0);
            assert.equal(await Notification.countDocuments({ ...scope, appointmentId: committedBooking!.appointmentId, pushState: 'PENDING' }), 0);
            assert.ok((await Notification.countDocuments({ ...scope, appointmentId: committedBooking!.appointmentId, pushState: 'SKIPPED' })) >= 1);
          } finally {
            adminLockPause.release();
            adminLockPause.restore();
          }

          // 1c. Unscripted concurrent race (setSpaStatus active=false vs reservePublicBooking).
          await platformSpaOperation(raceAdmin, 'setSpaStatus', { spaId: String(publicSpa._id), active: true }, randomUUID());
          await Session.create({
            spaId: publicSpa._id,
            userId: person._id,
            tokenHash: randomUUID(),
            expiresAt: new Date(Date.now() + 60000),
          });
          const appointmentsBeforeLockRace = await Appointment.countDocuments(scope);
          const lockRaceKey = randomUUID();
          const [lockOutcome, bookingOutcome] = await Promise.allSettled([
            platformSpaOperation(raceAdmin, 'setSpaStatus', { spaId: String(publicSpa._id), active: false }, randomUUID()),
            reservePublicBooking({ serviceId: String(svc._id), name: 'Lock race guest', phone: '0944444444', startAt: atHour(14) }, null, lockRaceKey),
          ]);
          assert.equal(lockOutcome.status, 'fulfilled');
          assert.equal((await Spa.findById(publicSpa._id))!.active, false);
          assert.equal(await Session.countDocuments(scope), 0);
          assert.equal(await Notification.countDocuments({ ...scope, pushState: 'PENDING' }), 0);
          if (bookingOutcome.status === 'rejected') {
            assert.equal((bookingOutcome.reason as any)?.status, 403);
            assert.equal(await Customer.countDocuments({ ...scope, phone: '0944444444' }), 0);
            assert.equal(await Appointment.countDocuments(scope), appointmentsBeforeLockRace);
            assert.equal(await Idempotency.countDocuments({ ...scope, key: lockRaceKey }), 0);
          } else {
            assert.equal(await Customer.countDocuments({ ...scope, phone: '0944444444' }), 1);
            assert.equal(await Appointment.countDocuments(scope), appointmentsBeforeLockRace + 1);
            assert.equal(await Idempotency.countDocuments({ ...scope, key: lockRaceKey }), 1);
            assert.equal(await Notification.countDocuments({ ...scope, appointmentId: bookingOutcome.value!.appointmentId, pushState: 'PENDING' }), 0);
            assert.ok((await Notification.countDocuments({ ...scope, appointmentId: bookingOutcome.value!.appointmentId, pushState: 'SKIPPED' })) >= 1);
          }
          const lockedBlockedKey = randomUUID();
          const lockedAppointments = await Appointment.countDocuments(scope);
          await assert.rejects(
            reservePublicBooking({ serviceId: String(svc._id), name: 'After lock guest', phone: '0933333333', startAt: atHour(14) }, null, lockedBlockedKey),
            (e: any) => e.status === 403,
          );
          assert.equal(await Customer.countDocuments({ ...scope, phone: '0933333333' }), 0);
          assert.equal(await Appointment.countDocuments(scope), lockedAppointments);
          assert.equal(await Idempotency.countDocuments({ ...scope, key: lockedBlockedKey }), 0);

          // 2a. Controlled Order A (updateSpa publicEnabled=false commits first while booking already passed publicSpaScope/Service).
          await platformSpaOperation(raceAdmin, 'setSpaStatus', { spaId: String(publicSpa._id), active: true }, randomUUID());
          const disableOrderABefore = await Appointment.countDocuments(scope);
          const disableOrderAKey = randomUUID();
          const disableBookingPause = pauseOnceAfterFindOne(
            Service,
            args => String(args[0]?._id) === String(svc._id) && String(args[0]?.spaId) === String(publicSpa._id),
          );
          try {
            const bookingPromise = reservePublicBooking(
              { serviceId: String(svc._id), name: 'Disable order A guest', phone: '0922222221', startAt: atHour(15) },
              null,
              disableOrderAKey,
            );
            void bookingPromise.catch(() => {});
            await disableBookingPause.entered;
            await platformSpaOperation(
              raceAdmin,
              'updateSpa',
              { spaId: String(publicSpa._id), name: 'Public booking fixture', slug: `public-race-${randomUUID().slice(0, 12)}`, publicEnabled: false },
              randomUUID(),
            );
            assert.equal((await Spa.findById(publicSpa._id))!.publicEnabled, false);
            disableBookingPause.release();
            await assert.rejects(bookingPromise, (e: any) => e.status === 403);
            assert.equal(await Customer.countDocuments({ ...scope, phone: '0922222221' }), 0);
            assert.equal(await Appointment.countDocuments(scope), disableOrderABefore);
            assert.equal(await Idempotency.countDocuments({ ...scope, key: disableOrderAKey }), 0);
          } finally {
            disableBookingPause.release();
            disableBookingPause.restore();
          }

          // 2b. Controlled Order B (booking commits first while updateSpa tx is open before Control lock).
          await platformSpaOperation(
            raceAdmin,
            'updateSpa',
            { spaId: String(publicSpa._id), name: 'Public booking fixture', slug: `public-race-${randomUUID().slice(0, 12)}`, publicEnabled: true },
            randomUUID(),
          );
          const disableOrderBBefore = await Appointment.countDocuments(scope);
          const disableOrderBKey = randomUUID();
          const adminDisableKey = randomUUID();
          const adminDisablePause = pauseOnceAfterFindOne(
            PlatformRequest,
            args => String(args[0]?.actorId) === raceAdmin.id && args[0]?.key === adminDisableKey,
          );
          try {
            const adminDisablePromise = platformSpaOperation(
              raceAdmin,
              'updateSpa',
              { spaId: String(publicSpa._id), name: 'Public booking fixture', slug: `public-race-${randomUUID().slice(0, 12)}`, publicEnabled: false },
              adminDisableKey,
            );
            void adminDisablePromise.catch(() => {});
            await adminDisablePause.entered;
            const committedBooking = await reservePublicBooking(
              { serviceId: String(svc._id), name: 'Disable order B guest', phone: '0922222223', startAt: atHour(15) },
              null,
              disableOrderBKey,
            );
            assert.ok(committedBooking!.appointmentId);
            assert.equal(await Customer.countDocuments({ ...scope, phone: '0922222223' }), 1);
            assert.equal(await Appointment.countDocuments(scope), disableOrderBBefore + 1);
            assert.equal(await Idempotency.countDocuments({ ...scope, key: disableOrderBKey }), 1);
            adminDisablePause.release();
            const adminDisableResult = await adminDisablePromise;
            assert.equal(adminDisableResult.ok, true);
            assert.equal((await Spa.findById(publicSpa._id))!.publicEnabled, false);
          } finally {
            adminDisablePause.release();
            adminDisablePause.restore();
          }

          // 2c. Unscripted concurrent race (updateSpa publicEnabled=false vs reservePublicBooking).
          await platformSpaOperation(
            raceAdmin,
            'updateSpa',
            { spaId: String(publicSpa._id), name: 'Public booking fixture', slug: `public-race-${randomUUID().slice(0, 12)}`, publicEnabled: true },
            randomUUID(),
          );
          const appointmentsBeforeDisableRace = await Appointment.countDocuments(scope);
          const disableRaceKey = randomUUID();
          const [disableOutcome, publicBookingOutcome] = await Promise.allSettled([
            platformSpaOperation(
              raceAdmin,
              'updateSpa',
              { spaId: String(publicSpa._id), name: 'Public booking fixture', slug: `public-race-${randomUUID().slice(0, 12)}`, publicEnabled: false },
              randomUUID(),
            ),
            reservePublicBooking({ serviceId: String(svc._id), name: 'Public disable race guest', phone: '0922222222', startAt: atHour(15) }, null, disableRaceKey),
          ]);
          assert.equal(disableOutcome.status, 'fulfilled');
          assert.equal((await Spa.findById(publicSpa._id))!.publicEnabled, false);
          if (publicBookingOutcome.status === 'rejected') {
            assert.equal((publicBookingOutcome.reason as any)?.status, 403);
            assert.equal(await Customer.countDocuments({ ...scope, phone: '0922222222' }), 0);
            assert.equal(await Appointment.countDocuments(scope), appointmentsBeforeDisableRace);
            assert.equal(await Idempotency.countDocuments({ ...scope, key: disableRaceKey }), 0);
          } else {
            assert.equal(await Customer.countDocuments({ ...scope, phone: '0922222222' }), 1);
            assert.equal(await Appointment.countDocuments(scope), appointmentsBeforeDisableRace + 1);
            assert.equal(await Idempotency.countDocuments({ ...scope, key: disableRaceKey }), 1);
          }
          const disabledBlockedKey = randomUUID();
          const disabledAppointments = await Appointment.countDocuments(scope);
          await assert.rejects(
            reservePublicBooking({ serviceId: String(svc._id), name: 'After disable guest', phone: '0911111111', startAt: atHour(15) }, null, disabledBlockedKey),
            (e: any) => e.status === 403,
          );
          assert.equal(await Customer.countDocuments({ ...scope, phone: '0911111111' }), 0);
          assert.equal(await Appointment.countDocuments(scope), disabledAppointments);
          assert.equal(await Idempotency.countDocuments({ ...scope, key: disabledBlockedKey }), 0);
        } finally {
          await PlatformAudit.deleteMany({ actorId: raceAdmin.id });
          await PlatformRequest.deleteMany({ actorId: raceAdmin.id });
          await PlatformAdmin.deleteOne({ _id: raceAdmin.id });
        }

        delete process.env.PUBLIC_SPA_ID;
        await assert.rejects(
          reservePublicBooking({ serviceId: String(svc._id), name: 'Unconfigured guest', phone: '0955555555', startAt: atHour(13) }, null, randomUUID()),
          (e: any) => e.status === 403,
        );
      } finally {
        if (previousPublicSpa === undefined) delete process.env.PUBLIC_SPA_ID;
        else process.env.PUBLIC_SPA_ID = previousPublicSpa;
      }
    });
    await assert.rejects(call('customer', { name: 'Duplicate', phone: '+84 900 000 000' }), /Số điện thoại đã tồn tại/);
    await call('updateCustomer', { id: customer.id, name: 'Updated', phone: '0900000000' });
    await call('updateService', { id: service.id, name: 'Updated service', price: 350000, duration: 60 });
    await assert.rejects(operate(employee, 'updateService', { id: service.id, name: 'Denied', price: 1, duration: 5 }, randomUUID()));
    await t.test('staff phone login accepts a unique fixture identity and rejects normalized duplicates',()=>staffPhoneIntegration(actor));
    await call('updateUser', { id: String(staff._id), name: 'Updated staff', phone: await availableFixtureStaffPhone(), cashier: false });
    await call('userStatus', { id: String(staff._id), active: false });
    await assert.rejects(operate(employee, 'customer', { name: 'Denied', phone: '0911111111' }, randomUUID()));
    await call('userStatus', { id: String(staff._id), active: true });
    await assert.rejects(call('userStatus', { id: actor.id, active: false }));
    const statusService=await call('service',{name:'Service status isolation',price:350000,duration:60});
    await call('serviceStatus', { id: statusService.id, active: false });
    await assert.rejects(call('invoice', { customerId: customer.id, serviceId: statusService.id }));
    await call('serviceStatus', { id: statusService.id, active: true });
    // Arrival-only scheduling preserves postponed history and authorization without interval blocking.
    const cashBeforeAppointmentChanges=await CashEntry.countDocuments({spaId});
    const at = (hours: number) => {
      if (hours < 0) return new Date(Date.now() + hours * 3600000).toISOString();
      const day = spaDay(new Date(Date.now() + Math.floor(hours / 24) * 86400000));
      return new Date(`${day}T${String(9 + hours % 12).padStart(2, '0')}:00:00+07:00`).toISOString();
    };
    const firstTime = at(24), laterTime = at(27);
    const bookingData = { customerId: customer.id, serviceId: service.id, staffId: String(staff._id) };
    const a = await call('appointment', { ...bookingData, startAt: firstTime });
    await assert.rejects(call('appointmentStatus', { id: a.id, status: 'POSTPONED' }), /Cần lý do/);
    // Use a real second STAFF to test authorization; operate reloads DB roles.
    const other = await User.create({ spaId, name: 'Other', email: randomUUID() + '@example.test', passwordHash: hashPassword(randomUUID()), role: 'STAFF' });
    await assert.rejects(operate({ ...employee, id: String(other._id) }, 'rescheduleAppointment', { id: a.id, staffId: String(other._id), startAt: laterTime, reason: 'Wrong staff' }, randomUUID()));
    await call('appointmentStatus', { id: a.id, status: 'POSTPONED', reason: 'Khách đến muộn' });
    assert.equal((await Appointment.findById(a.id))!.status, 'POSTPONED');
    const b = await call('appointment', { ...bookingData, startAt: firstTime });
    const simultaneous = await call('appointment', { ...bookingData, startAt: firstTime });
    assert.equal((await Appointment.findById(simultaneous.id))!.endAt, undefined);
    assert.equal((await Appointment.findById(a.id))!.status, 'POSTPONED');
    await assert.rejects(call('rescheduleAppointment', { id: a.id, staffId: bookingData.staffId, startAt: at(-1), reason: 'Past' }));
    await call('updateService', { id: service.id, name: 'Updated service', price: 350000, duration: 90 });
    const moveKey = randomUUID();
    const move = { id: a.id, staffId: bookingData.staffId, startAt: laterTime, reason: 'Khách đổi giờ' };
    const moved = await Promise.all([call('rescheduleAppointment', move, moveKey), call('rescheduleAppointment', move, moveKey)]);
    assert.equal(moved[0].id, moved[1].id);
    assert.ok(moved[0].replacementAppointmentId);
    assert.notEqual(moved[0].replacementAppointmentId, a.id);
    const old = (await Appointment.findById(a.id))!;
    assert.equal(old.status, 'POSTPONED');
    assert.equal(old.startAt.toISOString(), firstTime);
    const saved = (await Appointment.findById(moved[0].replacementAppointmentId))!;
    assert.equal(String(saved.rescheduledFromId), a.id);
    assert.equal(await Appointment.countDocuments({ spaId, rescheduledFromId: a.id }), 1);
    await assert.rejects(call('rescheduleAppointment', move), /đã được xếp lại/);
    assert.equal(saved.status, 'CONFIRMED');
    assert.equal(saved.startAt.toISOString(), laterTime);
    assert.equal(saved.endAt, undefined);
    const history = (await Audit.findOne({ spaId, action: 'rescheduleAppointment', targetId: a.id }))!;
    assert.equal(new Date(history.details.before.startAt).toISOString(), firstTime);
    assert.equal(history.details.after.status, 'POSTPONED');
    assert.equal(history.details.replacementAppointmentId, String(saved._id));
    assert.equal(await Audit.countDocuments({ spaId, action: 'rescheduleAppointment', targetId: a.id }), 1);
    await call('appointmentStatus', { id: String(saved._id), status: 'POSTPONED', reason: 'Chưa chốt ngày' });
    await call('appointmentStatus', { id: a.id, status: 'CANCELLED', reason: 'Khách hủy' });
    await assert.rejects(call('rescheduleAppointment', move));
    await call('appointmentStatus', { id: b.id, status: 'CANCELLED', reason: 'Dọn fixture' });
    assert.equal(await CashEntry.countDocuments({ spaId }), cashBeforeAppointmentChanges);
    // Completing a single-service appointment creates exactly one unpaid invoice atomically.
    const cashEntriesBeforeAppointmentBilling = await CashEntry.countDocuments({ spaId });
    const past = new Date(Date.now() - 2 * 3600000);
    const makePast = async () => Appointment.create({ spaId, customerId: customer.id, serviceId: service.id, staffId: staff._id, startAt: past, endAt: new Date(past.getTime() + 3600000), status: 'CONFIRMED' });
    const billable = await makePast();
    await assert.rejects(operate({ ...employee, id: String(other._id) }, 'completeAppointment', { id: String(billable._id) }, randomUUID()));
    assert.equal((await Appointment.findById(billable._id))!.status, 'CONFIRMED');
    const completeKey = randomUUID();
    const completed = await Promise.all([call('completeAppointment', { id: String(billable._id) }, completeKey), call('completeAppointment', { id: String(billable._id) }, completeKey)]);
    assert.equal(completed[0].invoiceId, completed[1].invoiceId);
    assert.equal(await Invoice.countDocuments({ spaId, appointmentId: billable._id }), 1);
    const completedInvoice = (await Invoice.findById(completed[0].invoiceId))!;
    assert.equal(completedInvoice.total, 350000);
    assert.equal(completedInvoice.paid, 0);
    assert.equal(completedInvoice.status, 'OPEN');
    assert.equal(await InvoiceLineCommission.countDocuments({ spaId, invoiceId: completedInvoice._id }), 0);
    assert.equal((await Appointment.findById(billable._id))!.status, 'COMPLETED');
    const retried = await call('completeAppointment', { id: String(billable._id) });
    assert.equal(retried.invoiceId, completed[0].invoiceId);
    assert.equal(await CashEntry.countDocuments({ spaId }), cashBeforeAppointmentChanges);
    const manualInvoice = await call('invoice', { customerId: customer.id, serviceId: service.id });
    const legacy = await makePast();
    await Appointment.updateOne({ _id: legacy._id, spaId }, { status: 'COMPLETED' }); // legacy fixture from before automatic billing
    const invoiceCount = await Invoice.countDocuments({ spaId });
    const linked = await call('completeAppointment', { id: String(legacy._id), existingInvoiceId: manualInvoice.id });
    assert.equal(linked.invoiceId, manualInvoice.id);
    assert.equal(await Invoice.countDocuments({ spaId }), invoiceCount);
    const staffBillable = await makePast();
    const staffResult = await operate(employee, 'completeAppointment', { id: String(staffBillable._id) }, randomUUID());
    assert.equal(await Invoice.countDocuments({ spaId, appointmentId: staffBillable._id }), 1);
    assert.ok(staffResult.invoiceId);
    const wrong = await makePast();
    await assert.rejects(call('completeAppointment', { id: String(wrong._id), existingInvoiceId: manualInvoice.id }));
    assert.equal((await Appointment.findById(wrong._id))!.status, 'CONFIRMED');
    const invalidDate = await makePast();
    await assert.rejects(call('completeAppointment', { id: String(invalidDate._id), dueDate: '2026-02-30' }));
    assert.equal((await Appointment.findById(invalidDate._id))!.status, 'CONFIRMED');
    assert.equal(await Invoice.countDocuments({ spaId, appointmentId: invalidDate._id }), 0);
    const future = await call('appointment', { ...bookingData, startAt: at(48) });
    await assert.rejects(call('completeAppointment', { id: future.id }));
    await call('appointmentStatus', { id: future.id, status: 'POSTPONED', reason: 'Not billable' });
    await assert.rejects(call('completeAppointment', { id: future.id }));
    await call('appointmentStatus', { id: future.id, status: 'CANCELLED' });
    await assert.rejects(call('completeAppointment', { id: future.id }));
    const cashBeforeDeposit=await CashEntry.countDocuments({spaId});
    const invoice = await call('invoice', { customerId: customer.id, serviceId: service.id });
    const cashEntriesBeforeDeposit = await CashEntry.countDocuments({ spaId });
    const key = randomUUID();
    const payload = { customerId: customer.id, amount: 500000, method: 'CASH' };
    const receipts = await Promise.all([call('deposit', payload, key), call('deposit', payload, key)]);
    assert.equal(receipts[0].id, receipts[1].id);
    assert.equal(await CashEntry.countDocuments({ spaId, kind: 'DEPOSIT' }), 1);
    await assert.rejects(call('deposit', { ...payload, amount: 500001 }, key));
    const allocations = await Promise.allSettled([1, 2].map(() => call('allocate', { depositId: receipts[0].id, invoiceId: invoice.id, amount: 350000, reason: 'Chuyển dịch vụ' })));
    assert.equal(allocations.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal((await Deposit.findById(receipts[0].id))!.balance, 150000);
    assert.equal((await Invoice.findById(invoice.id))!.paid, 350000);
    assert.equal(await CashEntry.countDocuments({ spaId }), cashBeforeDeposit+1);
    await assert.rejects(operate(employee, 'cash', { direction: 'IN', amount: 1000, method: 'CASH', note: 'Không được phép' }, randomUUID()));
    await assert.rejects(call('invoice', { customerId: String(new mongoose.Types.ObjectId()), serviceId: service.id }));
    const treatment = await call('treatment', { invoiceId: invoice.id, name: 'Gói một buổi', packageType:'SESSIONS', totalSessions: 1 });
    await assert.rejects(call('use', { treatmentId: treatment.id, method: 'ALTERNATIVE', reason: '', evidenceReference: 'MSG-001' }));
    const uses = await Promise.allSettled([1, 2].map(() => call('use', { treatmentId: treatment.id, signature: signed, remainingBefore: 1, staffId:actor.id })));
    assert.equal(uses.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal((await Treatment.findById(treatment.id))!.remaining, 0);
    // A booked package session deducts once, records evidence, and never creates a new invoice.
    const packageBill = await call('invoice', { customerId: customer.id, serviceId: service.id });
    const packagePlan = await call('treatment', { invoiceId: packageBill.id, name: 'Gói hai buổi', totalSessions: 2 });
    const packageBooking = await call('appointment', { ...bookingData, startAt: at(72), treatmentId: packagePlan.id });
    assert.equal(String((await Appointment.findById(packageBooking.id))!.treatmentId), packagePlan.id);
    const otherCustomer = await call('customer', { name: 'Other customer', phone: '0900000002' });
    await assert.rejects(call('appointment', { ...bookingData, customerId: otherCustomer.id, startAt: at(76), treatmentId: packagePlan.id }));
    // Test-only fixture represents a visit whose booked start has passed.
    await Appointment.updateOne({ _id: packageBooking.id, spaId }, { startAt: past, endAt: new Date(past.getTime() + 3600000) });
    const packageComplete = { id: packageBooking.id, signature: signed, remainingBefore: 2 };
    await assert.rejects(call('completeTreatmentAppointment', { ...packageComplete, signature: { version: 1, strokes: [] } }));
    assert.equal((await Treatment.findById(packagePlan.id))!.remaining, 2);
    assert.equal((await Appointment.findById(packageBooking.id))!.status, 'CONFIRMED');
    await assert.rejects(call('completeAppointment', { id: packageBooking.id }));
    await assert.rejects(operate(employee, 'appointmentStatus', { id: packageBooking.id, status: 'COMPLETED' }, randomUUID()));
    const beforePackageInvoices = await Invoice.countDocuments({ spaId });
    const beforePackageCash = await CashEntry.countDocuments({ spaId });
    const packageResults = await Promise.all([operate(employee, 'completeTreatmentAppointment', packageComplete, randomUUID()), operate(employee, 'completeTreatmentAppointment', packageComplete, randomUUID())]);
    assert.equal(packageResults[0].treatmentUseId, packageResults[1].treatmentUseId);
    assert.equal((await Treatment.findById(packagePlan.id))!.remaining, 1);
    assert.equal((await Appointment.findById(packageBooking.id))!.status, 'COMPLETED');
    assert.equal(await TreatmentUse.countDocuments({ spaId, appointmentId: packageBooking.id }), 1);
    assert.equal(await Invoice.countDocuments({ spaId }), beforePackageInvoices + 1);
    assert.equal(await CashEntry.countDocuments({ spaId }), beforePackageCash);
    const lastVisit = await Appointment.create({ spaId, customerId: customer.id, serviceId: service.id, staffId: staff._id, treatmentId: packagePlan.id, startAt: past, endAt: new Date(past.getTime() + 3600000) });
    await call('completeTreatmentAppointment', { ...packageComplete, id: String(lastVisit._id), remainingBefore: 1 });
    assert.equal((await Treatment.findById(packagePlan.id))!.remaining, 0);
    await assert.rejects(call('appointment', { ...bookingData, startAt: at(80), treatmentId: packagePlan.id }));
    // Partial, full and reversed receipts keep invoice state consistent.
    await assert.rejects(call('payment', { invoiceId: packageBill.id, amount: 100000, method: 'CASH', receivedConfirmation: false }));
    await call('payment', { invoiceId: packageBill.id, amount: 100000, method: 'CASH', receivedConfirmation: true });
    assert.equal((await Invoice.findById(packageBill.id))!.status, 'PARTIALLY_PAID');
    const finalReceipt = await call('payment', { invoiceId: packageBill.id, amount: 250000, method: 'BANK_TRANSFER', receivedConfirmation: true, transferReference: 'GROUP-PHOTO-TEST' });
    assert.equal((await Invoice.findById(packageBill.id))!.status, 'PAID');
    const lastPayment = await mongoose.model('Payment').findById(finalReceipt.id);
    await call('reverseCash', { id: String(lastPayment!.receiptId), reason: 'Sai khoản chuyển test' });
    assert.equal((await Invoice.findById(packageBill.id))!.status, 'PARTIALLY_PAID');
    await t.test('time packages: unlimited signed visits, expiry, gifts, snapshots and retry rollback', async () => {
      const today = spaDay();
      const timeTemplate = await call('packageTemplate', { name:'Triệt 2 năm', serviceId:service.id, packageType:'TIME', durationMonths:24, price:2000000 });
      await assert.rejects(call('sellPackage',{customerId:customer.id,templateId:timeTemplate.id,dueDate:today}));
      const sold = await call('sellPackage',{customerId:customer.id,templateId:timeTemplate.id,dueDate:today,startsOn:today,promotion:'Time gift',gifts:[{serviceId:service.id}]});
      let plan = await Treatment.findById(sold.id);
      assert.equal(plan!.packageType,'TIME'); assert.equal(plan!.remaining,undefined); assert.ok(plan!.expiresOn);
      const useData={treatmentId:sold.id,signature:signed,remainingBefore:0,staffId:actor.id}; const key=randomUUID();
      const first=await call('use',useData,key); assert.deepEqual(await call('use',useData,key),first);
      await assert.rejects(call('use',useData),(e:any)=>e.status===409);
      await call('use',{...useData,remainingBefore:1});
      plan=await Treatment.findById(sold.id); assert.equal(plan!.usedSessions,2); assert.equal(plan!.status,'ACTIVE'); assert.equal(plan!.remaining,undefined);
      const gift=await Treatment.findOne({spaId,giftOfInvoiceId:plan!.invoiceId}); assert.equal(gift!.packageType,'SESSIONS');assert.equal(gift!.remaining,1);
      await call('updatePackageTemplate',{id:timeTemplate.id,name:'Triệt 3 năm',serviceId:service.id,packageType:'TIME',durationMonths:36,price:3000000});
      assert.equal((await Treatment.findById(sold.id))!.durationMonths,24);
      await call('pauseTreatment',{id:sold.id,holdUntil:today,reason:'Test'});
      await assert.rejects(call('use',{...useData,remainingBefore:2}));
      await call('resumeTreatment',{id:sold.id,reason:'Test'});
      // Mutate only this synthetic test record to exercise expiry at the backend.
      await Treatment.updateOne({_id:sold.id,spaId},{$set:{startsOn:'2020-01-01',expiresOn:'2021-01-01'}});
      const count=await TreatmentUse.countDocuments({spaId,treatmentId:sold.id});
      await assert.rejects(call('use',{...useData,remainingBefore:2}));
      assert.equal(await TreatmentUse.countDocuments({spaId,treatmentId:sold.id}),count);
      const purchaseCount=await Invoice.countDocuments({spaId});
      const sessionTemplate=await call('packageTemplate',{name:'Face',serviceId:service.id,totalSessions:10,price:1000000});
      await assert.rejects(call('sellPackage',{customerId:customer.id,templateId:sessionTemplate.id,dueDate:today,promotion:'Missing date',gifts:[{templateId:timeTemplate.id}]}));
      assert.equal(await Invoice.countDocuments({spaId}),purchaseCount);
    });
    // Single-operation package sale, unpaid use, staff collections and deposit access.
    const template = await call('packageTemplate', { name: 'Sale test', serviceId: service.id, totalSessions: 5, price: 900000 });
      const sale = { templateId: template.id, customerId: customer.id, serviceId: service.id, name: 'Sale test', totalSessions: 5, total: 900000, dueDate: spaDay(new Date(Date.now() + 7 * 86400000)) };
    await t.test('catalog sale: gifts zero, consultant snapshots, price overrides and signed session invoices', async () => {
      await call('updateCustomer', { id: customer.id, name: 'Updated', phone: '0900000000', consultantId: employee.id });
      await call('updateService', { id: service.id, name: 'Updated service', price: 350000, duration: 90, commission: 30000 });
      const saleData = { ...sale, participantIds: [actor.id], promotion: 'October', gifts: [{ serviceId: service.id }] };
      const key = randomUUID();
      const beforeCash = await CashEntry.countDocuments({ spaId });
      const sold = await call('sellPackage', saleData, key);
      assert.deepEqual(await call('sellPackage', saleData, key), sold);
      const purchase = (await Invoice.findById(sold.invoiceId))!;
      assert.equal(purchase.creatorName, owner.name);
      assert.equal(purchase.consultantId.toString(), employee.id);
      assert.equal(purchase.commission, 30000);
      assert.deepEqual(purchase.saleParticipants.map((person:{staffId:mongoose.Types.ObjectId})=>String(person.staffId)),[actor.id]);
      assert.equal(purchase.performedBy,undefined);assert.equal(purchase.performedAt,undefined);
      const giftBills = await Invoice.find({ spaId, giftOfInvoiceId: sold.invoiceId });
      assert.equal(giftBills.length, 1);
      assert.equal(giftBills[0].total, 0); assert.equal(giftBills[0].status, 'PAID');
      const giftPlan = (await Treatment.findOne({ spaId, invoiceId: giftBills[0]._id }))!;
      assert.equal(giftPlan.remaining, 1);
      const entered = await call('invoice', { customerId: customer.id, serviceId: service.id, description: 'Adjusted description', total: 123000, consultantId: String(other._id) });
      const enteredBill = (await Invoice.findById(entered.id))!;
      assert.equal(enteredBill.total, 123000); assert.equal(enteredBill.description, 'Adjusted description');
      assert.equal(String(enteredBill.consultantId), String(other._id));
      const sessionKey = randomUUID();
      const unassignedPayload = { customerId: customer.id, serviceId: service.id, treatmentId: String(giftPlan._id), total: 999999, signature: signed, remainingBefore: 1 };
      const giftState=async()=>({plan:await Treatment.findById(giftPlan._id).lean(),invoices:await Invoice.countDocuments({spaId}),uses:await TreatmentUse.countDocuments({spaId}),commissions:await InvoiceLineCommission.countDocuments({spaId}),cash:await CashEntry.countDocuments({spaId}),audit:await Audit.countDocuments({spaId}),keys:await Idempotency.countDocuments({spaId}),control:await Control.findOne({spaId}).lean()});
      const beforeMissingPerformer=await giftState();
      await assert.rejects(call('invoice',unassignedPayload,sessionKey),error=>(error as {status?:number}).status===400 && /Chọn kỹ thuật viên/.test((error as Error).message));
      assert.deepEqual(await giftState(),beforeMissingPerformer,'missing gift performer must not consume a session or leave partial records');
      const payload = { ...unassignedPayload, staffId: employee.id };
      const sessionInvoice = await call('invoice', payload, sessionKey);
      assert.deepEqual(await call('invoice', payload, sessionKey), sessionInvoice);
      const bill = (await Invoice.findById(sessionInvoice.id))!;
      assert.equal(String(bill.serviceItems[0].performerId),employee.id);
      const giftUse=await TreatmentUse.findOne({spaId,checkoutInvoiceId:bill._id});
      assert.equal(String(giftUse!.staffId),employee.id);assert.equal(String(giftUse!.actorId),actor.id);
      assert.equal(bill.total, 0); assert.equal(bill.paid, 0); assert.equal(bill.status, 'PAID');
      assert.equal((await Treatment.findById(giftPlan._id))!.remaining, 0);
      assert.equal(await CashEntry.countDocuments({ spaId }), beforeCash);
      const detail = await readInvoice(actor, sessionInvoice.id);
      assert.deepEqual(detail.signature, signed);
      assert.equal(detail.signatures.length, 1);
      assert.deepEqual(detail.signatures[0].signature, signed);
      const packageDetail = await readInvoice(actor, String(giftBills[0]._id));
      assert.equal(packageDetail.signatureTotal, 1);
      assert.deepEqual(packageDetail.signatures[0].signature, signed);
      const parentDetail = await readInvoice(actor, sold.invoiceId);
      assert.equal(parentDetail.signatureTotal, 1);
      assert.deepEqual(parentDetail.signatures[0].signature, signed);
      assert.equal((await readInvoice(actor, sold.invoiceId, 99)).signaturePage, 1);
      assert.equal((await Audit.findOne({ spaId, action: 'invoice', targetId: bill._id }))!.details.signature, undefined);
      await assert.rejects(readInvoice({ ...employee, id: String(other._id) }, sessionInvoice.id));
      const beforePlans = await Treatment.countDocuments({ spaId });
      await assert.rejects(call('sellPackage', { ...saleData, gifts: [{ serviceId: String(new mongoose.Types.ObjectId()) }] }));
      assert.equal(await Treatment.countDocuments({ spaId }), beforePlans);
      await assert.rejects(call('invoice', { ...payload, signature: { version: 1, strokes: [] }, remainingBefore: 0 }));
      assert.equal((await Treatment.findById(giftPlan._id))!.remaining, 0);
      await call('updateCustomer', { id: customer.id, name: 'Updated', phone: '0900000000' });
    });
    const saleKey = randomUUID();
    const invoiceCountBeforeSale = await Invoice.countDocuments({ spaId });
    const sold = await Promise.all([call('sellPackage', sale, saleKey), call('sellPackage', sale, saleKey)]);
    assert.equal(sold[0].id, sold[1].id);
    assert.equal(sold[0].invoiceId, sold[1].invoiceId);
    assert.equal(await Invoice.countDocuments({ spaId }), invoiceCountBeforeSale + 1);
    const soldPlan = (await Treatment.findById(sold[0].id))!;
    const soldBill = (await Invoice.findById(sold[0].invoiceId))!;
    assert.equal(String(soldPlan.invoiceId), String(soldBill._id));
    assert.equal(soldBill.total, sale.total);
    assert.equal(soldBill.dueDate, sale.dueDate);
    assert.equal(soldBill.paid, 0);
    await assert.rejects(call('sellPackage', { ...sale, total: 900001 }, saleKey), /nội dung khác/);
    const packageCount = await Treatment.countDocuments({ spaId });
    const billCount = await Invoice.countDocuments({ spaId });
    await assert.rejects(call('sellPackage', { ...sale, dueDate: '2026-02-30' }));
    await assert.rejects(operate(employee, 'sellPackage', sale, randomUUID()));
    assert.equal(await Treatment.countDocuments({ spaId }), packageCount);
    assert.equal(await Invoice.countDocuments({ spaId }), billCount);
    const saleVisit = await call('appointment', { ...bookingData, startAt: at(120), treatmentId: sold[0].id });
    await Appointment.updateOne({ _id: saleVisit.id, spaId }, { startAt: past, endAt: new Date(past.getTime() + 3600000) });
    const useData = { id: saleVisit.id, signature: signed, remainingBefore: 5 };
    await operate(employee, 'completeTreatmentAppointment', useData, randomUUID());
    assert.equal((await Treatment.findById(sold[0].id))!.remaining, 4);
    assert.equal((await Invoice.findById(sold[0].invoiceId))!.paid, 0);
    const collect = { invoiceId: sold[0].invoiceId, amount: 100000, method: 'CASH', receivedConfirmation: true };
    const wrongEmployee = { ...employee, id: String(other._id) };
    await assert.rejects(operate(wrongEmployee, 'payment', collect, randomUUID()));
    const collectionKey = randomUUID();
    const moneyBefore = await CashEntry.countDocuments({ spaId });
    const collected = await Promise.all([operate(employee, 'payment', collect, collectionKey), operate(employee, 'payment', collect, collectionKey)]);
    assert.equal(collected[0].id, collected[1].id);
    assert.equal(await CashEntry.countDocuments({ spaId }), moneyBefore + 1);
    await assert.rejects(operate(employee, 'payment', { ...collect, method: 'BANK_TRANSFER', receivedConfirmation: false }, randomUUID()));
    const bankReceipt = await operate(employee, 'payment', { ...collect, method: 'BANK_TRANSFER' }, randomUUID());
    assert.equal((await mongoose.model('Payment').findById(bankReceipt.id))!.receivedConfirmation, true);
    const credit = await call('deposit', { customerId: customer.id, amount: 800000, method: 'CASH' });
    const apply = { depositId: credit.id, invoiceId: sold[0].invoiceId, amount: 700000, reason: 'Apply to package' };
    await assert.rejects(operate(wrongEmployee, 'allocate', apply, randomUUID()));
    const beforeApplyCash = await CashEntry.countDocuments({ spaId });
    const applyKey = randomUUID();
    await Promise.all([operate(employee, 'allocate', apply, applyKey), operate(employee, 'allocate', apply, applyKey)]);
    assert.equal((await Deposit.findById(credit.id))!.balance, 100000);
    assert.equal((await Invoice.findById(sold[0].invoiceId))!.paid, 900000);
    assert.equal(await CashEntry.countDocuments({ spaId }), beforeApplyCash);
    await assert.rejects(operate(employee, 'reverseAllocation', { id: (await mongoose.model('Allocation').findOne({ spaId, invoiceId: sold[0].invoiceId }))!._id.toString(), reason: 'Denied' }, randomUUID()));
    assert.equal(await Audit.countDocuments({ spaId, action: 'sellPackage', targetId: sold[0].id }), 1);
    // Unrelated invoices and foreign-spa references never authorize staff collections.
    const independentBill = await call('invoice', { customerId: customer.id, serviceId: service.id });
    await assert.rejects(operate(employee, 'payment', { ...collect, invoiceId: independentBill.id }, randomUUID()));
    await assert.rejects(call('sellPackage', { ...sale, customerId: String(new mongoose.Types.ObjectId()) }));
    const status = (code: number) => (error: unknown) => (error as { status?: number }).status === code;
    const perform = (who: Actor, action: string, data: unknown, key = randomUUID()) => operate(who, action, withFixtureProductSeller(action,data,who.id), key);
    const snapshot = async () => ({
      invoices: await Invoice.countDocuments({ spaId }), treatments: await Treatment.countDocuments({ spaId }),
      payments: await Payment.countDocuments({ spaId }), cash: await CashEntry.countDocuments({ spaId }),
      allocations: await Allocation.countDocuments({ spaId }), uses: await TreatmentUse.countDocuments({ spaId }),
      audit: await Audit.countDocuments({ spaId }), keys: await Idempotency.countDocuments({ spaId }),
      control: (await Control.findOne({ spaId }))!.revision,
    });
    const cashierRecord = await call('user', { name: 'Cashier test', phone: await availableFixtureStaffPhone(), password: randomUUID(), cashier: true });
    const cashier: Actor = { ...employee, id: cashierRecord.id, cashier: true };

    await t.test('quyền lấy lại từ DB; STAFF/thu ngân không sửa giao dịch, MANAGER chưa được hỗ trợ', async () => {
      const before = await snapshot();
      const forgedOwner: Actor = { ...employee, role: 'OWNER', cashier: true };
      for (const who of [employee, cashier, forgedOwner]) {
        await assert.rejects(perform(who, 'reverseCash', { id: receipts[0].id, reason: 'Denied' }), status(403));
        await assert.rejects(perform(who, 'reopenDay', { day: spaDay(), reason: 'Denied' }), status(403));
      }
      // A cast/claim saying MANAGER cannot override the stored STAFF role.
      await assert.rejects(perform({ ...employee, role: 'MANAGER' } as unknown as Actor, 'updateService', { id: service.id, name: 'Denied', price: 1, duration: 5 }), status(403));
      await assert.rejects(new User({ spaId, name: 'Manager', email: randomUUID() + '@example.test', passwordHash: 'test-only', role: 'MANAGER' }).validate());
      assert.deepEqual(await snapshot(), before);
      await call('userStatus', { id: cashier.id, active: false });
      await assert.rejects(perform(cashier, 'invoice', { customerId: customer.id, serviceId: service.id }), status(401));
      await call('userStatus', { id: cashier.id, active: true });
      await call('updateUser', { id: cashier.id, name: 'Cashier test', phone: (await User.findById(cashier.id))!.phone, cashier: false });
      await assert.rejects(perform(cashier, 'sellPackage', sale), status(403)); // stale cashier=true must not grant permission
      await call('updateUser', { id: cashier.id, name: 'Cashier test', phone: (await User.findById(cashier.id))!.phone, cashier: true });
    });

    await t.test('bán gói rollback cả hóa đơn/audit/idempotency khi tạo liệu trình lỗi giữa transaction', async () => {
      const before = await snapshot();
      const failKey = randomUUID();
      const injected = t.mock.method(Treatment, 'create', async () => { throw new Error('TEST_ONLY_TREATMENT_CREATE_FAILURE'); });
      try {
        await assert.rejects(call('sellPackage', sale, failKey), /TEST_ONLY_TREATMENT_CREATE_FAILURE/);
      } finally { injected.mock.restore(); }
      assert.deepEqual(await snapshot(), before);
      assert.equal(await Idempotency.countDocuments({ spaId, key: failKey }), 0);
      const recovered = await perform(cashier, 'sellPackage', sale, failKey);
      assert.equal(String((await Treatment.findById(recovered.id))!.invoiceId), recovered.invoiceId);
      assert.equal((await Invoice.findById(recovered.invoiceId))!.paid, 0);
      assert.equal(await Audit.countDocuments({ spaId, action: 'sellPackage', targetId: recovered.id }), 1);
    });

    await t.test('dùng gói còn nợ vào ngày hạn; cạnh tranh thu tiền không vượt nợ', async () => {
      const plan = await call('sellPackage', { ...sale, total: 1000000, dueDate: spaDay() });
      const visit = await Appointment.create({ spaId, customerId: customer.id, serviceId: service.id, staffId: staff._id, treatmentId: plan.id, startAt: past, endAt: new Date(past.getTime() + 3600000) });
      const beforeCash = await CashEntry.countDocuments({ spaId });
      const used = await perform(employee, 'completeTreatmentAppointment', { id: String(visit._id), signature: signed, remainingBefore: sale.totalSessions });
      assert.ok(used.treatmentUseId);
      assert.equal((await Treatment.findById(plan.id))!.remaining, sale.totalSessions - 1);
      assert.equal((await Invoice.findById(plan.invoiceId))!.paid, 0);
      assert.equal(await CashEntry.countDocuments({ spaId }), beforeCash);
      const paymentData = { invoiceId: plan.invoiceId, amount: 600000, method: 'CASH', receivedConfirmation: true };
      const concurrent = await Promise.allSettled([perform(employee, 'payment', paymentData), perform(employee, 'payment', paymentData)]);
      assert.equal(concurrent.filter(r => r.status === 'fulfilled').length, 1);
      const bill = (await Invoice.findById(plan.invoiceId))!;
      assert.equal(bill.paid, 600000);
      assert.equal(bill.status, 'PARTIALLY_PAID');
      assert.equal(await Payment.countDocuments({ spaId, invoiceId: plan.invoiceId }), 1);
      const beforeRejected = await snapshot();
      await assert.rejects(perform(employee, 'payment', { ...paymentData, amount: 400001 }), status(400));
      await assert.rejects(perform(employee, 'payment', { ...paymentData, amount: 1, receivedConfirmation: false }));
      assert.deepEqual(await snapshot(), beforeRejected);
      await perform(employee, 'payment', { ...paymentData, amount: 400000, method: 'BANK_TRANSFER', note: 'Ảnh nhóm lúc 10:30' });
      assert.equal((await Invoice.findById(plan.invoiceId))!.status, 'PAID');
      assert.equal((await CashEntry.findOne({ spaId, kind: 'PAYMENT', note: 'Ảnh nhóm lúc 10:30' }))!.actorId.toString(), employee.id);
    });

    await t.test('cọc sai khách/vượt số dư/vượt nợ bị từ chối và không để lại thay đổi', async () => {
      const bill = await call('invoice', { customerId: customer.id, serviceId: service.id });
      const ownCredit = await call('deposit', { customerId: customer.id, amount: 500000, method: 'CASH' });
      const otherCredit = await call('deposit', { customerId: otherCustomer.id, amount: 500000, method: 'CASH' });
      const before = await snapshot();
      for (const payload of [
        { depositId: otherCredit.id, invoiceId: bill.id, amount: 1, reason: 'Wrong customer' },
        { depositId: ownCredit.id, invoiceId: bill.id, amount: 500001, reason: 'Above balance' },
        { depositId: ownCredit.id, invoiceId: bill.id, amount: 350001, reason: 'Above debt' },
      ]) await assert.rejects(call('allocate', payload), status(400));
      await assert.rejects(perform(cashier, 'allocate', { depositId: ownCredit.id, invoiceId: bill.id, amount: 1, reason: 'Cashier without assigned visit' }), status(403));
      assert.deepEqual(await snapshot(), before);
      assert.equal((await Deposit.findById(ownCredit.id))!.balance, 500000);
      assert.equal((await Deposit.findById(otherCredit.id))!.balance, 500000);
      assert.equal((await Invoice.findById(bill.id))!.paid, 0);
    });

    await t.test('cách ly spa: ID tồn tại ở spa khác vẫn không được dùng để thu/áp cọc/bán gói', async () => {
      const foreignSpa = await Spa.create({ name: 'Isolated test ' + randomUUID() });
      extraSpaIds.push(foreignSpa._id);
      const foreignCustomer = await Customer.create({ spaId: foreignSpa._id, name: 'Foreign customer', phone: '0900000099' });
      const foreignBill = await Invoice.create({ spaId: foreignSpa._id, customerId: foreignCustomer._id, total: 100000, paid: 0 });
      const foreignCredit = await Deposit.create({ spaId: foreignSpa._id, customerId: foreignCustomer._id, amount: 100000, balance: 100000 });
      const before = await snapshot();
      await assert.rejects(call('payment', { invoiceId: String(foreignBill._id), amount: 1, method: 'CASH', receivedConfirmation: true }), status(404));
      await assert.rejects(call('allocate', { invoiceId: independentBill.id, depositId: String(foreignCredit._id), amount: 1, reason: 'Foreign credit' }), status(404));
      await assert.rejects(call('sellPackage', { ...sale, customerId: String(foreignCustomer._id) }), status(404));
      assert.deepEqual(await snapshot(), before);
      assert.equal((await Invoice.findById(foreignBill._id))!.paid, 0);
      assert.equal((await Deposit.findById(foreignCredit._id))!.balance, 100000);
    });

    await t.test('nhân viên hoãn và xếp lại lịch gói của mình: giữ nguyên bản cũ, retry chỉ một lịch mới', async () => {
      const plan = await call('sellPackage', sale);
      const visit = await call('appointment', { ...bookingData, startAt: at(160), treatmentId: plan.id, notes: 'Keep notes' });
      await perform(employee, 'appointmentStatus', { id: visit.id, status: 'POSTPONED', reason: 'Khách xin hoãn' });
      const before = (await Appointment.findById(visit.id))!.toObject();
      const counts = await snapshot();
      const payload = { id: visit.id, staffId: employee.id, startAt: at(164), reason: 'Khách chốt giờ mới' };
      await assert.rejects(perform(employee, 'rescheduleAppointment', { ...payload, staffId: String(other._id) }), status(403));
      const key = randomUUID();
      const moved = await perform(employee, 'rescheduleAppointment', payload, key);
      assert.deepEqual(await perform(employee, 'rescheduleAppointment', payload, key), moved);
      await assert.rejects(perform(employee, 'rescheduleAppointment', payload), status(409));
      await assert.rejects(perform(employee, 'rescheduleAppointment', { ...payload, reason: 'Changed payload' }, key), status(409));
      assert.deepEqual((await Appointment.findById(visit.id))!.toObject(), before);
      const replacement = (await Appointment.findById(moved.replacementAppointmentId))!;
      assert.equal(String(replacement.treatmentId), plan.id);
      assert.equal(String(replacement.customerId), customer.id);
      assert.equal(String(replacement.serviceId), service.id);
      assert.equal(replacement.notes, 'Keep notes');
      assert.equal(await Appointment.countDocuments({ spaId, rescheduledFromId: visit.id }), 1);
      assert.equal((await Treatment.findById(plan.id))!.remaining, sale.totalSessions);
      const after = await snapshot();
      assert.equal(after.invoices, counts.invoices);
      assert.equal(after.cash, counts.cash);
      assert.equal(after.uses, counts.uses);
      const audit = (await Audit.findOne({ spaId, action: 'rescheduleAppointment', targetId: visit.id }))!;
      assert.equal(String(audit.actorId), employee.id);
      assert.equal(audit.details.replacementAppointmentId, String(replacement._id));
    });

    await t.test('chỉ OWNER đảo phân bổ; trả lại số dư/nợ đúng một lần và không phát sinh thu chi', async () => {
      const bill = await call('invoice', { customerId: customer.id, serviceId: service.id });
      const credit = await call('deposit', { customerId: customer.id, amount: 500000, method: 'CASH' });
      const allocation = await call('allocate', { depositId: credit.id, invoiceId: bill.id, amount: 350000, reason: 'Original allocation' });
      const original = (await Allocation.findById(allocation.id))!;
      const originalReceipt = (await Deposit.findById(credit.id))!.receiptId.toString();
      const before = await snapshot();
      for (const who of [employee, cashier]) await assert.rejects(perform(who, 'reverseAllocation', { id: allocation.id, reason: 'Denied' }), status(403));
      await assert.rejects(call('reverseCash', { id: originalReceipt, reason: 'Still allocated' }), status(400));
      assert.deepEqual(await snapshot(), before);
      const reverseKey = randomUUID();
      const payload = { id: allocation.id, reason: 'Recorded against wrong invoice' };
      const reversed = await call('reverseAllocation', payload, reverseKey);
      assert.deepEqual(await call('reverseAllocation', payload, reverseKey), reversed);
      await assert.rejects(call('reverseAllocation', payload), status(400));
      const stored = (await Allocation.findById(allocation.id))!;
      assert.equal(stored.amount, original.amount);
      assert.equal(stored.reason, original.reason);
      assert.equal(stored.reversed, true);
      assert.equal((await Deposit.findById(credit.id))!.balance, 500000);
      assert.equal((await Invoice.findById(bill.id))!.paid, 0);
      assert.equal((await Invoice.findById(bill.id))!.status, 'OPEN');
      assert.equal(await CashEntry.countDocuments({ spaId }), before.cash);
      assert.equal(await Audit.countDocuments({ spaId, action: 'reverseAllocation', targetId: allocation.id }), 1);
      const reverseCredit = await call('reverseCash', { id: originalReceipt, reason: 'Đảo khoản cọc ghi nhầm sau khi đã gỡ phân bổ' });
      assert.equal((await Deposit.findById(credit.id))!.amount, 500000);
      assert.equal((await Deposit.findById(credit.id))!.balance, 0);
      assert.equal((await CashEntry.findById(originalReceipt))!.reversed, true);
      assert.equal((await CashEntry.findById(reverseCredit.id))!.direction, 'OUT');
      assert.equal(await Allocation.countDocuments({ spaId, _id: allocation.id }), 1); // financial history is retained

    });

    await t.test('đảo khoản thu tạo bút toán đối ứng, giữ bản gốc và không đảo lần hai', async () => {
      const bill = await call('invoice', { customerId: customer.id, serviceId: service.id });
      const payment = await perform(cashier, 'payment', { invoiceId: bill.id, amount: 100000, method: 'CASH', receivedConfirmation: true, note: 'Original receipt' });
      const paid = (await Payment.findById(payment.id))!;
      const receiptId = String(paid.receiptId);
      const original = (await CashEntry.findById(receiptId))!;
      const before = await snapshot();
      for (const who of [employee, cashier]) await assert.rejects(perform(who, 'reverseCash', { id: receiptId, reason: 'Denied' }), status(403));
      await assert.rejects(call('reverseCash', { id: receiptId, reason: '' }));
      assert.deepEqual(await snapshot(), before);
      const payload = { id: receiptId, reason: 'Sai khoản ghi nhận, không phải hoàn tiền' };
      const key = randomUUID();
      const reversed = await Promise.all([call('reverseCash', payload, key), call('reverseCash', payload, key)]);
      assert.deepEqual(reversed[0], reversed[1]);
      await assert.rejects(call('reverseCash', payload), status(400));
      await assert.rejects(call('reverseCash', { id: reversed[0].id, reason: 'Cannot reverse a reversal' }), status(400));
      const stored = (await CashEntry.findById(receiptId))!;
      assert.equal(stored.amount, original.amount);
      assert.equal(stored.note, original.note);
      assert.equal(stored.direction, 'IN');
      assert.equal(stored.reversed, true);
      const counter = (await CashEntry.findById(reversed[0].id))!;
      assert.equal(counter.kind, 'REVERSAL');
      assert.equal(counter.direction, 'OUT');
      assert.equal(counter.amount, stored.amount);
      assert.equal(counter.day, spaDay());
      assert.equal(String(counter.originalId), receiptId);
      assert.equal((await Invoice.findById(bill.id))!.paid, 0);
      assert.equal((await Payment.findById(payment.id))!.reversed, true);
      assert.equal(await CashEntry.countDocuments({ spaId, originalId: receiptId }), 1);
      assert.equal(await Audit.countDocuments({ spaId, action: 'reverseCash', targetId: reversed[0].id }), 1);
    });

    await t.test('Idempotency-Key không được dùng lại bởi actor khác hoặc payload khác', async () => {
      const bill = await call('invoice', { customerId: customer.id, serviceId: service.id });
      const payload = { invoiceId: bill.id, amount: 100000, method: 'CASH', receivedConfirmation: true };
      const key = randomUUID();
      const paid = await call('payment', payload, key);
      const before = await snapshot();
      assert.deepEqual(await call('payment', payload, key), paid);
      await assert.rejects(perform(cashier, 'payment', payload, key), status(409));
      await assert.rejects(call('payment', { ...payload, amount: 100001 }, key), status(409));
      // A successful retry touches the transaction guard, but adds no financial/audit/idempotency event.
      const after = await snapshot();
      assert.deepEqual({ ...after, control: before.control }, before);
      assert.equal((await Invoice.findById(bill.id))!.paid, 100000);
    });

    await t.test('đảo thu/chi khác giữ khoản gốc và tạo đúng hướng đối ứng', async () => {
      for (const direction of ['IN', 'OUT']) {
        const original = await call('cash', { direction, amount: 25000, method: 'CASH', note: 'Bút toán test ' + direction });
        const reversed = await call('reverseCash', { id: original.id, reason: 'Ghi nhầm hướng ' + direction });
        const stored = (await CashEntry.findById(original.id))!;
        const counter = (await CashEntry.findById(reversed.id))!;
        assert.equal(stored.amount, 25000);
        assert.equal(stored.reversed, true);
        assert.equal(stored.direction, direction);
        assert.equal(counter.direction, direction === 'IN' ? 'OUT' : 'IN');
        const net = [stored, counter].reduce((sum, entry) => sum + (entry.direction === 'IN' ? entry.amount : -entry.amount), 0);
        assert.equal(net, 0);
        assert.equal(await CashEntry.countDocuments({ spaId, originalId: original.id }), 1);
      }
    });

    await t.test('ký trực tiếp và bảo lưu: quyền, retry, stale chữ ký, rollback và không tự mở lại', async () => {
      const plan = await call('sellPackage', { ...sale, totalSessions: 5 });
      const scope = { spaId, treatmentId: plan.id };
      const payload = { treatmentId: plan.id, signature: signed, remainingBefore: 5, staffId:employee.id };
      const before = await snapshot();
      for (const raw of [{ treatmentId: plan.id, method: 'SIGNATURE_REFERENCE', evidenceReference: 'OLD' },
        { ...payload, signature: { version: 1, strokes: [] } }, { ...payload, signature: '<svg>bad</svg>' }]) await assert.rejects(call('use', raw));
      assert.deepEqual(await snapshot(), before);
      const useKey = randomUUID();
      const used = await operate(employee, 'use', payload, useKey);
      assert.equal((await operate(employee, 'use', payload, useKey)).id, used.id);
      await assert.rejects(operate(employee, 'use', payload, randomUUID()), status(409));
      const stored = (await TreatmentUse.findById(used.id).select('+signature'))!;
      assert.deepEqual(stored.signature, signed); assert.equal(stored.method, 'DRAWN_SIGNATURE');
      assert.equal(stored.sessionNumber, 1); assert.equal(String(stored.customerId), customer.id);
      assert.equal(String(stored.staffId), employee.id);
      const proof = JSON.parse(stored.snapshot); assert.equal(proof.signatureDigest, stored.signatureDigest);
      assert.equal(proof.remainingBefore, 5); assert.ok(proof.customerName); assert.ok(proof.staffName);
      assert.equal((await TreatmentUse.findById(used.id))!.signature, undefined);
      const audit = (await Audit.findOne({ spaId, action: 'use', targetId: used.id }))!;
      assert.equal(audit.details.signature, undefined); assert.equal(audit.details.signatureDigest, stored.signatureDigest);
      const until = spaDay(new Date(Date.now() + 7 * 86400000));
      const hold = { id: plan.id, holdUntil: until, reason: 'Chủ spa xét lý do hợp lý' };
      for (const person of [employee, cashier]) {
        await assert.rejects(perform(person, 'pauseTreatment', hold), status(403));
        await assert.rejects(perform(person, 'resumeTreatment', { id: plan.id, reason: 'Không được phép' }), status(403));
        await assert.rejects(perform(person, 'extendTreatmentHold', hold), status(403));
      }
      await assert.rejects(call('pauseTreatment', { ...hold, holdUntil: '2026-02-30' }));
      const holdKey = randomUUID(); await call('pauseTreatment', hold, holdKey); await call('pauseTreatment', hold, holdKey);
      assert.equal(await Audit.countDocuments({ spaId, action: 'pauseTreatment', targetId: plan.id }), 1);
      assert.equal((await Treatment.findById(plan.id))!.remaining, 4);
      assert.equal((await Treatment.findById(plan.id))!.expiresOn, undefined);
      const pausedVisit = await Appointment.create({ spaId, customerId: customer.id, serviceId: service.id, staffId: staff._id,
        treatmentId: plan.id, startAt: past, endAt: new Date(past.getTime()+3600000) });
      await assert.rejects(perform(employee, 'completeTreatmentAppointment', { id: String(pausedVisit._id), signature: signed, remainingBefore: 4 }), status(400));
      await assert.rejects(perform(employee, 'use', { ...payload, remainingBefore: 4 }), status(400));
      await assert.rejects(call('appointment', { ...bookingData, startAt: at(200), treatmentId: plan.id }), status(400));
      assert.equal((await Appointment.findById(pausedVisit._id))!.status, 'CONFIRMED');
      // Advancing beyond the entered end date never resumes a paused package.
      await Treatment.updateOne({ spaId, _id: plan.id }, { holdUntil: spaDay(new Date(Date.now()-86400000)) });
      await assert.rejects(call('use', { ...payload, remainingBefore: 4 }), status(400));
      await call('extendTreatmentHold', { ...hold, holdUntil: until });
      assert.equal((await Treatment.findById(plan.id))!.status, 'PAUSED');
      await call('resumeTreatment', { id: plan.id, reason: 'Khách quay lại, không duyệt gia hạn' });
      assert.equal((await Treatment.findById(plan.id))!.expiresOn, undefined);
      assert.equal((await Treatment.findById(plan.id))!.remaining, 4);
      const rollbackBefore = await snapshot();
      const mock = t.mock.method(Audit, 'create', async () => { throw new Error('INJECT_AUDIT_SIGNATURE_FAILURE'); });
      try { await assert.rejects(call('completeTreatmentAppointment', { id: String(pausedVisit._id), signature: signed, remainingBefore: 4 }), /INJECT_AUDIT_SIGNATURE_FAILURE/); }
      finally { mock.mock.restore(); }
      assert.deepEqual(await snapshot(), rollbackBefore);
      assert.equal((await Appointment.findById(pausedVisit._id))!.status, 'CONFIRMED');
      const completed = await perform(employee, 'completeTreatmentAppointment', { id: String(pausedVisit._id), signature: signed, remainingBefore: 4 });
      assert.ok(completed.treatmentUseId); assert.equal((await Treatment.findById(plan.id))!.remaining, 3);
      await call('pauseTreatment', hold);
      await call('resumeTreatment', { id: plan.id, reason: 'Chủ spa duyệt hạn mới riêng', expiresOn: until });
      assert.equal((await Treatment.findById(plan.id))!.expiresOn, until);
      assert.equal(await TreatmentUse.countDocuments(scope), 2);
      // A real foreign ID cannot be signed or paused in this spa.
      const foreign = await Treatment.create({ spaId: extraSpaIds[0], customerId: customer.id, invoiceId: new mongoose.Types.ObjectId(), totalSessions: 1, remaining: 1 });
      await assert.rejects(call('use', { treatmentId: String(foreign._id), signature: signed, remainingBefore: 1 }), status(404));
      await assert.rejects(call('pauseTreatment', { ...hold, id: String(foreign._id) }), status(404));
    });

    await t.test('customer search and paging reach beyond 500 and keep spa boundaries', async () => {
      const pagingSpa = await Spa.create({ name: `Customer paging ${randomUUID()}` });
      extraSpaIds.push(pagingSpa._id);
      const fixtures = await Customer.insertMany(Array.from({ length: 505 }, (_, n) => ({
        spaId: pagingSpa._id, name: n === 0 ? 'Oldest customer [VIP].*' : `Paging customer ${n}`, phone: `080${String(n).padStart(7, '0')}`,
        createdAt: new Date(2020, 0, 1, 0, 0, n),
      })));
      const query = { search: '', page: 26, pageSize: 20 };
      const last = await findCustomerPage(String(pagingSpa._id), query);
      assert.equal(last.total, 505); assert.equal(last.customers.length, 5);
      assert.ok(last.customers.some((row: any) => String(row._id) === String(fixtures[0]._id)));
      const found = await findCustomerPage(String(pagingSpa._id), { ...query, page: 1, search: '[VIP].*' });
      assert.equal(found.total, 1);
      const foreign = await findCustomerPage(String(spaId), { ...query, page: 1, id: String(fixtures[0]._id) });
      assert.equal(foreign.total, 0);
      const clamped = await findCustomerPage(String(pagingSpa._id), { ...query, page: 9999 });
      assert.equal(clamped.page, 26);
      const pagingUser = await User.create({ spaId: pagingSpa._id, name: 'Paging owner', email: randomUUID() + '@example.test', passwordHash: hashPassword(randomUUID()), role: 'OWNER' });
      const pagingActor: Actor = { id: String(pagingUser._id), spaId: String(pagingSpa._id), role: 'OWNER', name: 'Paging owner', cashier: false };
      const entries = await CashEntry.insertMany(Array.from({ length: 505 }, (_, n) => ({ spaId: pagingSpa._id, actorId: pagingUser._id, customerId: fixtures[0]._id, direction: 'IN', kind: 'INCOME', method: 'CASH', amount: 1000, day: '2020-01-01', note: n === 0 ? 'Oldest ledger [VIP].*' : `Ledger ${n}`, createdAt: new Date(2020, 0, 1, 0, 0, n) })));
      await Invoice.insertMany(Array.from({ length: 505 }, (_, n) => ({ spaId: pagingSpa._id, customerId: fixtures[0]._id, total: 1000, paid: 1000, status: 'PAID', description: `Historical invoice ${n}` })));
      await Audit.insertMany(Array.from({ length: 505 }, (_, n) => ({ spaId: pagingSpa._id, actorId: pagingUser._id, action: 'cash', details: { note: `Audit fixture ${n}` } })));
      const read = (params: Record<string, string>) => readWorkspace(pagingActor, workspaceQuery(new URLSearchParams(params)));
      for (const section of ['cash', 'invoices', 'audit']) {
        const result = await read({ section, page: '26', pageSize: '20' });
        const key = section === 'audit' ? 'audit' : section;
        assert.equal(result.pages[key].total, 505);
        assert.equal(result.pages[key].rows.length, 5);
        if (section !== 'audit') assert.equal(result.customers[0]?.name, fixtures[0].name);
      }
      const filteredCash = await read({ section: 'cash', pageSize: '5', from: '2020-01-01', to: '2020-01-01', method: 'CASH', direction: 'IN' });
      assert.equal(filteredCash.pages.cash.total, 505);
      assert.equal(filteredCash.pages.cash.rows.length, 5);
      assert.equal(filteredCash.pages.cash.summary.incoming, 505000);
      assert.equal((await read({ section: 'cash', method: 'BANK_TRANSFER' })).pages.cash.total, 0);
      assert.equal((await read({ section: 'cash', employee: String(new mongoose.Types.ObjectId()) })).pages.cash.total, 0);
      assert.equal((await read({ section: 'invoices', status: 'DEBT' })).pages.invoices.total, 0);
      assert.equal((await read({ section: 'invoices', status: 'PAID' })).pages.invoices.total, 505);
      const profile = await readCustomerHistory(pagingActor, String(fixtures[0]._id), 'invoices', 1);
      assert.equal(profile.summary.invoices, 505); assert.equal(profile.summary.debt, 0);
      await assert.rejects(readCustomerHistory({ ...pagingActor, role: 'STAFF', id: String(new mongoose.Types.ObjectId()) }, String(fixtures[0]._id), 'invoices', 1), status(404));
      const cashSearch = await read({ section: 'cash', search: 'Oldest ledger [VIP].*' });
      assert.equal(cashSearch.pages.cash.total, 1);
      assert.equal(String(cashSearch.pages.cash.rows[0]._id), String(entries[0]._id));
      const report = await read({ section: 'reports', from: '2020-01-01', to: '2020-01-01' });
      assert.equal(report.report.inflow, 505000);
      assert.equal(report.report.outflow, 0);
      const regularStaff: Actor = { ...pagingActor, role: 'STAFF', id: String(new mongoose.Types.ObjectId()) };
      const staffCash = await readWorkspace(regularStaff, workspaceQuery(new URLSearchParams({ section: 'cash' })));
      assert.equal(staffCash.pages.cash.total, 0);
      await assert.rejects(readWorkspace(regularStaff, workspaceQuery(new URLSearchParams({ section: 'audit' }))), status(403));
      await assert.rejects(readWorkspace(regularStaff, workspaceQuery(new URLSearchParams({ section: 'reports' }))), status(403));
    });
    await t.test('product photos persist, serve only images and reject cross-spa attachment', async () => {
      const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db!, { bucketName: 'product_images' });
      const bytes = Buffer.concat([Buffer.from([255, 216, 255]), Buffer.alloc(20)]);
      const upload = async (imageSpaId: string) => {
        const stream = bucket.openUploadStream('integration-photo', { metadata: { kind: 'PRODUCT_IMAGE', spaId: imageSpaId, uploadedBy: actor.id, contentType: 'image/jpeg' } });
        await new Promise<void>((resolve, reject) => { stream.once('finish', () => resolve()); stream.once('error', reject); stream.end(bytes); });
        return String(stream.id);
      };
      const otherSpa = await Spa.create({ name: 'Photo isolation test' }); extraSpaIds.push(otherSpa._id);
      const imageId = await upload(String(spaId));
      const foreignImageId = await upload(String(otherSpa._id));
      const input = { name: 'Photo product', sku: randomUUID(), sizeMl: 100, price: 100000, imageUrl: `/api/product-images/${imageId}` };
      const product = await call('product', input);
      assert.equal((await Product.findById(product.id))!.imageUrl, `/api/product-images/v2/${imageId}`);
      await assert.rejects(call('updateProduct', { ...input, id: product.id, imageUrl: `/api/product-images/${foreignImageId}` }), status(400));
      await assert.rejects(operate(employee, 'updateProduct', { ...input, id: product.id }, randomUUID()), status(403));
      const previousPublicSpa = process.env.PUBLIC_SPA_ID;
      process.env.PUBLIC_SPA_ID = String(spaId);
      await Spa.updateOne({ _id: spaId }, { $set: { publicEnabled: true } });
      let response: Response;
      try { response = await productImageGET(new Request('http://localhost/image'), { params: Promise.resolve({ id: imageId }) }); }
      finally { if (previousPublicSpa === undefined) delete process.env.PUBLIC_SPA_ID; else process.env.PUBLIC_SPA_ID = previousPublicSpa; }
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'image/jpeg');
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
      assert.equal((await productImageGET(new Request('http://localhost/image'), { params: Promise.resolve({ id: 'invalid' }) })).status, 404);
      await call('updateProduct', { ...input, id: product.id, imageUrl: '' });
      assert.equal((await Product.findById(product.id))!.imageUrl, undefined);
    });
    await t.test('sản phẩm: nhập xuất, bán chống âm kho/trùng, snapshot, quyền và rollback', async () => {
      const group = await call('productGroup', { name: 'Chăm sóc da' });
      await assert.rejects(call('productGroup', { name: ' chăm  sóc da ' }), status(409));
      const product = await call('product', { name: 'Serum test', sku: randomUUID(), sizeMl: 100, unit: 'Chai', groupId: group.id, price: 120000, stock: 999 });
      assert.equal((await Product.findById(product.id))!.stock, 0);
      assert.equal((await Product.findById(product.id))!.sizeMl, 100);
      await assert.rejects(operate(employee, 'stockMovement', { productId: product.id, direction: 'IN', quantity: 10, reason: 'Nhập test' }, randomUUID()), status(403));
      const stockKey = randomUUID(), stockData = { productId: product.id, direction: 'IN', quantity: 5, reason: 'Nhập test' };
      const incoming = await call('stockMovement', stockData, stockKey);
      assert.deepEqual(await call('stockMovement', stockData, stockKey), incoming);
      assert.equal((await Product.findById(product.id))!.stock, 5);
      const saleData = { customerId: customer.id, productId: product.id, quantity: 3 };
      const results = await Promise.allSettled([call('sellProduct', saleData), call('sellProduct', saleData)]);
      assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
      assert.equal((await Product.findById(product.id))!.stock, 2);
      const sold = (results.find(r => r.status === 'fulfilled') as PromiseFulfilledResult<any>).value;
      assert.equal((await Invoice.findById(sold.id))!.total, 360000);
      assert.equal((await Invoice.findById(sold.id))!.paid, 0);
      const retryKey = randomUUID();
      const one = await call('sellProduct', { ...saleData, quantity: 1 }, retryKey);
      assert.deepEqual(await call('sellProduct', { ...saleData, quantity: 1 }, retryKey), one);
      assert.equal(await StockMovement.countDocuments({ spaId, invoiceId: one.id }), 1);
      await call('updateProduct', { id: product.id, name: 'Renamed serum', sku: randomUUID(), sizeMl: 200, price: 999999, groupId: group.id });
      const bill = (await readInvoice(actor, sold.id)).invoice;
      assert.equal((await Product.findById(product.id))!.sizeMl, 200);
      assert.equal(bill.productName, 'Serum test'); assert.equal(bill.unitPrice, 120000); assert.equal(bill.productUnit, 'Sản phẩm');
      const originalCreate = StockMovement.create;
      StockMovement.create = (async () => { throw new Error('Forced stock failure'); }) as any;
      const rollbackKey = randomUUID();
      const beforeInvoices = await Invoice.countDocuments({ spaId });
      try { await assert.rejects(call('sellProduct', { ...saleData, quantity: 1 }, rollbackKey), /Forced stock failure/); }
      finally { StockMovement.create = originalCreate; }
      assert.equal((await Product.findById(product.id))!.stock, 1);
      assert.equal(await Invoice.countDocuments({ spaId }), beforeInvoices);
      assert.equal(await Idempotency.countDocuments({ spaId, key: rollbackKey }), 0);
      const employeeProducts = await readProducts(employee, productQuery(new URLSearchParams('search=Renamed')));
      assert.equal(employeeProducts.total, 1);
      assert.equal(employeeProducts.canManage, false);
      assert.equal(employeeProducts.rows[0].name, 'Renamed serum');
      await assert.rejects(readProducts({ ...employee, role: 'CUSTOMER' }, productQuery(new URLSearchParams())), status(403));
      assert.equal((await readProducts(actor, productQuery(new URLSearchParams('search=Renamed')))).total, 1);
      await call('productStatus', { id: product.id, active: false });
      await assert.rejects(call('sellProduct', { ...saleData, quantity: 1 }), /ngừng bán/);
      await call('payment', { invoiceId: sold.id, amount: 360000, method: 'CASH', receivedConfirmation: true });
      assert.equal((await Invoice.findById(sold.id))!.paid, 360000);
    });
    await t.test('lương và hoa hồng: snapshot, quà0, chống trùng, duyệt và chi có rollback', async () => {
      const person = await User.create({ spaId, name: 'Payroll employee', email: randomUUID() + '@example.test', passwordHash: hashPassword(randomUUID()), role: 'STAFF' });
      const who: Actor = { ...employee, id: String(person._id) };
      const month = spaDay().slice(0, 7);
      await call('setStaffSalary', { staffId: who.id, baseSalary: 5000000 });
      assert.equal((await User.findById(person._id).lean())!.baseSalary, undefined);
      await assert.rejects(perform(who, 'setStaffSalary', { staffId: who.id, baseSalary: 1 }), status(403));
      await call('updateService', { id: service.id, name: 'Payroll service', price: 350000, duration: 90, commission: 25000 });
      const lineService=await call('service',{name:'Payroll line service',price:200000,commission:15000});
      const lineBill=await call('serviceInvoice',{customerId:customer.id,items:[{serviceId:service.id,total:350000,performerId:who.id},{serviceId:lineService.id,total:200000,performerId:String(staff._id)}]});
      assert.equal(await InvoiceLineCommission.countDocuments({spaId,invoiceId:lineBill.id}),2);
      const correctionBill=await call('serviceInvoice',{customerId:customer.id,items:[{serviceId:service.id,total:350000,performerId:who.id},{serviceId:lineService.id,total:200000,performerId:String(staff._id)}]});
      const correctionBefore=await Invoice.findById(correctionBill.id);
      const originalLines=correctionBefore!.serviceItems.map((item:any)=>({lineId:String(item.lineId),performerId:String(item.performerId)}));
      const correctionLinesBefore=await InvoiceLineCommission.find({spaId,invoiceId:correctionBill.id}).lean();
      const correctionAuditCount=await Audit.countDocuments({spaId,action:'updateInvoice',targetId:correctionBefore!._id});
      const correctionPayload={id:correctionBill.id,expectedUpdatedAt:correctionBefore!.updatedAt.toISOString(),description:correctionBefore!.description,total:500000,reason:'Correct line prices',items:[{serviceId:service.id,total:300000},{serviceId:lineService.id,total:200000}]};
      await assert.rejects(call('updateInvoice',correctionPayload),/hoa hồng theo dòng/i);
      const correctionAfter=await Invoice.findById(correctionBill.id);
      assert.deepEqual(correctionAfter!.toObject(),correctionBefore!.toObject());
      assert.deepEqual(await InvoiceLineCommission.find({spaId,invoiceId:correctionBill.id}).lean(),correctionLinesBefore);
      assert.equal(await Audit.countDocuments({spaId,action:'updateInvoice',targetId:correctionBefore!._id}),correctionAuditCount);
      assert.deepEqual(correctionAfter!.serviceItems.map((item:any)=>({lineId:String(item.lineId),performerId:String(item.performerId)})),originalLines);
      await assert.rejects(call('updateInvoice',{id:correctionBill.id,expectedUpdatedAt:correctionAfter!.updatedAt.toISOString(),description:correctionAfter!.description,total:300000,reason:'Unsupported line replacement',items:[{serviceId:service.id,total:300000,performerId:String(staff._id)}]}),/hoa hồng theo dòng/i);
      await call('cancelInvoice',{id:correctionBill.id,expectedUpdatedAt:correctionAfter!.updatedAt.toISOString(),reason:'Duplicate multi-performer invoice'});
      const cancelledLines=await InvoiceLineCommission.find({spaId,invoiceId:correctionBill.id});
      assert.equal(cancelledLines.length,2);assert.ok(cancelledLines.every(row=>row.amount===0 && row.cancelledAt));
      const bill = await call('invoice', { customerId: customer.id, serviceId: service.id });
      await assert.rejects(perform(who, 'setServiceCommission', { serviceId: service.id, commission: 1 }), status(403));
      await assert.rejects(call('setServiceCommission', { serviceId: new mongoose.Types.ObjectId().toString(), commission: 10000 }), status(404));
      await call('setServiceCommission', { serviceId: service.id, commission: 99999 });
      assert.equal((await Service.findById(service.id))!.price, 350000);
      assert.equal((await Service.findById(service.id))!.commission, 99999);
      const completeKey = randomUUID();
      await Promise.all([call('completeInvoiceService', { id: bill.id, staffId: who.id }, completeKey), call('completeInvoiceService', { id: bill.id, staffId: who.id }, completeKey)]);
      assert.equal((await InvoiceLineCommission.findOne({ spaId, invoiceId: bill.id }))!.amount, 25000);
      assert.equal(await InvoiceLineCommission.countDocuments({ spaId, invoiceId: bill.id }), 1);
      assert.equal((await Invoice.findById(bill.id))!.paid, 0);
      await assert.rejects(perform(who, 'completeInvoiceService', { id: bill.id, staffId: who.id }), status(403));
      const gifts = await call('sellPackage', { ...sale, participantIds: [actor.id], promotion: 'Payroll gift', gifts: [{ serviceId: service.id }] });
      const giftPurchase=(await Invoice.findById(gifts.invoiceId))!;
      assert.deepEqual(giftPurchase.saleParticipants.map((person:{staffId:mongoose.Types.ObjectId})=>String(person.staffId)),[actor.id]);
      assert.equal(giftPurchase.performedBy,undefined);assert.equal(giftPurchase.performedAt,undefined);
      const giftBill = (await Invoice.findOne({ spaId, giftOfInvoiceId: gifts.invoiceId }))!;
      const gift = (await Treatment.findOne({ spaId, invoiceId: giftBill._id }))!;
      const unassignedGiftUse={treatmentId:String(gift._id),signature:signed,remainingBefore:1};
      const beforeMissingPerformer={...await snapshot(),gift:await Treatment.findById(gift._id).lean(),commissions:await InvoiceLineCommission.countDocuments({spaId})};
      const giftUseKey=randomUUID();
      await assert.rejects(perform(who,'use',unassignedGiftUse,giftUseKey),error=>(error as {status?:number}).status===400 && /Chọn kỹ thuật viên/.test((error as Error).message));
      assert.deepEqual({...await snapshot(),gift:await Treatment.findById(gift._id).lean(),commissions:await InvoiceLineCommission.countDocuments({spaId})},beforeMissingPerformer,'the logged-in staff member is not an implicit gift performer');
      const giftUsePayload={...unassignedGiftUse,staffId:who.id};
      const used = await perform(who, 'use', giftUsePayload,giftUseKey);
      assert.deepEqual(await perform(who,'use',giftUsePayload,giftUseKey),used);
      const useRecord = await TreatmentUse.findById(used.id);
      assert.equal(String(useRecord!.staffId),who.id);assert.equal(String(giftPurchase.createdBy),actor.id);
      const useCommission = (await InvoiceLineCommission.findOne({ spaId, sourceType: 'TREATMENT_USE_LINE', invoiceId: useRecord!.checkoutInvoiceId }))!;
      assert.equal(useCommission.amount, 99999);
      assert.equal(String(useCommission.staffId),who.id);
      assert.equal((await Treatment.findById(gift._id))!.remaining,0);
      assert.equal((await Invoice.findById(useCommission.invoiceId))!.total, 0);
      const visit = await Appointment.create({ spaId, customerId: customer.id, serviceId: service.id, staffId: person._id, startAt: past, endAt: new Date(past.getTime() + 3600000) });
      await Promise.all([perform(who, 'completeAppointment', { id: String(visit._id) }), perform(who, 'completeAppointment', { id: String(visit._id) })]);
      const visitInvoice = await Invoice.findOne({ spaId, appointmentId: visit._id });
      assert.equal(await InvoiceLineCommission.countDocuments({ spaId, sourceType: 'APPOINTMENT_LINE', invoiceId: visitInvoice!._id }), 1);
      const draftData = { staffId: who.id, month, bonus: 50000, deductions: 10000, note: 'Confirmed adjustment' };
      const draftKey = randomUUID();
      const draft = await call('savePayroll', draftData, draftKey);
      assert.deepEqual(await call('savePayroll', draftData, draftKey), draft);
      await assert.rejects(call('savePayroll', draftData), status(409));
      const original = (await Payroll.findById(draft.id))!;
      assert.equal(original.invoiceLineCommissionIds.length,4);
      const initialDraftLineRows=await InvoiceLineCommission.find({_id:{$in:original.invoiceLineCommissionIds}}).lean();
      assert.deepEqual(initialDraftLineRows.map((row:any)=>String(row._id)).sort(),original.invoiceLineCommissionIds.map(String).sort());
      assert.ok(initialDraftLineRows.every((row:any)=>!row.payrollId),'saving a draft must leave all line ledgers unassigned');
      assert.equal(original.total, 5000000 + 25000 + 25000 + 99999 + 99999 + 50000 - 10000);
      const extraBill = await call('invoice', { customerId: customer.id, serviceId: service.id });
      await call('completeInvoiceService', { id: extraBill.id, staffId: who.id });
      const extraCommission=(await InvoiceLineCommission.findOne({spaId,invoiceId:extraBill.id}))!;
      assert.equal(String(extraCommission.staffId),who.id);
      await assert.rejects(call('approvePayroll', { id: draft.id, expectedTotal: original.total }), /Số tiền đã thay đổi/i,
        'approval with a newly earned unassigned commission must reach the stale amount guard');
      const afterRejectedApproval=await InvoiceLineCommission.find({_id:{$in:original.invoiceLineCommissionIds}}).lean();
      assert.ok(afterRejectedApproval.every((row:any)=>!row.payrollId),'a failed approval must roll back every payrollId assignment');
      assert.equal((await InvoiceLineCommission.findById(extraCommission._id))!.payrollId,undefined,'failed approval must leave the newly earned line pending');
      await call('savePayroll', { ...draftData, id: draft.id });
      const refreshed = (await Payroll.findById(draft.id))!;
      assert.equal(refreshed.invoiceLineCommissionIds.length,original.invoiceLineCommissionIds.length+1);
      assert.ok(refreshed.invoiceLineCommissionIds.some((id:any)=>String(id)===String(extraCommission._id)),'updated draft must include the newly earned line ledger');
      const refreshedLineRows=await InvoiceLineCommission.find({_id:{$in:refreshed.invoiceLineCommissionIds}}).lean();
      assert.deepEqual(refreshedLineRows.map((row:any)=>String(row._id)).sort(),refreshed.invoiceLineCommissionIds.map(String).sort());
      assert.ok(refreshedLineRows.every((row:any)=>!row.payrollId),'updating a draft must not assign its commission ledgers');
      const refreshedLegacyRows=await Commission.find({_id:{$in:refreshed.commissionIds}}).lean();
      assert.deepEqual(refreshedLegacyRows.map((row:any)=>String(row._id)).sort(),refreshed.commissionIds.map(String).sort());
      assert.ok(refreshedLegacyRows.every((row:any)=>!row.payrollId));
      // A recovered/retried approval may encounter a ledger already owned by this exact draft.
      // It may retain that owner, but may never claim a ledger assigned to another payroll.
      const retryOwnedLineId=refreshed.invoiceLineCommissionIds[0];
      const otherPayrollStaff=await User.create({spaId,name:'Other payroll owner',email:randomUUID()+'@example.test',passwordHash:hashPassword(randomUUID()),role:'STAFF'});
      const otherPayroll=await Payroll.create({spaId,staffId:otherPayrollStaff._id,staffName:otherPayrollStaff.name,month,baseSalary:0,commissionTotal:0,total:0,commissionIds:[],invoiceLineCommissionIds:[retryOwnedLineId],status:'DRAFT'});
      const assignedToOtherPayroll=await InvoiceLineCommission.updateOne({_id:retryOwnedLineId,spaId,payrollId:{$exists:false}},{$set:{payrollId:otherPayroll._id}});
      assert.equal(assignedToOtherPayroll.matchedCount,1);
      const draftBeforeForeignOwnerReject=(await Payroll.findById(draft.id))!.toObject();
      // The draft is intentionally stale only in the earlier, unassigned extra
      // commission case. This separate corrupted ownership case must fail at
      // strict snapshot validation before the amount guard.
      await assert.rejects(call('approvePayroll',{id:draft.id,expectedTotal:refreshed.total}),/Payroll và ledger hoa hồng không khớp nhân viên hoặc kỳ/i);
      assert.deepEqual((await Payroll.findById(draft.id))!.toObject(),draftBeforeForeignOwnerReject,'approval must leave the draft unchanged when a snapshot ledger belongs to another payroll');
      assert.ok((await Payroll.findById(otherPayroll._id))!.invoiceLineCommissionIds.some((id:any)=>String(id)===String(retryOwnedLineId)),'foreign payroll snapshot retains the ledger ID');
      assert.equal(String((await InvoiceLineCommission.findById(retryOwnedLineId))!.payrollId),String(otherPayroll._id),'rejected approval must not reassign a ledger from another payroll');
      const releasedForeignOwner=await InvoiceLineCommission.updateOne({_id:retryOwnedLineId,spaId,payrollId:otherPayroll._id},{$unset:{payrollId:1}});
      assert.equal(releasedForeignOwner.matchedCount,1);
      assert.equal((await InvoiceLineCommission.findById(retryOwnedLineId))!.payrollId,undefined);
      // The deliberately malformed owner was a mutable DRAFT projection. Clear
      // its stale membership before assigning the ledger to the real draft;
      // closed APPROVED/PAID snapshots must never be rewritten this way.
      const releasedForeignDraftSnapshot=await Payroll.updateOne({spaId,_id:otherPayroll._id,status:'DRAFT'},{$pull:{invoiceLineCommissionIds:retryOwnedLineId}});
      assert.equal(releasedForeignDraftSnapshot.matchedCount,1);
      assert.ok(!(await Payroll.findById(otherPayroll._id))!.invoiceLineCommissionIds.some((id:any)=>String(id)===String(retryOwnedLineId)));
      const claimedForSameDraft=await InvoiceLineCommission.updateOne({_id:retryOwnedLineId,spaId,payrollId:{$exists:false}},{$set:{payrollId:refreshed._id}});
      assert.equal(claimedForSameDraft.matchedCount,1);
      assert.equal(String((await InvoiceLineCommission.findById(retryOwnedLineId))!.payrollId),String(refreshed._id));
      await call('approvePayroll', { id: draft.id, expectedTotal: refreshed.total });
      const approvedPayroll=(await Payroll.findById(draft.id))!;
      assert.equal(approvedPayroll.status,'APPROVED');
      const approvedLineRows=await InvoiceLineCommission.find({_id:{$in:approvedPayroll.invoiceLineCommissionIds}}).lean();
      assert.ok(approvedLineRows.every((row:any)=>String(row.payrollId)===String(approvedPayroll._id)));
      const approvedLegacyRows=await Commission.find({_id:{$in:approvedPayroll.commissionIds}}).lean();
      assert.ok(approvedLegacyRows.every((row:any)=>String(row.payrollId)===String(approvedPayroll._id)));
      assert.equal(await InvoiceLineCommission.countDocuments({ spaId, payrollId: draft.id }), refreshed.invoiceLineCommissionIds.length);
      const approvedLineInvoice=await Invoice.findById(lineBill.id);
      const protectedCorrection={id:lineBill.id,expectedUpdatedAt:approvedLineInvoice!.updatedAt.toISOString(),description:approvedLineInvoice!.description,total:approvedLineInvoice!.total,reason:'Must use adjustment'};
      await assert.rejects(call('updateInvoice',protectedCorrection),/hoa hồng theo dòng/i);
      await assert.rejects(call('cancelInvoice',{id:lineBill.id,expectedUpdatedAt:approvedLineInvoice!.updatedAt.toISOString(),reason:'Must use adjustment'}),/chưa có quy trình adjustment/i);
      await assert.rejects(call('deleteInvoice',{id:lineBill.id,expectedUpdatedAt:approvedLineInvoice!.updatedAt.toISOString(),reason:'Must use adjustment',confirmDelete:true}),/chốt\/chi lương/);
      assert.notEqual((await Invoice.findById(lineBill.id))!.status,'CANCELLED');
      await assert.rejects(call('savePayroll', { ...draftData, id: draft.id }), status(409));
      await assert.rejects(perform(who, 'payPayroll', { id: draft.id, method: 'CASH', receivedConfirmation: true }), status(403));
      await assert.rejects(call('payPayroll', { id: draft.id, method: 'CASH', receivedConfirmation: false }));
      const payData = { id: draft.id, method: 'CASH', receivedConfirmation: true };
      const payKey = randomUUID();
      const injected = t.mock.method(CashEntry, 'create', (() => { throw new Error('TEST_PAYROLL_RECEIPT_FAILURE'); }) as any);
      try { await assert.rejects(call('payPayroll', payData, payKey), /TEST_PAYROLL_RECEIPT_FAILURE/); }
      finally { injected.mock.restore(); }
      assert.equal((await Payroll.findById(draft.id))!.status, 'APPROVED');
      assert.equal(await CashEntry.countDocuments({ spaId, payrollId: draft.id }), 0);
      assert.equal(await Idempotency.countDocuments({ spaId, key: payKey }), 0);
      await Promise.all([call('payPayroll', payData, payKey), call('payPayroll', payData, payKey)]);
      await call('payPayroll', payData);
      assert.equal((await Payroll.findById(draft.id))!.status, 'PAID');
      assert.equal(await CashEntry.countDocuments({ spaId, payrollId: draft.id }), 1);
      const receipt = (await CashEntry.findOne({ spaId, payrollId: draft.id }))!;
      assert.equal(receipt.amount, refreshed.total); assert.equal(receipt.direction, 'OUT'); assert.equal(receipt.kind, 'PAYROLL');
      await assert.rejects(call('reverseCash', { id: String(receipt._id), reason: 'Not a generic cash reversal' }));
      const privateView = await readPayroll(who, payrollQuery(new URLSearchParams({ month })));
      assert.equal(privateView.people.length, 1); assert.equal(String(privateView.people[0]._id), who.id);
      assert.ok(privateView.rows.every((r: any) => String(r.staffId) === who.id));
      await assert.rejects(readPayroll({ ...who, cashier: true }, payrollQuery(new URLSearchParams({ month, employee: employee.id }))), status(403));
      const lateBill = await call('invoice', { customerId: customer.id, serviceId: service.id });
      await call('completeInvoiceService', { id: lateBill.id, staffId: who.id });
      assert.equal((await Payroll.findById(draft.id))!.total, refreshed.total);
      assert.equal(await InvoiceLineCommission.countDocuments({ spaId, invoiceId: lateBill.id, staffId: who.id, payrollId: { $exists: false }, cancelledAt: { $exists: false } }), 1);
      assert.equal((await Payroll.findById(draft.id))!.total,refreshed.total);
    });
    await t.test('payroll commissions stay in their Vietnam month through preview, draft and approval', async () => {
      const month = spaDay().slice(0, 7);
      const period = monthBounds(month);
      const previousMonth = new Date(period.start.getTime() - 1).toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 7);
      const person = await User.create({
        spaId, name: 'Payroll period boundary', email: randomUUID() + '@example.test',
        passwordHash: hashPassword(randomUUID()), role: 'STAFF', baseSalary: 0,
      });
      const amounts = [700, 100, 200, 300];
      const earnedAt = [
        new Date(period.start.getTime() - 1),
        period.start,
        new Date(period.end.getTime() - 1),
        period.end,
      ];
      const commissions: { _id: mongoose.Types.ObjectId }[] = await Commission.create(amounts.map((amount, index) => ({
        spaId, staffId: person._id, staffName: person.name, customerId: customer.id,
        invoiceId: new mongoose.Types.ObjectId(), sourceType: 'INVOICE',
        sourceId: new mongoose.Types.ObjectId(), amount, earnedAt: earnedAt[index],
      })));

      const readMonth = (targetMonth: string, view: 'salary' | 'commission' = 'salary') =>
        readPayroll(actor, payrollQuery(new URLSearchParams({
          month: targetMonth, view, employee: String(person._id),
        })));
      const preview = async (targetMonth: string) => (await readMonth(targetMonth)).rows[0];
      assert.equal((await preview(previousMonth)).serviceCommissionTotal, 700);
      const monthPreview = await readMonth(month);
      assert.equal(monthPreview.rows[0].serviceCommissionTotal, 300);
      assert.equal(monthPreview.summary.unsettled, 300);
      const nextMonth = period.end.toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 7);
      assert.equal((await preview(nextMonth)).serviceCommissionTotal, 300);
      assert.equal((await readMonth(month, 'commission')).summary.unsettled, 300);

      const draft = await call('savePayroll', { staffId: String(person._id), month, baseSalary: 0 });
      const saved = await Payroll.findById(draft.id);
      assert.equal(saved!.serviceCommissionTotal, 300);
      assert.equal(saved!.commissionIds.length, 2);
      assert.equal(saved!.carryoverCount, 0);
      await call('approvePayroll', { id: draft.id, expectedTotal: 300 });
      const approved = await Payroll.findById(draft.id);
      assert.equal(approved!.status, 'APPROVED');
      assert.equal(approved!.serviceCommissionTotal, 300);
      assert.equal((await readMonth(month)).summary.unsettled, 0);
      const afterApproval = await Commission.find({ _id: { $in: commissions.map(row => row._id) } }).sort({ earnedAt: 1 });
      assert.equal(afterApproval.filter((row: { payrollId?: mongoose.Types.ObjectId }) => String(row.payrollId) === draft.id).length, 2);
      assert.equal(afterApproval[0].payrollId, undefined);
      assert.equal(afterApproval[3].payrollId, undefined);
      assert.equal((await preview(previousMonth)).serviceCommissionTotal, 700);
      assert.equal((await preview(nextMonth)).serviceCommissionTotal, 300);
    });
    await t.test('legacy approved and paid line commissions are settled, correction-protected and tenant-scoped',async()=>{
      const person=await User.create({spaId,name:'Legacy line payroll',email:randomUUID()+'@example.test',passwordHash:hashPassword(randomUUID()),role:'STAFF',baseSalary:4000000});
      const lineService=await call('service',{name:'Legacy payroll line service',price:100000,commission:12000});
      const currentMonth=spaDay().slice(0,7);
      const prior=new Date();prior.setMonth(prior.getMonth()-1);
      const priorMonth=prior.toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).slice(0,7);
      for(const [offset,statusValue] of [[0,'APPROVED'],[1,'PAID']] as const) {
        const bill=await call('serviceInvoice',{customerId:customer.id,items:[{serviceId:lineService.id,total:100000,performerId:String(person._id)}]});
        const invoice=(await Invoice.findById(bill.id))!;
        const line=(await InvoiceLineCommission.findOne({spaId,invoiceId:bill.id}))!;
        const month=new Date(prior);month.setMonth(month.getMonth()-offset);
        const payrollMonth=month.toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).slice(0,7);
        const earnedAt=new Date(`${payrollMonth}-15T12:00:00+07:00`);
        // Model the real source period and the legacy snapshot field used before
        // invoiceLineCommissionIds existed; the ledger still links to that one
        // exact payroll, as approvePayroll/payPayroll do in production.
        await Invoice.updateOne({spaId,_id:invoice._id},{$set:{createdAt:earnedAt}},{timestamps:false,overwriteImmutable:true});
        await InvoiceLineCommission.updateOne({spaId,_id:line._id},{$set:{earnedAt}});
        const payrollId=new mongoose.Types.ObjectId();
        const payroll=await Payroll.create({_id:payrollId,spaId,staffId:person._id,staffName:person.name,month:payrollMonth,baseSalary:4000000,earnedBase:4000000,commissionTotal:12000,serviceCommissionTotal:12000,saleCommissionTotal:0,commissionCount:1,commissionIds:[line._id],bonus:0,deductions:0,total:4012000,note:'Legacy '+statusValue,status:statusValue,approvedBy:owner._id,approvedAt:earnedAt,...(statusValue==='PAID'?{paidBy:owner._id,paidAt:earnedAt}:{})});
        if(statusValue==='PAID'){
          const receipt=await CashEntry.create({spaId,payrollId:payroll._id,employeeId:person._id,amount:payroll.total,direction:'OUT',method:'CASH',kind:'PAYROLL',day:payrollMonth+'-15',actorId:owner._id,note:'Legacy paid payroll'});
          await Payroll.updateOne({spaId,_id:payroll._id},{$set:{receiptId:receipt._id}});
        }
        await InvoiceLineCommission.updateOne({spaId,_id:line._id},{$set:{payrollId:payroll._id}});
        const linkedLine=(await InvoiceLineCommission.findById(line._id))!;
        const linkedSnapshot=(await Payroll.findById(payroll._id))!;
        assert.equal(String(linkedLine.spaId),String(spaId));assert.equal(String(linkedLine.staffId),String(person._id));
        assert.equal(spaDay(linkedLine.earnedAt).slice(0,7),payrollMonth);
        assert.equal(String(linkedLine.payrollId),String(linkedSnapshot._id));
        assert.equal(String(linkedSnapshot.spaId),String(spaId));assert.equal(String(linkedSnapshot.staffId),String(person._id));
        assert.equal(linkedSnapshot.month,payrollMonth);assert.equal(linkedSnapshot.status,statusValue);
        assert.equal(linkedSnapshot.commissionIds.filter((id:any)=>String(id)===String(line._id)).length,1);
        assert.equal(linkedSnapshot.invoiceLineCommissionIds.filter((id:any)=>String(id)===String(line._id)).length,0);
        assert.equal(await Payroll.countDocuments({spaId,staffId:person._id,month:payrollMonth,status:'DRAFT'}),0);
        const beforeInvoice=JSON.stringify((await Invoice.findById(invoice._id))!.toObject());const beforeLine=JSON.stringify((await InvoiceLineCommission.findById(line._id))!.toObject());
        const beforePayroll=JSON.stringify((await Payroll.findById(payroll._id))!.toObject());
        const auditCount=await Audit.countDocuments({spaId,targetId:invoice._id});
        const assertSettledStateUnchanged=async()=>{
          assert.equal(JSON.stringify((await Invoice.findById(invoice._id))!.toObject()),beforeInvoice);
          assert.equal(JSON.stringify((await InvoiceLineCommission.findById(line._id))!.toObject()),beforeLine);
          assert.equal(JSON.stringify((await Payroll.findById(payroll._id))!.toObject()),beforePayroll);
          assert.equal(await Audit.countDocuments({spaId,targetId:invoice._id}),auditCount);
        };
        const correction={id:bill.id,expectedUpdatedAt:invoice.updatedAt.toISOString(),description:invoice.description,total:invoice.total,reason:'Legacy settled must block'};
        for(const [action,data] of [['updateInvoice',correction],['cancelInvoice',{id:bill.id,expectedUpdatedAt:invoice.updatedAt.toISOString(),reason:correction.reason}],['deleteInvoice',{id:bill.id,expectedUpdatedAt:invoice.updatedAt.toISOString(),reason:correction.reason,confirmDelete:true}]] as const) {
          await assert.rejects(call(action,data),status(409));
          await assertSettledStateUnchanged();
        }
        const sameMonthDateOnly={...correction,issuedOn:`${payrollMonth}-01`};
        await assert.rejects(call('updateInvoice',sameMonthDateOnly),status(409));
        await assertSettledStateUnchanged();
        assert.equal(String((await InvoiceLineCommission.findById(line._id))!.payrollId),String(payroll._id));

        // Use a service-level Commission ledger so updateInvoice reaches the
        // settled-snapshot guard instead of its earlier line-commission guard.
        const settledServiceStaff=await User.create({spaId,name:`Settled service ledger ${statusValue}`,email:randomUUID()+'@example.test',passwordHash:hashPassword(randomUUID()),role:'STAFF',baseSalary:4000000});
        const settledServiceMonth=priorMonth;
        const serviceLedgerDate=new Date(`${settledServiceMonth}-02T12:00:00+07:00`);
        const settledServiceInvoice=await Invoice.create({spaId,customerId:customer.id,serviceId:lineService.id,kind:'SERVICE',description:'Settled service commission invoice',total:100000,paid:0,status:'OPEN',createdAt:serviceLedgerDate});
        const serviceLedger=await Commission.create({spaId,staffId:settledServiceStaff._id,staffName:settledServiceStaff.name,serviceId:lineService.id,serviceName:lineService.name,customerId:customer.id,invoiceId:settledServiceInvoice._id,category:'SERVICE',sourceType:'INVOICE',sourceId:settledServiceInvoice._id,amount:12000,earnedAt:serviceLedgerDate});
        const servicePayroll=await Payroll.create({spaId,staffId:settledServiceStaff._id,staffName:settledServiceStaff.name,month:settledServiceMonth,baseSalary:4000000,earnedBase:4000000,commissionTotal:12000,serviceCommissionTotal:12000,saleCommissionTotal:0,commissionCount:1,commissionIds:[serviceLedger._id],bonus:0,deductions:0,total:4012000,status:statusValue,approvedBy:owner._id,approvedAt:serviceLedgerDate,...(statusValue==='PAID'?{paidBy:owner._id,paidAt:serviceLedgerDate}:{})});
        if(statusValue==='PAID'){
          const servicePayrollReceipt=await CashEntry.create({spaId,payrollId:servicePayroll._id,employeeId:settledServiceStaff._id,amount:servicePayroll.total,direction:'OUT',method:'CASH',kind:'PAYROLL',day:settledServiceMonth+'-02',actorId:owner._id,note:'Settled service commission fixture'});
          await Payroll.updateOne({spaId,_id:servicePayroll._id},{$set:{receiptId:servicePayrollReceipt._id}});
        }
        serviceLedger.payrollId=servicePayroll._id;await serviceLedger.save();
        assert.equal(String(serviceLedger.spaId),String(spaId));assert.equal(String(serviceLedger.staffId),String(settledServiceStaff._id));
        assert.equal(spaDay(serviceLedger.earnedAt).slice(0,7),settledServiceMonth);
        assert.equal(String(serviceLedger.payrollId),String(servicePayroll._id));
        assert.equal(String(servicePayroll.spaId),String(spaId));assert.equal(String(servicePayroll.staffId),String(settledServiceStaff._id));
        assert.equal(servicePayroll.month,settledServiceMonth);assert.equal(servicePayroll.status,statusValue);
        assert.equal(servicePayroll.commissionIds.filter((id:any)=>String(id)===String(serviceLedger._id)).length,1);
        assert.equal(await InvoiceLineCommission.countDocuments({spaId,invoiceId:settledServiceInvoice._id}),0);
        const settledServiceBefore={invoice:JSON.stringify((await Invoice.findById(settledServiceInvoice._id))!.toObject()),ledger:JSON.stringify((await Commission.findById(serviceLedger._id))!.toObject()),payroll:JSON.stringify((await Payroll.findById(servicePayroll._id))!.toObject()),audit:await Audit.countDocuments({spaId,targetId:settledServiceInvoice._id})};
        const assertServiceSettlementUnchanged=async()=>{
          assert.equal(JSON.stringify((await Invoice.findById(settledServiceInvoice._id))!.toObject()),settledServiceBefore.invoice);
          assert.equal(JSON.stringify((await Commission.findById(serviceLedger._id))!.toObject()),settledServiceBefore.ledger);
          assert.equal(JSON.stringify((await Payroll.findById(servicePayroll._id))!.toObject()),settledServiceBefore.payroll);
          assert.equal(await Audit.countDocuments({spaId,targetId:settledServiceInvoice._id}),settledServiceBefore.audit);
        };
        const settledGuard=(error:any)=>error.status===409&&/Hoa hồng đã thuộc bảng lương duyệt\/đã chi/.test(error.message);
        const serviceContentEdit={id:String(settledServiceInvoice._id),expectedUpdatedAt:(await Invoice.findById(settledServiceInvoice._id))!.updatedAt.toISOString(),description:'Attempted content edit',total:100000,reason:'Settled service ledger must block'};
        await assert.rejects(call('updateInvoice',serviceContentEdit),settledGuard);
        await assertServiceSettlementUnchanged();
        const serviceDateOnly={...serviceContentEdit,description:settledServiceInvoice.description,issuedOn:`${settledServiceMonth}-01`};
        await assert.rejects(call('updateInvoice',serviceDateOnly),settledGuard);
        await assertServiceSettlementUnchanged();
      }

      const crossTenantBill=await call('serviceInvoice',{customerId:customer.id,items:[{serviceId:lineService.id,total:100000,performerId:String(person._id)}]});
      const crossTenantInvoice=(await Invoice.findById(crossTenantBill.id))!;
      const crossTenantLine=(await InvoiceLineCommission.findOne({spaId,invoiceId:crossTenantBill.id}))!;
      const foreignSpa=await Spa.create({name:'Foreign legacy payroll '+randomUUID()});extraSpaIds.push(foreignSpa._id);
      await Payroll.create({spaId:foreignSpa._id,staffId:person._id,staffName:person.name,month:priorMonth,baseSalary:0,earnedBase:0,commissionTotal:12000,serviceCommissionTotal:12000,saleCommissionTotal:0,commissionCount:1,commissionIds:[crossTenantLine._id],bonus:0,deductions:0,total:12000,note:'Foreign tenant reference',status:'APPROVED'});
      const crossTenantInvoiceBefore=JSON.stringify(crossTenantInvoice.toObject());
      const crossTenantLineBefore=JSON.stringify(crossTenantLine.toObject());
      const crossTenantAuditCount=await Audit.countDocuments({spaId,targetId:crossTenantInvoice._id});
      await assert.rejects(call('updateInvoice',{id:crossTenantBill.id,expectedUpdatedAt:crossTenantInvoice.updatedAt.toISOString(),description:crossTenantInvoice.description,total:crossTenantInvoice.total,reason:'Line commission history blocks edits'}),/hoa hồng theo dòng/i);
      assert.equal(JSON.stringify((await Invoice.findById(crossTenantInvoice._id))!.toObject()),crossTenantInvoiceBefore);
      assert.equal(JSON.stringify((await InvoiceLineCommission.findById(crossTenantLine._id))!.toObject()),crossTenantLineBefore);
      assert.equal(await Audit.countDocuments({spaId,targetId:crossTenantInvoice._id}),crossTenantAuditCount);
      await call('cancelInvoice',{id:crossTenantBill.id,expectedUpdatedAt:crossTenantInvoice.updatedAt.toISOString(),reason:'Foreign tenant payroll must not block'});
      assert.equal((await Invoice.findById(crossTenantInvoice._id))!.status,'CANCELLED');
      assert.equal((await InvoiceLineCommission.findById(crossTenantLine._id))!.amount,0);

      const payrollPreviewBill=await call('serviceInvoice',{customerId:customer.id,items:[{serviceId:lineService.id,total:100000,performerId:String(person._id)}]});
      const payrollPreviewLine=(await InvoiceLineCommission.findOne({spaId,invoiceId:payrollPreviewBill.id}))!;

      assert.equal(payrollPreviewLine.payrollId,undefined,'a newly earned line enters payroll as unassigned');
      assert.equal(await Payroll.countDocuments({spaId,staffId:person._id,month:currentMonth,status:'DRAFT'}),0,'no prior draft owns this employee/month');
      // Capture exactly the candidates pendingCommissions can load before savePayroll.
      // Include every ledger family and every same-spa payroll snapshot so a strict
      // resolver failure reports the concrete relationship without production logging.
      const candidateFilter={spaId,staffId:person._id,...payrollCommissionPeriod({},currentMonth),cancelledAt:{$exists:false}};
      const commissionCandidates=await Commission.find(candidateFilter).select('_id spaId staffId earnedAt payrollId').sort({_id:1}).lean();
      const lineCandidates=await InvoiceLineCommission.find(candidateFilter).select('_id spaId staffId earnedAt payrollId').sort({_id:1}).lean();
      const saleCandidates=await SaleCommission.find(candidateFilter).select('_id spaId staffId earnedAt payrollId').sort({_id:1}).lean();
      const sharedSaleCandidates=await SharedSaleCommission.find(candidateFilter).select('_id spaId staffId earnedAt payrollId').sort({_id:1}).lean();
      const payrollCandidates=await Payroll.find({spaId}).select('_id spaId staffId month status commissionIds invoiceLineCommissionIds saleCommissionIds sharedSaleCommissionIds').sort({_id:1}).lean();
      const candidateRows=[
        ...commissionCandidates.map((ledger:any)=>({ledgerType:'Commission',ledger})),
        ...lineCandidates.map((ledger:any)=>({ledgerType:'InvoiceLineCommission',ledger})),
        ...saleCandidates.map((ledger:any)=>({ledgerType:'SaleCommission',ledger})),
        ...sharedSaleCandidates.map((ledger:any)=>({ledgerType:'SharedSaleCommission',ledger})),
      ];
      const snapshotIds=(type:string,payroll:any)=>type==='Commission'?(payroll.commissionIds||[]).map(String)
        :type==='InvoiceLineCommission'?[...(payroll.commissionIds||[]),...(payroll.invoiceLineCommissionIds||[])].map(String)
        :type==='SaleCommission'?(payroll.saleCommissionIds||[]).map(String)
        :(payroll.sharedSaleCommissionIds||[]).map(String);
      const candidateState=candidateRows.map(({ledgerType,ledger})=>{
        const ledgerId=String(ledger._id),linkedPayroll=payrollCandidates.find((payroll:any)=>String(payroll._id)===String(ledger.payrollId));
        const memberships=payrollCandidates.flatMap((payroll:any)=>{
          const ids=snapshotIds(ledgerType,payroll),occurrences=ids.filter((id:string)=>id===ledgerId).length;
          return occurrences?[{payrollId:String(payroll._id),spaId:String(payroll.spaId),employeeId:String(payroll.staffId),month:payroll.month,status:payroll.status,occurrences}]:[];
        });
        return {ledgerType,id:ledgerId,spaId:String(ledger.spaId),employeeId:String(ledger.staffId),earnedAt:ledger.earnedAt?.toISOString?.()??String(ledger.earnedAt),vietnamMonth:spaDay(ledger.earnedAt).slice(0,7),payrollId:ledger.payrollId==null?null:String(ledger.payrollId),linkedPayroll:linkedPayroll?{id:String(linkedPayroll._id),spaId:String(linkedPayroll.spaId),employeeId:String(linkedPayroll.staffId),month:linkedPayroll.month,status:linkedPayroll.status}:null,memberships};
      });
      const draftInconsistencies=candidateState.filter((row:any)=>row.linkedPayroll?.status==='DRAFT'
        &&(row.memberships.filter((membership:any)=>membership.payrollId===row.payrollId&&membership.status==='DRAFT').reduce((count:number,membership:any)=>count+membership.occurrences,0)!==1
          ||row.memberships.some((membership:any)=>['APPROVED','PAID'].includes(membership.status))));
      assert.deepEqual(draftInconsistencies,[],`Unexpected DRAFT payroll ledger relationship before savePayroll: ${JSON.stringify(draftInconsistencies)}`);
      let draft:any;
      try {
        draft=await call('savePayroll',{staffId:String(person._id),month:currentMonth,bonus:0,deductions:0,note:''});
      } catch(error) {
        assert.fail(`savePayroll rejected with candidate ledger/payroll state: ${JSON.stringify(candidateState)}; error=${String((error as Error)?.message||error)}`);
      }
      const saved=(await Payroll.findById(draft.id))!;
      assert.equal(saved.status,'DRAFT');assert.equal(String(saved.staffId),String(person._id));assert.equal(saved.month,currentMonth);
      assert.equal(saved.commissionTotal,12000);assert.deepEqual(saved.invoiceLineCommissionIds.map(String),[String(payrollPreviewLine._id)]);
      assert.equal((await InvoiceLineCommission.findById(payrollPreviewLine._id))!.payrollId,undefined,'DRAFT inclusion is a mutable projection and does not assign ledger ownership');
      assert.equal(await Payroll.countDocuments({spaId,status:{$in:['APPROVED','PAID']},$or:[{commissionIds:payrollPreviewLine._id},{invoiceLineCommissionIds:payrollPreviewLine._id}]}),0,
        'the new draft ledger is absent from all closed snapshots');
      const view=await readPayroll(actor,payrollQuery(new URLSearchParams({month:currentMonth,employee:String(person._id)})));
      assert.equal(view.summary.unsettled,12000);assert.equal(view.summary.unsettledCount,1);
    });
    await t.test('new payroll persists only schema fields and keeps pending leave approval guard', async () => {
      const person=await User.create({spaId,name:'Payroll temporary-field regression',email:randomUUID()+'@example.test',passwordHash:hashPassword(randomUUID()),role:'STAFF',baseSalary:5200000});
      const staffId=String(person._id),month=spaDay().slice(0,7),day=month+'-01';
      await call('setSalaryPolicy',{staffId,standardDays:26,paidLeaveDays:0,mode:'DAILY'});
      assert.equal(await Payroll.countDocuments({spaId,staffId,month}),0);
      assert.equal(await Workday.countDocuments({spaId,staffId}),0);
      assert.equal(await StaffLeave.countDocuments({spaId,staffId}),0);
      const input={staffId,month},key=randomUUID();
      const draft=await call('savePayroll',input,key);
      assert.deepEqual(await call('savePayroll',input,key),draft);
      assert.equal(await Payroll.countDocuments({spaId,staffId,month}),1);
      const assertPersistedSnapshot=async () => {
        const raw=await Payroll.collection.findOne({_id:new mongoose.Types.ObjectId(draft.id),spaId});
        assert.ok(raw);assert.equal(Object.hasOwn(raw,'pendingLeaves'),false);
        assert.ok(Object.keys(raw).every(field=>Payroll.schema.path(field)), 'Payroll contains only declared schema fields');
        assert.equal(Payroll.schema.options.strict,'throw');
        const saved=(await Payroll.findById(draft.id))!;await saved.validate();
        assert.equal(saved.earnedBase,5200000);assert.equal(saved.leaveDeduction,0);assert.equal(saved.workdays,null);
        assert.equal(saved.attendanceConfirmed,false);assert.ok(saved.attendanceDigest);
        return saved;
      };
      const initial=await assertPersistedSnapshot();assert.equal(initial.status,'DRAFT');assert.equal(initial.total,5200000);
      const leave=await call('recordStaffLeave',{staffId,startDay:day,endDay:day,period:'AM',type:'PERMITTED',paid:true});
      await call('savePayroll',{...input,id:draft.id});
      const pending=await assertPersistedSnapshot();assert.equal(pending.leaveStats.paid,0);
      await assert.rejects(call('approvePayroll',{id:draft.id,expectedTotal:pending.total}),/nghỉ chờ duyệt/);
      assert.equal((await Payroll.findById(draft.id))!.status,'DRAFT');
      await call('reviewStaffLeave',{id:leave.id,status:'APPROVED',paid:true});
      await call('savePayroll',{...input,id:draft.id});
      const reviewed=await assertPersistedSnapshot();assert.equal(reviewed.leaveStats.paid,0.5);
      await call('approvePayroll',{id:draft.id,expectedTotal:reviewed.total});
      assert.equal((await Payroll.findById(draft.id))!.status,'APPROVED');
      assert.equal(await Workday.countDocuments({spaId,staffId}),0);
    });
    await t.test('leave-only payroll: current draft across all four ledgers, leave review and immutable approved/paid snapshots', async () => {
      const person=await User.create({spaId,name:'Payroll leave-only test',email:randomUUID()+'@example.test',passwordHash:hashPassword(randomUUID()),role:'STAFF',baseSalary:5200000});
      const staffId=String(person._id), month=spaDay().slice(0,7), day=month+'-01';
      const common={spaId,staffId:person._id,staffName:person.name,customerId:customer.id,serviceId:service.id,serviceName:'Test',earnedAt:new Date()};
      const add=async (model:mongoose.Model<any>,amount:number,sourceType:string) => model.create({...common,invoiceId:new mongoose.Types.ObjectId(),...(model === InvoiceLineCommission ? {lineId:new mongoose.Types.ObjectId()} : {}),sourceId:new mongoose.Types.ObjectId(),amount,sourceType});
      await call('setSalaryPolicy',{staffId,standardDays:26,paidLeaveDays:0,mode:'DAILY'});
      await add(Commission,100000,'INVOICE');
      const draft=await call('savePayroll',{staffId,month});
      assert.equal((await Payroll.findById(draft.id))!.earnedBase,5200000);
      await add(InvoiceLineCommission,115000,'INVOICE_LINE');
      await add(SaleCommission,50000,'PAYMENT');
      await add(SharedSaleCommission,37500,'PAYMENT');
      const query=(view:string)=>payrollQuery(new URLSearchParams({month,employee:staffId,view}));
      const stale=await readPayroll(actor,query('salary'));
      assert.equal(stale.rows[0].commissionTotal,302500);assert.equal(stale.rows[0].total,5502500);assert.equal(stale.rows[0].latestCommissionTotal,302500);assert.equal(stale.rows[0].needsRecalculation,true);
      await assert.rejects(call('approvePayroll',{id:draft.id,expectedTotal:5300000}),status(409));
      for(let i=0;i<2;i++) await call('savePayroll',{id:draft.id,staffId,month});
      const updated=(await Payroll.findById(draft.id))!;
      assert.equal(updated.serviceCommissionTotal,215000);assert.equal(updated.saleCommissionTotal,87500);assert.equal(updated.commissionTotal,302500);
      const commissions=await readPayroll(actor,query('commission'));
      assert.equal(commissions.summary.commission,updated.commissionTotal);assert.ok(commissions.rows.every(r=>r.inDraft));
      assert.equal((await readPayroll(actor,query('salary'))).rows[0].needsRecalculation,false);
      const paidLeave=await call('recordStaffLeave',{staffId,startDay:day,endDay:day,period:'AM',type:'PERMITTED',paid:true});
      await call('savePayroll',{id:draft.id,staffId,month});
      await assert.rejects(call('approvePayroll',{id:draft.id,expectedTotal:updated.total}),/nghỉ chờ duyệt/);
      await call('reviewStaffLeave',{id:paidLeave.id,status:'APPROVED',paid:true});
      await call('savePayroll',{id:draft.id,staffId,month});
      assert.equal((await Payroll.findById(draft.id))!.earnedBase,5200000);
      const unpaid=await call('recordStaffLeave',{staffId,startDay:day,endDay:day,period:'PM',type:'UNPERMITTED'});
      await call('reviewStaffLeave',{id:unpaid.id,status:'APPROVED',paid:false});
      await assert.rejects(call('approvePayroll',{id:draft.id,expectedTotal:updated.total}),/Ngày nghỉ/);
      await call('savePayroll',{id:draft.id,staffId,month,deductions:100000,note:'OWNER đối soát nghỉ không lương'});
      const ready=(await Payroll.findById(draft.id))!;
      assert.equal(ready.earnedBase,5200000);assert.equal(ready.leaveDeduction,0);assert.equal(ready.total,5402500);assert.equal(ready.workdays,null);
      await call('approvePayroll',{id:draft.id,expectedTotal:ready.total});
      const approved=JSON.stringify((await Payroll.findById(draft.id))!.toObject());
      await add(InvoiceLineCommission,9000,'INVOICE_LINE');
      await readPayroll(actor,query('salary'));
      assert.equal(JSON.stringify((await Payroll.findById(draft.id))!.toObject()),approved);
      await assert.rejects(call('savePayroll',{id:draft.id,staffId,month}),status(409));
      await call('payPayroll',{id:draft.id,method:'CASH',receivedConfirmation:true});
      const paid=JSON.stringify((await Payroll.findById(draft.id))!.toObject());
      await add(SharedSaleCommission,1000,'PAYMENT');
      await readPayroll(actor,query('salary'));
      assert.equal(JSON.stringify((await Payroll.findById(draft.id))!.toObject()),paid);
      assert.equal(await Workday.countDocuments({spaId,staffId}),0);
    });
    const closedBill = await call('invoice', { customerId: customer.id, serviceId: service.id });
    const closedPayment = await call('payment', { invoiceId: closedBill.id, amount: 100000, method: 'CASH', receivedConfirmation: true });
    await call('closeDay', { day: spaDay(), counted: 450000 });
    await assert.rejects(call('openDay', { day: spaDay(), opening: 0 }), (error: any) => error.status === 409);
    await assert.rejects(call('cash', { direction: 'IN', amount: 1000, method: 'CASH', note: 'Sau chốt' }));
    await t.test('sổ đã chốt: đảo tiền bị từ chối và giữ nguyên sổ, invoice, payment, lịch sử', async () => {
      const originalPayment = (await Payment.findById(closedPayment.id))!;
      const receiptId = String(originalPayment.receiptId);
      const before = await snapshot();
      const documentsBefore=await scopedTransactionSnapshot(spaId!);
      const key = randomUUID();
      await assert.rejects(call('reverseCash', { id: receiptId, reason: 'Day is closed' }, key), (error:any)=>error.status===409&&/Hãy mở sổ hôm nay/.test(error.message));
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(await scopedTransactionSnapshot(spaId!),documentsBefore);
      assert.equal((await Invoice.findById(closedBill.id))!.paid, 100000);
      assert.equal((await Payment.findById(closedPayment.id))!.reversed, false);
      assert.equal((await CashEntry.findById(receiptId))!.reversed, false);
      assert.equal(await Idempotency.countDocuments({ spaId, key }), 0);
      assert.equal((await Day.findOne({ spaId, day: spaDay() }))!.status, 'CLOSED');
    });
    await t.test('sổ mở: lỗi tạo bút toán đảo sau cập nhật invoice/payment rollback toàn bộ và retry không trùng',async()=>{
      const isolated=await Spa.create({name:'Receipt reversal rollback '+randomUUID()});extraSpaIds.push(isolated._id);
      const scope={spaId:isolated._id};
      const owner=await User.create({...scope,name:'Reversal owner',role:'OWNER',active:true,passwordHash:hashPassword(randomUUID())});
      const who:Actor={id:String(owner._id),spaId:String(isolated._id),name:owner.name,role:'OWNER',cashier:false};
      const callOp=(action:string,data:unknown,key=randomUUID())=>operate(who,action,withFixtureProductSeller(action,data,who.id),key);
      await Control.create(scope);await callOp('openDay',{day:spaDay(),opening:0});
      const guest=await Customer.create({...scope,name:'Reversal rollback customer'});
      const svc=await Service.create({...scope,name:'Reversal rollback service',price:300000,commission:0,active:true});
      const bill=await callOp('invoice',{customerId:String(guest._id),serviceId:String(svc._id),total:300000});
      const collected=await callOp('payment',{invoiceId:bill.id,amount:100000,method:'CASH',receivedConfirmation:true});
      const payment=(await Payment.findById(collected.id))!,receiptId=String(payment.receiptId);
      const book=(await Day.findOne({...scope,day:spaDay()}))!;
      const before=await scopedTransactionSnapshot(isolated._id),key=randomUUID(),data={id:receiptId,reason:'Injected reversal rollback'};
      const originalCreate=CashEntry.create;let inspected=false;
      try{
        (CashEntry as any).create=async(...args:any[])=>{
          if(args[0]?.some((row:any)=>row.kind==='REVERSAL'&&String(row.spaId)===who.spaId&&String(row.originalId)===receiptId)){
            const session=args[1]?.session;assert.ok(session?.inTransaction());
            // Prove the error is injected after real transactional writes, not at a guard.
            const stagedInvoice=(await Invoice.findById(bill.id).session(session))!;
            assert.equal(stagedInvoice.paid,0);assert.equal(stagedInvoice.status,'OPEN');
            assert.equal((await Payment.findById(payment._id).session(session))!.reversed,true);
            assert.equal((await CashEntry.findById(receiptId).session(session))!.reversed,false);
            const stagedBook=(await Day.findById(book._id).session(session))!;
            assert.equal(stagedBook.status,'OPEN');assert.equal(stagedBook.revision,book.revision+1);
            inspected=true;throw Error('INJECTED_REVERSAL_AFTER_UPDATES');
          }
          return (originalCreate as any).apply(CashEntry,args);
        };
        await assert.rejects(callOp('reverseCash',data,key),/INJECTED_REVERSAL_AFTER_UPDATES/);
      }finally{CashEntry.create=originalCreate;}
      assert.equal(inspected,true);
      assert.deepEqual(await scopedTransactionSnapshot(isolated._id),before);
      assert.equal(await Idempotency.countDocuments({...scope,key}),0);
      assert.equal(await CashEntry.countDocuments({...scope,originalId:payment.receiptId}),0);
      const result=await callOp('reverseCash',data,key);assert.deepEqual(await callOp('reverseCash',data,key),result);
      assert.equal(await CashEntry.countDocuments({...scope,originalId:payment.receiptId}),1);
      assert.equal((await Invoice.findById(bill.id))!.paid,0);
      assert.equal((await Payment.findById(payment._id))!.reversed,true);
      assert.equal((await CashEntry.findById(receiptId))!.reversed,true);
      assert.equal((await Day.findById(book._id))!.revision,book.revision+1);
    });
    await t.test('package sales, refunds, leave approval and attendance share transactional payroll', async () => {
      const spa = await Spa.create({name:'Update regression '+randomUUID()});extraSpaIds.push(spa._id);
      const scope={spaId:spa._id};await Control.create(scope);
      const owner=await User.create({...scope,name:'Owner',email:randomUUID()+'@example.test',passwordHash:hashPassword(randomUUID()),role:'OWNER'});
      const staff=await User.create({...scope,name:'Seller',email:randomUUID()+'@example.test',passwordHash:hashPassword(randomUUID()),role:'STAFF'});
      const who:Actor={id:String(owner._id),spaId:String(spa._id),name:owner.name,role:'OWNER',cashier:false};
      const employee:Actor={...who,id:String(staff._id),role:'STAFF'};
      const call=(action:string,data:unknown,key=randomUUID())=>operate(who,action,withFixtureProductSeller(action,data,who.id),key);
      await call('openDay',{day:spaDay(),opening:0});
      const customer=await call('customer',{name:'Guest',phone:'0912345678'});
      const service=await call('service',{name:'Service',duration:60,price:2000000,commission:20000});
      const template=await call('packageTemplate',{name:'Package',serviceId:service.id,totalSessions:10,price:2000000});
      const sale=await call('sellPackage',{customerId:customer.id,templateId:template.id,sellerId:String(staff._id),dueDate:spaDay(),promotion:'Gift',gifts:[{serviceId:service.id}]});
      const invoice=(await Invoice.findById(sale.invoiceId))!;assert.equal(String(invoice.sellerId),String(staff._id));
      assert.equal(await SaleCommission.countDocuments(scope),0);
      const payment={invoiceId:sale.invoiceId,amount:500000,method:'CASH',receivedConfirmation:true};const key=randomUUID();
      const first=await call('payment',payment,key);assert.deepEqual(await call('payment',payment,key),first);
      await call('payment',{...payment,amount:1500000});
      assert.equal((await SaleCommission.find(scope)).reduce((n,r)=>n+r.amount,0),100000);
      assert.equal(await SaleCommission.countDocuments(scope),2);
      await assert.rejects(call('payment',{...payment,amount:1}));
      const refund={exceptionApproved:true,invoiceId:sale.invoiceId,amount:500000,method:'CASH',receivedConfirmation:true,reason:'Owner approved refund'};const rk=randomUUID();
      await call('refundPackage',refund,rk);await call('refundPackage',refund,rk);
      assert.equal((await SaleCommission.find(scope)).reduce((n,r)=>n+r.amount,0),75000);
      assert.equal(await CashEntry.countDocuments({...scope,kind:'REFUND'}),1);
      await assert.rejects(operate(employee,'refundPackage',refund,randomUUID()),(e:any)=>e.status===403);
      const product=await call('product',{name:'No SKU',sizeMl:100,price:100000});
      assert.match((await Product.findById(product.id))!.sku,/^SP-/);
      await call('stockMovement',{productId:product.id,direction:'IN',quantity:2});
      assert.equal((await Product.findById(product.id))!.stock,2);
      const month=spaDay().slice(0,7),day=month+'-01';
      const request=await operate(employee,'recordStaffLeave',{staffId:String(staff._id),startDay:day,endDay:day,period:'AM',type:'PERMITTED'},randomUUID());
      assert.equal((await StaffLeave.findById(request.id))!.status,'PENDING');
      await assert.rejects(operate(employee,'reviewStaffLeave',{id:request.id,status:'APPROVED'},randomUUID()),(e:any)=>e.status===403);
      await call('reviewStaffLeave',{id:request.id,status:'APPROVED',paid:true});
      await assert.rejects(operate(employee,'recordStaffLeave',{id:request.id,staffId:String(staff._id),day,type:'UNPERMITTED'},randomUUID()),(e:any)=>e.status===403);
      await assert.rejects(call('recordWorkday',{staffId:String(staff._id),day,period:'AM'}),/đã ngừng/);
      await assert.rejects(call('recordWorkday',{staffId:String(staff._id),day,period:'PM'}),/đã ngừng/);
      await call('setStaffSalary',{staffId:String(staff._id),baseSalary:5200000});
      await call('setSalaryPolicy',{staffId:String(staff._id),standardDays:26,paidLeaveDays:1,mode:'DAILY'});
      const draft=await call('savePayroll',{staffId:String(staff._id),month});
      const payroll=(await Payroll.findById(draft.id))!;assert.equal(payroll.earnedBase,5200000);assert.equal(payroll.leaveDeduction,0);assert.equal(payroll.saleCommissionTotal,75000);assert.equal(payroll.total,5275000);
      await call('setSalaryPolicy',{staffId:String(staff._id),standardDays:25,paidLeaveDays:1,mode:'DAILY'});
      await assert.rejects(call('approvePayroll',{id:draft.id,expectedTotal:payroll.total}),/đã đổi/);
      await call('savePayroll',{id:draft.id,staffId:String(staff._id),month});
      const updated=(await Payroll.findById(draft.id))!;await call('approvePayroll',{id:draft.id,expectedTotal:updated.total});
      assert.equal(await SaleCommission.countDocuments({...scope,payrollId:updated._id}),3);
      const own=await readPayroll(employee,payrollQuery(new URLSearchParams({month,view:'commission'})));
      assert.equal(own.summary.saleCommission,75000);assert.equal(own.total,3);
      assert.equal(own.rows[0].customerName,'Guest'); assert.equal(own.rows[0].customerPhone,'0912345678');
      const ownerSale=await call('sellPackage',{customerId:customer.id,templateId:template.id,dueDate:spaDay()});
      const ownerPlan=await Treatment.findById(ownerSale.id);
      const ownerPayment={invoiceId:String(ownerPlan!.invoiceId),amount:100000,method:'CASH',receivedConfirmation:true};
      const ownerKey=randomUUID(); await call('payment',ownerPayment,ownerKey); await call('payment',ownerPayment,ownerKey);
      const ownerCommissions=await readPayroll(who,payrollQuery(new URLSearchParams({month,view:'commission',employee:who.id})));
      assert.equal(ownerCommissions.total,1); assert.equal(ownerCommissions.summary.saleCommission,5000);
      assert.equal(String(ownerCommissions.rows[0].staffId),who.id);
      assert.equal(ownerCommissions.rows[0].customerName,'Guest'); assert.equal(ownerCommissions.rows[0].customerPhone,'0912345678');
      const staffOnly=await readPayroll(employee,payrollQuery(new URLSearchParams({month,view:'commission'})));
      assert.equal(staffOnly.total,3); assert.ok(staffOnly.rows.every(r=>String(r.staffId)===employee.id));
      const salaryView=await readPayroll(who,payrollQuery(new URLSearchParams({month,view:'salary'})));
      assert.ok(salaryView.people.every(p=>p.role==='STAFF')); assert.ok(!salaryView.people.some(p=>String(p._id)===who.id));
      const ownerSalary=await readPayroll(who,payrollQuery(new URLSearchParams({month,view:'salary',employee:who.id})));
      assert.equal(ownerSalary.total,0); assert.equal(ownerSalary.workTotal,0); assert.equal(ownerSalary.leaveTotal,0); assert.equal(ownerSalary.salarySummary.length,0);
      for (const [action,data] of [
        ['setStaffSalary',{staffId:who.id,baseSalary:1000000}],
        ['setSalaryPolicy',{staffId:who.id,standardDays:26,paidLeaveDays:0,mode:'NONE'}],
        ['recordWorkday',{staffId:who.id,day:spaDay(),period:'FULL'}],
        ['recordStaffLeave',{staffId:who.id,day:spaDay(),period:'FULL',type:'PERMITTED'}],
        ['savePayroll',{staffId:who.id,month,baseSalary:1000000}],
      ] as const) await assert.rejects(call(action,data));
      const afterOwnerRejection=await readPayroll(who,payrollQuery(new URLSearchParams({month,view:'commission',employee:who.id})));
      assert.equal(afterOwnerRejection.summary.saleCommission,5000);


    });
    await t.test('shared package sale commissions: equal pool, installments, rollback, refunds and payroll', async () => {
      const spa=await Spa.create({name:'Shared commission '+randomUUID()}); extraSpaIds.push(spa._id);
      const scope={spaId:spa._id}; await Control.create(scope);
      const people=[];
      for(const role of ['OWNER','STAFF','STAFF']) people.push(await User.create({...scope,name:'Share '+role+' '+people.length,email:randomUUID()+'@example.test',passwordHash:hashPassword(randomUUID()),role}));
      const who:Actor={id:String(people[0]._id),spaId:String(spa._id),name:people[0].name,role:'OWNER',cashier:false};
      const worker:Actor={...who,id:String(people[1]._id),name:people[1].name,role:'STAFF'};
      const call=(action:string,data:unknown,key=randomUUID())=>operate(who,action,withFixtureProductSeller(action,data,who.id),key);
      await call('openDay',{day:spaDay(),opening:0});
      const customer=await call('customer',{name:'Shared guest',phone:'0912345678'});
      const service=await call('service',{name:'Shared service',duration:60,price:2000000});
      const template=await call('packageTemplate',{name:'Shared plan',serviceId:service.id,totalSessions:10,price:2000000});
      const sale={customerId:customer.id,templateId:template.id,dueDate:spaDay(),participantIds:people.slice(1).map(p=>String(p._id))};
      const before=await Invoice.countDocuments(scope);
      await assert.rejects(call('sellPackage',{...sale,participantIds:[worker.id,worker.id]}));
      await assert.rejects(call('sellPackage',{...sale,participantIds:[worker.id,actor.id]}));
      await User.updateOne({_id:people[2]._id},{$set:{active:false}});
      await assert.rejects(call('sellPackage',sale)); await User.updateOne({_id:people[2]._id},{$set:{active:true}});
      assert.equal(await Invoice.countDocuments(scope),before);
      const sold=await call('sellPackage',sale); const plan=await Treatment.findById(sold.id); const invoiceId=String(plan!.invoiceId);
      const purchase=(await Invoice.findById(invoiceId))!; assert.equal(purchase.saleCommissionVersion,2); assert.equal(purchase.saleParticipants.length,2);
      assert.equal(await SharedSaleCommission.countDocuments(scope),0);
      const payment={invoiceId,amount:1000001,method:'CASH',receivedConfirmation:true}; const key=randomUUID();
      const paid=await call('payment',payment,key); assert.deepEqual(await call('payment',payment,key),paid);
      await call('payment',{...payment,amount:999999});
      assert.equal(await SharedSaleCommission.countDocuments(scope),4); assert.equal(await SaleCommission.countDocuments(scope),0);
      let ledger=await SharedSaleCommission.find(scope); assert.equal(ledger.reduce((n,r)=>n+r.amount,0),100000);
      for(const person of people.slice(1)) assert.equal(ledger.filter(r=>String(r.staffId)===String(person._id)).reduce((n,r)=>n+r.amount,0),50000);
      // The purchase snapshot survives staff name/activity changes.
      await User.updateOne({_id:people[2]._id},{$set:{name:'Changed after sale',active:false}});
      const month=spaDay().slice(0,7);
      const view=await readPayroll(worker,payrollQuery(new URLSearchParams({month,view:'commission'})));
      assert.equal(view.summary.saleCommission,50000); assert.ok(view.rows.every(r=>String(r.staffId)===worker.id && r.shareCount===2));
      assert.equal(view.rows[0].customerName,'Shared guest');
      await assert.rejects(readPayroll(worker,payrollQuery(new URLSearchParams({month,view:'commission',employee:who.id}))));
      const overview=await readPayroll(who,payrollQuery(new URLSearchParams({month,view:'salary',employee:worker.id})));
      assert.equal(overview.total,1); assert.equal(overview.rows.length,1); assert.equal(overview.rows[0].status,'NOT_CREATED');
      assert.equal(overview.rows[0].total,null); assert.equal(overview.rows[0].saleCommissionTotal,50000);
      assert.equal(await Payroll.countDocuments({...scope,staffId:worker.id}),0);
      const draft=await call('savePayroll',{staffId:worker.id,month,baseSalary:0}); const payroll=(await Payroll.findById(draft.id))!;
      assert.equal(payroll.saleCommissionTotal,50000); assert.equal(payroll.sharedSaleCommissionIds.length,2); assert.equal(payroll.saleCommissionIds.length,0);
      await call('approvePayroll',{id:draft.id,expectedTotal:50000}); await call('payPayroll',{id:draft.id,method:'CASH',receivedConfirmation:true});
      assert.equal(await SharedSaleCommission.countDocuments({...scope,payrollId:payroll._id}),2);
      await call('refundPackage',{invoiceId,amount:500000,method:'CASH',receivedConfirmation:true,reason:'Approved exception test',exceptionApproved:true});
      ledger=await SharedSaleCommission.find(scope); assert.equal(ledger.reduce((n,r)=>n+r.amount,0),75000);
      assert.equal((await Payroll.findById(draft.id))!.total,50000); assert.equal((await Payroll.findById(draft.id))!.status,'PAID');
      assert.equal(await SharedSaleCommission.countDocuments({...scope,staffId:worker.id,amount:-12500,payrollId:{$exists:false}}),1);
      const invoiceAfter=await Invoice.findById(invoiceId); assert.equal(invoiceAfter!.saleCommissionAccrued,75000);
      await User.updateOne({_id:people[2]._id},{$set:{active:true}});
      const three=await call('sellPackage',{...sale,participantIds:people.map(p=>String(p._id))}); const threePlan=await Treatment.findById(three.id);
      await call('payment',{...payment,invoiceId:String(threePlan!.invoiceId),amount:2000000});
      const thirds=await SharedSaleCommission.find({...scope,invoiceId:threePlan!.invoiceId});
      assert.equal(thirds.length,3); assert.equal(thirds.reduce((n,r)=>n+r.amount,0),100000);
      assert.equal(Math.max(...thirds.map(r=>r.amount))-Math.min(...thirds.map(r=>r.amount)),1);
      const own=await readPayroll(who,payrollQuery(new URLSearchParams({month,view:'commission',employee:who.id})));
      assert.equal(own.summary.saleCommission,thirds.find(r=>String(r.staffId)===who.id)!.amount);
    });
    await t.test('catalog import: owner authentication, concurrent retries, package date and atomic rollback', async () => {
      const spa = await Spa.create({ name: 'Catalog import fixture' }); extraSpaIds.push(spa._id);
      const scope = { spaId: spa._id }, password = randomUUID();
      const owner = await User.create({ ...scope, name: 'Catalog owner', email: randomUUID() + '@example.test', passwordHash: hashPassword(password), role: 'OWNER' });
      const employee = await User.create({ ...scope, name: 'Catalog staff', email: randomUUID() + '@example.test', passwordHash: hashPassword(password), role: 'STAFF' });
      await Control.create({ ...scope, revision: 0 });
      const row: CatalogEntry = { row: 2, service: { name: 'Triệt lông Nách', category: 'TRIỆT LÔNG', price: 100000, commission: 0 }, source: { min: 700000, max: 700000, notes: 'fixture' }, package: { name: 'Triệt lông Nách · 3 năm', packageType: 'TIME', durationMonths: 36, price: 700000 } };
      await assert.rejects(importCatalog(String(employee._id), password, [row]), (e:any)=>e.status===403);
      await assert.rejects(importCatalog(String(owner._id), 'wrong', [row]), (e:any)=>e.status===403);
      await Promise.all([importCatalog(String(owner._id), password, [row]), importCatalog(String(owner._id), password, [row])]);
      assert.equal(await Service.countDocuments(scope), 1); assert.equal(await PackageTemplate.countDocuments(scope), 1);
      assert.equal(await Audit.countDocuments({ ...scope, action:'importCatalog' }), 1);
      assert.equal(await Invoice.countDocuments(scope), 0); assert.equal(await CashEntry.countDocuments(scope), 0); assert.equal(await Commission.countDocuments(scope), 0);
      const plan = await PackageTemplate.findOne(scope), service = await Service.findOne(scope);
      assert.equal(service!.duration, undefined); assert.equal(service!.price,100000); assert.equal(plan!.price,700000); assert.equal(plan!.totalSessions,undefined);
      await assert.rejects(importCatalog(String(owner._id), password, [{...row,service:{...row.service,price:200000}}]), (e:any)=>e.status===409);
      const originalCreate = PackageTemplate.create;
      try {
        (PackageTemplate as any).create = async () => { throw new Error('import rollback fixture'); };
        await assert.rejects(importCatalog(String(owner._id),password,[{...row,row:3,service:{...row.service,name:'Triệt lông Mép'},package:{...row.package!,name:'Triệt lông Mép · 3 năm'}}]), /import rollback/);
      } finally { (PackageTemplate as any).create = originalCreate; }
      assert.equal(await Service.countDocuments(scope),1); assert.equal(await Idempotency.countDocuments(scope),1);
      const guest=await Customer.create({...scope,name:'Catalog guest',phone:'0987654321'});
      const who: Actor = {id:String(owner._id),spaId:String(spa._id),name:owner.name,role:'OWNER',cashier:true};
      const sale=await operate(who,'sellPackage',{customerId:String(guest._id),templateId:String(plan!._id),dueDate:spaDay(),startsOn:'2020-01-01'},randomUUID());
      const treatment=await Treatment.findById(sale.id);
      assert.equal(treatment!.startsOn,spaDay()); assert.equal(treatment!.packageType,'TIME'); assert.equal(treatment!.remaining,undefined);
      const visit=await operate(who,'appointment',{customerId:String(guest._id),serviceId:String(service!._id),staffId:who.id,startAt: spaDay(new Date(Date.now()+86400000))+'T22:00:00+07:00'},randomUUID());
      assert.equal((await Appointment.findById(visit.id))!.endAt,undefined);
    });
    await t.test('package-owner sessions, multi-package checkout, due date preservation, rollback and concurrency', async () => {
      const spa = await Spa.create({ name: 'Multi-use integration ' + randomUUID() }); extraSpaIds.push(spa._id);
      const scope = { spaId: spa._id };
      await Control.create(scope);
      const owner = await User.create({ ...scope, name: 'Owner Multi', email: randomUUID() + '@example.test', passwordHash: hashPassword(randomUUID()), role: 'OWNER', cashier: true });
      const staff = await User.create({ ...scope, name: 'Staff Multi', email: randomUUID() + '@example.test', passwordHash: hashPassword(randomUUID()), role: 'STAFF', cashier: false });
      const who: Actor = { id: String(owner._id), spaId: String(spa._id), name: owner.name, role: 'OWNER', cashier: true };
      const callOp = (action: string, data: unknown, key = randomUUID()) => operate(who, action, withFixtureProductSeller(action,data,who.id), key);

      await callOp('openDay', { day: spaDay(), opening: 0 });
      const customerA = await Customer.create({ ...scope, name: 'Khách A', phone: '0901111111' });
      const customerB = await Customer.create({ ...scope, name: 'Người thân B', phone: '0902222222' });
      const service = await Service.create({ ...scope, name: 'Chăm sóc da', price: 500000, duration: 60, commission: 25000, active: true });
      const template = await PackageTemplate.create({ ...scope, serviceId: service._id, name: 'Gói chăm sóc da 10 buổi', price: 4000000, totalSessions: 10, packageType: 'SESSIONS', active: true });

      // 1. Sell multiple packages of the SAME template in one invoice via checkout
      const cartKey = randomUUID();
      const multiCart = {
        customerId: String(customerA._id),
        actions: [
          { action: 'sellPackage', data: { cartId: 'c1', templateId: String(template._id), dueDate: spaDay() } },
          { action: 'sellPackage', data: { cartId: 'c2', templateId: String(template._id), dueDate: spaDay() } },
        ]
      };
      const cartResult = await callOp('checkout', multiCart, cartKey);
      const replayResult = await callOp('checkout', multiCart, cartKey);
      assert.equal(cartResult.invoiceId, replayResult.invoiceId);
      const invoice = await Invoice.findById(cartResult.invoiceId);
      assert.ok(invoice);
      assert.equal(invoice!.packageItems?.length, 2);
      assert.equal(invoice!.total, 8000000);
      assert.equal(invoice!.paid, 0);

      const treatments = await Treatment.find({ ...scope, invoiceId: invoice!._id });
      assert.equal(treatments.length, 2);
      const treatment1 = treatments[0];

      // 2. Multiple explicit uses remain attributed to the package owner
      const sig1 = { version: 1 as const, strokes: [[[0.1, 0.1], [0.2, 0.2], [0.3, 0.3]]] as [number, number][][] };
      const sig2 = { version: 1 as const, strokes: [[[0.4, 0.4], [0.5, 0.5], [0.6, 0.6]]] as [number, number][][] };
      const useBatchKey = randomUUID();
      const useBatchPayload = {
        treatmentId: String(treatment1._id),
        remainingBefore: 10,
        sessions: [
          {
            staffId: String(staff._id),
            signature: sig1,
          },
          {
            staffId: String(staff._id),
            signature: sig2,
          }
        ]
      };
      const firstUseBatch=await callOp('use',useBatchPayload,useBatchKey);
      assert.deepEqual(await callOp('use',useBatchPayload,useBatchKey),firstUseBatch);

      const refreshedTreatment1 = await Treatment.findById(treatment1._id);
      assert.equal(refreshedTreatment1!.remaining, 8, 'Deducted exactly 2 sessions');

      const uses = await TreatmentUse.find({ ...scope, treatmentId: treatment1._id }).sort({ createdAt: 1 });
      assert.equal(uses.length, 2);
      for(const use of uses){
        assert.equal(String(use.customerId),String(customerA._id));
        assert.equal(String(use.ownerCustomerId),String(customerA._id));
        const stored=use.toObject(),snapshot=JSON.parse(use.snapshot!);
        for(const field of ['recipientCustomerId','recipientName','recipientPhone','isShared']){
          assert.equal(Object.hasOwn(stored,field),false);
          assert.equal(Object.hasOwn(snapshot,field),false);
        }
      }
      // One additional unsigned save consumes one session; retry consumes none.
      const oneKey=randomUUID(),onePayload={treatmentId:String(treatment1._id),remainingBefore:8,staffId:String(staff._id)};
      const one=await callOp('use',onePayload,oneKey);
      assert.deepEqual(await callOp('use',onePayload,oneKey),one);
      assert.equal((await Treatment.findById(treatment1._id))!.remaining,7);
      await assert.rejects(callOp('use',{...onePayload,recipientName:'Removed input'}));
      assert.equal((await Treatment.findById(treatment1._id))!.remaining,7);

      // 4. Concurrency: race condition between two competing batch use requests
      const sigA = { version: 1 as const, strokes: [[[0.1, 0.2], [0.3, 0.4], [0.5, 0.6]]] as [number, number][][] };
      const sigB = { version: 1 as const, strokes: [[[0.2, 0.3], [0.4, 0.5], [0.6, 0.7]]] as [number, number][][] };
      const sigC = { version: 1 as const, strokes: [[[0.3, 0.4], [0.5, 0.6], [0.7, 0.8]]] as [number, number][][] };
      const sigD = { version: 1 as const, strokes: [[[0.4, 0.5], [0.6, 0.7], [0.8, 0.9]]] as [number, number][][] };
      const sigE = { version: 1 as const, strokes: [[[0.5, 0.6], [0.7, 0.8], [0.9, 0.1]]] as [number, number][][] };
      const competingUses1 = [
        { signature: sigA }, { signature: sigB },
        { signature: sigC }, { signature: sigD },
        { signature: sigE }
      ];
      const competingUses2 = [
        { signature: sigA }, { signature: sigB },
        { signature: sigC }, { signature: sigD },
        { signature: sigE }
      ];
      const results = await Promise.allSettled([
        callOp('use', { treatmentId: String(treatment1._id), remainingBefore: 7, staffId:who.id, sessions: competingUses1 }),
        callOp('use', { treatmentId: String(treatment1._id), remainingBefore: 7, staffId:who.id, sessions: competingUses2 })
      ]);
      const fulfilled = results.filter(r => r.status === 'fulfilled');
      const rejected = results.filter(r => r.status === 'rejected');
      assert.equal(fulfilled.length, 1, 'Only one competing request succeeds');
      assert.equal(rejected.length, 1, 'Competing request exceeding quota is rejected');
      assert.equal((await Treatment.findById(treatment1._id))!.remaining, 2);

      // 5. Preserving due date on invoice update
      const standaloneService = await callOp('serviceInvoice', {
        customerId: String(customerA._id),
        dueDate: '2026-12-31',
        items: [{ serviceId: String(service._id), total: 500000, performerId:who.id }]
      });
      const bill = await Invoice.findById(standaloneService.id);
      assert.equal(bill!.dueDate, '2026-12-31');

      // Pay in full
      await callOp('payment', {
        invoiceId: String(bill!._id),
        amount: 500000,
        method: 'CASH',
        receivedConfirmation: true
      });
      assert.equal((await Invoice.findById(bill!._id))!.paid, 500000);

      // Paid invoices are protected from content edits; the UI routes them to the date-only form.
      const beforeUpdate = (await Invoice.findById(bill!._id))!.toObject();
      const paymentsBefore=await Payment.find({spaId:scope.spaId,invoiceId:bill!._id}).lean();
      const receiptsBefore=await CashEntry.find({_id:{$in:paymentsBefore.map(row=>row.receiptId)}}).lean();
      const commissionsBefore=await Commission.find({spaId:scope.spaId,invoiceId:bill!._id}).lean();
      const lineCommissionsBefore=await InvoiceLineCommission.find({spaId:scope.spaId,invoiceId:bill!._id}).lean();
      const updateAuditCount=await Audit.countDocuments({spaId:scope.spaId,action:'updateInvoice',targetId:bill!._id});
      await assert.rejects(callOp('updateInvoice', {
        id: String(bill!._id),
        expectedUpdatedAt: beforeUpdate.updatedAt.toISOString(),
        description: 'Đã cập nhật ghi chú',
        total: 500000,
        reason: 'Sửa ghi chú'
      }),/đã phát sinh giao dịch/i);
      const afterUpdate = await Invoice.findById(bill!._id);
      assert.deepEqual(afterUpdate!.toObject(),beforeUpdate,'rejected paid-invoice edit leaves the full invoice unchanged');
      assert.equal(afterUpdate!.dueDate, '2026-12-31', 'dueDate remains unchanged after rejected content edit');
      assert.deepEqual(await Payment.find({spaId:scope.spaId,invoiceId:bill!._id}).lean(),paymentsBefore,'payment history is unchanged');
      assert.deepEqual(await CashEntry.find({_id:{$in:paymentsBefore.map(row=>row.receiptId)}}).lean(),receiptsBefore,'cash receipts are unchanged');
      assert.deepEqual(await Commission.find({spaId:scope.spaId,invoiceId:bill!._id}).lean(),commissionsBefore,'legacy commission ledger is unchanged');
      assert.deepEqual(await InvoiceLineCommission.find({spaId:scope.spaId,invoiceId:bill!._id}).lean(),lineCommissionsBefore,'per-line commission ledger is unchanged');
      assert.equal(await Audit.countDocuments({spaId:scope.spaId,action:'updateInvoice',targetId:bill!._id}),updateAuditCount,'rejected edit writes no audit');
    });
    await t.test('new invoice prices: zero, actual totals, fixed service commission and stock',async()=>{
      const customer=await call('customer',{name:'Price fixture '+randomUUID(),phone:'099'+String(Date.now()).slice(-7)});
      const svc=await call('service',{name:'Price fixture '+randomUUID(),price:300000,commission:15000});
      const template=await call('packageTemplate',{serviceId:svc.id,name:'Price fixture '+randomUUID(),price:900000,totalSessions:10});
      const product=await call('product',{name:'Price fixture '+randomUUID(),sizeMl:100,price:80000});
      await call('stockMovement',{productId:product.id,direction:'IN',quantity:10});
      const paymentsBefore=await Payment.countDocuments({spaId}),cashBefore=await CashEntry.countDocuments({spaId});
      for(const total of [0,123000]){
        const result=await call('serviceInvoice',{customerId:customer.id,items:[{serviceId:svc.id,total,performerId:actor.id}]});
        const bill=await Invoice.findOne({spaId,_id:result.id});assert.equal(bill!.total,total);assert.equal(bill!.paid,0);
        const ledger=await InvoiceLineCommission.findOne({spaId,invoiceId:bill!._id});assert.equal(ledger!.amount,15000);
        if(!total)assert.equal(bill!.status,'PAID');
      }
      const free=await call('sellPackage',{customerId:customer.id,templateId:template.id,total:0});
      const purchase=await Invoice.findOne({spaId,_id:free.invoiceId});assert.equal(purchase!.total,0);assert.equal(purchase!.paid,0);
      const plan=await Treatment.findOne({spaId,invoiceId:purchase!._id});assert.equal(plan!.remaining,10);
      assert.equal(await SaleCommission.countDocuments({spaId,invoiceId:purchase!._id}),0);
      const used=await call('invoice',{customerId:customer.id,serviceId:svc.id,treatments:[{treatmentId:String(plan!._id),remainingBefore:10,performerId:actor.id}],additionalServices:[{serviceId:svc.id,total:0,performerId:actor.id}],additionalProducts:[{productId:product.id,unitPrice:0,quantity:1}]});
      assert.equal((await Invoice.findOne({spaId,_id:used.id}))!.total,0);
      assert.equal((await Treatment.findOne({spaId,_id:plan!._id}))!.remaining,9);
      assert.equal(await TreatmentUse.countDocuments({spaId,treatmentId:plan!._id}),1);
      for(const action of ['productInvoice','sellProduct']){
        const result=await call(action,action==='productInvoice'?{customerId:customer.id,items:[{productId:product.id,quantity:2,unitPrice:0}]}:{customerId:customer.id,productId:product.id,quantity:2,unitPrice:0});
        assert.equal((await Invoice.findOne({spaId,_id:result.id}))!.total,0);
      }
      assert.equal((await Product.findOne({spaId,_id:product.id}))!.stock,5);
      assert.equal(await Payment.countDocuments({spaId}),paymentsBefore);assert.equal(await CashEntry.countDocuments({spaId}),cashBefore);
      for(const action of ['serviceInvoice','sellPackage','productInvoice']){
        const data=action==='serviceInvoice'?{customerId:customer.id,items:[{serviceId:svc.id,total:-1}]}:action==='sellPackage'?{customerId:customer.id,templateId:template.id,total:-1}:{customerId:customer.id,items:[{productId:product.id,unitPrice:-1,quantity:1}]};
        await assert.rejects(call(action,data));
      }
    });
    await t.test('late invoice business date: revenue, commissions, automatic drafts, receipt preservation and settled locks',()=>invoiceBusinessDateIntegration(extraSpaIds));
    await t.test('invoice adjustment business date: real aggregation, four ledgers, projected payroll, rollback and settled snapshot protection',test=>invoiceAdjustmentBusinessDateIntegration(extraSpaIds,test));
    await t.test('package advisor replacement: preservation, rounding, chain, payroll, race and rollback',()=>invoiceReplacementIntegration(extraSpaIds));
    await t.test('P2 replacement: real transfer, distinct ledger timestamps, payroll periods and scoped legacy migration',()=>invoiceReplacementP2Integration(extraSpaIds));
  } catch (error) {
    hasPrimaryError = true;
    primaryError = error;
  } finally {
    await finalizeIntegrationRun({
      hasPrimaryError,
      primaryError,
      cleanup: async () => {
        const fixtureSpaIds = [...new Set([...(spaId ? [spaId] : []), ...extraSpaIds])];
        const connected = mongoose.connection.readyState === 1;
        const db = connected ? mongoose.connection.db : undefined;
        await cleanupIntegrationFixtures({
          spaIds: connected ? fixtureSpaIds : [],
          models: connected ? allModels : [],
          Spa,
          imageBucket: db ? () => new mongoose.mongo.GridFSBucket(db, { bucketName: 'product_images' }) : undefined,
        });
      },
      disconnect: () => mongoose.disconnect(),
    });
  }
});

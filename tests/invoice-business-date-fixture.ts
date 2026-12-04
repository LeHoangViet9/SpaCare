import assert from 'node:assert/strict';
import {mock} from 'node:test';
mock.timers.enable({apis:['Date'],now:new Date('2026-12-01T05:00:00Z')});
import mongoose from 'mongoose';
import {randomUUID} from 'node:crypto';
import {invoiceContentContext} from '../src/lib/invoice-content';
mock.module('../src/lib/db.ts',{namedExports:{connect:async()=>{},DatabaseUnavailableError:class extends Error{}}});
const {operate}=await import('../src/lib/operations');
import {allModels, PackageTemplate, TreatmentUse, Appointment, Invoice, InvoiceAdjustment, User, Control, Customer, CashEntry, Payment, Deposit, Allocation, CashCard, CashCardUse, Treatment, Commission, InvoiceLineCommission, SaleCommission, SharedSaleCommission, Payroll, Service, Product, StockMovement, Day, Audit, Idempotency} from '../src/lib/models';
import {spaDay} from '../src/lib/rules';
import {cashFlowNet} from '../src/lib/cash-flow';
const id=()=>String(new mongoose.Types.ObjectId()),spaId=id(),owner=id(),customer=id(),service=id(),tech=id(),tech2=id();
const actor={id:owner,spaId,name:'Owner',role:'OWNER' as const,cashier:false};
const clone=(v:any)=>JSON.parse(JSON.stringify(v));let state:Record<string,any[]>={};let tick=Date.now(),fail='';
function match(row:any,f:any):boolean{return Object.entries(f).every(([key,value]:any)=>{
  if(key==='$or')return value.some((p:any)=>match(row,p));if(key==='$and')return value.every((p:any)=>match(row,p));
  const actual=row[key];if(value&&typeof value==='object'&&!(value instanceof mongoose.Types.ObjectId)&&!(value instanceof Date))return Object.entries(value).every(([op,v]:any)=>{
    if(op==='$exists')return (actual!==undefined)===v;if(op==='$in')return v.some((n:any)=>(Array.isArray(actual)?actual:[actual]).some((a:any)=>String(n)===String(a)));if(op==='$ne')return String(actual)!==String(v);
    if(op==='$gte')return new Date(actual)>=new Date(v);if(op==='$lt')return new Date(actual)<new Date(v);throw Error('Unhandled filter '+op);
  });return String(actual)===String(value);
});}
function doc(name:string,row:any):any{
  if(!row)return null;const result={...clone(row)};
  for(const field of ['createdAt','updatedAt','earnedAt','performedAt'])if(result[field])result[field]=new Date(result[field]);
  return Object.assign(result,{toObject(this:any){const {save,toObject,...value}=this;return clone(value);},async save(this:any,options:any){assert.ok(options.session);const model=allModels.find(m=>m.modelName===name)!;await new model(this.toObject()).validate();this.updatedAt=new Date(++tick);state[name][state[name].findIndex(r=>String(r._id)===String(this._id))]=this.toObject();}});
}
function query(value:any):any{return {select(){return this;},sort(){return this;},session(){return this;},lean:async()=>clone(value),then:(resolve:any,reject:any)=>Promise.resolve(value).then(resolve,reject)};}
for(const model of allModels){
 const name=model.modelName;state[name]=name==='Spa'?[{_id:spaId,active:true}]:[];
 (model as any).find=(f:any)=>query(state[name].filter(r=>match(r,f)).map(r=>doc(name,r)));
 (model as any).findOne=(f:any)=>query(doc(name,state[name].find(r=>match(r,f))));
 (model as any).exists=(f:any)=>query(state[name].find(r=>match(r,f))||null);
 (model as any).countDocuments=(f:any)=>query(state[name].filter(r=>match(r,f)).length);
 (model as any).findOneAndUpdate=(f:any,u:any)=>{const row=state[name].find(r=>match(r,f));if(row)for(const [key,value]of Object.entries(u.$inc||{}))row[key]=(row[key]||0)+Number(value);return query(doc(name,row));};
 (model as any).updateMany=async(f:any,u:any,options:any)=>{assert.ok(options.session);for(const row of state[name].filter(r=>match(r,f)))Object.assign(row,u.$set);};
 (model as any).updateOne=async(f:any,u:any,options:any)=>{assert.ok(options.session);if(name==='Invoice'&&u.$set?.createdAt)assert.ok(options.overwriteImmutable);const row=state[name].find(r=>match(r,f));assert.ok(row);Object.assign(row,clone(u.$set));};
 (model as any).create=async(rows:any[],options:any)=>{assert.ok(options.session);if(fail===name)throw Error('INJECTED_'+name);const result=[];for(const values of rows){const v=new model({...values,createdAt:values.createdAt || new Date(++tick),updatedAt:new Date(++tick)});await v.validate();const row=clone(v.toObject());state[name].push(row);result.push(doc(name,row));}return result;};
}
(mongoose as any).connect=()=>assert.fail('No database allowed in model doubles');(mongoose.connection as any).readyState=1;
process.env.MONGODB_URI='mongodb://127.0.0.1:1/spacare_test';
let queue=Promise.resolve();(mongoose.connection as any).transaction=(fn:any)=>{const result=queue.then(async()=>{const before=clone(state);try{return await fn({fixture:true});}catch(e){state=before;throw e;}});queue=result.catch(()=>{});return result;};
const add=(model:any,fields:any)=>{const row={_id:id(),spaId,createdAt:new Date(++tick).toISOString(),updatedAt:new Date(tick).toISOString(),...fields};state[model.modelName].push(row);return row;};
add(Control,{revision:0});add(User,{_id:owner,name:'Owner',role:'OWNER',active:true});add(User,{_id:tech,name:'Technician',role:'STAFF',active:true,cashier:true});
add(User,{_id:tech2,name:'Technician 2',role:'STAFF',active:true,cashier:true});
add(Customer,{_id:customer,name:'Customer'});add(Service,{_id:service,name:'Service',active:true,commission:10000});add(Day,{day:spaDay(),status:'OPEN'});
const call=(action:string,data:any,key=randomUUID())=>operate(actor,action,data,key);
const current=(invoiceId:string)=>state.Invoice.find(row=>row._id===invoiceId);
const payroll=(staffId:string,month:string)=>state.Payroll.find(row=>row.staffId===staffId&&row.month===month);
for(const staffId of [tech,tech2])for(const month of ['2026-11','2026-12'])await call('savePayroll',{staffId,month,baseSalary:5000000});
const payrollCreated=state.Payroll.map(row=>[row._id,row.createdAt]);
const products=[tech,tech2].map((staffId,i)=>add(Product,{name:'Product '+i,sku:'BUSINESS-'+i,unit:'Sản phẩm',stock:12,active:true,price:50000}));
const raw={customerId:customer,issuedOn:'2026-11-01',items:[{serviceId:service,total:200000,performerIds:[tech,tech2]}],
  additionalProducts:products.map((p,i)=>({productId:p._id,quantity:1,unitPrice:50000+(i===0?1:0),productSellerId:i===0?tech:tech2})),
  payments:[{amount:300001,method:'CASH',receivedOn:'2026-12-01',receivedConfirmation:true}]};
const createKey=randomUUID(),created=await call('serviceInvoice',raw,createKey);
await call('serviceInvoice',raw,createKey);
const bill=current(created.id);
assert.equal(spaDay(new Date(bill.createdAt)),'2026-11-01');assert.equal(spaDay(new Date(bill.recordedAt)),'2026-12-01');
assert.equal(spaDay(new Date(bill.performedAt)),'2026-12-01');
const serviceRows=state.InvoiceLineCommission.filter(row=>row.invoiceId===bill._id);
assert.equal(serviceRows.length,1);assert.equal(serviceRows[0].staffId,tech);assert.equal(serviceRows[0].amount,10000);
assert.deepEqual(bill.serviceItems[0].performerIds,[tech,tech2]);
const productRows=state.SaleCommission.filter(row=>row.invoiceId===bill._id);
assert.equal(productRows.reduce((n,row)=>n+row.amount,0),5000);
assert.deepEqual(productRows.map(row=>row.amount),[2500,2500]);
for(const row of [...serviceRows,...productRows])assert.equal(spaDay(new Date(row.earnedAt)).slice(0,7),'2026-11');
assert.equal(payroll(tech,'2026-11').total,5012500);assert.equal(payroll(tech2,'2026-11').total,5002500);
assert.equal(payroll(tech,'2026-12').total,5000000);assert.equal(payroll(tech,'2026-11').needsRecalculation,false);
assert.equal(state.Payment.filter(row=>row.invoiceId===bill._id).length,1);assert.equal(state.CashEntry.at(-1).day,'2026-12-01');
assert.equal(spaDay(new Date(state.Payment.at(-1).createdAt)),'2026-12-01');
const operationsBefore=clone([state.Payment,state.CashEntry,state.StockMovement]), performedAt=bill.performedAt;
const ledgerCreated=[...serviceRows,...productRows].map(row=>[row._id,row.createdAt]);
// Editing the same business day also repairs a legacy unsettled source period.
state.InvoiceLineCommission.find(row=>row._id===serviceRows[0]._id).earnedAt='2026-12-01T05:00:00.000Z';
await call('correctInvoiceDate',{id:bill._id,expectedUpdatedAt:bill.updatedAt,issuedOn:'2026-11-01',reason:'Reconcile old unsettled period'});
assert.equal(spaDay(new Date(state.InvoiceLineCommission.find(row=>row._id===serviceRows[0]._id).earnedAt)).slice(0,7),'2026-11');
const correction={id:bill._id,expectedUpdatedAt:bill.updatedAt,issuedOn:'2026-12-01',reason:'Move business period'};
const moveKey=randomUUID();await call('correctInvoiceDate',correction,moveKey);await call('correctInvoiceDate',correction,moveKey);
assert.equal(payroll(tech,'2026-11').total,5000000);assert.equal(payroll(tech2,'2026-11').total,5000000);
assert.equal(payroll(tech,'2026-12').total,5012500);assert.equal(payroll(tech2,'2026-12').total,5002500);
assert.deepEqual([state.Payment,state.CashEntry,state.StockMovement],operationsBefore);assert.equal(current(bill._id).performedAt,performedAt);
assert.deepEqual(state.Payroll.map(row=>[row._id,row.createdAt]),payrollCreated);
assert.deepEqual([...state.InvoiceLineCommission,...state.SaleCommission].filter(row=>row.invoiceId===bill._id).map(row=>[row._id,row.createdAt]),ledgerCreated);
const beforeRollback=clone(state);fail='Audit';
await assert.rejects(call('correctInvoiceDate',{id:bill._id,expectedUpdatedAt:current(bill._id).updatedAt,issuedOn:'2026-11-01',reason:'Rollback'}));
fail='';assert.deepEqual(state,beforeRollback);
// Status-only APPROVED/PAID rows without snapshot ledgers never push new earnings to the next month.
const locked=add(User,{name:'Settled technician',role:'STAFF',active:true});
const statusOnly=add(Payroll,{staffId:locked._id,month:'2026-11',status:'PAID',total:777,commissionIds:[],invoiceLineCommissionIds:[],saleCommissionIds:[],sharedSaleCommissionIds:[]});
const statusOnlyBefore=clone(statusOnly);
const late=await call('serviceInvoice',{customerId:customer,issuedOn:'2026-11-02',items:[{serviceId:service,total:100000,performerId:locked._id}]});
const lateLedger=state.InvoiceLineCommission.find(row=>row.invoiceId===late.id);
assert.equal(spaDay(new Date(lateLedger.earnedAt)).slice(0,7),'2026-11');assert.deepEqual(state.Payroll.find(row=>row._id===statusOnly._id),statusOnlyBefore);
// Settled IDs are protected even for legacy payrolls without ledger.payrollId.
const december=payroll(tech,'2026-12');december.status='APPROVED';december.invoiceLineCommissionIds=[serviceRows[0]._id];
const beforeLockedMove=clone(state);
await assert.rejects(call('correctInvoiceDate',{id:bill._id,expectedUpdatedAt:current(bill._id).updatedAt,issuedOn:'2026-11-01',reason:'Settled transfer'}),e=>(e as any).status===409);
assert.deepEqual(state,beforeLockedMove);
// Void creates a compensating delta in the invoice's business period when unsettled.
const voidStaff=add(User,{name:'Void technician',role:'STAFF',active:true});
await call('savePayroll',{staffId:voidStaff._id,month:'2026-11',baseSalary:100000});
const toVoid=await call('serviceInvoice',{customerId:customer,issuedOn:'2026-11-03',items:[{serviceId:service,total:100000,performerId:voidStaff._id}]});
assert.equal(payroll(voidStaff._id,'2026-11').total,110000);
const voidInput={id:toVoid.id,expectedUpdatedAt:current(toVoid.id).updatedAt,mode:'VOID',total:0,reason:'Void late invoice',stockHandling:'KEEP_OUT',entitlementHandling:'KEEP',giftHandling:'KEEP'};
const voidPreview=await call('previewInvoiceAdjustment',voidInput),voidKey=randomUUID();
const confirmedVoid={...voidInput,confirmed:true,expectedPreview:voidPreview.previewToken};
await call('applyInvoiceAdjustment',confirmedVoid,voidKey);await call('applyInvoiceAdjustment',confirmedVoid,voidKey);
assert.equal(current(toVoid.id).status,'CANCELLED');assert.equal(payroll(voidStaff._id,'2026-11').total,100000);
assert.equal(state.InvoiceLineCommission.filter(row=>row.invoiceId===toVoid.id).reduce((n,row)=>n+row.amount,0),0);
assert.ok(state.InvoiceLineCommission.filter(row=>row.invoiceId===toVoid.id).every(row=>spaDay(new Date(row.earnedAt)).slice(0,7)==='2026-11'));
// Void of an unsettled invoice stays in 2026-11 even when 2026-11 has a status-only PAID payroll.
const lateVoid={id:late.id,expectedUpdatedAt:current(late.id).updatedAt,mode:'VOID',total:0,reason:'Void unsettled commission',stockHandling:'KEEP_OUT',entitlementHandling:'KEEP',giftHandling:'KEEP'};
const latePreview=await call('previewInvoiceAdjustment',lateVoid);
await call('applyInvoiceAdjustment',{...lateVoid,confirmed:true,expectedPreview:latePreview.previewToken});
assert.equal(state.InvoiceLineCommission.filter(row=>row.invoiceId===late.id).reduce((n,row)=>n+row.amount,0),0);
assert.ok(state.InvoiceLineCommission.filter(row=>row.invoiceId===late.id).every(row=>spaDay(new Date(row.earnedAt)).slice(0,7)==='2026-11'));
assert.deepEqual(state.Payroll.find(row=>row._id===statusOnly._id),statusOnlyBefore);
// Void of a ledger actually settled in a snapshot preserves the snapshot and places compensation in the next open month.
const settledStaff=add(User,{name:'Actually settled technician',role:'STAFF',active:true});
const settledBill=await call('serviceInvoice',{customerId:customer,issuedOn:'2026-11-04',items:[{serviceId:service,total:100000,performerId:settledStaff._id}]});
const settledLedger=state.InvoiceLineCommission.find(row=>row.invoiceId===settledBill.id);
const realSettled=add(Payroll,{staffId:settledStaff._id,month:'2026-11',status:'PAID',total:10000,commissionTotal:10000,invoiceLineCommissionIds:[settledLedger._id],approvedBy:owner,approvedAt:new Date().toISOString()});
settledLedger.payrollId=realSettled._id;
const realSettledBefore=clone(realSettled);
const settledVoid={id:settledBill.id,expectedUpdatedAt:current(settledBill.id).updatedAt,mode:'VOID',total:0,reason:'Void actually settled commission',stockHandling:'KEEP_OUT',entitlementHandling:'KEEP',giftHandling:'KEEP'};
const settledPreview=await call('previewInvoiceAdjustment',settledVoid);
await call('applyInvoiceAdjustment',{...settledVoid,confirmed:true,expectedPreview:settledPreview.previewToken});
assert.equal(state.InvoiceLineCommission.filter(row=>row.invoiceId===settledBill.id).reduce((n,row)=>n+row.amount,0),0);
const settledComp=state.InvoiceLineCommission.find(row=>row.invoiceId===settledBill.id&&row.sourceType==='INVOICE_ADJUSTMENT');
assert.equal(spaDay(new Date(settledComp.earnedAt)).slice(0,7),'2026-12');
assert.deepEqual(state.Payroll.find(row=>row._id===realSettled._id),realSettledBefore);
console.log('Business-date fixture passed.');

import assert from 'node:assert/strict';
import {mock} from 'node:test';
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
const clone=(v:any)=>JSON.parse(JSON.stringify(v));let state:Record<string,any[]>={};let tick=Date.now(),fail='';const tentativeWrites:string[]=[];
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
 (model as any).findOneAndUpdate=(f:any,u:any)=>{const row=state[name].find(r=>match(r,f));if(row)for(const [key,value]of Object.entries(u.$inc||{}))row[key]=(row[key]||0)+Number(value);if(name==='Day'&&row)tentativeWrites.push('Day.findOneAndUpdate');return query(doc(name,row));};
 (model as any).updateMany=async(f:any,u:any,options:any)=>{assert.ok(options.session);const rows=state[name].filter(r=>match(r,f));for(const row of rows)Object.assign(row,u.$set);return {matchedCount:rows.length};};
 (model as any).updateOne=async(f:any,u:any,options:any)=>{assert.ok(options.session);if(name==='Invoice'&&u.$set?.createdAt)assert.ok(options.overwriteImmutable);if(name==='CashEntry')tentativeWrites.push('CashEntry.updateOne');const row=state[name].find(r=>match(r,f));assert.ok(row);Object.assign(row,clone(u.$set));};
 (model as any).create=async(rows:any[],options:any)=>{assert.ok(options.session);if(fail===name)throw Error('INJECTED_'+name);const result=[];for(const values of rows){const v=new model({...values,createdAt:new Date(++tick),updatedAt:new Date(tick)});await v.validate();const row=clone(v.toObject());state[name].push(row);result.push(doc(name,row));}return result;};
}
(mongoose as any).connect=()=>assert.fail('No database allowed in model doubles');(mongoose.connection as any).readyState=1;
process.env.MONGODB_URI='mongodb://127.0.0.1:1/spacare_test';
let queue=Promise.resolve();(mongoose.connection as any).transaction=(fn:any)=>{const result=queue.then(async()=>{const before=clone(state);try{return await fn({fixture:true});}catch(e){state=before;throw e;}});queue=result.catch(()=>{});return result;};
const add=(model:any,fields:any)=>{const row={_id:id(),spaId,createdAt:new Date(++tick).toISOString(),updatedAt:new Date(tick).toISOString(),...fields};state[model.modelName].push(row);return row;};
const addSchemaValid=async(model:any,fields:any)=>{const row=new model({_id:id(),spaId,createdAt:new Date(++tick),updatedAt:new Date(tick),...fields});await row.validate();const value=clone(row.toObject());state[model.modelName].push(value);return value;};
add(Control,{revision:0});add(User,{_id:owner,name:'Owner',role:'OWNER',active:true});add(User,{_id:tech,name:'Technician',role:'STAFF',active:true,cashier:true});
add(User,{_id:tech2,name:'Technician 2',role:'STAFF',active:true,cashier:true});
add(Customer,{_id:customer,name:'Customer'});add(Service,{_id:service,name:'Service',active:true,commission:10000});add(Day,{day:spaDay(),status:'OPEN'});
const current=(bill:any)=>state.Invoice.find(r=>r._id===bill._id);
const call=(action:string,data:any,key=randomUUID())=>operate(actor,action,data,key);
function sale(){const bill=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',description:'Original',total:1000000,paid:1000000,status:'PAID',refunded:0});const entry=add(CashEntry,{customerId:customer,amount:1000000,day:spaDay(),method:'CASH',direction:'IN',kind:'PAYMENT',reversed:false});const payment=add(Payment,{invoiceId:bill._id,amount:1000000,receiptId:entry._id,reversed:false});return {bill,entry,payment};}
const payload=(bill:any,mode='CORRECT',total=600000)=>({id:bill._id,expectedUpdatedAt:current(bill).updatedAt,mode,total,reason:'Owner reason',stockHandling:'KEEP_OUT',entitlementHandling:'KEEP',giftHandling:'KEEP'});
const commit=async(data:any,key=randomUUID())=>{const preview=await call('previewInvoiceAdjustment',data);return {preview,data:{...data,confirmed:true,expectedPreview:preview.previewToken},key};};

const unpaid=()=>add(Invoice,{customerId:customer,description:'Original invoice',kind:'SERVICE',total:300000,paid:0,status:'OPEN',serviceItems:[{lineId:id(),serviceId:service,name:'Original service',total:300000,commission:10000,performerId:tech}]});
const context=async(bill:any)=>invoiceContentContext(spaId,doc('Invoice',current(bill)),{fixture:true} as any);
const revise=async(bill:any,content:any,total=current(bill).total)=>commit({...payload(bill,'CORRECT',total),content});
const first=unpaid(),prefill=await context(first);
assert.equal(prefill.client.customerId,customer);assert.equal(prefill.client.serviceItems[0].performerId,tech);assert.equal(prefill.client.serviceItems[0].total,300000);
// No-op keeps business data and ledgers byte-for-byte, even under a different key.
const unchanged=clone(current(first)),businessBefore=clone([state.Audit,state.InvoiceAdjustment,state.CashEntry,state.StockMovement]);
let req=await revise(first,prefill.client);assert.equal(req.preview.noChanges,true);
assert.equal((await call('applyInvoiceAdjustment',req.data,req.key)).noChanges,true);
assert.deepEqual(current(first),unchanged);assert.deepEqual([state.Audit,state.InvoiceAdjustment,state.CashEntry,state.StockMovement],businessBefore);
const otherCustomer=add(Customer,{name:'Correct customer'});
const transferBill=add(Invoice,{customerId:customer,description:'Unused package customer transfer',kind:'PACKAGE',total:100000,paid:0,status:'OPEN',packageItems:[{lineId:id(),treatmentId:id(),serviceId:service,name:'Unused package',total:100000,totalSessions:3,packageType:'SESSIONS'}]});
const transferPlan=add(Treatment,{invoiceId:transferBill._id,customerId:customer,serviceId:service,name:'Unused package',packageType:'SESSIONS',totalSessions:3,remaining:3,status:'ACTIVE'});
transferBill.packageItems[0].treatmentId=transferPlan._id;
const transferInput=payload(transferBill,'CORRECT',transferBill.total),transferPreview=await call('previewInvoiceAdjustment',{...transferInput,content:{customerId:otherCustomer._id}});
assert.equal(transferPreview.reconciliation.content.displayBefore.customerName,'Customer');assert.equal(transferPreview.reconciliation.content.displayAfter.customerName,'Correct customer');
await call('applyInvoiceAdjustment',{...transferInput,content:{customerId:otherCustomer._id},confirmed:true,expectedPreview:transferPreview.previewToken});
assert.equal(current(transferBill).customerId,otherCustomer._id);assert.equal(state.Treatment.find(r=>r._id===transferPlan._id).customerId,otherCustomer._id);
req=await revise(first,{description:'Corrected description',dueDate:'2026-11-09'});
assert.equal(req.preview.reconciliation.content.displayAfter.customerName,'Customer');
await call('applyInvoiceAdjustment',req.data,req.key);await call('applyInvoiceAdjustment',req.data,req.key);
assert.equal(current(first).description,'Corrected description');assert.equal(current(first).customerId,customer);
assert.equal(current(first).financialRevision,undefined);assert.equal(state.InvoiceAdjustment.filter(r=>r.invoiceId===first._id).length,1);
assert.deepEqual(state.InvoiceAdjustment.find(r=>r.invoiceId===first._id).reconciliation.changedFields.sort(),['description','dueDate']);
const replacementService=add(Service,{name:'Replacement service',active:true,commission:20000});
const beforeCrossType=clone(state);
for(const content of [{productItems:[{key:'cross-product',productId:id(),quantity:1,unitPrice:1000}]},{packageItems:[{key:'cross-package',templateId:id(),total:1000,totalSessions:1}]},{participantIds:[tech]}])await assert.rejects(revise(first,content),(e:any)=>e.status===409);
assert.deepEqual(state,beforeCrossType);
const lineInvoice=unpaid();req=await revise(lineInvoice,{serviceItems:[{key:'new-row',serviceId:replacementService._id,total:500000,performerId:owner}]},500000);
assert.equal(req.preview.after.serviceItems[0].name,'Replacement service');assert.equal(req.preview.before.serviceItems[0].name,'Original service');
await call('applyInvoiceAdjustment',req.data,req.key);assert.equal(current(lineInvoice).total-current(lineInvoice).paid,500000);assert.equal(state.Commission.length+state.InvoiceLineCommission.length,0);
assert.equal(state.InvoiceAdjustment.find(r=>r.invoiceId===lineInvoice._id).before.serviceItems[0].name,'Original service');
// Part-paid and fully-paid sources and dates remain untouched. Reduced total uses existing credit/refund flow.
for(const received of [100000,300000]){
 const bill=unpaid();current(bill).paid=received;current(bill).status=received===300000?'PAID':'PARTIALLY_PAID';
 const entry=add(CashEntry,{customerId:customer,amount:received,day:'2026-11-07',method:'CASH',direction:'IN',kind:'PAYMENT',reversed:false});
 const payment=add(Payment,{invoiceId:bill._id,receiptId:entry._id,amount:received,reversed:false});const sources=clone([entry,payment]);
 const fields=(await context(bill)).client.serviceItems;fields[0].total=200000;
 req=await revise(bill,{serviceItems:fields},200000);await call('applyInvoiceAdjustment',req.data,req.key);
 assert.equal(current(bill).paid,Math.min(received,200000));assert.equal(current(bill).adjustmentCredit||0,Math.max(0,received-200000));
 assert.deepEqual([state.CashEntry.find(r=>r._id===entry._id),state.Payment.find(r=>r._id===payment._id)],sources);
 await assert.rejects(call('previewInvoiceAdjustment',{...payload(bill,'CORRECT',200000),content:{customerId:otherCustomer._id}}),(e:any)=>e.status===409);
}
// Completed service rows allow only identity corrections, never removal or price changes.
const performed=unpaid();current(performed).performedAt=new Date().toISOString();const performedFields=(await context(performed)).client.serviceItems;
assert.equal((await context(performed)).locks.services[0].correctionOnly,true);
await assert.rejects(revise(performed,{serviceItems:[]}),(e:any)=>e.status===409);
await assert.rejects(revise(performed,{serviceItems:[{...performedFields[0],total:200000}]}),(e:any)=>e.status===409);
const corrected=unpaid(),correctedLine=current(corrected).serviceItems[0];
Object.assign(current(corrected),{performedAt:new Date().toISOString(),performedBy:tech,paid:300000,status:'PAID'});
const performedAtBefore=String(current(corrected).performedAt);
const serviceEarnedAt=new Date(Date.now()-40*24*60*60*1000),serviceMonth=spaDay(serviceEarnedAt).slice(0,7);
const originalLedger=add(InvoiceLineCommission,{invoiceId:corrected._id,lineId:correctedLine.lineId,staffId:tech,staffName:'Technician',serviceId:service,serviceName:'Original service',amount:10000,customerId:customer,earnedAt:serviceEarnedAt.toISOString(),sourceType:'INVOICE_LINE',sourceId:correctedLine.lineId});
const draft=add(Payroll,{staffId:tech,status:'DRAFT',month:serviceMonth,invoiceLineCommissionIds:[originalLedger._id],needsRecalculation:false,total:700000});
const draftTarget=add(Payroll,{staffId:tech2,status:'DRAFT',month:serviceMonth,invoiceLineCommissionIds:[],needsRecalculation:false,total:500000});
originalLedger.payrollId=draft._id;
const received=add(CashEntry,{customerId:customer,amount:300000,day:spaDay(),method:'CASH',direction:'IN',kind:'PAYMENT',reversed:false});
const payment=add(Payment,{invoiceId:corrected._id,amount:300000,receiptId:received._id,reversed:false});
const cashBeforeCorrection=clone([state.CashEntry,state.Payment]),correctionContext=await context(corrected);
assert.equal(correctionContext.locks.correctionOnly,true);
const performerRows=correctionContext.client.serviceItems;performerRows[0].performerId=tech2;
req=await revise(corrected,{serviceItems:performerRows},current(corrected).total);
assert.equal(req.preview.after.serviceItems[0].total,300000);
assert.deepEqual(req.preview.reconciliation.commissionChanges.map((row:any)=>[String(row.staffId),row.delta]).sort(),[[tech2,10000],[tech,-10000]].sort());
await call('applyInvoiceAdjustment',req.data,req.key);
assert.equal(String(current(corrected).performedAt),performedAtBefore);assert.equal(current(corrected).performedBy,tech2);
assert.equal(current(corrected).serviceItems[0].performerId,tech2);assert.equal(current(corrected).paid,300000);assert.equal(current(corrected).total,300000);
assert.equal(state.InvoiceLineCommission.filter(r=>r.invoiceId===corrected._id).length,3);
assert.ok(state.InvoiceLineCommission.filter(r=>r.adjustmentId).every(r=>r.originalLedgerIds.some((id:any)=>String(id)===String(originalLedger._id))));
assert.equal(state.InvoiceLineCommission.filter(r=>r.adjustmentId).reduce((sum,r)=>sum+r.amount,0),0);
assert.equal(state.Payroll.find(r=>r._id===draft._id).status,'DRAFT');assert.equal(state.Payroll.find(r=>r._id===draft._id).needsRecalculation,true);
assert.equal(state.Payroll.find(r=>r._id===draftTarget._id).needsRecalculation,true);
assert.ok(state.InvoiceLineCommission.filter(r=>r.adjustmentId).every(r=>spaDay(new Date(r.earnedAt)).slice(0,7)===serviceMonth));
assert.deepEqual([state.CashEntry,state.Payment],cashBeforeCorrection);
assert.deepEqual(state.InvoiceAdjustment.find(r=>r.invoiceId===corrected._id).before.serviceItems[0].performerId,tech);
assert.deepEqual(state.InvoiceAdjustment.find(r=>r.invoiceId===corrected._id).after.serviceItems[0].performerId,tech2);
// Correcting the service on the same line appends the commission difference to the new service.
const serviceRows=(await context(corrected)).client.serviceItems;serviceRows[0].serviceId=replacementService._id;
req=await revise(corrected,{serviceItems:serviceRows},current(corrected).total);
assert.deepEqual(req.preview.reconciliation.commissionChanges.map((row:any)=>[String(row.staffId),row.delta]),[[tech2,10000]]);
await call('applyInvoiceAdjustment',req.data,req.key);
assert.equal(current(corrected).serviceItems[0].serviceId,replacementService._id);
assert.equal(current(corrected).serviceItems[0].commission,20000);
assert.equal(state.InvoiceLineCommission.filter(r=>r.invoiceId===corrected._id).reduce((sum,r)=>sum+r.amount,0),20000);
assert.deepEqual([state.CashEntry,state.Payment],cashBeforeCorrection);
const sessionBill=add(Invoice,{customerId:customer,description:'Package session',kind:'SESSION',total:0,paid:0,status:'PAID',treatmentId:id(),performedAt:new Date().toISOString(),performedBy:tech});
const sessionPlan=add(Treatment,{_id:current(sessionBill).treatmentId,invoiceId:id(),customerId:customer,serviceId:service,name:'Package',status:'ACTIVE',remaining:4});
const sessionLineId=id(),sessionPerformedAt=new Date(Date.now()-24*60*60*1000).toISOString();
const sessionUse=add(TreatmentUse,{treatmentId:sessionPlan._id,checkoutInvoiceId:sessionBill._id,actorId:owner,staffId:tech,sessionNumber:1,performedAt:sessionPerformedAt,signature:{version:1,strokes:[[[0.1,0.2],[0.8,0.9]]]},signatureDigest:'signature-digest',snapshot:'immutable session snapshot',digest:'immutable digest'});
Object.assign(current(sessionBill),{treatmentUseId:sessionUse._id,performedAt:sessionPerformedAt,serviceItems:[{lineId:sessionLineId,serviceId:service,name:'Package',total:0,commission:10000,performerId:tech}],treatmentSessions:[{lineId:sessionLineId,treatmentId:sessionPlan._id,treatmentUseId:sessionUse._id,name:'Package',performerId:tech,total:0,paid:0}]});
const sessionLedger=add(InvoiceLineCommission,{invoiceId:sessionBill._id,lineId:sessionLineId,staffId:tech,staffName:'Technician',serviceId:service,serviceName:'Package',amount:10000,customerId:customer,earnedAt:sessionPerformedAt,sourceType:'TREATMENT_USE_LINE',sourceId:sessionUse._id});
const sessionContext=await context(sessionBill);
assert.equal(sessionContext.locks.services[0].technicianOnly,true);
assert.equal(sessionContext.locks.services[0].correctionOnly,true);
const sessionRows=sessionContext.client.serviceItems;sessionRows[0].performerId=tech2;
const sessionReceiptsBefore=clone([state.CashEntry,state.Payment]);
req=await revise(sessionBill,{serviceItems:sessionRows},0);
assert.equal(String(req.preview.reconciliation.content.displayAfter.treatmentSessions[0].performerId),tech2);
const sessionBeforeFailure=clone(state);fail='Audit';await assert.rejects(call('applyInvoiceAdjustment',req.data,req.key),/INJECTED_Audit/);fail='';
assert.deepEqual(state,sessionBeforeFailure);
await call('applyInvoiceAdjustment',req.data,req.key);
assert.equal(String(current(sessionBill).serviceItems[0].performerId),tech2);
assert.equal(String(current(sessionBill).treatmentSessions[0].performerId),tech2);
assert.equal(String(state.TreatmentUse.find(r=>r._id===sessionUse._id).staffId),tech2);
assert.equal(state.TreatmentUse.find(r=>r._id===sessionUse._id).performedAt,sessionPerformedAt);
assert.deepEqual(state.TreatmentUse.find(r=>r._id===sessionUse._id).signature,sessionUse.signature);
assert.equal(state.TreatmentUse.find(r=>r._id===sessionUse._id).signatureDigest,sessionUse.signatureDigest);
assert.equal(state.TreatmentUse.find(r=>r._id===sessionUse._id).snapshot,sessionUse.snapshot);
assert.equal(state.TreatmentUse.find(r=>r._id===sessionUse._id).digest,sessionUse.digest);
assert.equal(state.InvoiceLineCommission.find(r=>r._id===sessionLedger._id).amount,10000);
assert.deepEqual(state.InvoiceLineCommission.filter(r=>r.adjustmentId&&r.invoiceId===sessionBill._id).map(r=>[String(r.staffId),r.amount]).sort(),[[tech,-10000],[tech2,10000]].sort());
assert.deepEqual(state.InvoiceAdjustment.find(r=>r.invoiceId===sessionBill._id).before.treatmentSessions[0].performerId,tech);
assert.deepEqual(state.InvoiceAdjustment.find(r=>r.invoiceId===sessionBill._id).reconciliation.content.useChanges[0].before.staffId,tech);
assert.deepEqual(state.InvoiceAdjustment.find(r=>r.invoiceId===sessionBill._id).reconciliation.content.useChanges[0].after.staffId,tech2);
assert.deepEqual([state.CashEntry,state.Payment],sessionReceiptsBefore);
await assert.rejects(revise(sessionBill,{serviceItems:[{...sessionRows[0],serviceId:replacementService._id}]}),(e:any)=>e.status===409);
await call('savePayroll',{id:draft._id,staffId:tech,month:serviceMonth,baseSalary:0});
await call('savePayroll',{id:draftTarget._id,staffId:tech2,month:serviceMonth,baseSalary:0});
assert.equal(state.Payroll.find(r=>r._id===draft._id).serviceCommissionTotal,0);
assert.equal(state.Payroll.find(r=>r._id===draftTarget._id).serviceCommissionTotal,20000);
assert.equal(state.Payroll.find(r=>r._id===draft._id).needsRecalculation,false);
assert.equal(state.Payroll.find(r=>r._id===draftTarget._id).needsRecalculation,false);
// Both payroll write paths reject ambiguous legacy snapshot membership instead
// of silently filtering the invoice-line commission out of the draft.
const ambiguousStaff=add(User,{name:'Ambiguous payroll staff',role:'STAFF',active:true,baseSalary:0});
const ambiguousMonth=spaDay().slice(0,7);
const ambiguousLedger=add(InvoiceLineCommission,{invoiceId:id(),lineId:id(),staffId:ambiguousStaff._id,staffName:ambiguousStaff.name,serviceId:service,customerId:customer,amount:10000,earnedAt:new Date().toISOString(),sourceType:'INVOICE_LINE',sourceId:id(),payrollId:undefined});
const ambiguousPayrollA=add(Payroll,{staffId:ambiguousStaff._id,month:ambiguousMonth,status:'PAID',invoiceLineCommissionIds:[ambiguousLedger._id]});
const ambiguousPayrollB=add(Payroll,{staffId:ambiguousStaff._id,month:ambiguousMonth,status:'APPROVED',invoiceLineCommissionIds:[ambiguousLedger._id]});
ambiguousLedger.payrollId=ambiguousPayrollA._id;
let beforeAmbiguousPayroll=clone(state);
await assert.rejects(call('savePayroll',{staffId:ambiguousStaff._id,month:ambiguousMonth,baseSalary:0}),error=>(error as any).status===409);
assert.deepEqual(state,beforeAmbiguousPayroll,'savePayroll rejects ambiguous membership without persisting a partial draft');
const ambiguousDraft=add(Payroll,{staffId:ambiguousStaff._id,month:ambiguousMonth,status:'DRAFT',baseSalary:0,total:0,commissionTotal:0,commissionIds:[],invoiceLineCommissionIds:[],saleCommissionIds:[],sharedSaleCommissionIds:[]});
beforeAmbiguousPayroll=clone(state);
await assert.rejects(call('approvePayroll',{id:ambiguousDraft._id,expectedTotal:0}),error=>(error as any).status===409);
assert.deepEqual(state,beforeAmbiguousPayroll,'approvePayroll rejects ambiguous membership without changing draft or ledgers');
state.InvoiceLineCommission=state.InvoiceLineCommission.filter(row=>row._id!==ambiguousLedger._id);
state.Payroll=state.Payroll.filter(row=>![ambiguousPayrollA._id,ambiguousPayrollB._id,ambiguousDraft._id].includes(row._id));
const additionalLedgerSpecs=[
  {name:'Commission',model:Commission,snapshotField:'commissionIds',ledgerType:'commission',invoiceKind:'SERVICE',ledgerFields:(base:any)=>({...base,category:'SERVICE',sourceType:'INVOICE'})},
  {name:'SaleCommission',model:SaleCommission,snapshotField:'saleCommissionIds',ledgerType:'saleCommission',invoiceKind:'PACKAGE',ledgerFields:(base:any)=>({...base,category:'PACKAGE_SALE',sourceType:'PACKAGE_PAYMENT'})},
  {name:'SharedSaleCommission',model:SharedSaleCommission,snapshotField:'sharedSaleCommissionIds',ledgerType:'sharedSaleCommission',invoiceKind:'PACKAGE',ledgerFields:(base:any)=>({...base,category:'PACKAGE_SALE',sharedSale:true,shareCount:2,sourceType:'PACKAGE_PAYMENT'})},
];
const addPayrollSnapshot=async(fields:any)=>addSchemaValid(Payroll,{
  staffName:'Payroll fixture staff',baseSalary:0,commissionTotal:0,commissionCount:0,carryoverCount:0,
  serviceCommissionTotal:0,saleCommissionTotal:0,bonus:0,deductions:0,advance:0,total:0,
  commissionIds:[],invoiceLineCommissionIds:[],saleCommissionIds:[],sharedSaleCommissionIds:[],...fields,
});
for(const spec of additionalLedgerSpecs){
  for(const ambiguity of ['duplicate','payrollId-mismatch'] as const){
      const staffId=id(),month=spaDay().slice(0,7),draftId=id(),ledgerId=id();
      add(User,{_id:staffId,name:`${spec.name} ${ambiguity}`,role:'STAFF',active:true,baseSalary:0});
      const invoice=await addSchemaValid(Invoice,{customerId:customer,serviceId:service,kind:spec.invoiceKind,description:`${spec.name} snapshot membership`,total:100000,paid:0,status:'OPEN'});
      const ledgerBase={_id:ledgerId,spaId,staffId,staffName:`${spec.name} fixture staff`,serviceId:service,serviceName:'Service',customerId:customer,invoiceId:invoice._id,sourceId:id(),amount:7000,earnedAt:new Date(`${month}-15T05:00:00.000Z`),payrollId:draftId};
      const ledger=await addSchemaValid(spec.model,spec.ledgerFields(ledgerBase));
      const draft=await addPayrollSnapshot({_id:draftId,staffId,month,status:'DRAFT',[spec.snapshotField]:[ledger._id]});
      const foreignStaffA=id(),foreignStaffB=id();
      add(User,{_id:foreignStaffA,name:'Snapshot A owner',role:'STAFF',active:true});
      add(User,{_id:foreignStaffB,name:'Snapshot B owner',role:'STAFF',active:true});
      const conflictingSnapshot=await addPayrollSnapshot({_id:id(),staffId:foreignStaffA,month,status:'PAID',[spec.snapshotField]:[ledger._id]});
      const closedSnapshots=[conflictingSnapshot];
      if(ambiguity==='duplicate')closedSnapshots.push(await addPayrollSnapshot({_id:id(),staffId:foreignStaffB,month,status:'APPROVED',[spec.snapshotField]:[ledger._id]}));
      const relevantState=()=>clone({ledgers:state[spec.model.modelName],invoices:state.Invoice,payrolls:state.Payroll,audits:state.Audit,idempotency:state.Idempotency,control:state.Control});
      const beforeSave=relevantState();
      await assert.rejects(call('savePayroll',{
        id:String(draft._id),staffId,month,baseSalary:0,
      }),error=>(error as any).status===409,`${spec.name} ${ambiguity}: savePayroll must fail closed`);
      assert.deepEqual(relevantState(),beforeSave,`${spec.name} ${ambiguity}: savePayroll rejection must not mutate snapshots, ledger, payroll, audit, idempotency, or Control`);
      const beforeApprove=relevantState();
      await assert.rejects(call('approvePayroll',{id:String(draft._id),expectedTotal:draft.total}),error=>(error as any).status===409,`${spec.name} ${ambiguity}: approvePayroll must fail closed`);
      assert.deepEqual(relevantState(),beforeApprove,`${spec.name} ${ambiguity}: approvePayroll rejection must not mutate snapshots, ledger, payroll, audit, idempotency, or Control`);
      state[spec.model.modelName]=state[spec.model.modelName].filter(row=>row._id!==ledger._id);
      state.Payroll=state.Payroll.filter(row=>![draft._id,...closedSnapshots.map(row=>row._id)].includes(row._id));
      state.Invoice=state.Invoice.filter(row=>row._id!==invoice._id);
      state.User=state.User.filter(row=>![staffId,foreignStaffA,foreignStaffB].includes(row._id));
  }
}
const normalPayrollStaff=add(User,{name:'Normal payroll staff',role:'STAFF',active:true,baseSalary:0});
const normalInvoice=add(Invoice,{customerId:customer,kind:'SERVICE',description:'Payroll membership',total:50000,paid:0,status:'OPEN'});
const normalMonth=ambiguousMonth,settledLineMonth='2026-11';
const settledLine=add(InvoiceLineCommission,{invoiceId:normalInvoice._id,lineId:id(),staffId:normalPayrollStaff._id,staffName:normalPayrollStaff.name,serviceId:service,serviceName:'Service',customerId:customer,amount:4000,earnedAt:new Date(settledLineMonth+'-15T05:00:00.000Z').toISOString(),sourceType:'INVOICE_LINE',sourceId:id()});
const settledLinePayroll=add(Payroll,{staffId:normalPayrollStaff._id,month:settledLineMonth,status:'PAID',invoiceLineCommissionIds:[settledLine._id]});settledLine.payrollId=settledLinePayroll._id;
const openLine=add(InvoiceLineCommission,{invoiceId:normalInvoice._id,lineId:id(),staffId:normalPayrollStaff._id,staffName:normalPayrollStaff.name,serviceId:service,serviceName:'Service',customerId:customer,amount:6000,earnedAt:new Date().toISOString(),sourceType:'INVOICE_LINE',sourceId:id()});
const normalDraftResult=await call('savePayroll',{staffId:normalPayrollStaff._id,month:normalMonth,baseSalary:0});
const normalDraft=state.Payroll.find(row=>row._id===normalDraftResult.id);
assert.deepEqual(normalDraft.invoiceLineCommissionIds.map(String),[String(openLine._id)],'payroll saves all open commissions and excludes a valid settled ledger exactly once');
const beforeStaleApproval=clone(state);
await assert.rejects(call('approvePayroll',{id:normalDraft._id,expectedTotal:normalDraft.total-1}),/Số tiền đã thay đổi/i,
  'a consistent open/settled ledger set must reach the owner-confirmed amount guard');
assert.deepEqual(state,beforeStaleApproval,'a stale expected payroll amount must not mutate the draft or commission ownership');
await call('approvePayroll',{id:normalDraft._id,expectedTotal:normalDraft.total});
assert.equal(state.InvoiceLineCommission.find(row=>row._id===openLine._id).payrollId,normalDraft._id);
assert.equal(state.InvoiceLineCommission.find(row=>row._id===settledLine._id).payrollId,settledLinePayroll._id);
const previousPayrollMonth=spaDay(new Date(Date.now()-35*86400000)).slice(0,7);
for(const spec of additionalLedgerSpecs){
  const staffId=id(),previousInvoice=await addSchemaValid(Invoice,{customerId:customer,serviceId:service,kind:spec.invoiceKind,description:`${spec.name} prior settled source`,total:50000,paid:0,status:'OPEN'});
  const currentInvoice=await addSchemaValid(Invoice,{customerId:customer,serviceId:service,kind:spec.invoiceKind,description:`${spec.name} current open source`,total:50000,paid:0,status:'OPEN'});
  add(User,{_id:staffId,name:`${spec.name} regular payroll`,role:'STAFF',active:true,baseSalary:0});
  const settledPayrollId=id(),settledLedgerId=id();
  const settledLedger=await addSchemaValid(spec.model,spec.ledgerFields({_id:settledLedgerId,spaId,staffId,staffName:`${spec.name} regular payroll`,serviceId:service,serviceName:'Service',customerId:customer,invoiceId:previousInvoice._id,sourceId:id(),amount:4000,earnedAt:new Date(`${previousPayrollMonth}-15T05:00:00.000Z`),payrollId:settledPayrollId}));
  const settledPayroll=await addPayrollSnapshot({_id:settledPayrollId,staffId,month:previousPayrollMonth,status:'PAID',paidBy:owner,paidAt:new Date(),[spec.snapshotField]:[settledLedger._id]});
  const settledLedgerBefore=clone(settledLedger),settledPayrollBefore=clone(settledPayroll);
  const openLedger=await addSchemaValid(spec.model,spec.ledgerFields({_id:id(),spaId,staffId,staffName:`${spec.name} regular payroll`,serviceId:service,serviceName:'Service',customerId:customer,invoiceId:currentInvoice._id,sourceId:id(),amount:6000,earnedAt:new Date(),payrollId:undefined}));
  const saved=await call('savePayroll',{staffId,month:spaDay().slice(0,7),baseSalary:0});
  const draftRow=state.Payroll.find(row=>row._id===saved.id);
  assert.deepEqual(draftRow[spec.snapshotField].map(String),[String(openLedger._id)],`${spec.name}: save includes open ID once and excludes prior settled ID`);
  assert.equal(draftRow.commissionCount,1,`${spec.name}: save counts only the open ledger`);
  assert.equal(draftRow.commissionTotal,6000,`${spec.name}: save totals only the open ledger`);
  const isSaleLedger=spec.name!=='Commission';
  assert.equal(draftRow.serviceCommissionTotal,isSaleLedger?0:6000,`${spec.name}: save places the open amount in the correct service/sale total`);
  assert.equal(draftRow.saleCommissionTotal,isSaleLedger?6000:0,`${spec.name}: save does not duplicate the open amount across totals`);
  assert.deepEqual(state[spec.model.modelName].find(row=>row._id===settledLedger._id),settledLedgerBefore,`${spec.name}: save preserves settled ledger`);
  assert.deepEqual(state.Payroll.find(row=>row._id===settledPayroll._id),settledPayrollBefore,`${spec.name}: save preserves closed snapshot`);
  await call('approvePayroll',{id:String(draftRow._id),expectedTotal:draftRow.total});
  assert.equal(state[spec.model.modelName].find(row=>row._id===openLedger._id).payrollId,draftRow._id,`${spec.name}: approve attaches the open ledger once`);
  assert.deepEqual(state[spec.model.modelName].find(row=>row._id===settledLedger._id),settledLedgerBefore,`${spec.name}: approve leaves settled ledger unchanged`);
  assert.deepEqual(state.Payroll.find(row=>row._id===settledPayroll._id),settledPayrollBefore,`${spec.name}: approve leaves closed snapshot unchanged`);
  state[spec.model.modelName]=state[spec.model.modelName].filter(row=>![settledLedger._id,openLedger._id].includes(row._id));
  state.Payroll=state.Payroll.filter(row=>![settledPayroll._id,draftRow._id].includes(row._id));
  state.Invoice=state.Invoice.filter(row=>![previousInvoice._id,currentInvoice._id].includes(row._id));
  state.User=state.User.filter(row=>row._id!==staffId);
}
// Cross-month settled rejection happens before tentative receipt/day writes.
const previousBusinessDay='2026-11-15',newBusinessDay=spaDay();
const hadNewBusinessDay=state.Day.some(row=>row.day===newBusinessDay);
const priorMonthInvoice=add(Invoice,{customerId:customer,kind:'SERVICE',description:'Settled correction guard',total:50000,paid:50000,status:'PAID',createdAt:new Date(previousBusinessDay+'T05:00:00.000Z').toISOString()});
const priorMonthReceipt=add(CashEntry,{customerId:customer,amount:50000,day:previousBusinessDay,method:'CASH',direction:'IN',kind:'PAYMENT',reversed:false});
const priorMonthPayment=add(Payment,{invoiceId:priorMonthInvoice._id,amount:50000,receiptId:priorMonthReceipt._id,reversed:false});
const priorMonthCommission=add(Commission,{invoiceId:priorMonthInvoice._id,staffId:tech,staffName:'Technician',amount:5000,earnedAt:new Date(previousBusinessDay+'T05:00:00.000Z').toISOString()});
const priorMonthPayroll=add(Payroll,{staffId:tech,month:'2026-11',status:'PAID',commissionIds:[priorMonthCommission._id]});priorMonthCommission.payrollId=priorMonthPayroll._id;
add(Day,{day:previousBusinessDay,status:'OPEN',revision:0});if(newBusinessDay!==previousBusinessDay)add(Day,{day:newBusinessDay,status:'OPEN',revision:0});
const beforeRejectedDateMove=clone(state);tentativeWrites.length=0;
await assert.rejects(call('correctInvoiceDate',{id:priorMonthInvoice._id,expectedUpdatedAt:priorMonthInvoice.updatedAt,issuedOn:newBusinessDay,adjustPaymentDates:true,reason:'Move settled date'}),error=>(error as any).status===409);
assert.deepEqual(tentativeWrites,[],'settled cross-month rejection precedes Day/CashEntry writes');
assert.deepEqual(state,beforeRejectedDateMove,'rejected correction has no persisted mutations');
state.Invoice=state.Invoice.filter(row=>row._id!==priorMonthInvoice._id);
state.Payment=state.Payment.filter(row=>row._id!==priorMonthPayment._id);
state.CashEntry=state.CashEntry.filter(row=>row._id!==priorMonthReceipt._id);
state.Commission=state.Commission.filter(row=>row._id!==priorMonthCommission._id);
state.Payroll=state.Payroll.filter(row=>row._id!==priorMonthPayroll._id);
state.Day=state.Day.filter(row=>row.day!==previousBusinessDay && (hadNewBusinessDay || row.day!==newBusinessDay));
const locked=unpaid(),lockedLine=current(locked).serviceItems[0];current(locked).performedAt=new Date().toISOString();
const ledger=add(InvoiceLineCommission,{invoiceId:locked._id,lineId:lockedLine.lineId,staffId:tech,staffName:'Tech',serviceId:service,amount:10000,customerId:customer,earnedAt:new Date().toISOString(),sourceType:'INVOICE_LINE',sourceId:lockedLine.lineId});
const payroll=add(Payroll,{staffId:tech,status:'PAID',month:spaDay().slice(0,7),invoiceLineCommissionIds:[ledger._id]});ledger.payrollId=payroll._id;
const payrollSnapshot=clone(payroll),lockedFields=(await context(locked)).client.serviceItems;
assert.equal((await context(locked)).locks.services[0].correctionOnly,false);
await assert.rejects(revise(locked,{serviceItems:[{...lockedFields[0],performerId:owner}]}),(e:any)=>e.status===409);assert.deepEqual(state.Payroll.find(r=>r._id===payroll._id),payrollSnapshot);
// A status-only PAID payroll in the same month without this invoice's ledger must not lock service/performer corrections.
const unlockedInSameMonth=unpaid(),unlockedLine=current(unlockedInSameMonth).serviceItems[0];current(unlockedInSameMonth).performedAt=new Date().toISOString();
add(InvoiceLineCommission,{invoiceId:unlockedInSameMonth._id,lineId:unlockedLine.lineId,staffId:tech,staffName:'Tech',serviceId:service,amount:10000,customerId:customer,earnedAt:new Date().toISOString(),sourceType:'INVOICE_LINE',sourceId:unlockedLine.lineId});
assert.equal((await context(unlockedInSameMonth)).locks.services[0].correctionOnly,true);
const unlockedFields=(await context(unlockedInSameMonth)).client.serviceItems;unlockedFields[0].performerId=tech2;
req=await revise(unlockedInSameMonth,{serviceItems:unlockedFields});
await call('applyInvoiceAdjustment',req.data,req.key);
assert.equal(current(unlockedInSameMonth).serviceItems[0].performerId,tech2);
assert.deepEqual(state.Payroll.find(r=>r._id===payroll._id),payrollSnapshot);
const allocated=unpaid();add(Payment,{invoiceId:allocated._id,lineAllocations:[{lineId:current(allocated).serviceItems[0].lineId,amount:1}],reversed:true});
await assert.rejects(revise(allocated,{serviceItems:[]}),(e:any)=>e.status===409);
// Stock corrections append compensations; audit failure rolls invoice, stock, movement and rights back.
const product=add(Product,{name:'Product',sku:'SKU',unit:'chai',stock:8,active:true,price:50000});
const stockInvoice=add(Invoice,{customerId:customer,description:'Products',kind:'PRODUCT',total:100000,paid:0,status:'OPEN',productItems:[{lineId:id(),productId:product._id,name:'Product',unit:'chai',quantity:2,unitPrice:50000,total:100000}]});
add(StockMovement,{checkoutInvoiceId:stockInvoice._id,productId:product._id,direction:'OUT',quantity:2});
await assert.rejects(revise(stockInvoice,{serviceItems:[{key:'cross-service',serviceId:service,total:1}]}),(e:any)=>e.status===409);
const stockRows=(await context(stockInvoice)).client.productItems;stockRows[0].quantity=1;
req=await revise(stockInvoice,{productItems:stockRows},50000);const beforeFailure=clone(state);fail='Audit';await assert.rejects(call('applyInvoiceAdjustment',req.data,req.key),/INJECTED_Audit/);fail='';assert.deepEqual(state,beforeFailure);
await call('applyInvoiceAdjustment',req.data,req.key);await call('applyInvoiceAdjustment',req.data,req.key);
assert.equal(state.Product.find(r=>r._id===product._id).stock,9);assert.equal(state.StockMovement.filter(r=>r.checkoutInvoiceId===stockInvoice._id).length,2);
const staleRows=(await context(stockInvoice)).client.productItems;staleRows[0].quantity=2;req=await revise(stockInvoice,{productItems:staleRows},100000);state.Product.find(r=>r._id===product._id).stock=10;
await assert.rejects(call('applyInvoiceAdjustment',req.data,req.key),(e:any)=>e.status===409);state.Product.find(r=>r._id===product._id).stock=9;
req=await commit({...payload(stockInvoice,'VOID',0),stockHandling:'RETURN'});await call('applyInvoiceAdjustment',req.data,req.key);assert.equal(state.Product.find(r=>r._id===product._id).stock,10,'void restores remaining one, not original two');
// New product and package are committed together. No commission before payment.
const template=add(PackageTemplate,{name:'Package',serviceId:service,packageType:'SESSIONS',totalSessions:5,active:true,price:200000});
const packageInvoice=unpaid();
const originalPlan=add(Treatment,{invoiceId:packageInvoice._id,customerId:customer,serviceId:service,templateId:template._id,name:'Package',packageType:'SESSIONS',totalSessions:5,remaining:5,status:'ACTIVE'});
Object.assign(current(packageInvoice),{kind:'PACKAGE',total:550000,sellerId:tech,sellerName:'Technician',saleParticipants:[{staffId:tech,staffName:'Technician'}],saleCommissionVersion:1,saleCommissionAccrued:0,packageItems:[{lineId:id(),treatmentId:originalPlan._id,templateId:template._id,serviceId:service,name:'Package',total:200000,totalSessions:5,packageType:'SESSIONS'}],productItems:[{lineId:id(),productId:product._id,name:product.name,unit:product.unit,quantity:1,unitPrice:50000,total:50000}]});
state.Product.find(p=>p._id===product._id).stock=9;add(StockMovement,{checkoutInvoiceId:packageInvoice._id,productId:product._id,direction:'OUT',quantity:1});
const mixedClient=(await context(packageInvoice)).client;
req=await revise(packageInvoice,{packageItems:[...mixedClient.packageItems,{key:'package-new',templateId:template._id,total:200000,totalSessions:5,promotion:''}],productItems:[{...mixedClient.productItems[0],quantity:2}]},800000);
const beforePackage=clone(state);fail='Treatment';await assert.rejects(call('applyInvoiceAdjustment',req.data,req.key),/INJECTED_Treatment/);fail='';assert.deepEqual(state,beforePackage);
await call('applyInvoiceAdjustment',req.data,req.key);await call('applyInvoiceAdjustment',req.data,req.key);
const plan=state.Treatment.find(r=>r.invoiceId===packageInvoice._id&&r._id!==originalPlan._id);assert.equal(plan.remaining,5);assert.equal(current(packageInvoice).packageItems[1].name,'Package');assert.equal(state.Treatment.filter(r=>r.invoiceId===packageInvoice._id).length,2);
assert.equal(plan.customerId,customer);
const packageRows=(await context(packageInvoice)).client.packageItems;packageRows[1].totalSessions=7;
req=await revise(packageInvoice,{packageItems:packageRows});await call('applyInvoiceAdjustment',req.data,req.key);assert.equal(state.Treatment.find(r=>r._id===plan._id).remaining,7);
const newTemplate=add(PackageTemplate,{name:'Replacement package',serviceId:service,packageType:'SESSIONS',totalSessions:10,active:true,price:200000});
const replacedPackage=(await context(packageInvoice)).client.packageItems;replacedPackage[1].templateId=newTemplate._id;replacedPackage[1].totalSessions=10;
req=await revise(packageInvoice,{packageItems:replacedPackage});await call('applyInvoiceAdjustment',req.data,req.key);
assert.equal(state.Treatment.find(r=>r._id===plan._id).name,'Replacement package');assert.equal(state.Treatment.find(r=>r._id===plan._id).remaining,10);assert.equal(current(packageInvoice).packageItems[1].name,'Replacement package');
state.Treatment.find(r=>r._id===plan._id).remaining=6;add(TreatmentUse,{treatmentId:plan._id,checkoutInvoiceId:packageInvoice._id});
const usedState=clone(state);await assert.rejects(revise(packageInvoice,{packageItems:[]}),(e:any)=>e.status===409);assert.deepEqual(state,usedState);
assert.equal(state.CashEntry.filter(r=>r.kind==='PAYMENT').length,3);
await assert.rejects(operate({...actor,id:tech,role:'STAFF'},'previewInvoiceAdjustment',{...payload(first,'CORRECT',300000),content:{description:'Forbidden'}},randomUUID()),(e:any)=>e.status===403);
await assert.rejects(revise(first,{customerId:id()}),(e:any)=>e.status===409);
const sameTotal=unpaid(),sameEntry=add(CashEntry,{customerId:customer,actorId:owner,amount:100000,day:spaDay(),method:'CASH',direction:'IN',kind:'PAYMENT',reversed:false});
add(Payment,{invoiceId:sameTotal._id,receiptId:sameEntry._id,amount:100000,reversed:false});current(sameTotal).paid=100000;current(sameTotal).status='PARTIALLY_PAID';
req=await revise(sameTotal,{description:'Same total corrected'});await call('applyInvoiceAdjustment',req.data,req.key);assert.equal(current(sameTotal).financialRevision,undefined);
await call('reverseCash',{id:sameEntry._id,reason:'Real mistake reversal still available'});assert.equal(current(sameTotal).paid,0);assert.equal(current(sameTotal).status,'OPEN');
const ambiguous=unpaid();current(ambiguous).kind='PACKAGE';add(Treatment,{customerId:customer,invoiceId:ambiguous._id,serviceId:service,name:'Unpriced legacy package',totalSessions:5,remaining:5,status:'ACTIVE'});
const ambiguousContext=await context(ambiguous);assert.equal(ambiguousContext.client.packageItems.length,0);assert.equal(ambiguousContext.unpricedPackages.length,1);assert.ok(ambiguousContext.locks.addService);
await assert.rejects(revise(ambiguous,{serviceItems:[]}),(e:any)=>e.status===409);
const timeTemplate=add(PackageTemplate,{name:'Timed package',serviceId:service,packageType:'TIME',durationMonths:3,active:true,price:200000});
const timed=add(Invoice,{customerId:customer,description:'Timed package',kind:'PACKAGE',total:200000,paid:0,status:'OPEN',sellerId:tech,sellerName:'Technician',saleCommissionVersion:1,saleCommissionAccrued:0});
add(Treatment,{invoiceId:timed._id,customerId:customer,serviceId:service,templateId:timeTemplate._id,name:'Timed package',packageType:'TIME',durationMonths:3,startsOn:'2026-11-01',expiresOn:'2027-02-01',usedSessions:0,status:'ACTIVE'});
req=await revise(timed,{packageItems:[{...(await context(timed)).client.packageItems[0],total:210000}]},210000);
assert.equal(req.preview.reconciliation.content.displayAfter.packageItems[0].expiresOn,'2027-02-01');await call('applyInvoiceAdjustment',req.data,req.key);
const timedRows=(await context(timed)).client.packageItems;timedRows[0].durationMonths=4;timedRows[0].expiresOn='2027-03-01';
req=await revise(timed,{packageItems:timedRows});assert.equal(req.preview.reconciliation.content.displayBefore.packageItems[0].expiresOn,'2027-02-01');assert.equal(req.preview.reconciliation.content.displayAfter.packageItems[0].expiresOn,'2027-03-01');
await call('applyInvoiceAdjustment',req.data,req.key);assert.equal(state.Treatment.find(r=>r.invoiceId===timed._id).expiresOn,'2027-03-01');assert.equal(current(timed).packageItems[0].expiresOn,undefined,'expiry is stored on rights, not an unsupported invoice field');
const legacyPackage=add(Invoice,{customerId:customer,serviceId:service,description:'Legacy package',kind:'PACKAGE',total:300000,paid:0,status:'OPEN',sellerId:tech,sellerName:'Technician',saleCommissionVersion:1,saleCommissionAccrued:0});
const legacyPlan=add(Treatment,{customerId:customer,invoiceId:legacyPackage._id,serviceId:service,name:'Legacy plan name',totalSessions:5,remaining:5,status:'ACTIVE'});
const legacyContext=await context(legacyPackage);assert.equal(legacyContext.client.packageItems[0].templateId,null);assert.equal(legacyContext.client.packageItems[0].total,300000);
const legacyRows=legacyContext.client.packageItems;legacyRows[0].totalSessions=7;req=await revise(legacyPackage,{packageItems:legacyRows});await call('applyInvoiceAdjustment',req.data,req.key);
assert.equal(state.Treatment.find(r=>r._id===legacyPlan._id).remaining,7);assert.equal(current(legacyPackage).packageItems[0].name,'Legacy plan name');
// Additional service lines stay pending until explicit completion, which must never drop lines.
const pending=unpaid(),pendingRows=(await context(pending)).client.serviceItems;
pendingRows.push({key:'extra-service',serviceId:replacementService._id,total:100000,performerId:owner});
req=await revise(pending,{serviceItems:pendingRows},400000);await call('applyInvoiceAdjustment',req.data,req.key);
assert.equal(current(pending).performedAt,undefined);const ledgerBefore=state.InvoiceLineCommission.length,cashBeforeCompletion=clone(state.CashEntry),pendingBefore=clone(state);
const completeKey=randomUUID(),completeData={id:pending._id,staffId:tech};fail='InvoiceLineCommission';await assert.rejects(call('completeInvoiceService',completeData,completeKey),/INJECTED_InvoiceLineCommission/);fail='';assert.deepEqual(state,pendingBefore);
await call('completeInvoiceService',completeData,completeKey);await call('completeInvoiceService',completeData,completeKey);
assert.equal(current(pending).serviceItems.length,2);assert.deepEqual(current(pending).serviceItems.map((r:any)=>r.performerId),[tech,owner]);assert.equal(state.InvoiceLineCommission.length,ledgerBefore+2);assert.equal(state.InvoiceLineCommission.filter(r=>r.invoiceId===pending._id).reduce((n,r)=>n+r.amount,0),30000);assert.deepEqual(state.CashEntry,cashBeforeCompletion);
// Conversion to a category absent from the original invoice is rejected, including legacy packages.
const legacyBefore=clone(state);
await assert.rejects(revise(legacyPackage,{packageItems:[],serviceItems:[{key:'replace-package-with-service',serviceId:replacementService._id,total:300000,performerId:owner}]}),(e:any)=>e.status===409);assert.deepEqual(state,legacyBefore);
// Removing a package from an originally mixed invoice keeps existing services and cancelled rights history.
const reduced=unpaid(),reducedPlan=add(Treatment,{invoiceId:reduced._id,customerId:customer,serviceId:service,name:'Unused rights',totalSessions:5,remaining:5,status:'ACTIVE'});
Object.assign(current(reduced),{kind:'PACKAGE',total:400000,sellerId:tech,sellerName:'Technician',packageItems:[{lineId:id(),treatmentId:reducedPlan._id,serviceId:service,name:'Unused rights',total:100000,totalSessions:5}]});
req=await revise(reduced,{packageItems:[]},300000);
assert.equal(req.preview.reconciliation.content.displayBefore.packageItems.length,1);
assert.deepEqual(req.preview.reconciliation.content.displayAfter.packageItems,[]);
await call('applyInvoiceAdjustment',req.data,req.key);
assert.equal(state.Treatment.find(r=>r._id===reducedPlan._id).status,'CANCELLED');assert.equal(current(reduced).kind,'SERVICE');await call('completeInvoiceService',{id:reduced._id,staffId:tech});assert.equal(current(reduced).serviceItems.length,1);
// Legacy arrays may be absent or present but empty (including Mongoose defaults).
// Both preview columns must use the same canonical rows as the edit form.
for(const emptyArrays of [false,true]){
 const legacy=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',description:'Legacy service preview',total:300000,paid:0,status:'OPEN',commission:0,performedBy:tech,
   ...(emptyArrays?{serviceItems:[],productItems:[],packageItems:[],treatmentSessions:[]}: {})});
 const canonical=(await context(legacy)).source.serviceItems[0],fields=(await context(legacy)).client.serviceItems;
 assert.equal(fields.length,1);
 const original=clone(current(legacy));
 req=await revise(legacy,{});
 assert.equal(req.preview.noChanges,true);
 assert.equal(req.preview.reconciliation.content.displayBefore.serviceItems.length,1);
 assert.equal(req.preview.reconciliation.content.displayBefore.serviceItems[0].name,canonical.name);
 assert.equal(req.preview.reconciliation.content.displayAfter.serviceItems[0].name,canonical.name);
 req=await revise(legacy,{serviceItems:[{...fields[0],serviceId:replacementService._id,performerId:tech2}]});
 const review=req.preview.reconciliation.content;
 assert.equal(review.displayBefore.serviceItems.length,1);
 assert.equal(review.displayBefore.serviceItems[0].name,canonical.name);
 assert.equal(review.displayBefore.serviceItems[0].performerId,tech);
 assert.equal(review.displayAfter.serviceItems.length,1);
 assert.equal(review.displayAfter.serviceItems[0].name,replacementService.name);
 assert.equal(review.displayAfter.serviceItems[0].performerId,tech2);
 assert.deepEqual(current(legacy),original,'preview never normalizes the stored invoice');
}
// The display fix must not loosen existing deletion guards on mixed service invoices.
const removedLegacy=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',description:'Legacy mixed preview',total:350000,paid:0,status:'OPEN',commission:0,serviceItems:[],
 productItems:[{lineId:id(),productId:product._id,name:product.name,unit:product.unit,quantity:1,unitPrice:50000,total:50000}],packageItems:[],treatmentSessions:[]});
const legacySources=clone(state);
await assert.rejects(revise(removedLegacy,{serviceItems:[]},50000),(e:any)=>e.status===409);
assert.deepEqual(state,legacySources);
// Legacy products and packages also use canonical display rows when arrays are empty.
const legacyProduct=add(Invoice,{customerId:customer,kind:'PRODUCT',description:'Legacy product preview',productId:product._id,productName:product.name,productUnit:product.unit,quantity:2,unitPrice:50000,total:100000,paid:0,status:'OPEN',productItems:[],serviceItems:[],packageItems:[]});
req=await revise(legacyProduct,{description:'Corrected legacy product preview'});
assert.equal(req.preview.reconciliation.content.displayBefore.productItems[0].quantity,2);
assert.deepEqual(req.preview.reconciliation.content.displayAfter.productItems,req.preview.reconciliation.content.displayBefore.productItems);
const canonicalPackage=add(Invoice,{customerId:customer,serviceId:service,kind:'PACKAGE',description:'Legacy package preview',total:300000,paid:0,status:'OPEN',sellerId:tech,sellerName:'Technician',serviceItems:[],productItems:[],packageItems:[]});
add(Treatment,{customerId:customer,invoiceId:canonicalPackage._id,serviceId:service,name:'Legacy rights preview',totalSessions:5,remaining:5,status:'ACTIVE'});
req=await revise(canonicalPackage,{description:'Corrected legacy package preview'});
assert.equal(req.preview.reconciliation.content.displayBefore.packageItems[0].name,'Legacy rights preview');
assert.deepEqual(req.preview.reconciliation.content.displayAfter.packageItems,req.preview.reconciliation.content.displayBefore.packageItems);
// Repeated services keep independent line identities, compensation and audit under one edit API.
const multiTech=add(User,{name:'Multi old technician',role:'STAFF',active:true}),multiTarget=add(User,{name:'Multi new technician',role:'STAFF',active:true});
const multi=unpaid(),multiBefore=current(multi),multiPerformedAt=new Date().toISOString();
multiBefore.serviceItems=[0,1].map(()=>({lineId:id(),serviceId:service,name:'Repeated service',total:150000,commission:10000,performerId:multiTech._id}));
Object.assign(multiBefore,{performedAt:multiPerformedAt,paid:100000,status:'PARTIALLY_PAID'});
const multiRoots=multiBefore.serviceItems.map((line:any)=>add(InvoiceLineCommission,{invoiceId:multi._id,lineId:line.lineId,staffId:multiTech._id,staffName:multiTech.name,serviceId:service,serviceName:line.name,amount:10000,customerId:customer,earnedAt:multiPerformedAt,sourceType:'INVOICE_LINE',sourceId:line.lineId}));
const multiReceipt=add(CashEntry,{customerId:customer,amount:100000,day:spaDay(),method:'CASH',direction:'IN',kind:'PAYMENT',reversed:false});
add(Payment,{invoiceId:multi._id,receiptId:multiReceipt._id,amount:100000,reversed:false});
const multiSources=clone([state.CashEntry,state.Payment]),untouchedLine=clone(multiBefore.serviceItems[0]);
const multiFields=(await context(multi)).client.serviceItems;multiFields[1].performerId=multiTarget._id;
req=await revise(multi,{serviceItems:multiFields});
assert.equal(req.preview.delta,0);assert.equal(req.preview.after.total-req.preview.after.paid,200000);
assert.equal(req.preview.reconciliation.content.serviceCorrections.length,1);assert.equal(req.preview.reconciliation.content.serviceCorrections[0].lineNumber,2);
const multiRollback=clone(state);fail='Audit';await assert.rejects(call('applyInvoiceAdjustment',req.data,req.key),/INJECTED_Audit/);fail='';assert.deepEqual(state,multiRollback);
const multiResult=await call('applyInvoiceAdjustment',req.data,req.key);assert.deepEqual(await call('applyInvoiceAdjustment',req.data,req.key),multiResult);
assert.deepEqual(current(multi).serviceItems[0],untouchedLine);assert.equal(current(multi).serviceItems[1].performerId,multiTarget._id);
assert.deepEqual([current(multi).total,current(multi).paid,current(multi).status,current(multi).performedAt],[300000,100000,'PARTIALLY_PAID',multiPerformedAt]);
assert.deepEqual([state.CashEntry,state.Payment],multiSources);
const multiCompensations=state.InvoiceLineCommission.filter(r=>r.invoiceId===multi._id&&r.adjustmentId);
assert.equal(multiCompensations.length,2);assert.deepEqual(multiCompensations.map(r=>r.amount).sort((a,b)=>a-b),[-10000,10000]);
assert.ok(multiCompensations.every(r=>r.originalLedgerIds.includes(multiRoots[1]._id)&&!r.originalLedgerIds.includes(multiRoots[0]._id)));
const multiAudit=state.Audit.find(r=>r.action==='correctInvoice'&&r.targetId===multi._id);
assert.equal(multiAudit.actorId,owner);assert.ok(multiAudit.createdAt);assert.equal(multiAudit.details.reason,req.data.reason);
assert.equal(multiAudit.details.before.serviceItems[1].performerId,multiTech._id);assert.equal(multiAudit.details.after.serviceItems[1].performerId,multiTarget._id);
// Content-only invoice updates must not normalize an open commission timestamp
// to the invoice date; period movement is reserved for an actual date change.
const contentOnlyBill=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',description:'Original invoice',total:300000,paid:0,status:'OPEN'});
const contentOnlyBusinessTimestamp=new Date(`${spaDay(new Date(current(contentOnlyBill).createdAt))}T12:00:00+07:00`);
const contentOnlyLedger=add(Commission,{invoiceId:contentOnlyBill._id,staffId:tech,staffName:'Technician',serviceId:service,amount:10000,
 earnedAt:new Date(contentOnlyBusinessTimestamp.getTime()+1000).toISOString(),sourceType:'INVOICE',sourceId:contentOnlyBill._id});
const contentOnlyLedgerBefore=clone(contentOnlyLedger);
const contentOnlyInvoice=current(contentOnlyBill);
assert.notEqual(new Date(contentOnlyLedgerBefore.earnedAt).getTime(),contentOnlyBusinessTimestamp.getTime(),
 'fixture commission timestamp differs from the exact Vietnam business-date timestamp');
await call('updateInvoice',{id:contentOnlyBill._id,expectedUpdatedAt:contentOnlyInvoice.updatedAt,description:'Content-only update',total:contentOnlyBill.total,reason:'Preserve commission business date'});
assert.deepEqual(state.Commission.find(row=>row._id===contentOnlyLedger._id),contentOnlyLedgerBefore,
 'content-only update leaves an open commission with a noncanonical timestamp unchanged');
const contentOnlyAudit=state.Audit.find(row=>row.action==='updateInvoice'&&String(row.targetId)===String(contentOnlyBill._id));
assert.ok(contentOnlyAudit);
assert.equal(contentOnlyAudit.details.commissionPeriods,undefined,'audit does not claim a commission period reconciliation when no invoice date changed');
assert.deepEqual(contentOnlyAudit.details.commissionLedgers.before,contentOnlyAudit.details.commissionLedgers.after,
 'audit snapshots confirm no commission mutation occurred');
console.log('Invoice content fixture passed: no-op, fields, sources, used/settled locks, stock, rights, rollback, retry, legacy preview and repeated per-line technician corrections.');

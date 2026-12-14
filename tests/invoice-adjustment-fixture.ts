import assert from 'node:assert/strict';
import {mock} from 'node:test';
import mongoose from 'mongoose';
import {randomUUID} from 'node:crypto';
mock.module('../src/lib/db.ts',{namedExports:{connect:async()=>{},DatabaseUnavailableError:class extends Error{}}});
const {operate}=await import('../src/lib/operations');
const {invoiceContentContext}=await import('../src/lib/invoice-content');
const {readReport}=await import('../src/lib/report-read');
import {allModels, Invoice, InvoiceAdjustment, User, Control, Customer, CashEntry, Payment, Deposit, Allocation, CashCard, CashCardUse, Treatment, Appointment, Commission, InvoiceLineCommission, SaleCommission, SharedSaleCommission, Payroll, Service, Product, StockMovement, Day, Audit, Idempotency} from '../src/lib/models';
import {spaDay} from '../src/lib/rules';
import {cashFlowNet} from '../src/lib/cash-flow';
import {classifyCommissionSnapshotMembership,mapClosedCommissionSnapshotMembership} from '../src/lib/commission-settlement';
import {moveInvoiceCommissionPeriod} from '../src/lib/commission-business-date';
const id=()=>String(new mongoose.Types.ObjectId()),spaId=id(),owner=id(),customer=id(),service=id(),tech=id();
const actor={id:owner,spaId,name:'Owner',role:'OWNER' as const,cashier:false};
const clone=(v:any)=>JSON.parse(JSON.stringify(v));let state:Record<string,any[]>={};let tick=Date.now(),fail='';const saveCalls:Record<string,number>={};
function match(row:any,f:any):boolean{return Object.entries(f).every(([key,value]:any)=>{
  if(key==='$or')return value.some((p:any)=>match(row,p));if(key==='$and')return value.every((p:any)=>match(row,p));
  const actual=row[key];if(value&&typeof value==='object'&&!(value instanceof mongoose.Types.ObjectId)&&!(value instanceof Date))return Object.entries(value).every(([op,v]:any)=>{
    if(op==='$exists')return (actual!==undefined)===v;if(op==='$in')return Array.isArray(actual)?actual.some((entry:any)=>v.some((n:any)=>String(n)===String(entry))):v.some((n:any)=>String(n)===String(actual));if(op==='$ne')return String(actual)!==String(v);
    if(op==='$gte')return new Date(actual)>=new Date(v);if(op==='$lt')return new Date(actual)<new Date(v);throw Error('Unhandled filter '+op);
  });return String(actual)===String(value);
});}
function doc(name:string,row:any):any{
  if(!row)return null;const result={...clone(row)};
  for(const field of ['createdAt','updatedAt','earnedAt','performedAt'])if(result[field])result[field]=new Date(result[field]);
  return Object.assign(result,{toObject(this:any){const {save,toObject,...value}=this;return clone(value);},async save(this:any,options:any){assert.ok(options.session);saveCalls[name]=(saveCalls[name]||0)+1;this.updatedAt=new Date(++tick);state[name][state[name].findIndex(r=>String(r._id)===String(this._id))]=this.toObject();}});
}
function query(value:any):any{return {select(){return this;},sort(){return this;},skip(){return this;},limit(){return this;},session(){return this;},lean:async()=>clone(value),then:(resolve:any,reject:any)=>Promise.resolve(value).then(resolve,reject)};}
for(const model of allModels){
 const name=model.modelName;state[name]=name==='Spa'?[{_id:spaId,active:true}]:[];
 (model as any).find=(f:any)=>query(state[name].filter(r=>match(r,f)).map(r=>doc(name,r)));
 (model as any).findOne=(f:any)=>query(doc(name,state[name].find(r=>match(r,f))));
 (model as any).exists=(f:any)=>query(state[name].find(r=>match(r,f))||null);
 (model as any).countDocuments=(f:any)=>query(state[name].filter(r=>match(r,f)).length);
 (model as any).findOneAndUpdate=(f:any,u:any)=>{const row=state[name].find(r=>match(r,f));if(row)for(const [key,value]of Object.entries(u.$inc||{}))row[key]=(row[key]||0)+Number(value);return query(doc(name,row));};
 (model as any).updateMany=async(f:any,u:any,options:any)=>{assert.ok(options.session);for(const row of state[name].filter(r=>match(r,f)))Object.assign(row,u.$set);};
 (model as any).updateOne=async(f:any,u:any,options:any)=>{assert.ok(options.session);if(name==='Invoice'&&u.$set?.createdAt)assert.ok(options.overwriteImmutable);const row=state[name].find(r=>match(r,f));assert.ok(row);Object.assign(row,clone(u.$set));};
 (model as any).create=async(rows:any[],options:any)=>{assert.ok(options.session);if(fail===name)throw Error('INJECTED_'+name);const result=[];for(const values of rows){const v=new model({...values,createdAt:new Date(++tick),updatedAt:new Date(tick)});await v.validate();const row=clone(v.toObject());state[name].push(row);result.push(doc(name,row));}return result;};
}
(Invoice as any).aggregate=async(pipeline:any[])=>{
 const filter=pipeline[0]?.$match||{},rows=state.Invoice.filter(row=>match(row,filter));
 const group=pipeline.find(stage=>stage.$group)?.$group;if(!group)throw Error('Unsupported Invoice.aggregate pipeline: missing $group');
 const key=group._id;
 if(key===null){
  assert.deepEqual(group.refunded,{$sum:{$ifNull:['$refunded',0]}});assert.deepEqual(group.debt,{$sum:{$subtract:['$total','$paid']}});
  assert.deepEqual(group.count,{$sum:1});assert.deepEqual(group.total,{$sum:'$total'});assert.deepEqual(group.paid,{$sum:'$paid'});
  return rows.length?[{_id:null,count:rows.length,total:rows.reduce((n,row)=>n+row.total,0),paid:rows.reduce((n,row)=>n+row.paid,0),refunded:rows.reduce((n,row)=>n+(row.refunded==null?0:row.refunded),0),debt:rows.reduce((n,row)=>n+(row.total-row.paid),0)}]:[];
 }
 const groups=new Map<string,any>();
 if(key?.$ifNull){
  assert.deepEqual(key,{$ifNull:['$kind','LEGACY']});assert.deepEqual(group.count,{$sum:1});assert.deepEqual(group.total,{$sum:'$total'});assert.deepEqual(group.paid,{$sum:'$paid'});
  for(const row of rows){const value=row.kind??'LEGACY',entry=groups.get(String(value))||{_id:value,count:0,total:0,paid:0};entry.count++;entry.total+=row.total||0;entry.paid+=row.paid||0;groups.set(String(value),entry);}
  return [...groups.values()];
 }
 if(key?.$dateToString){
  assert.deepEqual(key.$dateToString,{date:'$createdAt',format:'%Y-%m-%d',timezone:'Asia/Ho_Chi_Minh'});assert.deepEqual(group.count,{$sum:1});assert.deepEqual(group.total,{$sum:'$total'});
 }else if(key==='$consultantId'){
  assert.deepEqual(group.invoices,{$sum:1});assert.deepEqual(group.sales,{$sum:'$total'});
 }else throw Error('Unsupported Invoice.aggregate group key');
 for(const row of rows){
  const value=key?.$dateToString?new Intl.DateTimeFormat('en-CA',{timeZone:key.$dateToString.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(row.createdAt)):row.consultantId;
  const idValue=value==null?'__null__':String(value),entry=groups.get(idValue)||{_id:value};
  if(key?.$dateToString){entry.count=(entry.count||0)+1;entry.total=(entry.total||0)+(row.total||0);}
  else{entry.invoices=(entry.invoices||0)+1;entry.sales=(entry.sales||0)+(row.total||0);}
  groups.set(idValue,entry);
 }
 return [...groups.values()];
};
const inMemoryLedgerAggregate=(model:any,pipeline:any[])=>{
 const sourceMatch=pipeline[0]?.$match||{};
 const validMatch=(filter:any)=>!!filter?.earnedAt?.$gte&&!!filter?.earnedAt?.$lt&&filter?.cancelledAt?.$exists===false;
 if(!validMatch(sourceMatch))throw Error('Invalid base commission $match filter');
 const rows=state[model.modelName].filter(row=>match(row,sourceMatch));
 const union=pipeline.find(stage=>stage.$unionWith)?.$unionWith;
 if(!union)throw Error('Commission report missing $unionWith');
 const expectedUnion=model===Commission?InvoiceLineCommission:model===SaleCommission?SharedSaleCommission:undefined;
 if(!expectedUnion||union.coll!==expectedUnion.collection.name)throw Error(`Unexpected commission union collection ${union.coll}`);
 const unionMatch=union.pipeline?.find((stage:any)=>stage.$match)?.$match;
 if(!validMatch(unionMatch))throw Error('Invalid union commission $match filter');
 rows.push(...state[expectedUnion.modelName].filter(row=>match(row,unionMatch)));
 const group=pipeline.find(stage=>stage.$group)?.$group;if(!group)throw Error('Commission aggregate missing $group');
 const groups=new Map<string,any>();for(const row of rows){const key=String(row.staffId),entry=groups.get(key)||{_id:row.staffId};
  const field=group.commission?'commission':'saleCommission';entry[field]=(entry[field]||0)+row.amount;
  if(group.services)entry.services=(entry.services||0)+1;groups.set(key,entry);
 }return [...groups.values()];
};
for(const model of [CashEntry,Appointment]) (model as any).aggregate=async()=>[];
(Commission as any).aggregate=async(pipeline:any[])=>inMemoryLedgerAggregate(Commission,pipeline);
(SaleCommission as any).aggregate=async(pipeline:any[])=>inMemoryLedgerAggregate(SaleCommission,pipeline);
(mongoose as any).connect=()=>assert.fail('No database allowed in model doubles');(mongoose.connection as any).readyState=1;
process.env.MONGODB_URI='mongodb://127.0.0.1:1/spacare_test';
let queue=Promise.resolve();(mongoose.connection as any).transaction=(fn:any)=>{const result=queue.then(async()=>{const before=clone(state);try{return await fn({fixture:true});}catch(e){state=before;throw e;}});queue=result.catch(()=>{});return result;};
const add=(model:any,fields:any)=>{const row={_id:id(),spaId,createdAt:new Date(++tick).toISOString(),updatedAt:new Date(tick).toISOString(),...fields};state[model.modelName].push(row);return row;};
add(Control,{revision:0});add(User,{_id:owner,name:'Owner',role:'OWNER',active:true});add(User,{_id:tech,name:'Technician',role:'STAFF',active:true,cashier:true});
add(Customer,{_id:customer,name:'Customer'});add(Service,{_id:service,name:'Service',active:true});add(Day,{day:spaDay(),status:'OPEN'});
const current=(bill:any)=>state.Invoice.find(r=>r._id===bill._id);
const call=(action:string,data:any,key=randomUUID())=>operate(actor,action,data,key);
function sale(){const bill=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',description:'Original',total:1000000,paid:1000000,status:'PAID',refunded:0});const entry=add(CashEntry,{customerId:customer,amount:1000000,day:spaDay(),method:'CASH',direction:'IN',kind:'PAYMENT',reversed:false});const payment=add(Payment,{invoiceId:bill._id,amount:1000000,receiptId:entry._id,reversed:false});return {bill,entry,payment};}
const payload=(bill:any,mode='CORRECT',total=600000)=>({id:bill._id,expectedUpdatedAt:current(bill).updatedAt,mode,total,reason:'Owner reason',stockHandling:'KEEP_OUT',entitlementHandling:'KEEP',giftHandling:'KEEP'});
const commit=async(data:any,key=randomUUID())=>{const preview=await call('previewInvoiceAdjustment',data);return {preview,data:{...data,confirmed:true,expectedPreview:preview.previewToken},key};};
const original=sale();
current(original.bill).serviceItems=[{lineId:id(),serviceId:service,name:'Original service',total:1000000,performerId:tech}];
current(original.bill).performedBy=tech;
const originalLines=clone(current(original.bill).serviceItems),originalPerformer=current(original.bill).performedBy;
const history=clone([original.entry,original.payment]);
const originalCommission=add(Commission,{invoiceId:original.bill._id,staffId:tech,staffName:'Technician',customerId:customer,serviceId:service,amount:50000,earnedAt:new Date().toISOString()});
const closed=add(Payroll,{staffId:tech,month:spaDay().slice(0,7),status:'PAID',commissionIds:[originalCommission._id],commissionTotal:50000,total:50000});
originalCommission.payrollId=closed._id;
const payrollBefore=clone(closed);
for(const tampering of [{description:'Tampered description'},{serviceItems:[]},{packageItems:[]},{treatmentSessions:[]},{performerId:owner},{quantity:99}]){
  await assert.rejects(call('previewInvoiceAdjustment',{...payload(original.bill),...tampering}));
}
assert.equal(state.InvoiceAdjustment.length,0);
let req=await commit(payload(original.bill));
assert.equal(req.preview.after.description,'Original');
assert.deepEqual(req.preview.after.serviceItems,originalLines);
for(const action of ['previewInvoiceAdjustment','applyInvoiceAdjustment','refundInvoiceAdjustment'])await assert.rejects(operate({...actor,id:tech,role:'STAFF',cashier:true},action,action==='refundInvoiceAdjustment'?{id:original.bill._id,expectedUpdatedAt:original.bill.updatedAt,amount:1,method:'CASH',reason:'Bad',receivedConfirmation:true}:req.data,randomUUID()),(e:any)=>e.status===403);
const result=await call('applyInvoiceAdjustment',req.data,req.key);assert.deepEqual(await call('applyInvoiceAdjustment',req.data,req.key),result);
assert.equal(current(original.bill).paid,600000);assert.equal(current(original.bill).adjustmentCredit,400000);
assert.equal(current(original.bill).description,'Original');assert.deepEqual(current(original.bill).serviceItems,originalLines);assert.equal(current(original.bill).performedBy,originalPerformer);
assert.deepEqual([state.CashEntry.find(r=>r._id===original.entry._id),state.Payment.find(r=>r._id===original.payment._id)],history);
assert.equal(cashFlowNet(state.CashEntry as any,'CASH'),1000000);assert.equal(state.InvoiceAdjustment.length,1);
assert.deepEqual(state.Payroll.find(r=>r._id===closed._id),payrollBefore);
await assert.rejects(call('applyInvoiceAdjustment',req.data),(e:any)=>e.status===409);
await assert.rejects(call('deleteInvoice',{id:original.bill._id,expectedUpdatedAt:current(original.bill).updatedAt,reason:'Legacy unsafe',confirmDelete:true}),(e:any)=>e.status===409);
req=await commit(payload(original.bill,'VOID',0));
const beforeFailure=clone(state);fail='Audit';await assert.rejects(call('applyInvoiceAdjustment',req.data,req.key),/INJECTED_Audit/);fail='';assert.deepEqual(state,beforeFailure);
await call('applyInvoiceAdjustment',req.data,req.key);
assert.equal(current(original.bill).status,'CANCELLED');assert.equal(current(original.bill).adjustmentCredit,1000000);
assert.equal(state.Commission.find(r=>r._id===originalCommission._id).amount,50000);
const compensation=state.InvoiceLineCommission.find(r=>r.invoiceId===original.bill._id);assert.equal(compensation.amount,-50000);assert.ok(spaDay(new Date(compensation.earnedAt)).slice(0,7)>closed.month);assert.equal(compensation.sourceType,'INVOICE_ADJUSTMENT');
assert.deepEqual(state.Payroll.find(r=>r._id===closed._id),payrollBefore);
const refund={id:original.bill._id,expectedUpdatedAt:current(original.bill).updatedAt,amount:400000,method:'CASH',reason:'Actually returned',receivedConfirmation:true};
await assert.rejects(call('refundInvoiceAdjustment',{...refund,receivedConfirmation:false}));
const refundKey=randomUUID();await call('refundInvoiceAdjustment',refund,refundKey);await call('refundInvoiceAdjustment',refund,refundKey);
assert.equal(current(original.bill).adjustmentCredit,600000);assert.equal(cashFlowNet(state.CashEntry as any,'CASH'),600000);
assert.equal(state.CashEntry.filter(r=>r.kind==='REFUND').length,1);assert.equal(state.CashEntry.filter(r=>r.kind==='REVERSAL').length,0);
// Mixed stored value is restored without cash movement, even with multiple uses of one source.
const mixed=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',description:'Mixed',total:500000,paid:500000,status:'PAID',refunded:0,cardPaid:200000});
const deposit=add(Deposit,{customerId:customer,amount:300000,balance:0});add(Allocation,{invoiceId:mixed._id,depositId:deposit._id,amount:150000,reversed:false});add(Allocation,{invoiceId:mixed._id,depositId:deposit._id,amount:150000,reversed:false});
const card=add(CashCard,{customerId:customer,amount:200000,balance:0,origin:'PURCHASE'});add(CashCardUse,{invoiceId:mixed._id,cardId:card._id,amount:200000});
req=await commit(payload(mixed,'VOID',0));await call('applyInvoiceAdjustment',req.data);
assert.equal(state.Deposit.find(r=>r._id===deposit._id).balance,300000);assert.equal(state.CashCard.find(r=>r._id===card._id).balance,200000);
assert.equal(current(mixed).adjustmentCredit||0,0);assert.equal(state.CashEntry.filter(r=>r.kind==='REFUND').length,1);
const inventory=sale(),product=add(Product,{name:'Product',sku:'SKU',unit:'chai',stock:3});add(StockMovement,{invoiceId:inventory.bill._id,productId:product._id,direction:'OUT',quantity:2});
const plan=add(Treatment,{invoiceId:inventory.bill._id,customerId:customer,serviceId:service,totalSessions:10,remaining:7,status:'ACTIVE'});
req=await commit({...payload(inventory.bill,'VOID',0),stockHandling:'RETURN',entitlementHandling:'CANCEL_REMAINING'});
const stockBefore=clone(state);fail='StockMovement';await assert.rejects(call('applyInvoiceAdjustment',req.data,req.key),/INJECTED_StockMovement/);fail='';assert.deepEqual(state,stockBefore);
await call('applyInvoiceAdjustment',req.data,req.key);assert.equal(state.Product.find(r=>r._id===product._id).stock,5);assert.equal(state.Treatment.find(r=>r._id===plan._id).remaining,7);assert.equal(state.Treatment.find(r=>r._id===plan._id).status,'CANCELLED');
// A changed related balance invalidates a previously reviewed preview without writing anything.
const stale=sale();req=await commit(payload(stale.bill));state.Payroll.push({_id:id(),spaId,staffId:tech,month:'2000-01',status:'DRAFT'});
current(stale.bill).total=999999;await assert.rejects(call('applyInvoiceAdjustment',req.data),(e:any)=>e.status===409);
const foreign=sale();current(foreign.bill).spaId=id();await assert.rejects(call('previewInvoiceAdjustment',payload(foreign.bill)),(e:any)=>e.status===404);
assert.ok(state.Audit.some(r=>r.action==='voidInvoice'&&r.details.before.paid===600000&&r.details.after.adjustmentCredit===1000000));
// Shared-sale rounding follows cumulative equal shares, even when a reduction
// would produce a different answer if old rounded shares were used as weights.
const secondTech=id();add(User,{_id:secondTech,name:'Second seller',role:'STAFF',active:true});
const shared=sale();Object.assign(current(shared.bill),{kind:'PACKAGE',total:60,paid:60,saleCommissionVersion:2,saleCommissionAccrued:3,sellerId:tech,sellerName:'Technician',saleParticipants:[{staffId:tech,staffName:'Technician'},{staffId:secondTech,staffName:'Second seller'}]});
shared.entry.amount=60;shared.payment.amount=60;
const ordered=[tech,secondTech].sort();
for(const [index,staffId]of ordered.entries())add(SharedSaleCommission,{invoiceId:shared.bill._id,staffId,staffName:'Seller',customerId:customer,serviceId:service,amount:index===0?2:1,earnedAt:new Date().toISOString(),sourceType:'PAYMENT',sourceId:shared.payment._id});
for(const [total,expected]of [[40,[1,1]],[60,[2,1]]] as const){
 req=await commit(payload(shared.bill,'CORRECT',total));await call('applyInvoiceAdjustment',req.data);
 assert.deepEqual(ordered.map(staffId=>state.SharedSaleCommission.filter(r=>r.invoiceId===shared.bill._id&&r.staffId===staffId).reduce((n,r)=>n+r.amount,0)),[...expected]);
}
const multi=sale();
for(const staffId of [tech,secondTech])add(InvoiceLineCommission,{invoiceId:multi.bill._id,staffId,staffName:'Performer',customerId:customer,serviceId:service,amount:10000,earnedAt:new Date().toISOString(),sourceType:'INVOICE_LINE',sourceId:id(),lineId:id()});
req=await commit(payload(multi.bill,'VOID',0));await call('applyInvoiceAdjustment',req.data);
const multiRows=state.InvoiceLineCommission.filter(r=>r.invoiceId===multi.bill._id&&r.sourceType==='INVOICE_ADJUSTMENT');assert.equal(multiRows.length,2);assert.equal(new Set(multiRows.map(r=>r.sourceId)).size,2);
// Related data can change independently of the invoice timestamp.
const linked=sale(),gift=add(CashCard,{customerId:customer,sourceInvoiceId:linked.bill._id,amount:100000,balance:50000,origin:'GIFT'});
req=await commit({...payload(linked.bill,'VOID',0),giftHandling:'REVOKE_UNUSED'});
state.CashCard.find(r=>r._id===gift._id).balance=40000;
await assert.rejects(call('applyInvoiceAdjustment',req.data),(e:any)=>e.status===409);
req=await commit({...payload(linked.bill,'VOID',0),giftHandling:'REVOKE_UNUSED'});await call('applyInvoiceAdjustment',req.data);assert.equal(state.CashCard.find(r=>r._id===gift._id).balance,0);
// Issue date is changed through the same adjustment, without moving actual receipts.
const dated=sale(),issuedOn=spaDay(new Date(Date.now()-86400000));
const datedSources=clone([dated.payment,dated.entry]),datedBefore=clone(current(dated.bill));
req=await commit({...payload(dated.bill,'CORRECT',1000000),issuedOn});
const closedDay=add(Day,{day:issuedOn,status:'CLOSED',opening:500000,expected:650000,bankNet:200000,counted:650000,difference:0,revision:7});
const closedSnapshot=clone(closedDay);
await assert.rejects(call('applyInvoiceAdjustment',req.data,req.key),(e:any)=>e.status===409);
assert.deepEqual(current(dated.bill),datedBefore);
assert.deepEqual(state.Day.find(r=>r._id===closedDay._id),closedSnapshot);
state.Day.find(r=>r._id===closedDay._id).status='OPEN';
const openSnapshot=clone(state.Day.find(r=>r._id===closedDay._id));
fail='Audit';await assert.rejects(call('applyInvoiceAdjustment',req.data,req.key),/INJECTED_Audit/);fail='';assert.deepEqual(current(dated.bill),datedBefore);
await call('applyInvoiceAdjustment',req.data,req.key);await call('applyInvoiceAdjustment',req.data,req.key);
assert.equal(spaDay(new Date(current(dated.bill).createdAt)),issuedOn);
assert.deepEqual(state.Day.find(r=>r._id===closedDay._id),openSnapshot);
assert.deepEqual([state.Payment.find(r=>r._id===dated.payment._id),state.CashEntry.find(r=>r._id===dated.entry._id)],datedSources);
assert.equal(current(dated.bill).financialRevision,undefined);
const datedAdjustment=state.InvoiceAdjustment.find(r=>r.invoiceId===dated.bill._id);
assert.equal(datedAdjustment.before.createdAt,datedBefore.createdAt);assert.equal(spaDay(new Date(datedAdjustment.after.createdAt)),issuedOn);assert.equal(datedAdjustment.delta,0);
// correctionOnly is a UI/content lock, but a date-only CORRECT remains allowed.
const performedDate=sale();
Object.assign(current(performedDate.bill),{performedAt:new Date(),serviceItems:[{lineId:id(),serviceId:service,name:'Performed service',total:1000000,commission:0,performerId:tech}]});
const performedContext=await invoiceContentContext(spaId,current(performedDate.bill));
assert.equal(performedContext.locks.correctionOnly,true);
const performedTarget=spaDay(new Date(Date.now()-86400000));
const performedRequest={...payload(performedDate.bill,'CORRECT',performedDate.bill.total),issuedOn:performedTarget,content:performedContext.client};
const performedBefore=clone(current(performedDate.bill)),performedPayments=clone([performedDate.payment,performedDate.entry]);
const performedPreview=await call('previewInvoiceAdjustment',performedRequest);
assert.equal(performedPreview.noChanges,false);assert.deepEqual(performedPreview.changedFields,['createdAt']);
assert.equal(spaDay(new Date(performedPreview.before.createdAt)),spaDay(new Date(performedBefore.createdAt)));
assert.equal(spaDay(new Date(performedPreview.after.createdAt)),performedTarget);
const combinedServiceEdit=clone(performedContext.client);combinedServiceEdit.serviceItems[0].performerId=owner;
await assert.rejects(call('previewInvoiceAdjustment',{...performedRequest,content:combinedServiceEdit}),(e:any)=>e.status===409,'date correction stays separate from service/technician correction');
const performedCommit={...performedRequest,confirmed:true,expectedPreview:performedPreview.previewToken};
await call('applyInvoiceAdjustment',performedCommit);
assert.equal(current(performedDate.bill).createdAt,new Date(performedTarget+'T12:00:00+07:00').toISOString());
assert.deepEqual([state.Payment.find(r=>r._id===performedDate.payment._id),state.CashEntry.find(r=>r._id===performedDate.entry._id)],performedPayments);
const performedAdjustment=state.InvoiceAdjustment.find(r=>r.invoiceId===performedDate.bill._id);
assert.equal(spaDay(new Date(performedAdjustment.before.createdAt)),spaDay(new Date(performedBefore.createdAt)));
assert.equal(spaDay(new Date(performedAdjustment.after.createdAt)),performedTarget);
const performedAudit=state.Audit.find(r=>r.action==='correctInvoice'&&String(r.targetId)===String(performedDate.bill._id));
assert.ok(performedAudit.details.changedFields.includes('createdAt'));
assert.equal(spaDay(new Date(performedAudit.details.before.createdAt)),spaDay(new Date(performedBefore.createdAt)));
assert.equal(spaDay(new Date(performedAudit.details.after.createdAt)),performedTarget);
// The apply pass must compare the exact source-ledger plan from preview before
// this total correction creates its own compensating sale commission row.
const datedWithCommissionCorrection=sale();
Object.assign(current(datedWithCommissionCorrection.bill),{kind:'PACKAGE',saleCommissionVersion:1,saleCommissionAccrued:50000,sellerId:tech,sellerName:'Technician'});
const sourceLedger=add(SaleCommission,{invoiceId:datedWithCommissionCorrection.bill._id,staffId:tech,staffName:'Technician',customerId:customer,serviceId:service,serviceName:'Service',category:'PACKAGE_SALE',amount:50000,earnedAt:current(datedWithCommissionCorrection.bill).createdAt,sourceType:'PAYMENT',sourceId:datedWithCommissionCorrection.payment._id});
const correctionDate=spaDay(new Date(Date.now()-86400000));
const dateAndCommissionInput={...payload(datedWithCommissionCorrection.bill,'CORRECT',600000),issuedOn:correctionDate};
const dateAndCommissionPreview=await call('previewInvoiceAdjustment',dateAndCommissionInput);
assert.deepEqual(dateAndCommissionPreview.reconciliation.commissionPeriods.moved.map((row:any)=>String(row.ledgerId)),[sourceLedger._id]);
const dateAndCommissionResult=await call('applyInvoiceAdjustment',{...dateAndCommissionInput,confirmed:true,expectedPreview:dateAndCommissionPreview.previewToken});
const dateCompensation=state.SharedSaleCommission.find(row=>row.invoiceId===datedWithCommissionCorrection.bill._id);
assert.ok(dateCompensation,'a corrected paid package invoice creates the expected compensating sale commission');
assert.equal(dateCompensation.amount,-20000);
assert.equal(spaDay(new Date(dateCompensation.earnedAt)),correctionDate);
assert.equal(spaDay(new Date(state.SaleCommission.find(row=>row._id===sourceLedger._id)!.earnedAt)),correctionDate);
const dateAndCommissionAudit=state.Audit.find(row=>row.action==='correctInvoice'&&String(row.targetId)===String(datedWithCommissionCorrection.bill._id));
assert.deepEqual(dateAndCommissionAudit.details.reconciliation.commissionPeriods.moved.map((row:any)=>String(row.ledgerId)),[sourceLedger._id]);
assert.equal(String(dateAndCommissionResult.id),String(datedWithCommissionCorrection.bill._id));
// A commission change between the user's preview and apply must invalidate
// the full preview token before invoice, ledger, audit, or idempotency writes.
const staleCommissionInvoice=sale();
const staleCommissionLedger=add(Commission,{invoiceId:staleCommissionInvoice.bill._id,staffId:tech,staffName:'Technician',customerId:customer,serviceId:service,amount:7500,earnedAt:current(staleCommissionInvoice.bill).createdAt,sourceType:'INVOICE',sourceId:staleCommissionInvoice.bill._id});
const staleCommissionDay=spaDay(new Date(Date.now()-86400000));
const staleCommissionInput={...payload(staleCommissionInvoice.bill,'CORRECT',staleCommissionInvoice.bill.total),issuedOn:staleCommissionDay};
const staleCommissionPreview=await call('previewInvoiceAdjustment',staleCommissionInput);
assert.deepEqual(staleCommissionPreview.reconciliation.commissionPeriods.moved.map((row:any)=>String(row.ledgerId)),[staleCommissionLedger._id]);
state.Commission.find(row=>row._id===staleCommissionLedger._id).earnedAt=new Date(`${staleCommissionDay}T12:00:00+07:00`).toISOString();
const refreshedCommissionPreview=await call('previewInvoiceAdjustment',staleCommissionInput);
assert.notEqual(refreshedCommissionPreview.previewToken,staleCommissionPreview.previewToken);
assert.equal(refreshedCommissionPreview.reconciliation.commissionPeriods.movedCount,0);
assert.equal(refreshedCommissionPreview.reconciliation.commissionPeriods.kept[0].reason,'ALREADY_AT_BUSINESS_DATE');
const beforeStaleCommissionApply=clone(state);
await assert.rejects(call('applyInvoiceAdjustment',{...staleCommissionInput,confirmed:true,expectedPreview:staleCommissionPreview.previewToken}),
 (error:any)=>error.status===409&&/Cần xem trước và xác nhận lại đối soát mới nhất/.test(error.message));
assert.deepEqual(state,beforeStaleCommissionApply);
const unchangedDate=sale();
Object.assign(current(unchangedDate.bill),{performedAt:new Date(),serviceItems:[{lineId:id(),serviceId:service,name:'Performed service',total:1000000,commission:0,performerId:tech}]});
const unchangedContext=await invoiceContentContext(spaId,current(unchangedDate.bill));assert.equal(unchangedContext.locks.correctionOnly,true);
const unchangedDay=spaDay(new Date(current(unchangedDate.bill).createdAt));
const adjustmentCountBeforeNoop=state.InvoiceAdjustment.length,auditCountBeforeNoop=state.Audit.length;
const unchangedRequest={...payload(unchangedDate.bill,'CORRECT',unchangedDate.bill.total),issuedOn:unchangedDay,content:unchangedContext.client};
const unchangedPreview=await call('previewInvoiceAdjustment',unchangedRequest);
assert.equal(unchangedPreview.noChanges,true);assert.deepEqual(unchangedPreview.changedFields,[]);assert.equal(unchangedPreview.delta,0);
assert.equal(unchangedPreview.before.createdAt,unchangedPreview.after.createdAt);
const unchangedCommit=await call('applyInvoiceAdjustment',{...unchangedRequest,confirmed:true,expectedPreview:unchangedPreview.previewToken});
assert.equal(unchangedCommit.noChanges,true);assert.equal(state.InvoiceAdjustment.length,adjustmentCountBeforeNoop);assert.equal(state.Audit.length,auditCountBeforeNoop);
// Date-only CORRECT moves report revenue and all eligible commission ledgers by invoice business month.
const extraStaff=[id(),id(),id(),id()];for(const [index,staffId]of extraStaff.entries())add(User,{_id:staffId,name:'Period staff '+index,role:'STAFF',active:true,cashier:true});
const periodBill=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',description:'Period correction',total:1000000,paid:400000,status:'PARTIALLY_PAID',refunded:0,
 createdAt:'2026-12-05T05:00:00.000Z',recordedAt:'2026-12-11T05:00:00.000Z',performedAt:'2026-12-11T06:00:00.000Z',performedBy:tech,
 serviceItems:[{lineId:id(),serviceId:service,name:'Performed service',total:1000000,commission:0,performerId:tech}]});
const periodCash=add(CashEntry,{customerId:customer,amount:400000,day:'2026-12-11',method:'CASH',direction:'IN',kind:'PAYMENT',reversed:false,createdAt:'2026-12-11T05:01:00.000Z'});
const periodPayment=add(Payment,{invoiceId:periodBill._id,amount:400000,receiptId:periodCash._id,reversed:false,createdAt:'2026-12-11T05:01:00.000Z'});
const periodLedgers=[
 add(Commission,{invoiceId:periodBill._id,staffId:extraStaff[0],staffName:'Period staff 0',customerId:customer,serviceId:service,amount:12000,earnedAt:'2026-12-05T05:00:00.000Z',sourceType:'INVOICE_LINE',sourceId:id()}),
 add(InvoiceLineCommission,{invoiceId:periodBill._id,staffId:extraStaff[1],staffName:'Period staff 1',customerId:customer,serviceId:service,amount:23000,earnedAt:'2026-12-05T05:00:00.000Z',sourceType:'INVOICE_LINE',sourceId:id(),lineId:id()}),
 add(SaleCommission,{invoiceId:periodBill._id,staffId:extraStaff[2],staffName:'Period staff 2',customerId:customer,category:'PRODUCT_SALE',amount:5000,earnedAt:'2026-12-05T05:00:00.000Z',sourceType:'PAYMENT',sourceId:id()}),
 add(SharedSaleCommission,{invoiceId:periodBill._id,staffId:extraStaff[3],staffName:'Period staff 3',customerId:customer,category:'PACKAGE_SALE',shareCount:2,amount:6000,earnedAt:'2026-12-05T05:00:00.000Z',sourceType:'PAYMENT',sourceId:id()}),
];
const excludedLedgerInvoice=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',description:'Unchanged ledger filter fixture',total:0,paid:0,status:'PAID',createdAt:'2026-11-05T05:00:00.000Z'});
const excludedStaff=[id(),id(),id(),id()];for(const [index,staffId]of excludedStaff.entries())add(User,{_id:staffId,name:'Excluded period staff '+index,role:'STAFF',active:true,cashier:true});
const cancelledBaseLedger=add(Commission,{invoiceId:excludedLedgerInvoice._id,staffId:excludedStaff[0],staffName:'Cancelled base',customerId:customer,serviceId:service,amount:9000,earnedAt:'2026-11-10T05:00:00.000Z',cancelledAt:new Date().toISOString(),sourceType:'INVOICE_LINE',sourceId:id()});
const outOfRangeBaseLedger=add(Commission,{invoiceId:excludedLedgerInvoice._id,staffId:excludedStaff[0],staffName:'Out of range base',customerId:customer,serviceId:service,amount:8000,earnedAt:'2026-09-30T05:00:00.000Z',sourceType:'INVOICE_LINE',sourceId:id()});
const cancelledInvoiceLineLedger=add(InvoiceLineCommission,{invoiceId:excludedLedgerInvoice._id,staffId:excludedStaff[1],staffName:'Cancelled line',customerId:customer,serviceId:service,amount:7000,earnedAt:'2026-11-10T05:00:00.000Z',cancelledAt:new Date().toISOString(),sourceType:'INVOICE_LINE',sourceId:id(),lineId:id()});
const outOfRangeInvoiceLineLedger=add(InvoiceLineCommission,{invoiceId:excludedLedgerInvoice._id,staffId:excludedStaff[1],staffName:'Out of range line',customerId:customer,serviceId:service,amount:6000,earnedAt:'2026-09-30T05:00:00.000Z',sourceType:'INVOICE_LINE',sourceId:id(),lineId:id()});
const cancelledSaleLedger=add(SaleCommission,{invoiceId:excludedLedgerInvoice._id,staffId:excludedStaff[2],staffName:'Cancelled sale',customerId:customer,category:'PRODUCT_SALE',amount:5000,earnedAt:'2026-11-10T05:00:00.000Z',cancelledAt:new Date().toISOString(),sourceType:'PAYMENT',sourceId:id()});
const outOfRangeSaleLedger=add(SaleCommission,{invoiceId:excludedLedgerInvoice._id,staffId:excludedStaff[2],staffName:'Out of range sale',customerId:customer,category:'PRODUCT_SALE',amount:4000,earnedAt:'2026-09-30T05:00:00.000Z',sourceType:'PAYMENT',sourceId:id()});
const cancelledSharedSaleLedger=add(SharedSaleCommission,{invoiceId:excludedLedgerInvoice._id,staffId:excludedStaff[3],staffName:'Cancelled shared sale',customerId:customer,category:'PACKAGE_SALE',shareCount:2,amount:3000,earnedAt:'2026-11-10T05:00:00.000Z',cancelledAt:new Date().toISOString(),sourceType:'PAYMENT',sourceId:id()});
const outOfRangeSharedSaleLedger=add(SharedSaleCommission,{invoiceId:excludedLedgerInvoice._id,staffId:excludedStaff[3],staffName:'Out of range shared sale',customerId:customer,category:'PACKAGE_SALE',shareCount:2,amount:2000,earnedAt:'2026-09-30T05:00:00.000Z',sourceType:'PAYMENT',sourceId:id()});
const utcBoundaryInvoice=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',description:'Timezone boundary sentinel',total:31,paid:0,status:'OPEN',refunded:0,createdAt:'2026-11-30T17:30:00.000Z'});
const missingRefundInvoice=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',total:19,paid:4,status:'PARTIALLY_PAID',createdAt:'2026-11-15T05:00:00.000Z'});
const nullRefundInvoice=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',total:23,paid:8,status:'PARTIALLY_PAID',refunded:null,createdAt:'2026-11-16T05:00:00.000Z'});
const unrelated=add(Commission,{invoiceId:id(),staffId:extraStaff[0],staffName:'Period staff 0',customerId:customer,serviceId:service,amount:777,earnedAt:'2026-11-10T05:00:00.000Z',sourceType:'OTHER_INVOICE',sourceId:id()});
const periodStaff=extraStaff;
for(const staffId of periodStaff)for(const month of ['2026-10','2026-11','2026-12'])add(Payroll,{staffId,staffName:'Period staff',month,status:'DRAFT',baseSalary:4000000,earnedBase:4000000,bonus:100000,deductions:20000,advance:30000,
 serviceCommissionTotal:0,saleCommissionTotal:0,commissionTotal:0,commissionCount:0,total:4050000,commissionIds:[],invoiceLineCommissionIds:[],saleCommissionIds:[],sharedSaleCommissionIds:[]});
const reportMonth=async(month:string)=>{
 const [,year,number]=month.match(/^(\d{4})-(\d{2})$/)!;const last=new Date(Number(year),Number(number),0).getDate();
 return readReport(actor,{from:month+'-01',to:month+'-'+String(last).padStart(2,'0'),page:1,pageSize:100} as any);
};
const expectedInvoiceDebt=(month:string)=>state.Invoice.filter(row=>spaDay(new Date(row.createdAt)).slice(0,7)===month).reduce((total,row)=>total+row.total-row.paid,0);
assert.equal((await reportMonth('2026-12')).dailyInvoices.find((row:any)=>row._id==='2026-12-01')?.total,31);
assert.equal((await reportMonth('2026-11')).summary.debt,expectedInvoiceDebt('2026-11'));
assert.equal((await reportMonth('2026-12')).summary.debt,expectedInvoiceDebt('2026-12'));
const reportBefore=Object.fromEntries(await Promise.all(['2026-10','2026-11','2026-12'].map(async month=>[month,(await reportMonth(month)).summary.total])));
const reportComboBefore=Object.values(reportBefore).reduce<number>((sum,value)=>sum+Number(value),0);
const periodBefore=clone(periodBill),receiptBefore=clone([periodCash,periodPayment]);
const ledgerIdentity=periodLedgers.map(row=>({id:row._id,staffId:row.staffId,amount:row.amount,createdAt:row.createdAt}));
const allPeriodLedgerSnapshots=periodLedgers.map(row=>clone(row));
const assertOnlyPeriodDatesChanged=()=>{
 for(const [index,before] of allPeriodLedgerSnapshots.entries()){
  const after=[...state.Commission,...state.InvoiceLineCommission,...state.SaleCommission,...state.SharedSaleCommission].find(entry=>entry._id===before._id);
  assert.ok(after,`missing ledger ${before._id}`);
  const strip=(value:any)=>Object.fromEntries(Object.entries(value).filter(([field])=>!['earnedAt','updatedAt'].includes(field)));
  assert.deepEqual(strip(after),strip(before));
 }
};
const reportInput=async(issuedOn:string)=>{
 const bill=await Invoice.findOne({_id:periodBill._id,spaId}).then((row:any)=>row);
 const context=await invoiceContentContext(spaId,bill);
 return {...payload(bill,'CORRECT',bill.total),issuedOn,content:context.client};
};
const shiftToNovember=await commit(await reportInput('2026-11-12'));
await call('applyInvoiceAdjustment',shiftToNovember.data,shiftToNovember.key);
assertOnlyPeriodDatesChanged();
assert.equal((await reportMonth('2026-12')).summary.total,Number(reportBefore['2026-12'])-1000000);
assert.equal((await reportMonth('2026-11')).summary.total,Number(reportBefore['2026-11'])+1000000);
const reportNovember=await reportMonth('2026-11');
assert.equal(reportNovember.employees.find((row:any)=>String(row._id)===String(extraStaff[0]))!.commission,12777);
assert.equal(reportNovember.employees.find((row:any)=>String(row._id)===String(extraStaff[1]))!.commission,23000);
assert.equal(reportNovember.employees.find((row:any)=>String(row._id)===String(extraStaff[2]))!.saleCommission,5000);
assert.equal(reportNovember.employees.find((row:any)=>String(row._id)===String(extraStaff[3]))!.saleCommission,6000);
for(const row of periodLedgers){const currentRow=[...state.Commission,...state.InvoiceLineCommission,...state.SaleCommission,...state.SharedSaleCommission].find(entry=>entry._id===row._id);assert.equal(spaDay(new Date(currentRow.earnedAt)).slice(0,7),'2026-11');}
const reportEmployee=(report:any,staffId:string)=>report.employees.find((employee:any)=>String(employee._id)===staffId)||{};
assert.equal(reportEmployee(reportNovember,excludedStaff[0]).commission||0,0,'cancelled/out-of-range Commission excluded');
assert.equal(reportEmployee(reportNovember,excludedStaff[1]).commission||0,0,'cancelled/out-of-range InvoiceLineCommission excluded');
assert.equal(reportEmployee(reportNovember,excludedStaff[2]).saleCommission||0,0,'cancelled/out-of-range SaleCommission excluded');
assert.equal(reportEmployee(reportNovember,excludedStaff[3]).saleCommission||0,0,'cancelled/out-of-range SharedSaleCommission excluded');
const expectedByStaff=new Map([[extraStaff[0],12000],[extraStaff[1],23000],[extraStaff[2],5000],[extraStaff[3],6000]]);
for(const staffId of periodStaff){
 const draft=state.Payroll.find(row=>row.staffId===staffId&&row.month==='2026-11'&&row.status==='DRAFT');
 assert.equal(draft.total,4050000+(expectedByStaff.get(staffId)||0)+(staffId===extraStaff[0]?777:0));
 assert.equal(draft.baseSalary,4000000);assert.equal(draft.bonus,100000);assert.equal(draft.deductions,20000);assert.equal(draft.advance,30000);
 assert.equal(state.Payroll.find(row=>row.staffId===staffId&&row.month==='2026-12'&&row.status==='DRAFT').total,4050000);
}
const shiftToOctober=await commit(await reportInput('2026-10-20'));
await call('applyInvoiceAdjustment',shiftToOctober.data,shiftToOctober.key);
assertOnlyPeriodDatesChanged();
const reportOctober=await reportMonth('2026-10'),reportFinalNovember=await reportMonth('2026-11'),reportFinalDecember=await reportMonth('2026-12');
assert.equal(reportOctober.summary.total,Number(reportBefore['2026-10'])+1000000);
assert.equal(reportFinalNovember.summary.total,Number(reportBefore['2026-11']));
assert.equal(reportFinalDecember.summary.total,Number(reportBefore['2026-12'])-1000000);
assert.equal(reportOctober.summary.total+reportFinalNovember.summary.total+reportFinalDecember.summary.total,reportComboBefore);
assert.equal(reportOctober.employees.find((row:any)=>String(row._id)===String(extraStaff[0]))!.commission,12000);
assert.equal(reportFinalNovember.employees.find((row:any)=>String(row._id)===String(extraStaff[0]))!.commission,777);
assert.equal(reportFinalDecember.employees.find((row:any)=>String(row._id)===String(extraStaff[0]))!.commission,0);
assert.equal(reportOctober.employees.find((row:any)=>String(row._id)===String(extraStaff[1]))!.commission,23000);
assert.equal(reportOctober.employees.find((row:any)=>String(row._id)===String(extraStaff[2]))!.saleCommission,5000);
assert.equal(reportOctober.employees.find((row:any)=>String(row._id)===String(extraStaff[3]))!.saleCommission,6000);
for(const row of periodLedgers){const currentRow=[...state.Commission,...state.InvoiceLineCommission,...state.SaleCommission,...state.SharedSaleCommission].find(entry=>entry._id===row._id);assert.equal(spaDay(new Date(currentRow.earnedAt)).slice(0,7),'2026-10');}
assert.deepEqual(periodLedgers.map(row=>{const currentRow=[...state.Commission,...state.InvoiceLineCommission,...state.SaleCommission,...state.SharedSaleCommission].find(entry=>entry._id===row._id);return {id:currentRow._id,staffId:currentRow.staffId,amount:currentRow.amount,createdAt:currentRow.createdAt};}),ledgerIdentity);
for(const staffId of periodStaff){
 const commission=expectedByStaff.get(staffId)||0;
 assert.equal(state.Payroll.find(row=>row.staffId===staffId&&row.month==='2026-10'&&row.status==='DRAFT').total,4050000+commission);
 assert.equal(state.Payroll.find(row=>row.staffId===staffId&&row.month==='2026-11'&&row.status==='DRAFT').total,4050000+(staffId===extraStaff[0]?777:0));
 assert.equal(state.Payroll.find(row=>row.staffId===staffId&&row.month==='2026-12'&&row.status==='DRAFT').total,4050000);
}
assert.equal(state.InvoiceLineCommission.filter(row=>row.invoiceId===periodBill._id).length,1);
assert.equal(state.SaleCommission.filter(row=>row.invoiceId===periodBill._id).length,1);
assert.equal(state.SharedSaleCommission.filter(row=>row.invoiceId===periodBill._id).length,1);
assert.equal(state.Commission.find(row=>row._id===unrelated._id).earnedAt,'2026-11-10T05:00:00.000Z');
assert.equal(current(periodBill).total,periodBefore.total);assert.equal(current(periodBill).paid,periodBefore.paid);assert.equal(current(periodBill).total-current(periodBill).paid,600000);
assert.deepEqual([state.CashEntry.find(row=>row._id===periodCash._id),state.Payment.find(row=>row._id===periodPayment._id)],receiptBefore);
assert.equal(current(periodBill).recordedAt,periodBefore.recordedAt);assert.equal(current(periodBill).performedAt,periodBefore.performedAt);
const periodAdjustmentCount=state.InvoiceAdjustment.filter(row=>row.invoiceId===periodBill._id).length,periodAuditCount=state.Audit.filter(row=>row.targetId===periodBill._id&&row.action==='correctInvoice').length;
const repeatSameDay=await reportInput('2026-10-20'),repeatPreview=await call('previewInvoiceAdjustment',repeatSameDay);
assert.equal(repeatPreview.noChanges,true);assert.deepEqual(repeatPreview.changedFields,[]);assert.equal(repeatPreview.delta,0);
await call('applyInvoiceAdjustment',{...repeatSameDay,confirmed:true,expectedPreview:repeatPreview.previewToken});
assert.equal(state.InvoiceAdjustment.filter(row=>row.invoiceId===periodBill._id).length,periodAdjustmentCount);
assert.equal(state.Audit.filter(row=>row.targetId===periodBill._id&&row.action==='correctInvoice').length,periodAuditCount);
assert.equal(state.Commission.filter(row=>row.invoiceId===periodBill._id).length,1);
const incompleteLineId=id();
const incompleteBill=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',total:50000,paid:0,status:'OPEN',createdAt:'2026-12-02T05:00:00.000Z',serviceItems:[{lineId:incompleteLineId,serviceId:service,total:50000,paid:0,performerId:tech}]});
const incompleteLedger=add(InvoiceLineCommission,{invoiceId:incompleteBill._id,staffId:tech,customerId:customer,serviceId:service,amount:1000,sourceType:'INVOICE_LINE',sourceId:incompleteLineId,lineId:incompleteLineId,earnedAt:'2026-12-02T05:00:00.000Z'});
const settledInvoiceLineSnapshot=add(Payroll,{staffId:tech,month:'2026-12',status:'PAID',invoiceLineCommissionIds:[incompleteLedger._id],commissionTotal:1000,total:1000});
incompleteLedger.payrollId=settledInvoiceLineSnapshot._id;
const crossMonthSettledBefore=clone([current(incompleteBill),incompleteLedger,settledInvoiceLineSnapshot]);
await assert.rejects(call('previewInvoiceAdjustment',{...payload(incompleteBill,'CORRECT',incompleteBill.total),issuedOn:'2026-11-01'}),(e:any)=>e.status===409);
assert.deepEqual([current(incompleteBill),state.InvoiceLineCommission.find(row=>row._id===incompleteLedger._id),state.Payroll.find(row=>row._id===settledInvoiceLineSnapshot._id)],crossMonthSettledBefore);
const membershipCandidates={commission:[{_id:'commission-1',payrollId:'payroll-1',staffId:'staff-1',earnedAt:'2026-12-05T05:00:00.000Z'}],invoiceLineCommission:[],saleCommission:[],sharedSaleCommission:[]} as any;
const oneClosedSnapshot={_id:'payroll-1',status:'PAID',staffId:'staff-1',month:'2026-12',commissionIds:['commission-1']};
const oneMembership=mapClosedCommissionSnapshotMembership([oneClosedSnapshot] as any,membershipCandidates);
assert.equal(classifyCommissionSnapshotMembership('commission',membershipCandidates.commission[0],oneMembership,oneClosedSnapshot as any),'SETTLED');
const mismatchedLink={_id:'payroll-2',status:'PAID',staffId:'staff-1',month:'2026-12',commissionIds:[]};
assert.throws(()=>classifyCommissionSnapshotMembership('commission',membershipCandidates.commission[0],oneMembership,mismatchedLink as any),(e:any)=>e.status===409);
const duplicateMembership=mapClosedCommissionSnapshotMembership([oneClosedSnapshot,{_id:'payroll-3',status:'APPROVED',staffId:'staff-1',month:'2026-12',commissionIds:['commission-1']}] as any,membershipCandidates);
assert.throws(()=>classifyCommissionSnapshotMembership('commission',membershipCandidates.commission[0],duplicateMembership,oneClosedSnapshot as any),(e:any)=>e.status===409);
const linkedWithoutMembership={_id:'payroll-1',status:'PAID',staffId:'staff-1',month:'2026-12',commissionIds:[]};
const noMembership=mapClosedCommissionSnapshotMembership([linkedWithoutMembership] as any,membershipCandidates);
assert.throws(()=>classifyCommissionSnapshotMembership('commission',membershipCandidates.commission[0],noMembership,linkedWithoutMembership as any),(e:any)=>e.status===409);

const mixedDateInvoice=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',total:0,paid:0,status:'PAID',createdAt:'2026-12-05T05:00:00.000Z'});
const mixedDateSettled=add(Commission,{invoiceId:mixedDateInvoice._id,staffId:tech,customerId:customer,serviceId:service,amount:1000,earnedAt:'2026-12-05T05:00:00.000Z',sourceType:'APPOINTMENT',sourceId:id()});
const mixedDateOpen=add(InvoiceLineCommission,{invoiceId:mixedDateInvoice._id,staffId:tech,customerId:customer,serviceId:service,amount:2000,earnedAt:'2026-12-05T05:00:00.000Z',sourceType:'INVOICE_LINE',sourceId:id(),lineId:id()});
const mixedDatePayroll=add(Payroll,{staffId:tech,month:'2026-12',status:'PAID',commissionIds:[mixedDateSettled._id],commissionTotal:1000,total:1000});
mixedDateSettled.payrollId=mixedDatePayroll._id;
const mixedDateBefore=clone([mixedDateSettled,mixedDateOpen,mixedDatePayroll]);
const mixedDatePlan=await moveInvoiceCommissionPeriod(spaId,{...mixedDateInvoice,createdAt:'2026-12-20T05:00:00.000Z'},'2026-12-05T05:00:00.000Z',{fixture:true} as any,true);
assert.equal(mixedDatePlan.movedCount,1);assert.equal(mixedDatePlan.keptCount,1);assert.equal(mixedDatePlan.settledCount,1);
assert.deepEqual(mixedDatePlan.moved.map((row:any)=>String(row.ledgerId)),[mixedDateOpen._id]);
assert.deepEqual(mixedDatePlan.kept.map((row:any)=>String(row.ledgerId)),[mixedDateSettled._id]);
assert.deepEqual(state.Commission.find(row=>row._id===mixedDateSettled._id),mixedDateBefore[0]);
assert.deepEqual(state.Payroll.find(row=>row._id===mixedDatePayroll._id),mixedDateBefore[2]);
const movedOpen=state.InvoiceLineCommission.find(row=>row._id===mixedDateOpen._id)!;
assert.equal(new Date(movedOpen.earnedAt).toISOString(),'2026-12-20T05:00:00.000Z');
assert.notEqual(movedOpen.updatedAt,mixedDateBefore[1].updatedAt);
assert.deepEqual(Object.fromEntries(Object.entries(movedOpen).filter(([field])=>!['earnedAt','updatedAt'].includes(field))),Object.fromEntries(Object.entries(mixedDateBefore[1]).filter(([field])=>!['earnedAt','updatedAt'].includes(field))));
const mixedCrossMonthBefore=clone([current(mixedDateInvoice),state.Commission.find(row=>row._id===mixedDateSettled._id),state.InvoiceLineCommission.find(row=>row._id===mixedDateOpen._id),state.Payroll.find(row=>row._id===mixedDatePayroll._id)]);
await assert.rejects(moveInvoiceCommissionPeriod(spaId,{...mixedDateInvoice,createdAt:new Date('2027-01-01T05:00:00.000Z')},mixedDateInvoice.createdAt,{fixture:true} as any,true),(e:any)=>e.status===409);
assert.deepEqual([current(mixedDateInvoice),state.Commission.find(row=>row._id===mixedDateSettled._id),state.InvoiceLineCommission.find(row=>row._id===mixedDateOpen._id),state.Payroll.find(row=>row._id===mixedDatePayroll._id)],mixedCrossMonthBefore);

// An active ledger already at the requested timestamp is kept without save;
// cancelled ledgers from every collection are omitted from the movement plan.
const noOpBusinessDate=new Date('2026-12-20T05:00:00.000Z');
const noOpInvoice=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',total:1000,paid:0,status:'OPEN',createdAt:noOpBusinessDate.toISOString()});
const alreadyAtBusinessDate=add(InvoiceLineCommission,{invoiceId:noOpInvoice._id,staffId:tech,customerId:customer,serviceId:service,amount:100,sourceType:'INVOICE_LINE',sourceId:id(),lineId:id(),earnedAt:noOpBusinessDate.toISOString()});
const cancelledMovementRows=[
 {model:Commission,row:add(Commission,{invoiceId:noOpInvoice._id,staffId:tech,customerId:customer,serviceId:service,amount:11,sourceType:'APPOINTMENT',sourceId:id(),earnedAt:'2026-12-01T05:00:00.000Z',cancelledAt:'2026-12-21T05:00:00.000Z'})},
 {model:InvoiceLineCommission,row:add(InvoiceLineCommission,{invoiceId:noOpInvoice._id,staffId:tech,customerId:customer,serviceId:service,amount:12,sourceType:'INVOICE_LINE',sourceId:id(),lineId:id(),earnedAt:'2026-12-01T05:00:00.000Z',cancelledAt:'2026-12-21T05:00:00.000Z'})},
 {model:SaleCommission,row:add(SaleCommission,{invoiceId:noOpInvoice._id,staffId:tech,customerId:customer,category:'PRODUCT_SALE',amount:13,sourceType:'PAYMENT',sourceId:id(),earnedAt:'2026-12-01T05:00:00.000Z',cancelledAt:'2026-12-21T05:00:00.000Z'})},
 {model:SharedSaleCommission,row:add(SharedSaleCommission,{invoiceId:noOpInvoice._id,staffId:tech,customerId:customer,category:'PACKAGE_SALE',shareCount:2,amount:14,sourceType:'PAYMENT',sourceId:id(),earnedAt:'2026-12-01T05:00:00.000Z',cancelledAt:'2026-12-21T05:00:00.000Z'})},
];
const noOpBefore=clone(alreadyAtBusinessDate),cancelledBefore=cancelledMovementRows.map(({row})=>clone(row));
const lineSaveCountBefore=saveCalls.InvoiceLineCommission||0;
const noOpPeriodPlan=await moveInvoiceCommissionPeriod(spaId,noOpInvoice,'2026-12-19T05:00:00.000Z',{fixture:true} as any,true);
assert.equal(noOpPeriodPlan.movedCount,0);
assert.deepEqual(noOpPeriodPlan.moved,[]);
assert.deepEqual(noOpPeriodPlan.kept.map((row:any)=>({ledgerId:String(row.ledgerId),reason:row.reason})),[
 {ledgerId:alreadyAtBusinessDate._id,reason:'ALREADY_AT_BUSINESS_DATE'},
]);
assert.equal(saveCalls.InvoiceLineCommission||0,lineSaveCountBefore,'already-current ledger must not call save()');
assert.deepEqual(state.InvoiceLineCommission.find(row=>row._id===alreadyAtBusinessDate._id),noOpBefore);
assert.deepEqual(cancelledMovementRows.map(({model,row})=>state[model.modelName].find(currentRow=>currentRow._id===row._id)),cancelledBefore);
const cancelledIds=cancelledMovementRows.map(({row})=>String(row._id));
assert.ok(cancelledIds.every(ledgerId=>!noOpPeriodPlan.moved.some((entry:any)=>String(entry.ledgerId)===ledgerId)));
assert.ok(cancelledIds.every(ledgerId=>!noOpPeriodPlan.kept.some((entry:any)=>String(entry.ledgerId)===ledgerId)));
await assert.rejects(call('previewInvoiceAdjustment',{...payload(dated.bill),issuedOn:spaDay(new Date(Date.now()+86400000))}),(e:any)=>e.status===400);
const noPaymentInvoice=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',description:'Unpaid',total:250000,paid:0,status:'OPEN',refunded:0});
const noPaymentCashBefore=clone(state.CashEntry);
req=await commit({...payload(noPaymentInvoice,'CORRECT',noPaymentInvoice.total),issuedOn});
await call('applyInvoiceAdjustment',req.data);
assert.equal(spaDay(new Date(current(noPaymentInvoice).createdAt)),issuedOn);
assert.equal(current(noPaymentInvoice).financialRevision,undefined);
assert.equal(current(noPaymentInvoice).paid,0);
assert.deepEqual(state.CashEntry,noPaymentCashBefore);
const installments=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',description:'Installments',total:600000,paid:400000,status:'OPEN',refunded:0});
const today=spaDay(),priorDay=spaDay(new Date(Date.now()-86400000)),earlierDay=spaDay(new Date(Date.now()-2*86400000));
const cashInstallment=add(CashEntry,{customerId:customer,amount:100000,day:today,method:'CASH',direction:'IN',kind:'PAYMENT',reversed:false});
const bankInstallment=add(CashEntry,{customerId:customer,amount:300000,day:priorDay,method:'BANK_TRANSFER',direction:'IN',kind:'PAYMENT',reversed:false});
const cashPayment=add(Payment,{invoiceId:installments._id,amount:100000,receiptId:cashInstallment._id,reversed:false});
const bankPayment=add(Payment,{invoiceId:installments._id,amount:300000,receiptId:bankInstallment._id,reversed:false});
const installmentSources=clone([cashInstallment,bankInstallment,cashPayment,bankPayment]);
const installmentCash=()=>state.CashEntry.filter(entry=>[cashInstallment._id,bankInstallment._id].includes(entry._id));
const installmentTotals=()=>[today,priorDay].map(day=>installmentCash().filter(entry=>entry.day===day).reduce((total,entry)=>total+(entry.direction==='IN'&&!entry.reversed?entry.amount:0),0));
const receiptCountBefore=state.CashEntry.length,dayTotalsBefore=installmentTotals();
for(const date of [priorDay,earlierDay]){
  req=await commit({...payload(installments,'CORRECT',installments.total),expectedUpdatedAt:current(installments).updatedAt,issuedOn:date});
  await call('applyInvoiceAdjustment',req.data);
  assert.equal(current(installments).financialRevision,undefined);
  assert.deepEqual(state.CashEntry.filter(entry=>[cashInstallment._id,bankInstallment._id].includes(entry._id)),installmentSources.slice(0,2));
  assert.deepEqual([state.Payment.find(row=>row._id===cashPayment._id),state.Payment.find(row=>row._id===bankPayment._id)],installmentSources.slice(2));
  assert.deepEqual(installmentTotals(),dayTotalsBefore);
}
assert.equal(state.CashEntry.length,receiptCountBefore);
assert.equal(state.InvoiceAdjustment.filter(row=>row.invoiceId===installments._id).length,2);
const installmentAdjustments=state.InvoiceAdjustment.filter(row=>row.invoiceId===installments._id);
assert.equal(String(installmentAdjustments[1].previousAdjustmentId),String(installmentAdjustments[0]._id));
await call('reverseCash',{id:cashInstallment._id,reason:'Test reverse after invoice date edit'});
assert.equal(current(installments).paid,300000,'date-only corrections must not block reversing the original receipt');
const reversedRows=state.CashEntry.filter(entry=>[cashInstallment._id,...state.CashEntry.filter(row=>String(row.originalId)===cashInstallment._id).map(row=>row._id)].includes(entry._id));
assert.equal(cashFlowNet(reversedRows as any,'CASH'),0);
assert.deepEqual(installmentCash().map(entry=>entry.day),[today,priorDay]);
const afterReversal=clone(installmentCash());
req=await commit({...payload(installments,'CORRECT',installments.total),expectedUpdatedAt:current(installments).updatedAt,issuedOn:spaDay(new Date(Date.now()-3*86400000))});
await call('applyInvoiceAdjustment',req.data);
assert.deepEqual(installmentCash(),afterReversal,'invoice date edits must preserve both original and reversed receipt days');
const replaced=sale(),replacementDetails={activeDocumentId:id(),effectiveCode:'HD000123',documentHistory:[{documentId:id(),status:'REPLACED',code:'HD000122'}]};
Object.assign(current(replaced.bill),replacementDetails);
req=await commit({...payload(replaced.bill,'CORRECT',replaced.bill.total),issuedOn:issuedOn});
await call('applyInvoiceAdjustment',req.data);
assert.deepEqual([current(replaced.bill).activeDocumentId,current(replaced.bill).effectiveCode,current(replaced.bill).documentHistory],
  [replacementDetails.activeDocumentId,replacementDetails.effectiveCode,replacementDetails.documentHistory]);
// Gift-only packages do not require a second, unrelated purchased-package choice.
const giftOnly=sale(),giftInvoice=add(Invoice,{customerId:customer,kind:'GIFT',giftOfInvoiceId:giftOnly.bill._id,total:0,paid:0,status:'PAID'});
const giftPlan=add(Treatment,{customerId:customer,invoiceId:giftInvoice._id,serviceId:service,name:'Gift',remaining:1,totalSessions:1,status:'ACTIVE'});
const giftData={id:giftOnly.bill._id,expectedUpdatedAt:current(giftOnly.bill).updatedAt,mode:'VOID',total:0,reason:'Owner',giftHandling:'REVOKE_UNUSED'};
req=await commit(giftData);await call('applyInvoiceAdjustment',req.data);
assert.equal(state.Treatment.find(r=>r._id===giftPlan._id).status,'CANCELLED');

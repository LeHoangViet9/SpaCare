import { Spa } from '../src/lib/models';
import {withFixtureProductSeller} from './product-seller-input';
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
mock.module('../src/lib/db.ts',{namedExports:{connect:async()=>{},DatabaseUnavailableError:class extends Error{}}});
const { operate } = await import('../src/lib/operations');
import { Payroll,DiscountProgram,SaleCommission, SharedSaleCommission, InvoiceLineCommission, Product, StockMovement, TreatmentUse, ActivityNotification, Appointment, Commission, ServiceGroup, User, Control, Customer, Invoice, CashEntry, CashCard, CashCardUse, Payment, Day, Audit, Idempotency, Treatment, PackageTemplate, Service } from '../src/lib/models';
import { spaDay } from '../src/lib/rules';
const spaId='a'.repeat(24),ownerId='b'.repeat(24),customerId='c'.repeat(24),serviceId='d'.repeat(24);
const actor={id:ownerId,spaId,name:'Owner',role:'OWNER' as const,cashier:false};
const clone=(v:any)=>JSON.parse(JSON.stringify(v));
let state:Record<string,any[]>={};
function match(row:any,filter:any):boolean{return Object.entries(filter).every(([k,v]:any)=>v&&typeof v==='object'&&'$in' in v?v.$in.some((x:any)=>String(x)===String(row[k])):String(row[k])===String(v));}
function doc(name:string,row:any):any{if(!row)return null;return {...clone(row),...(name==='Appointment'?{startAt:new Date(row.startAt)}:{}),toObject(){const {toObject,save,...v}=this;return clone(v);},async save(){const i=state[name].findIndex(v=>String(v._id)===String(this._id));state[name][i]=this.toObject();}};}
function query(value:any):any{return {distinct:(key:string)=>query([...new Set((value||[]).map((row:any)=>row[key]).filter(Boolean))]),limit(){return this;},session:async()=>value,then:(resolve:any,reject:any)=>Promise.resolve(value).then(resolve,reject)};}
let failModel='';
for(const model of [Payroll,DiscountProgram,SaleCommission,SharedSaleCommission,InvoiceLineCommission,Product,StockMovement,TreatmentUse,ActivityNotification,Appointment,Commission,ServiceGroup,User,Control,Customer,Invoice,CashEntry,CashCard,CashCardUse,Payment,Day,Audit,Idempotency,Treatment,PackageTemplate,Service]){
  const name=model.modelName;state[name]=[];
  (model as any).find=(filter:any)=>query(state[name].filter(row=>match(row,filter)));
  if(name==='TreatmentUse')(model as any).countDocuments=(filter:any)=>query(state[name].filter(row=>match(row,filter)).length);
  (model as any).findOne=(filter:any)=>query(doc(name,state[name].find(row=>match(row,filter))));
  (model as any).exists=(filter:any)=>query(state[name].find(row=>match(row,filter))||null);
  (model as any).findOneAndUpdate=(filter:any,update:any)=>{
    const row=state[name].find(row=>match(row,filter));
    if(name==='Control'&&row)for(const [field,value] of Object.entries(update?.$inc || {}))row[field]=(row[field]||0)+Number(value);
    return query(doc(name,row));
  };
  (model as any).create=async(rows:any[],options:any)=>{
    assert.ok(options.session,'every financial write needs the transaction');
    if(failModel===name)throw new Error('INJECTED_LEDGER_FAILURE');
    const result=[];for(const row of rows){const item=new model(row);await item.validate();const v=clone(item.toObject());state[name].push(v);result.push(doc(name,v));}return result;
  };
}
let legacyPackageIndex=false;
(Treatment.collection as any).indexes=async()=>legacyPackageIndex ? [{name:'spaId_1_invoiceId_1',key:{spaId:1,invoiceId:1},unique:true}] : [{name:'treatment_invoice_lookup',key:{spaId:1,invoiceId:1}}];
state.User=[{_id:ownerId,spaId,name:'Owner',role:'OWNER',active:true,cashier:false}];
(Spa as any).findOne=(filter:any)=>{assert.equal(String(filter._id),spaId);assert.deepEqual(filter.active,{$ne:false});return {select:()=>query({_id:spaId,active:true})};};
state.Spa=[{_id:spaId,active:true}];
state.Control=[{_id:'e'.repeat(24),spaId,revision:0}];
state.Customer=[{_id:customerId,spaId,name:'Customer'}];
state.Service=[{_id:serviceId,spaId,name:'Service',price:400000,active:true,commission:0}];
state.Day=[{_id:'f'.repeat(24),spaId,day:spaDay(),status:'OPEN'}];
(mongoose as any).connect=()=>assert.fail('Model doubles must never connect to a database');
(mongoose.connection as any).readyState=1;
let queue=Promise.resolve();
(mongoose.connection as any).transaction=(fn:any)=>{const result=queue.then(async()=>{const before=clone(state);try{return await fn({fixture:true});}catch(e){state=before;throw e;}});queue=result.catch(()=>{});return result;};
const call=(action:string,data:any,key=randomUUID())=>operate(actor,action,withFixtureProductSeller(action,data,actor.id),key);
function invoice(total=400000,kind='SERVICE',customer=customerId){const row={_id:String(new mongoose.Types.ObjectId()),spaId,customerId:customer,serviceId,kind,total,paid:0};state.Invoice.push(row);return row;}
const sale={customerId,amount:800000,method:'CASH',receivedConfirmation:true};
const key=randomUUID(),purchase=await call('sellCashCard',sale,key);await call('sellCashCard',sale,key);
assert.equal(state.CashCard.length,1);assert.equal(state.CashEntry.length,1);assert.equal(state.CashEntry[0].amount,800000);assert.equal(state.CashEntry[0].kind,'CARD_SALE');
const b=invoice(),use={cardId:purchase.id,invoiceId:b._id,amount:400000};const useKey=randomUUID();
await call('redeemCashCard',use,useKey);await call('redeemCashCard',use,useKey);
assert.equal(state.CashCard[0].balance,400000);assert.equal(state.Invoice[0].paid,400000);assert.equal(state.Invoice[0].cardPaid,400000);assert.equal(state.CashEntry.length,1);assert.equal(state.CashCardUse.length,1);
for(const kind of ['PACKAGE','PRODUCT','SESSION','GIFT'])await assert.rejects(call('redeemCashCard',{...use,invoiceId:invoice(400000,kind)._id}),e=>(e as any).status===409);
await assert.rejects(call('redeemCashCard',{...use,invoiceId:invoice(400000,'SERVICE','9'.repeat(24))._id}),e=>(e as any).status===409);
const split=invoice();await call('redeemCashCard',{...use,invoiceId:split._id,amount:200000,additionalAmount:200000,method:'BANK_TRANSFER',receivedConfirmation:true});
assert.equal(state.CashCard[0].balance,200000);assert.equal(state.Payment[0].amount,200000);assert.equal(state.CashEntry.at(-1).amount,200000);assert.equal(state.Invoice.find(v=>v._id===split._id).paid,400000);
const rollback=invoice();const before=clone(state);failModel='Payment';
await assert.rejects(call('redeemCashCard',{...use,invoiceId:rollback._id,amount:100000,additionalAmount:300000,method:'CASH',receivedConfirmation:true}),/INJECTED_LEDGER_FAILURE/);failModel='';assert.deepEqual(state,before,'card, invoice, cash, ledger, audit and key all roll back');
const saleBefore=clone(state);failModel='CashCard';await assert.rejects(call('sellCashCard',sale),/INJECTED_LEDGER_FAILURE/);failModel='';assert.deepEqual(state,saleBefore,'failed card creation must roll back the receipt');
const race=await Promise.allSettled([invoice(),invoice()].map(b=>call('redeemCashCard',{...use,invoiceId:b._id,amount:200000})));
assert.equal(race.filter(v=>v.status==='fulfilled').length,1);assert.equal(state.CashCard[0].balance,0);
const templateId='1'.repeat(24);state.PackageTemplate=[{_id:templateId,spaId,serviceId,name:'3 million package',price:3000000,active:true,totalSessions:10,packageType:'SESSIONS'}];
const cashCount=state.CashEntry.length;const giftKey=randomUUID();const pack={customerId,templateId,dueDate:spaDay(),promotion:'Gift 800k',giftCashCardAmount:800000};
await call('sellPackage',pack,giftKey);await call('sellPackage',pack,giftKey);
assert.equal(state.CashCard.length,2);assert.equal(state.CashCard[1].origin,'GIFT');assert.equal(state.CashCard[1].amount,800000);assert.equal(state.CashEntry.length,cashCount);
const giftBefore=clone(state);failModel='CashCard';await assert.rejects(call('sellPackage',pack),/INJECTED_LEDGER_FAILURE/);failModel='';assert.deepEqual(state,giftBefore,'gift creation failure rolls back the package and invoice');
state.Day[0].status='CLOSED';const closedBefore=clone(state);await assert.rejects(call('redeemCashCard',{cardId:state.CashCard[1]._id,invoiceId:invoice()._id,amount:100000}));assert.equal(state.CashCard[1].balance,closedBefore.CashCard[1].balance);
const groupKey=randomUUID();const group=await call('serviceGroup',{name:'  Da   mặt  '},groupKey);await call('serviceGroup',{name:'  Da   mặt  '},groupKey);
assert.equal(state.ServiceGroup.length,1);assert.equal(state.ServiceGroup[0].name,'Da mặt');
await assert.rejects(call('serviceGroup',{name:'da mặt'}),e=>(e as any).status===409);
state.Service[0].category='Nhóm cũ';await assert.rejects(call('serviceGroup',{name:' NHÓM CŨ '}),e=>(e as any).status===409);
const groupsBefore=clone(state);failModel='ServiceGroup';await assert.rejects(call('serviceGroup',{name:'Rollback group'}),/INJECTED_LEDGER_FAILURE/);failModel='';assert.deepEqual(state,groupsBefore);
state.Day[0].status='OPEN';
const createCard=await call('sellCashCard',{...sale,amount:800000});
const inline={customerId,serviceId,total:400000,cashCard:{cardId:createCard.id,amount:300000,additionalAmount:100000,method:'CASH',receivedConfirmation:true}};
const inlineKey=randomUUID(), countBefore=state.Invoice.length, receiptsBefore=state.CashEntry.length;
const created=await call('invoice',inline,inlineKey);await call('invoice',inline,inlineKey);
assert.equal(state.Invoice.length,countBefore+1);assert.equal(state.Invoice.find(v=>v._id===created.id).paid,400000);
assert.equal(state.Invoice.find(v=>v._id===created.id).cardPaid,300000);assert.equal(state.CashCard.find(v=>v._id===createCard.id).balance,500000);
assert.equal(state.CashEntry.length,receiptsBefore+1);assert.equal(state.Payment.at(-1).amount,100000);
for(const model of ['CashCardUse','Payment','Audit']){
  const snapshot=clone(state);failModel=model;await assert.rejects(call('invoice',inline),/INJECTED_LEDGER_FAILURE/);failModel='';assert.deepEqual(state,snapshot,'inline creation must roll back '+model);
}
for(const cashCard of [{cardId:createCard.id,amount:600000},{cardId:createCard.id,amount:100000,additionalAmount:400000},{cardId:createCard.id,amount:100000,additionalAmount:100000,method:'CASH',receivedConfirmation:false}]){
  const snapshot=clone(state);await assert.rejects(call('invoice',{...inline,cashCard}));assert.deepEqual(state,snapshot);
}
const foreign=state.CashCard.find(v=>v._id===createCard.id);foreign.customerId='9'.repeat(24);
let snapshot=clone(state);await assert.rejects(call('invoice',inline));assert.deepEqual(state,snapshot);state.CashCard.find(v=>v._id===createCard.id).customerId=customerId;
state.Day[0].status='CLOSED';snapshot=clone(state);await assert.rejects(call('invoice',inline));assert.deepEqual(state,snapshot);state.Day[0].status='OPEN';
await assert.rejects(call('invoice',{...inline,treatmentId:'1'.repeat(24)}),e=>(e as any).status===409);
console.log('Model doubles verified: sale, gift, split payment, retry, concurrent debit and rollback. Not a real MongoDB transaction test.');

// Completed walk-in services credit the selected performer atomically, including card payment.
const performerId='8'.repeat(24);
state.User.push({_id:performerId,spaId,name:'Performer',role:'STAFF',active:true,cashier:false});
state.Service[0].commission=20000;
const completionKey=randomUUID();
const completedInput={customerId,serviceId,total:400000,staffId:performerId};
const completed=await call('invoice',completedInput,completionKey);
await call('invoice',completedInput,completionKey);
const completedInvoice=state.Invoice.find(v=>v._id===completed.id);
assert.equal(String(completedInvoice.performedBy),performerId);
assert.ok(completedInvoice.performedAt);
assert.equal(state.InvoiceLineCommission.filter(v=>v.invoiceId===completed.id).length,1);
assert.equal(state.InvoiceLineCommission.find(v=>v.invoiceId===completed.id).amount,20000);
await call('completeInvoiceService',{id:completed.id,staffId:performerId});
assert.equal(state.InvoiceLineCommission.filter(v=>v.invoiceId===completed.id).length,1);
const beforeCompletionFailure=clone(state);failModel='InvoiceLineCommission';
await assert.rejects(call('invoice',completedInput),/INJECTED_LEDGER_FAILURE/);
failModel='';assert.deepEqual(state,beforeCompletionFailure,'commission failure rolls back the new invoice');
state.User.find(v=>v._id===performerId).active=false;
await assert.rejects(call('invoice',completedInput));
state.User.find(v=>v._id===performerId).active=true;
await assert.rejects(call('invoice',{...completedInput,staffId:'7'.repeat(24)}));


// Multi-service checkout is one invoice, one summed performer commission, one card redemption.
const secondServiceId='6'.repeat(24);
state.Service.push({_id:secondServiceId,spaId,name:'Second service',price:150000,active:true,commission:10000});
const bundleInput={customerId,staffId:performerId,items:[{serviceId,total:350000,performerId},{serviceId:secondServiceId,performerId}]};
const bundleKey=randomUUID(),bundle=await call('serviceInvoice',bundleInput,bundleKey);
await call('serviceInvoice',bundleInput,bundleKey);
const bundleBill=state.Invoice.find(v=>v._id===bundle.id);
assert.equal(bundleBill.total,500000);assert.equal(bundleBill.serviceId,undefined);
assert.equal(bundleBill.serviceItems.length,2);assert.equal(bundleBill.serviceItems[0].total,350000);
assert.equal(bundleBill.serviceItems[1].total,150000);assert.equal(bundleBill.commission,30000);
assert.equal(state.InvoiceLineCommission.filter(v=>v.invoiceId===bundle.id).length,2);
assert.deepEqual(state.InvoiceLineCommission.filter(v=>v.invoiceId===bundle.id).map(v=>v.amount).sort((a,b)=>a-b),[10000,20000]);
assert.equal(state.Invoice.filter(v=>v._id===bundle.id).length,1);
state.Service[0].name='Changed catalog';state.Service[0].commission=999;
assert.notEqual(bundleBill.serviceItems[0].name,state.Service[0].name);
assert.equal(bundleBill.serviceItems[0].commission,20000);
for(const items of [[], [{serviceId,total:-1}], [{serviceId,total:1_000_000_000_000},{serviceId:secondServiceId,total:1}]]) {
 const before=clone(state);await assert.rejects(call('serviceInvoice',{...bundleInput,items}));assert.deepEqual(state,before);
}
const foreignServiceId='5'.repeat(24);
state.Service.push({_id:foreignServiceId,spaId:'4'.repeat(24),name:'Foreign',price:100,active:true});
await assert.rejects(call('serviceInvoice',{...bundleInput,items:[{serviceId:foreignServiceId}]}));
state.Service.find(v=>v._id===secondServiceId).active=false;
await assert.rejects(call('serviceInvoice',bundleInput));state.Service.find(v=>v._id===secondServiceId).active=true;
await assert.rejects(operate({...actor,id:performerId,role:'STAFF'},'serviceInvoice',bundleInput,randomUUID()),e=>(e as any).status===403);
let bundleBefore=clone(state);failModel='InvoiceLineCommission';await assert.rejects(call('serviceInvoice',bundleInput),/INJECTED_LEDGER_FAILURE/);failModel='';assert.deepEqual(state,bundleBefore);
const bundleCard=await call('sellCashCard',{...sale,amount:800000});
const bundlePay={...bundleInput,cashCard:{cardId:bundleCard.id,amount:400000,additionalAmount:100000,method:'CASH',receivedConfirmation:true}};
const inlineCard=await call('sellCashCard',{...sale,amount:800000});
const inlineBundle=await call('serviceInvoice',{...bundlePay,cashCard:{...bundlePay.cashCard,cardId:inlineCard.id}});
assert.equal(state.Invoice.find(row=>row._id===inlineBundle.id).paid,500000);
assert.equal(state.CashCardUse.find(row=>row.invoiceId===inlineBundle.id).lineAllocations,undefined);
assert.equal(state.Payment.find(row=>row.invoiceId===inlineBundle.id).lineAllocations,undefined);
const paidBundle=await call('serviceInvoice',bundleInput);
const paymentLines=state.Invoice.find(row=>row._id===paidBundle.id).serviceItems;
const bundleRedemption={...bundlePay.cashCard,invoiceId:paidBundle.id,lineAllocations:[{lineId:paymentLines[0].lineId,amount:350000},{lineId:paymentLines[1].lineId,amount:50000}],additionalLineAllocations:[{lineId:paymentLines[1].lineId,amount:100000}]};
const cardBundleKey=randomUUID();await call('redeemCashCard',bundleRedemption,cardBundleKey);await call('redeemCashCard',bundleRedemption,cardBundleKey);
assert.equal(state.Invoice.find(v=>v._id===paidBundle.id).paid,500000);
assert.equal(state.CashCard.find(v=>v._id===bundleCard.id).balance,400000);
assert.equal(state.CashCardUse.filter(v=>v.invoiceId===paidBundle.id).length,1);
assert.equal(state.Payment.filter(v=>v.invoiceId===paidBundle.id).length,1);
const rollbackBundle=await call('serviceInvoice',bundleInput);
const rollbackLines=state.Invoice.find(row=>row._id===rollbackBundle.id).serviceItems;
const rollbackRedemption={...bundleRedemption,invoiceId:rollbackBundle.id,lineAllocations:[{lineId:rollbackLines[0].lineId,amount:350000},{lineId:rollbackLines[1].lineId,amount:50000}],additionalLineAllocations:[{lineId:rollbackLines[1].lineId,amount:100000}]};
for(const model of ['Payment','Audit']) { bundleBefore=clone(state);failModel=model;await assert.rejects(call('redeemCashCard',rollbackRedemption),/INJECTED_LEDGER_FAILURE/);failModel='';assert.deepEqual(state,bundleBefore); }


// Completing a public multi-service visit cannot silently bill only its first service.
const visitId='3'.repeat(24);
state.Appointment=[{_id:visitId,spaId,customerId,serviceId,staffId:performerId,startAt:new Date(Date.now()-60000).toISOString(),status:'CONFIRMED',requestedServices:[{serviceId,name:'First'},{serviceId:secondServiceId,name:'Second'}]}];
let beforeVisit=clone(state);failModel='InvoiceLineCommission';
await assert.rejects(call('completeAppointment',{id:visitId}),/INJECTED_LEDGER_FAILURE/);failModel='';assert.deepEqual(state,beforeVisit);
await assert.rejects(call('completeAppointment',{id:visitId,total:1}),e=>(e as any).status===409);assert.deepEqual(state,beforeVisit);
const completeVisitKey=randomUUID();const visitResult=await call('completeAppointment',{id:visitId},completeVisitKey);
await call('completeAppointment',{id:visitId},completeVisitKey);
const visitBill=state.Invoice.find(row=>row.appointmentId===visitId);
assert.equal(visitResult.invoiceId,visitBill._id);assert.equal(visitBill.serviceItems.length,2);
assert.equal(visitBill.total,550000);assert.equal(visitBill.commission,10999);
assert.equal(state.InvoiceLineCommission.filter(row=>row.invoiceId===visitBill._id).length,2);
assert.deepEqual(state.InvoiceLineCommission.filter(row=>row.invoiceId===visitBill._id).map(row=>row.amount).sort((a,b)=>a-b),[999,10000]);
assert.equal(state.Appointment[0].status,'COMPLETED');

// Invoice notifications are committed once per created invoice and roll back with its transaction.
const notified = state.ActivityNotification.filter(row=>row.invoiceId===bundle.id);
assert.equal(notified.length,1);assert.equal(notified[0].userId,ownerId);assert.match(notified[0].body,/500/);
const notificationBefore=clone(state);failModel='ActivityNotification';
await assert.rejects(call('serviceInvoice',bundleInput),/INJECTED_LEDGER_FAILURE/);failModel='';assert.deepEqual(state,notificationBefore);

assert.ok(/^HD[0-9]{6,}$/.test(bundleBill.code));
assert.equal(new Set(state.Invoice.filter(row=>row.code).map(row=>row.code)).size,state.Invoice.filter(row=>row.code).length);
const sequenceBefore=state.Control[0].invoiceSequence;
await call('serviceInvoice',bundleInput,bundleKey);
assert.equal(state.Control[0].invoiceSequence,sequenceBefore,'idempotent retries never allocate another invoice number');

// Multiple owned treatments: each signed/debited once, one combined invoice and commission.
const signed={version:1,strokes:[[[0.1,0.6],[0.3,0.2],[0.7,0.8]]]};
const planA='a1'.repeat(12),planB='b2'.repeat(12);
const purchaseA=invoice(0,'PACKAGE'),purchaseB=invoice(0,'PACKAGE');
purchaseB.serviceId=secondServiceId;
state.Treatment.push({_id:planA,spaId,customerId,invoiceId:purchaseA._id,serviceId,name:'Gội dùng gói',packageType:'SESSIONS',totalSessions:5,remaining:5,status:'ACTIVE'},
 {_id:planB,spaId,customerId,invoiceId:purchaseB._id,serviceId:secondServiceId,name:'Triệt dùng gói',packageType:'SESSIONS',totalSessions:5,remaining:5,status:'ACTIVE'});
const selections=(a=5,b=5)=>[{treatmentId:planA,signature:signed,remainingBefore:a,performerId},{treatmentId:planB,signature:signed,remainingBefore:b,performerId}];
const multiple={customerId,serviceId,staffId:performerId,treatments:selections()};
for(const bad of [[selections()[0],selections()[0]], selections(5,4), [selections()[0],{...selections()[1],signature:{version:1,strokes:[[[0.2,0.5],[0.4,0.3],[0.9,0.8]]]}}], [selections()[0],{...selections()[1],signature:{version:1,strokes:[]}}]]) {
 const before=clone(state);await assert.rejects(call('invoice',{...multiple,treatments:bad}));assert.deepEqual(state,before);
}
state.Treatment.find(row=>row._id===planB).customerId='9'.repeat(24);
snapshot=clone(state);await assert.rejects(call('invoice',multiple));assert.deepEqual(state,snapshot);
state.Treatment.find(row=>row._id===planB).customerId=customerId;
state.Treatment.find(row=>row._id===planB).spaId='9'.repeat(24);
snapshot=clone(state);await assert.rejects(call('invoice',multiple));assert.deepEqual(state,snapshot);
state.Treatment.find(row=>row._id===planB).spaId=spaId;
for(const model of ['InvoiceLineCommission','Audit','ActivityNotification']) {
 const before=clone(state);failModel=model;await assert.rejects(call('invoice',multiple),/INJECTED_LEDGER_FAILURE/);failModel='';assert.deepEqual(state,before);
}
const combinedKey=randomUUID(),combined=await call('invoice',multiple,combinedKey);await call('invoice',multiple,combinedKey);
const combinedBill=state.Invoice.find(row=>row._id===combined.invoiceId);
assert.equal(combinedBill.treatmentSessions.length,2);assert.equal(combinedBill.serviceItems.length,2);
assert.equal(combinedBill.total,0);assert.deepEqual(state.InvoiceLineCommission.filter(row=>row.invoiceId===combined.invoiceId).map(row=>row.amount).sort((a,b)=>a-b),[999,10000]);
assert.equal(state.TreatmentUse.filter(row=>row.checkoutInvoiceId===combined.invoiceId).length,2);
for(const id of [planA,planB])assert.equal(state.Treatment.find(row=>row._id===id).remaining,4);
const combinedAudit=state.Audit.find(row=>row.targetId===combined.invoiceId);
assert.equal(combinedAudit.details.treatments.length,2);assert.equal(combinedAudit.details.treatments[0].signature,undefined);
const combinedNotification=state.ActivityNotification.find(row=>row.invoiceId===combined.invoiceId);
assert.match(combinedNotification.body,/Gội dùng gói/);assert.match(combinedNotification.body,/Triệt dùng gói/);
const arrival=spaDay(new Date(Date.now()+86400000))+'T10:00:00+07:00';
const reserved=await call('appointment',{customerId,serviceId,treatmentIds:[planA,planB],staffId:performerId,startAt:arrival});
const appointment=state.Appointment.find(row=>row._id===reserved.id);
assert.equal(appointment.requestedServices.length,2);assert.equal(appointment.treatmentIds.length,2);
appointment.startAt=new Date(Date.now()-60000).toISOString();
const beforeIncomplete=clone(state);
await assert.rejects(call('completeTreatmentAppointment',{id:reserved.id,treatments:[selections(4,4)[0]]}));
await assert.rejects(call('completeTreatmentAppointment',{id:reserved.id,treatments:selections(4,3)}));
assert.deepEqual(state,beforeIncomplete);
const finished=await call('completeTreatmentAppointment',{id:reserved.id,treatments:selections(4,4)});
await call('completeTreatmentAppointment',{id:reserved.id,treatments:selections(4,4)});
for(const id of [planA,planB])assert.equal(state.Treatment.find(row=>row._id===id).remaining,3);
assert.equal(state.Invoice.filter(row=>row.appointmentId===reserved.id).length,1);
assert.equal(state.TreatmentUse.filter(row=>row.checkoutInvoiceId===finished.invoiceId).length,2);
assert.equal(state.TreatmentUse.filter(row=>row.appointmentId===reserved.id).length,1,'legacy appointment unique index remains unchanged');

const extraProductId='c3'.repeat(12);
state.Product.push({_id:extraProductId,spaId,name:'Mua thêm',sku:'MIXED',unit:'ml',price:80000,stock:5,active:true});
const mixedInput={...multiple,treatments:selections(3,3),additionalServices:[{serviceId,total:100000,performerId}],additionalProducts:[{productId:extraProductId,quantity:2,unitPrice:80000}]};
snapshot=clone(state);failModel='StockMovement';await assert.rejects(call('invoice',mixedInput),/INJECTED_LEDGER_FAILURE/);failModel='';assert.deepEqual(state,snapshot);
const mixedKey=randomUUID(),mixed=await call('invoice',mixedInput,mixedKey);await call('invoice',mixedInput,mixedKey);
const mixedBill=state.Invoice.find(row=>row._id===mixed.invoiceId);
assert.equal(mixedBill.total,260000);assert.equal(mixedBill.serviceItems.length,3);assert.equal(mixedBill.treatmentSessions.length,2);
assert.equal(mixedBill.productItems[0].quantity,2);assert.equal(state.Product[0].stock,3);
assert.equal(state.StockMovement.filter(row=>row.checkoutInvoiceId===mixed.invoiceId).length,1);
for(const id of [planA,planB])assert.equal(state.Treatment.find(row=>row._id===id).remaining,2);

// A checkout may omit the signature entirely; it still records each use and all money atomically.
const withoutSignature=selections(2,2).map(({signature,...item})=>item);
const unsignedKey=randomUUID(),unsigned=await call('invoice',{...multiple,treatments:withoutSignature},unsignedKey);
await call('invoice',{...multiple,treatments:withoutSignature},unsignedKey);
const unsignedUses=state.TreatmentUse.filter(row=>row.checkoutInvoiceId===unsigned.invoiceId);
assert.equal(unsignedUses.length,2);assert.ok(unsignedUses.every(row=>row.method==='STAFF_RECORDED' && row.signature===undefined && row.signatureDigest===undefined));
assert.equal(state.Audit.find(row=>row.targetId===unsigned.invoiceId).details.evidenceRecorded,false);
for(const id of [planA,planB])assert.equal(state.Treatment.find(row=>row._id===id).remaining,1);
const sharedInput={...multiple,treatments:selections(1,1).map(({signature,...item})=>item),signature:signed};
snapshot=clone(state);failModel='Audit';await assert.rejects(call('invoice',sharedInput),/INJECTED_LEDGER_FAILURE/);failModel='';assert.deepEqual(state,snapshot);
const shared=await call('invoice',sharedInput);
const sharedUses=state.TreatmentUse.filter(row=>row.checkoutInvoiceId===shared.invoiceId);
assert.equal(sharedUses.length,2);assert.equal(sharedUses.filter(row=>row.signature).length,1);
assert.equal(sharedUses[0].method,'DRAWN_SIGNATURE');assert.equal(sharedUses[1].method,'INVOICE_SIGNATURE');
assert.equal(sharedUses[1].confirmationUseId,sharedUses[0]._id);
assert.equal(JSON.parse(sharedUses[1].snapshot).confirmationUseId,sharedUses[0]._id);
assert.ok(state.Audit.find(row=>row.targetId===shared.invoiceId).details.signatureDigest);
for(const id of [planA,planB])assert.equal(state.Treatment.find(row=>row._id===id).remaining,0);
const unsignedPlan='d4'.repeat(12);
state.Treatment.push({_id:unsignedPlan,spaId,customerId,invoiceId:purchaseA._id,serviceId,name:'Optional direct use',packageType:'SESSIONS',totalSessions:2,remaining:2,status:'ACTIVE'});
const directKey=randomUUID(),directInput={treatmentId:unsignedPlan,remainingBefore:2,staffId:performerId};
const direct=await call('use',directInput,directKey);await call('use',directInput,directKey);
assert.equal(state.Treatment.find(row=>row._id===unsignedPlan).remaining,1);
assert.equal(state.TreatmentUse.find(row=>row._id===direct.id).method,'STAFF_RECORDED');
assert.equal(state.TreatmentUse.find(row=>row._id===direct.id).signature,undefined);

const unsignedVisit='e5'.repeat(12);
state.Appointment.push({_id:unsignedVisit,spaId,customerId,serviceId,treatmentId:unsignedPlan,staffId:performerId,status:'CONFIRMED',startAt:new Date(Date.now()-60000).toISOString()});
const unsignedCompletion=await call('completeTreatmentAppointment',{id:unsignedVisit,remainingBefore:1});
assert.equal(state.Appointment.find(row=>row._id===unsignedVisit).status,'COMPLETED');
assert.equal(state.Treatment.find(row=>row._id===unsignedPlan).remaining,0);
assert.equal(state.TreatmentUse.find(row=>row.checkoutInvoiceId===unsignedCompletion.invoiceId).signature,undefined);

// Booking can mix several standalone services and several existing treatments.
const mixedPlanA='f6'.repeat(12),mixedPlanB='a7'.repeat(12);
state.Treatment.push({_id:mixedPlanA,spaId,customerId,invoiceId:purchaseA._id,serviceId,name:'Covered A',packageType:'SESSIONS',totalSessions:4,remaining:4,status:'ACTIVE'},
 {_id:mixedPlanB,spaId,customerId,invoiceId:purchaseB._id,serviceId:secondServiceId,name:'Covered B',packageType:'SESSIONS',totalSessions:4,remaining:4,status:'ACTIVE'});
const mixedBooking={customerId,serviceId,treatmentIds:[mixedPlanA,mixedPlanB],serviceIds:[serviceId,secondServiceId],staffId:performerId,startAt:arrival};
const reservedMixed=await call('appointment',mixedBooking);
const mixedVisit=state.Appointment.find(row=>row._id===reservedMixed.id);
assert.equal(mixedVisit.requestedServices.length,4);assert.equal(mixedVisit.serviceIds.length,2);
assert.equal(state.Treatment.find(row=>row._id===mixedPlanA).remaining,4,'booking does not debit');
mixedVisit.startAt=new Date(Date.now()-60000).toISOString();
const completion={id:reservedMixed.id,treatments:[{treatmentId:mixedPlanA,remainingBefore:4},{treatmentId:mixedPlanB,remainingBefore:4}]};
const mixedCompletionKey=randomUUID(),completedMixed=await call('completeTreatmentAppointment',completion,mixedCompletionKey);
await call('completeTreatmentAppointment',completion,mixedCompletionKey);
const completedMixedBill=state.Invoice.find(row=>row._id===completedMixed.invoiceId);
assert.equal(completedMixedBill.serviceItems.length,4);
assert.ok(completedMixedBill.serviceItems.every((line:any)=>line.performerId===performerId),'mixed appointment keeps its assigned technician on every executed line');
assert.equal(completedMixedBill.total,state.Service.find(row=>row._id===serviceId).price+state.Service.find(row=>row._id===secondServiceId).price);
assert.equal(state.Treatment.find(row=>row._id===mixedPlanA).remaining,3);
assert.equal(state.Treatment.find(row=>row._id===mixedPlanB).remaining,3);
snapshot=clone(state);await assert.rejects(call('appointment',{...mixedBooking,serviceIds:[serviceId,serviceId]}));assert.deepEqual(state,snapshot);
// Atomic checkout: two products on one invoice, and two package sales.
const secondProductId='b8'.repeat(12),secondTemplateId='c9'.repeat(12);
state.Product.push({_id:secondProductId,spaId,name:'Second product',sku:'P2',unit:'ml',price:50000,stock:8,active:true});
state.PackageTemplate.push({...state.PackageTemplate[0],_id:secondTemplateId,name:'Second new package'});
const cart={customerId,issuedOn:spaDay(),actions:[
 {action:'productInvoice',data:{items:[{productId:extraProductId,quantity:1,unitPrice:80000},{productId:secondProductId,quantity:2,unitPrice:50000}]}},
 {action:'sellPackage',data:{templateId,dueDate:spaDay()}},
 {action:'sellPackage',data:{templateId:secondTemplateId,dueDate:spaDay()}}
]};
const cartBefore=clone(state);failModel='Treatment';await assert.rejects(call('checkout',cart),/INJECTED_LEDGER_FAILURE/);failModel='';assert.deepEqual(state,cartBefore,'failed package rolls back earlier product invoice and inventory');
const cartKey=randomUUID(),cartDone=await call('checkout',cart,cartKey);await call('checkout',cart,cartKey);
assert.equal(cartDone.invoiceIds.length,1);assert.equal(cartDone.total,6180000);
assert.equal(state.Invoice.find(row=>row._id===cartDone.invoiceIds[0]).productItems.length,2);
assert.equal(state.Product.find(row=>row._id===extraProductId).stock,2);assert.equal(state.Product.find(row=>row._id===secondProductId).stock,6);
assert.equal(state.Treatment.filter(row=>cartDone.invoiceIds.includes(row.invoiceId)).length,2);
assert.equal(state.Idempotency.filter(row=>row.key===cartKey).length,1,'one batch idempotency record');
snapshot=clone(state);await assert.rejects(call('checkout',{...cart,actions:[cart.actions[1],cart.actions[1]]}),/trùng/);assert.deepEqual(state,snapshot);
await assert.rejects(call('checkout',{...cart,actions:[cart.actions[0],{...cart.actions[1],data:{...cart.actions[1].data,customerId:'9'.repeat(24)}}]}),/cùng khách/);
assert.deepEqual(state,snapshot);
await assert.rejects(operate({...actor,id:performerId,role:'STAFF'},'checkout',cart,randomUUID()),error=>(error as any).status===403);
const mixedServiceProduct=await call('serviceInvoice',{customerId,staffId:performerId,items:[{serviceId,total:100000,performerId}],additionalProducts:[{productId:secondProductId,quantity:1,unitPrice:50000}]});
assert.equal(state.Invoice.find(row=>row._id===mixedServiceProduct.id).total,150000);
assert.equal(state.InvoiceLineCommission.find(row=>row.invoiceId===mixedServiceProduct.id).amount,999,'product has no service commission');

// Service gifts grant one free visit, never a package entitlement.
const giftSale={customerId,templateId,dueDate:spaDay(),promotion:'Tặng gội',gifts:[{serviceId}]};
const giftKeySingle=randomUUID(),serviceGift=await call('sellPackage',giftSale,giftKeySingle);
await call('sellPackage',giftSale,giftKeySingle);
const singleGift=state.Treatment.find(row=>row.giftOfInvoiceId===serviceGift.invoiceId);
assert.equal(singleGift.totalSessions,1);assert.equal(singleGift.remaining,1);assert.equal(singleGift.packageType,'SESSIONS');
assert.equal(singleGift.templateId,undefined);assert.equal(singleGift.durationMonths,undefined);
assert.equal(state.Invoice.find(row=>row._id===singleGift.invoiceId).total,0);
snapshot=clone(state);
await assert.rejects(call('sellPackage',{...giftSale,gifts:[{templateId}]}));assert.deepEqual(state,snapshot);
await assert.rejects(call('sellPackage',{...giftSale,gifts:[{serviceId:'9'.repeat(24)}]}));assert.deepEqual(state,snapshot);
await call('use',{treatmentId:singleGift._id,remainingBefore:1,staffId:performerId});
assert.equal(state.Treatment.find(row=>row._id===singleGift._id).remaining,0);
await assert.rejects(call('use',{treatmentId:singleGift._id,remainingBefore:0}));

// Grouped packages use a single receivable and keep independent entitlement snapshots.
const groupedInput={customerId,actions:[
 {action:'sellPackage',data:{templateId,dueDate:spaDay(),promotion:'Gift A',giftCashCardAmount:100000}},
 {action:'sellPackage',data:{templateId:secondTemplateId,dueDate:spaDay(),promotion:'Gift B',giftCashCardAmount:200000}}
]};
snapshot=clone(state);legacyPackageIndex=true;
await assert.rejects(call('checkout',groupedInput),/index/);assert.deepEqual(state,snapshot);legacyPackageIndex=false;
const groupedKey=randomUUID(),grouped=await call('checkout',groupedInput,groupedKey);await call('checkout',groupedInput,groupedKey);
assert.equal(grouped.invoiceIds.length,1);assert.equal(grouped.total,6000000);
const groupBill=state.Invoice.find(row=>row._id===grouped.invoiceId);
assert.equal(groupBill.packageItems.length,2);assert.equal(groupBill.packageItems.reduce((n:any,row:any)=>n+row.total,0),groupBill.total);
assert.equal(state.Treatment.filter(row=>row.invoiceId===grouped.invoiceId).length,2);
assert.equal(state.CashCard.filter(row=>row.sourceInvoiceId===grouped.invoiceId).length,1);
assert.equal(state.CashCard.find(row=>row.sourceInvoiceId===grouped.invoiceId).balance,300000);
assert.equal(state.CashEntry.length,snapshot.CashEntry.length,'sale is not receipt confirmation');
state.Day[0].status='OPEN';
const payKey=randomUUID(),payInput={invoiceId:grouped.invoiceId,amount:1000000,method:'CASH',receivedConfirmation:true,lineAllocations:[{lineId:groupBill.packageItems[0].lineId,amount:1000000}]};
await call('payment',payInput,payKey);await call('payment',payInput,payKey);
assert.equal(state.Invoice.find(row=>row._id===grouped.invoiceId).paid,1000000);
assert.equal(state.SaleCommission.filter(row=>row.invoiceId===grouped.invoiceId).reduce((n,row)=>n+row.amount,0),50000,'5% of the combined amount received, once');
snapshot=clone(state);failModel='CashCard';await assert.rejects(call('checkout',groupedInput),/INJECTED_LEDGER_FAILURE/);failModel='';assert.deepEqual(state,snapshot,'combined invoice, both plans and gifts roll back together');
const badGroup={...groupedInput,actions:[groupedInput.actions[0],{...groupedInput.actions[1],data:{...groupedInput.actions[1].data,participantIds:[performerId]}}]};
await assert.rejects(call('checkout',badGroup),/cùng người tư vấn/);assert.deepEqual(state,snapshot);
// Repeated occurrences keep independent invoice lines and earned commissions.
const repeatedServiceId=String(new mongoose.Types.ObjectId()),secondTechId=String(new mongoose.Types.ObjectId());
state.Service.push({_id:repeatedServiceId,spaId,name:'Group massage',price:350000,commission:20000,active:true});
state.User.push({_id:secondTechId,spaId,name:'Second group technician',role:'STAFF',active:true,cashier:false});
const groupCashierId=String(new mongoose.Types.ObjectId());
state.User.push({_id:groupCashierId,spaId,name:'Group cashier',role:'STAFF',active:true,cashier:true});
const groupCall=(action:string,data:any,key=randomUUID())=>operate({...actor,id:groupCashierId,name:'Group cashier',role:'STAFF',cashier:true},action,withFixtureProductSeller(action,data,groupCashierId),key);
for(const count of [2,3])for(const different of [false,true]){
 const performers=Array.from({length:count},(_,index)=>different&&index%2?secondTechId:performerId);
 const values={customerId,items:performers.map(performerId=>({serviceId:repeatedServiceId,performerId}))};
 const action=count===3?'checkout':'serviceInvoice',data=count===3?{customerId,actions:[{action:'serviceInvoice',data:values}]}:values;
 const key=randomUUID(),result=await groupCall(action,data,key);assert.deepEqual(await groupCall(action,data,key),result);
 const id=result.invoiceId||result.id, bill=state.Invoice.find(row=>row._id===id), ledger=state.InvoiceLineCommission.filter(row=>row.invoiceId===id);
 assert.equal(bill.serviceItems.length,count);assert.equal(bill.total,350000*count);assert.equal(bill.paid,0);
 assert.equal(new Set(bill.serviceItems.map((row:any)=>row.lineId)).size,count);
 assert.deepEqual(bill.serviceItems.map((row:any)=>row.performerId),performers);
 assert.equal(ledger.length,count);assert.equal(ledger.reduce((sum,row)=>sum+row.amount,0),20000*count);
 for(const [index,line]of bill.serviceItems.entries()){
  const earned=ledger.find(row=>row.lineId===line.lineId);assert.equal(earned.staffId,performers[index]);assert.equal(earned.amount,20000);
 }
 const paymentKey=randomUUID(),payment={invoiceId:id,payments:[{method:'CASH',amount:100000,receivedConfirmation:true},{method:'BANK_TRANSFER',amount:150000,receivedConfirmation:true}]};
 await groupCall('splitPayment',payment,paymentKey);await groupCall('splitPayment',payment,paymentKey);
 const paid=state.Invoice.find(row=>row._id===id);assert.equal(paid.paid,250000);assert.equal(paid.total-paid.paid,350000*count-250000);
 const receipts=state.Payment.filter(row=>row.invoiceId===id);assert.equal(receipts.length,2);assert.ok(receipts.every(row=>row.lineAllocations===undefined));
 assert.deepEqual(paid.serviceItems,bill.serviceItems);
}
const repeatedPlan=await call('sellPackage',{customerId,templateId});
const repeatedExtras=await call('invoice',{customerId,serviceId,staffId:performerId,treatments:[{treatmentId:repeatedPlan.id,remainingBefore:10,performerId}],additionalServices:[{serviceId:repeatedServiceId,total:350000,performerId:secondTechId},{serviceId:repeatedServiceId,total:350000,performerId}]});
const extrasInvoice=state.Invoice.find(row=>row._id===repeatedExtras.id);
assert.equal(extrasInvoice.serviceItems.length,3);assert.equal(extrasInvoice.total,700000);
assert.equal(extrasInvoice.serviceItems.filter((line:any)=>String(line.serviceId)===repeatedServiceId).length,2);
assert.equal(new Set(extrasInvoice.serviceItems.map((row:any)=>row.lineId)).size,3);
assert.equal(state.InvoiceLineCommission.filter(row=>row.invoiceId===repeatedExtras.id).length,3);
// A later invalid occurrence rolls back the whole invoice and any commission already written.
const repeatedBefore=clone(state);
await assert.rejects(call('serviceInvoice',{customerId,items:[{serviceId:repeatedServiceId,performerId},{serviceId:repeatedServiceId,performerId:'0'.repeat(24)}]}));
assert.deepEqual(state,repeatedBefore);

// Immediate services require an explicit performer on every occurrence, never a creator/global fallback.
for(const count of [1,2,3]){
 const items=Array.from({length:count},(_,index)=>({serviceId:repeatedServiceId,total:0,...(index<count-1?{performerId}: {})}));
 const before=clone(state);
 await assert.rejects(groupCall('serviceInvoice',{customerId,staffId:groupCashierId,items}),error=>(error as any).status===400 && (error as Error).message.includes(`dòng dịch vụ ${count} (Group massage)`));
 assert.deepEqual(state,before,'missing performer rolls back counters, invoices, ledgers, audit and key');
}
const beforeMissing=clone(state);
await assert.rejects(groupCall('invoice',{customerId,serviceId,staffId:groupCashierId,treatments:[{treatmentId:repeatedPlan.id,remainingBefore:9,performerId},{treatmentId:repeatedPlan.id,remainingBefore:8}]}),/lượt dùng gói 2/);
assert.deepEqual(state,beforeMissing);
await assert.rejects(groupCall('invoice',{customerId,serviceId,treatments:[{treatmentId:repeatedPlan.id,remainingBefore:9,performerId}],additionalServices:[{serviceId:repeatedServiceId,total:0,performerId},{serviceId:repeatedServiceId,total:0}]}),/dòng dịch vụ thêm 2 \(Group massage\)/);
assert.deepEqual(state,beforeMissing);
await assert.rejects(groupCall('use',{treatmentId:repeatedPlan.id,remainingBefore:9}),/Chọn kỹ thuật viên/);
await assert.rejects(groupCall('use',{treatmentId:repeatedPlan.id,remainingBefore:9,sessions:[{staffId:performerId},{}]}),/lượt dùng gói 2/);
assert.deepEqual(state,beforeMissing);
// Sales and a pre-service invoice keep the creator separate from the future performer.
const advanceKey=randomUUID(),advanceInput={customerId,serviceId:repeatedServiceId};
const advance=await groupCall('invoice',advanceInput,advanceKey);await groupCall('invoice',advanceInput,advanceKey);
const advanceBill=state.Invoice.find(row=>row._id===advance.id);
assert.equal(advanceBill.createdBy,groupCashierId);assert.equal(advanceBill.performedBy,undefined);assert.equal(advanceBill.performedAt,undefined);
assert.equal(advanceBill.serviceItems[0].performerId,undefined);assert.equal(state.InvoiceLineCommission.filter(row=>row.invoiceId===advance.id).length,0);
const future=await groupCall('sellPackage',{customerId,templateId});
const futureBill=state.Invoice.find(row=>row._id===future.invoiceId);assert.equal(futureBill.performedBy,undefined);assert.equal(futureBill.performedAt,undefined);
const merchandise=await groupCall('productInvoice',{customerId,items:[{productId:secondProductId,quantity:1,unitPrice:50000}]});
assert.equal(state.Invoice.find(row=>row._id===merchandise.id).performedBy,undefined);
const selfChosen=await groupCall('serviceInvoice',{customerId,items:[{serviceId:repeatedServiceId,performerId:groupCashierId}]});
assert.equal(state.Invoice.find(row=>row._id===selfChosen.id).serviceItems[0].performerId,groupCashierId,'creator may perform only when explicitly selected');

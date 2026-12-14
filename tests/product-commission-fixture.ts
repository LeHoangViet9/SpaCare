import {withFixtureProductSeller} from './product-seller-input';
import assert from 'node:assert/strict';
import {mock} from 'node:test';
import mongoose from 'mongoose';
import {randomUUID} from 'node:crypto';
mock.module('../src/lib/db.ts',{namedExports:{connect:async()=>{},DatabaseUnavailableError:class extends Error{}}});
const {operate}=await import('../src/lib/operations');
import {allModels, Invoice, InvoiceAdjustment, User, Control, Customer, CashEntry, Payment, Deposit, Allocation, CashCard, CashCardUse, Treatment, Commission, InvoiceLineCommission, SaleCommission, SharedSaleCommission, Payroll, Service, Product, StockMovement, Day, Audit, Idempotency} from '../src/lib/models';
import {spaDay} from '../src/lib/rules';
import {cashFlowNet} from '../src/lib/cash-flow';
import {PackageTemplate,TreatmentUse} from '../src/lib/models';
const id=()=>String(new mongoose.Types.ObjectId()),spaId=id(),owner=id(),customer=id(),service=id(),tech=id();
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
  if(!row)return null;
  if(name==='Payroll'){
    // Exercise real strict/immutable setters on an existing document, even in
    // model doubles. A spread/toObject assignment must fail validation here.
    const payroll=Payroll.hydrate(clone(row));
    (payroll as any).save=async function(options:any){
      assert.ok(options.session);
      for(const field of ['_id','spaId','createdAt'])assert.equal(this.isModified(field),false,`Payroll must preserve ${field}`);
      await this.validate();this.updatedAt=new Date(++tick);
      state[name][state[name].findIndex(r=>String(r._id)===String(this._id))]=clone(this.toObject());
    };
    return payroll;
  }
  const result={...clone(row)};
  for(const field of ['createdAt','updatedAt','earnedAt','performedAt'])if(result[field])result[field]=new Date(result[field]);
  return Object.assign(result,{toObject(this:any){const {save,toObject,...value}=this;return clone(value);},async save(this:any,options:any){assert.ok(options.session);this.updatedAt=new Date(++tick);state[name][state[name].findIndex(r=>String(r._id)===String(this._id))]=this.toObject();}});
}
function query(value:any):any{return {select(){return this;},sort(){return this;},session(){return this;},lean:async()=>clone(value),then:(resolve:any,reject:any)=>Promise.resolve(value).then(resolve,reject)};}
for(const model of allModels){
 const name=model.modelName;state[name]=name==='Spa'?[{_id:spaId,active:true}]:[];
 (model as any).find=(f:any)=>query(state[name].filter(r=>match(r,f)).map(r=>doc(name,r)));
 (model as any).findOne=(f:any)=>query(doc(name,state[name].find(r=>match(r,f))));
 (model as any).exists=(f:any)=>query(state[name].find(r=>match(r,f))||null);
 (model as any).findOneAndUpdate=(f:any,u:any)=>{const row=state[name].find(r=>match(r,f));if(row)for(const [key,value]of Object.entries(u.$inc||{}))row[key]=(row[key]||0)+Number(value);return query(doc(name,row));};
 (model as any).updateMany=async(f:any,u:any,options:any)=>{assert.ok(options.session);for(const row of state[name].filter(r=>match(r,f)))Object.assign(row,u.$set);};
 (model as any).updateOne=async(f:any,u:any,options:any)=>{assert.ok(options.session);if(name==='Invoice'&&u.$set?.createdAt)assert.ok(options.overwriteImmutable);const row=state[name].find(r=>match(r,f));assert.ok(row);Object.assign(row,clone(u.$set));};
 (model as any).create=async(rows:any[],options:any)=>{assert.ok(options.session);if(fail===name||fail===name+':'+String(rows[0]?.staffId))throw Error('INJECTED_'+name);const result=[];for(const values of rows){const v=new model({...values,createdAt:new Date(++tick),updatedAt:new Date(tick)});await v.validate();const row=clone(v.toObject());state[name].push(row);result.push(doc(name,row));}return result;};
}
(mongoose as any).connect=()=>assert.fail('No database allowed in model doubles');(mongoose.connection as any).readyState=1;
process.env.MONGODB_URI='mongodb://127.0.0.1:1/spacare_test';
let queue=Promise.resolve();(mongoose.connection as any).transaction=(fn:any)=>{const result=queue.then(async()=>{const before=clone(state);try{return await fn({fixture:true});}catch(e){state=before;throw e;}});queue=result.catch(()=>{});return result;};
const add=(model:any,fields:any)=>{const row={_id:id(),spaId,createdAt:new Date(++tick).toISOString(),updatedAt:new Date(tick).toISOString(),...fields};state[model.modelName].push(row);return row;};
add(Control,{revision:0});add(User,{_id:owner,name:'Owner',role:'OWNER',active:true});add(User,{_id:tech,name:'Technician',role:'STAFF',active:true,cashier:true});
add(Customer,{_id:customer,name:'Customer'});add(Service,{_id:service,name:'Service',active:true});add(Day,{day:spaDay(),status:'OPEN'});
const current=(bill:any)=>state.Invoice.find(r=>r._id===bill._id);
const call=(action:string,data:any,key=randomUUID())=>operate(actor,action,withFixtureProductSeller(action,data,actor.id),key);
function sale(){const bill=add(Invoice,{customerId:customer,serviceId:service,kind:'SERVICE',description:'Original',total:1000000,paid:1000000,status:'PAID',refunded:0});const entry=add(CashEntry,{customerId:customer,amount:1000000,day:spaDay(),method:'CASH',direction:'IN',kind:'PAYMENT',reversed:false});const payment=add(Payment,{invoiceId:bill._id,amount:1000000,receiptId:entry._id,reversed:false});return {bill,entry,payment};}
const payload=(bill:any,mode='CORRECT',total=600000)=>({id:bill._id,expectedUpdatedAt:current(bill).updatedAt,mode,total,reason:'Owner reason',stockHandling:'KEEP_OUT',entitlementHandling:'KEEP',giftHandling:'KEEP'});
const commit=async(data:any,key=randomUUID())=>{const preview=await call('previewInvoiceAdjustment',data);return {preview,data:{...data,confirmed:true,expectedPreview:preview.previewToken},key};};
const product=add(Product,{name:'Original product',sku:'P',unit:'bottle',stock:100,price:1000,active:true});
const ledger=(invoiceId:string)=>state.SaleCommission.filter(r=>r.invoiceId===invoiceId&&r.category==='PRODUCT_SALE');
const total=(invoiceId:string)=>ledger(invoiceId).reduce((n,r)=>n+r.amount,0);
const staffCall=(action:string,data:any,key=randomUUID())=>operate({...actor,id:tech,role:'STAFF',cashier:true},action,withFixtureProductSeller(action,data,tech),key);
const sellKey=randomUUID();
const sold=await staffCall('sellProduct',{customerId:customer,productId:product._id,quantity:1},sellKey);
assert.deepEqual(await staffCall('sellProduct',{customerId:customer,productId:product._id,quantity:1},sellKey),sold);
const bill=current({_id:sold.id});
assert.equal(bill.productSellerId,tech);assert.equal(bill.productSellerName,'Technician');assert.equal(total(sold.id),0);
const payment={invoiceId:sold.id,amount:19,method:'CASH',receivedConfirmation:true};
await call('payment',payment);assert.equal(total(sold.id),0);
const payKey=randomUUID(),next={...payment,amount:1};
await call('payment',next,payKey);await call('payment',next,payKey);
assert.equal(total(sold.id),1);assert.equal(ledger(sold.id)[0].staffId,tech);
assert.equal(ledger(sold.id)[0].serviceId,undefined);
state.Product.find(r=>r._id===product._id).name='Renamed product';
state.User.find(r=>r._id===tech).name='Renamed staff';
await call('payment',{...payment,amount:980});assert.equal(total(sold.id),50);
assert.ok(ledger(sold.id).every(r=>r.staffName==='Technician'&&r.productItems[0].name==='Original product'));
const paid=state.Payment.find(r=>r.invoiceId===sold.id&&r.amount===980);
const reversalKey=randomUUID();await call('reverseCash',{id:paid.receiptId,reason:'Mistake'},reversalKey);
await call('reverseCash',{id:paid.receiptId,reason:'Mistake'},reversalKey);assert.equal(total(sold.id),1);
const old=add(Invoice,{kind:'PRODUCT',customerId:customer,productId:product._id,quantity:1,unitPrice:1000,total:1000,paid:0,status:'OPEN'});
await call('payment',{...payment,invoiceId:old._id,amount:1000});assert.equal(total(old._id),0);
const secondProduct=add(Product,{name:'Second product',sku:'P2',unit:'bottle',stock:100,price:1000,active:true});
const multi=await call('productInvoice',{customerId:customer,items:[{productId:product._id,quantity:1,unitPrice:1000},{productId:secondProduct._id,quantity:1,unitPrice:1000}],discount:{type:'PERCENT',value:10},payments:[{amount:1800,method:'CASH',receivedConfirmation:true,receivedOn:spaDay()}]});
assert.equal(total(multi.id),90);
assert.equal(ledger(multi.id)[0].productItems.length,2);
// Service commission stays fixed; only 1/4 of these receipts belongs to products.
const mixed=await call('serviceInvoice',{customerId:customer,items:[{serviceId:service,total:3000,performerId:tech}],additionalProducts:[{productId:product._id,quantity:1,unitPrice:1000}]});
await call('payment',{...payment,invoiceId:mixed.id,amount:2000});assert.equal(total(mixed.id),25);
const rollback=clone(state);fail='SaleCommission';await assert.rejects(call('payment',{...payment,invoiceId:mixed.id,amount:2000}),/INJECTED_SaleCommission/);fail='';assert.deepEqual(state,rollback);
await call('payment',{...payment,invoiceId:mixed.id,amount:2000});assert.equal(total(mixed.id),50);
// Cross-spa source and inactive account must fail before a ledger write.
await assert.rejects(call('sellProduct',{customerId:customer,productId:add(Product,{spaId:id(),name:'Foreign',stock:1,price:100,active:true})._id,quantity:1}),(e:any)=>e.status===404);
state.User.find(r=>r._id===tech).active=false;
await assert.rejects(staffCall('sellProduct',{customerId:customer,productId:product._id,quantity:1}),(e:any)=>e.status===401);
state.User.find(r=>r._id===tech).active=true;
// Approved payroll is immutable; compensation uses the next available month.
const payroll=add(Payroll,{staffId:tech,month:spaDay().slice(0,7),status:'PAID',saleCommissionIds:ledger(sold.id).map(r=>r._id),total:50});
for(const ledgerId of payroll.saleCommissionIds){const row=ledger(sold.id).find((entry:any)=>String(entry._id)===String(ledgerId));assert.ok(row);row.payrollId=payroll._id;}
const payrollSnapshot=clone(payroll);
let req=await commit(payload(current({_id:sold.id}),'CORRECT',10));
assert.equal(req.preview.reconciliation.commissionChanges[0].category,'PRODUCT_SALE');
const beforeFail=clone(state);fail='Audit';await assert.rejects(call('applyInvoiceAdjustment',req.data,req.key),/INJECTED_Audit/);fail='';assert.deepEqual(state,beforeFail);
await call('applyInvoiceAdjustment',req.data,req.key);await call('applyInvoiceAdjustment',req.data,req.key);assert.equal(total(sold.id),0);
assert.deepEqual(state.Payroll.find(r=>r._id===payroll._id),payrollSnapshot);

assert.ok(ledger(sold.id).filter(r=>r.sourceType==='PRODUCT_INVOICE_ADJUSTMENT').every(r=>spaDay(new Date(r.earnedAt)).slice(0,7)>payroll.month));
// Refund of the excess credit does not subtract commission a second time.
await call('refundInvoiceAdjustment',{id:sold.id,expectedUpdatedAt:current({_id:sold.id}).updatedAt,amount:10,method:'CASH',reason:'Real refund',receivedConfirmation:true});assert.equal(total(sold.id),0);
req=await commit(payload(current({_id:multi.id}),'VOID',0));await call('applyInvoiceAdjustment',req.data,req.key);assert.equal(total(multi.id),0);
const productVoid=state.InvoiceAdjustment.find(r=>r.invoiceId===multi.id);
assert.ok(productVoid.reconciliation.commissionChanges.some((r:any)=>r.category==='PRODUCT_SALE'&&r.delta===-90));
// Deposits only earn when allocated; reversing and reapplying does not duplicate.
const deposit=await call('deposit',{customerId:customer,amount:100,method:'CASH',receivedConfirmation:true});
const depositSale=await call('sellProduct',{customerId:customer,productId:product._id,quantity:1});
const allocation=await call('allocate',{depositId:deposit.id,invoiceId:depositSale.id,amount:100,reason:'Apply deposit'});
assert.equal(total(depositSale.id),5);
await call('reverseAllocation',{id:allocation.id,reason:'Incorrect allocation'});assert.equal(total(depositSale.id),0);
await call('allocate',{depositId:deposit.id,invoiceId:depositSale.id,amount:100,reason:'Apply deposit again'});assert.equal(total(depositSale.id),5);
// Editing quantities/price recomputes the product basis without changing seller.
const editBill=current({_id:depositSale.id});
req=await commit({...payload(editBill,'CORRECT',50),content:{productItems:[{key:'product-0',sourceIndex:0,productId:product._id,quantity:1,unitPrice:50}]}});
await call('applyInvoiceAdjustment',req.data);assert.equal(total(depositSale.id),2);
assert.equal(current({_id:depositSale.id}).productSellerId,owner);
// Exercise the existing mixed checkout path, including both ledgers sharing a source.
(Treatment.collection as any).indexes=async()=>[{name:'lookup',key:{spaId:1,invoiceId:1}}];
const template=add(PackageTemplate,{name:'Package',serviceId:service,price:600,totalSessions:3,packageType:'SESSIONS',active:true});
const checkout=await call('checkout',{customerId:customer,actions:[
  {action:'productInvoice',data:{items:[{productId:product._id,quantity:1,unitPrice:400}]}},
  {action:'sellPackage',data:{templateId:template._id}},
],payments:[{amount:1000,method:'CASH',receivedConfirmation:true,receivedOn:spaDay()}]});
assert.equal(checkout.invoiceIds.length,1);assert.equal(total(checkout.id),20);
const packageTotal=()=>[...state.SaleCommission,...state.SharedSaleCommission].filter(r=>r.invoiceId===checkout.id&&r.category==='PACKAGE_SALE').reduce((n,r)=>n+r.amount,0);
assert.equal(packageTotal(),30);
await call('refundPackage',{invoiceId:checkout.id,amount:100,exceptionApproved:true,method:'CASH',receivedConfirmation:true,reason:'Confirmed actual refund'});
assert.equal(total(checkout.id),18);assert.equal(packageTotal(),27);
req=await commit(payload(current({_id:checkout.id}),'VOID',0));
await call('applyInvoiceAdjustment',req.data);assert.equal(total(checkout.id),0);assert.equal(packageTotal(),0);
// New product sales must explicitly choose a validated seller. These deliberately
// bypass the regression-fixture helper so missing inputs cannot be defaulted.
const sellerInputs=[
  ['sellProduct',{customerId:customer,productId:product._id,quantity:1}],
  ['productInvoice',{customerId:customer,items:[{productId:product._id,quantity:1,unitPrice:400}]}],
  ['serviceInvoice',{customerId:customer,items:[{serviceId:service,total:600,performerId:tech}],additionalProducts:[{productId:product._id,quantity:1,unitPrice:400}]}],
  ['checkout',{customerId:customer,actions:[{action:'productInvoice',data:{items:[{productId:product._id,quantity:1,unitPrice:400}]}}]}],
] as const;
for(const [action,input]of sellerInputs){
  const before=clone(state);
  await assert.rejects(operate(actor,action,input,randomUUID()),/Chọn nhân viên bán sản phẩm/);
  assert.deepEqual(state,before);
}
const foreignSeller=add(User,{spaId:id(),name:'Foreign seller',role:'STAFF',active:true});
const inactiveSeller=add(User,{name:'Inactive seller',role:'STAFF',active:false});
const customerSeller=add(User,{name:'Customer account',role:'CUSTOMER',active:true});
for(const [sellerId,status]of [[foreignSeller._id,404],[inactiveSeller._id,409],[customerSeller._id,409],[id(),404]] as const){
  const before=clone(state);
  await assert.rejects(operate(actor,'sellProduct',{...sellerInputs[0][1],productSellerId:sellerId},randomUUID()),(e:any)=>e.status===status);
  assert.deepEqual(state,before);
}
const chosenKey=randomUUID(),chosenData={...sellerInputs[1][1],productSellerId:tech,productSellerName:'Injected name',rate:100};
const chosen=await operate(actor,'productInvoice',chosenData,chosenKey);
assert.deepEqual(await operate(actor,'productInvoice',chosenData,chosenKey),chosen);
const chosenBill=current({_id:chosen.id});
assert.equal(chosenBill.createdBy,owner);assert.equal(chosenBill.creatorName,'Owner');
assert.equal(chosenBill.productSellerId,tech);assert.equal(chosenBill.productSellerName,'Renamed staff');
await call('payment',{invoiceId:chosen.id,amount:400,method:'CASH',receivedConfirmation:true});
assert.equal(total(chosen.id),20);assert.equal(ledger(chosen.id)[0].staffId,tech);assert.equal(ledger(chosen.id)[0].rate,5);
assert.ok(state.Audit.some(r=>r.targetId===chosen.id&&r.actorId===owner&&r.details.productSellerId===tech));
// Active cashier can sell on behalf of another member; non-cashier cannot gain
// sales rights by forging the actor role/cashier booleans supplied to operate.
const otherSeller=await staffCall('sellProduct',{...sellerInputs[0][1],productSellerId:owner});
assert.equal(current({_id:otherSeller.id}).createdBy,tech);assert.equal(current({_id:otherSeller.id}).productSellerId,owner);
state.User.find(r=>r._id===tech).cashier=false;
await assert.rejects(operate({...actor,id:tech,role:'OWNER',cashier:true},'sellProduct',{...sellerInputs[0][1],productSellerId:owner},randomUUID()),(e:any)=>e.status===403);
state.User.find(r=>r._id===tech).cashier=true;
await assert.rejects(operate(actor,'productInvoice',{...chosenData,productSellerId:owner},chosenKey),(e:any)=>e.status===409);
// Missing selection on a treatment visit must also roll back the consumed session.
(TreatmentUse as any).countDocuments=(filter:any)=>query(state.TreatmentUse.filter(row=>match(row,filter)).length);
const freshPlan=await call('sellPackage',{customerId:customer,templateId:template._id});
const sessionProduct={customerId:customer,serviceId:service,treatments:[{treatmentId:freshPlan.id,remainingBefore:3,performerId:tech}],additionalProducts:[{productId:product._id,quantity:1,unitPrice:400}]};
const beforeVisit=clone(state);
await assert.rejects(operate(actor,'invoice',sessionProduct,randomUUID()),/Chọn nhân viên bán sản phẩm/);assert.deepEqual(state,beforeVisit);
const visit=await operate(actor,'invoice',{...sessionProduct,productSellerId:tech},randomUUID());
assert.equal(current({_id:visit.invoiceId}).productSellerId,tech);
// Product seller remains independent from the package consultant on one invoice.
const separate=await operate(actor,'checkout',{customerId:customer,actions:[
  {action:'productInvoice',data:{items:[{productId:product._id,quantity:1,unitPrice:400}],productSellerId:tech}},
  {action:'sellPackage',data:{templateId:template._id,sellerId:owner}},
],payments:[{amount:1000,method:'CASH',receivedConfirmation:true,receivedOn:spaDay()}]},randomUUID());
assert.equal(total(separate.id),20);assert.equal(ledger(separate.id)[0].staffId,tech);
assert.equal(state.SaleCommission.find(r=>r.invoiceId===separate.id&&r.category==='PACKAGE_SALE').staffId,owner);
// A metadata correction after a real refund normalizes legacy gross paid into
// net paid. Mark that transition as financial or the next payment subtracts the
// same historical refund again when calculating both sales commissions.
const refundedSale=await call('checkout',{customerId:customer,actions:[
  {action:'productInvoice',data:{items:[{productId:product._id,quantity:1,unitPrice:400}]}},
  {action:'sellPackage',data:{templateId:template._id}},
],payments:[{amount:1000,method:'CASH',receivedConfirmation:true,receivedOn:spaDay()}]});
await call('refundPackage',{invoiceId:refundedSale.id,amount:100,exceptionApproved:true,method:'CASH',receivedConfirmation:true,reason:'Synthetic actual refund'});
req=await commit({...payload(current({_id:refundedSale.id}),'CORRECT',1000),content:{description:'Corrected metadata after refund'}});
await call('applyInvoiceAdjustment',req.data);
assert.equal(current({_id:refundedSale.id}).paid,900);
await call('payment',{invoiceId:refundedSale.id,amount:100,method:'CASH',receivedConfirmation:true});
assert.equal(total(refundedSale.id),20,'historical refund must not be subtracted twice');
assert.equal(current({_id:refundedSale.id}).financialRevision,1,'normalizing refunded money must use net paid semantics');
// New unrelated package sales/refunds keep the invoice business month even when
// the seller has a settled PAID payroll snapshot for a different invoice.
const latePackage=await call('sellPackage',{customerId:customer,templateId:template._id,sellerId:tech});
await call('payment',{invoiceId:latePackage.invoiceId,amount:600,method:'CASH',receivedConfirmation:true});
await call('refundPackage',{invoiceId:latePackage.invoiceId,amount:100,exceptionApproved:true,method:'CASH',receivedConfirmation:true,reason:'Synthetic post-settlement refund'});
const lateRows=state.SaleCommission.filter(r=>r.invoiceId===latePackage.invoiceId&&r.category==='PACKAGE_SALE');
assert.equal(lateRows.reduce((sum,row)=>sum+row.amount,0),25);
assert.ok(lateRows.some(row=>row.amount===-5));
assert.ok(lateRows.every(row=>spaDay(new Date(row.earnedAt)).slice(0,7)===payroll.month));
assert.deepEqual(state.Payroll.find(r=>r._id===payroll._id),payrollSnapshot);

const openSeller=add(User,{name:'Synthetic open-period seller',role:'STAFF',active:true});
const sharedLate=await call('sellPackage',{customerId:customer,templateId:template._id,participantIds:[tech,openSeller._id]});
await call('payment',{invoiceId:sharedLate.invoiceId,amount:600,method:'CASH',receivedConfirmation:true});
await call('refundPackage',{invoiceId:sharedLate.invoiceId,amount:100,exceptionApproved:true,method:'CASH',receivedConfirmation:true,reason:'Synthetic shared post-settlement refund'});
const sharedLateRows=state.SharedSaleCommission.filter(r=>r.invoiceId===sharedLate.invoiceId);
assert.equal(sharedLateRows.reduce((sum,row)=>sum+row.amount,0),25);
assert.ok(sharedLateRows.filter(row=>row.staffId===tech).every(row=>spaDay(new Date(row.earnedAt)).slice(0,7)===payroll.month));
assert.ok(sharedLateRows.filter(row=>row.staffId===openSeller._id).every(row=>spaDay(new Date(row.earnedAt)).slice(0,7)===payroll.month));

// Customer phones are optional identities, normalized only when supplied.
const phoneLessA = await call('customer', {name:'No phone A',phone:'   '});
const phoneLessB = await call('customer', {name:'No phone B'});
assert.equal(state.Customer.find(r=>r._id===phoneLessA.id).phone,undefined);
assert.equal(state.Customer.find(r=>r._id===phoneLessB.id).phone,undefined);
await call('updateCustomer',{id:phoneLessA.id,name:'No phone edited',phone:'',notes:''});
const withPhone = await call('customer',{name:'Has phone',phone:'+84 900 000 099'});
assert.equal(state.Customer.find(r=>r._id===withPhone.id).phone,'0900000099');
await assert.rejects(call('customer',{name:'Duplicate phone',phone:'0900 000 099'}),(e:any)=>e.status===409);
await assert.rejects(call('updateCustomer',{id:phoneLessA.id,name:'Duplicate update',phone:'0900000099'}),(e:any)=>e.status===409);
await assert.rejects(call('customer',{name:'Invalid phone',phone:'123'}));
await call('updateCustomer',{id:withPhone.id,name:'Phone removed',phone:'  '});
assert.equal(state.Customer.find(r=>r._id===withPhone.id).phone,undefined);
await call('customer',{name:'Phone reused',phone:'0900000099'});
const phoneLessSale = await call('serviceInvoice',{customerId:phoneLessA.id,items:[{serviceId:service,total:1000,performerId:openSeller._id}]});
assert.equal(current({_id:phoneLessSale.id}).customerId,phoneLessA.id);
// Existing draft payrolls refresh inside the sale/payment transaction; paid snapshots remain immutable.
const draftResult = await call('savePayroll',{staffId:openSeller._id,month:spaDay().slice(0,7),baseSalary:1000000});
const draftBefore = state.Payroll.find(r=>r._id===draftResult.id);
const draftCommissionBefore = draftBefore.saleCommissionTotal;
const draftTotalBefore = draftBefore.total;
const draftCreatedAt=draftBefore.createdAt,draftId=draftBefore._id,draftSpaId=draftBefore.spaId;
const draftUpdatedAt=draftBefore.updatedAt;
const autoSale = await operate(actor,'productInvoice',{customerId:phoneLessB.id,productSellerId:openSeller._id,
  items:[{productId:product._id,quantity:1,unitPrice:1000}]},randomUUID());
const autoPayment={invoiceId:autoSale.id,amount:1000,method:'CASH',receivedConfirmation:true};
const autoKey=randomUUID();
await call('payment',autoPayment,autoKey); await call('payment',autoPayment,autoKey);
const refreshed=state.Payroll.find(r=>r._id===draftResult.id);
assert.equal(refreshed.saleCommissionTotal,draftCommissionBefore+50);
assert.equal(refreshed.total,draftTotalBefore+50);
assert.equal(refreshed.needsRecalculation,false);
assert.equal(refreshed.createdAt,draftCreatedAt);assert.equal(refreshed._id,draftId);assert.equal(refreshed.spaId,draftSpaId);
assert.ok(new Date(refreshed.updatedAt)>new Date(draftUpdatedAt));
assert.ok(refreshed.saleCommissionIds.includes(ledger(autoSale.id)[0]._id));
const autoReceipt=state.Payment.find(r=>r.invoiceId===autoSale.id).receiptId;
await call('reverseCash',{id:autoReceipt,reason:'Synthetic incorrect receipt'});
assert.equal(state.Payroll.find(r=>r._id===draftResult.id).saleCommissionTotal,draftCommissionBefore);
assert.equal(state.Payroll.find(r=>r._id===draftResult.id).total,draftTotalBefore);
assert.equal(state.Payroll.find(r=>r._id===draftResult.id).createdAt,draftCreatedAt);
assert.deepEqual(state.Payroll.find(r=>r._id===payroll._id),payrollSnapshot);

// Per-line sellers, cumulative allocation, seller correction, retry and draft refresh.
const sellerA=add(User,{name:'Seller A',role:'STAFF',active:true}),sellerB=add(User,{name:'Seller B',role:'STAFF',active:true});
const draftA=await call('savePayroll',{staffId:sellerA._id,month:spaDay().slice(0,7),baseSalary:1000000});
const draftB=await call('savePayroll',{staffId:sellerB._id,month:spaDay().slice(0,7),baseSalary:1000000});
const perLineData={customerId:customer,items:[{productId:product._id,quantity:1,unitPrice:1000,productSellerId:sellerA._id},
  {productId:secondProduct._id,quantity:1,unitPrice:2000,productSellerId:sellerB._id}]};
const perLineKey=randomUUID(),perLine=await operate(actor,'productInvoice',perLineData,perLineKey);
await operate(actor,'productInvoice',perLineData,perLineKey);
const perLineBill=()=>current({_id:perLine.id});
assert.deepEqual(perLineBill().productItems.map((p:any)=>p.productSellerName),['Seller A','Seller B']);
const perStaff=(staffId:string)=>ledger(perLine.id).filter(r=>r.staffId===staffId).reduce((n,r)=>n+r.amount,0);
const firstPayment={invoiceId:perLine.id,amount:599,method:'CASH',receivedConfirmation:true};
const multiRollback=clone(state);fail='SaleCommission:'+sellerB._id;
await assert.rejects(call('payment',firstPayment),/INJECTED_SaleCommission/);fail='';assert.deepEqual(state,multiRollback);
const firstPaymentKey=randomUUID();await call('payment',firstPayment,firstPaymentKey);await call('payment',firstPayment,firstPaymentKey);
assert.equal(total(perLine.id),29);
await call('payment',{...firstPayment,amount:2401});
assert.equal(total(perLine.id),150);assert.equal(perStaff(sellerA._id),50);assert.equal(perStaff(sellerB._id),100);
assert.equal(state.Payroll.find(r=>r._id===draftA.id).total,1000050);
assert.equal(state.Payroll.find(r=>r._id===draftB.id).total,1000100);
assert.ok(ledger(perLine.id).every(r=>r.productItems.every((p:any)=>p.productId===(r.staffId===sellerA._id?product._id:secondProduct._id))));
const {invoiceContentContext}=await import('../src/lib/invoice-content');
const edit=await invoiceContentContext(spaId,doc('Invoice',perLineBill()),{fixture:true} as any);
const sellerChange={...payload(perLineBill(),'CORRECT',3000),content:{productItems:edit.client.productItems.map((row:any)=>({...row,productSellerId:sellerB._id}))}};
const sellerPreview=await call('previewInvoiceAdjustment',sellerChange);
const sellerApply={...sellerChange,confirmed:true,expectedPreview:sellerPreview.previewToken};
const correctionKey=randomUUID();await call('applyInvoiceAdjustment',sellerApply,correctionKey);await call('applyInvoiceAdjustment',sellerApply,correctionKey);
assert.equal(perStaff(sellerA._id),0);assert.equal(perStaff(sellerB._id),150);assert.equal(total(perLine.id),150);
assert.ok(perLineBill().productItems.every((p:any)=>p.productSellerName==='Seller B'));
assert.equal(state.Payroll.find(r=>r._id===draftA.id).total,1000000);
assert.equal(state.Payroll.find(r=>r._id===draftB.id).total,1000150);
const locked=state.Payroll.find(r=>r._id===draftB.id);locked.status='APPROVED';
for(const ledgerId of locked.saleCommissionIds){const row=ledger(perLine.id).find((entry:any)=>String(entry._id)===String(ledgerId));assert.ok(row,`Missing SaleCommission ledger ${ledgerId} in locked payroll snapshot`);row.payrollId=locked._id;}
const lockedSnapshot=clone(locked);
const reversal=state.Payment.find(r=>r.invoiceId===perLine.id&&r.amount===2401);
await call('reverseCash',{id:reversal.receiptId,reason:'Synthetic incorrect receipt'});
assert.equal(total(perLine.id),29);assert.deepEqual(state.Payroll.find(r=>r._id===locked._id),lockedSnapshot);
assert.ok(ledger(perLine.id).filter(r=>r.amount<0&&r.staffId===sellerB._id).some(r=>spaDay(new Date(r.earnedAt)).slice(0,7)>locked.month));
const voidRequest=await commit(payload(perLineBill(),'VOID',0));
await call('applyInvoiceAdjustment',voidRequest.data,voidRequest.key);
assert.equal(total(perLine.id),0);assert.deepEqual(state.Payroll.find(r=>r._id===locked._id),lockedSnapshot);

// Two performers are stored in selection order; only the first earns the fixed commission.
const duoService=add(Service,{name:'Duo service',commission:1234,price:10000,active:true});
const duo=await call('serviceInvoice',{customerId:customer,items:[{serviceId:duoService._id,total:10000,performerId:sellerA._id,performerIds:[sellerA._id,sellerB._id]}]});
const duoBill=current({_id:duo.id});
assert.deepEqual(duoBill.serviceItems[0].performerIds,[sellerA._id,sellerB._id]);
assert.deepEqual(duoBill.serviceItems[0].performerNames,['Seller A','Seller B']);
const duoLedger=state.InvoiceLineCommission.filter(r=>r.invoiceId===duo.id);
assert.equal(duoLedger.length,1);assert.equal(duoLedger[0].staffId,sellerA._id);assert.equal(duoLedger[0].amount,1234);
const duoContext=await invoiceContentContext(spaId,doc('Invoice',duoBill),{fixture:true} as any);
const duoEdit={...payload(duoBill,'CORRECT',10000),content:{serviceItems:duoContext.client.serviceItems.map((row:any)=>({...row,performerIds:[sellerA._id]}))}};
const duoPreview=await call('previewInvoiceAdjustment',duoEdit);
await call('applyInvoiceAdjustment',{...duoEdit,confirmed:true,expectedPreview:duoPreview.previewToken});
assert.deepEqual(current({_id:duo.id}).serviceItems[0].performerNames,['Seller A']);
assert.equal(state.InvoiceLineCommission.filter(r=>r.invoiceId===duo.id).reduce((n,r)=>n+r.amount,0),1234);
await assert.rejects(call('serviceInvoice',{customerId:customer,items:[{serviceId:duoService._id,performerIds:[sellerA._id,sellerA._id]}]}));
const foreignPerformer=add(User,{spaId:id(),name:'Foreign',role:'STAFF',active:true});
await assert.rejects(call('serviceInvoice',{customerId:customer,items:[{serviceId:duoService._id,performerIds:[sellerA._id,foreignPerformer._id]}]}),(e:any)=>e.status===404);

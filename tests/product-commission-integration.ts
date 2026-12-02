import {withFixtureProductSeller} from './product-seller-input';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import mongoose from 'mongoose';
import {Spa,User,Control,Customer,Service,PackageTemplate,Product,Invoice,Payment,SaleCommission,Payroll,InvoiceLineCommission,Audit,Idempotency,CashEntry} from '../src/lib/models';
import {operate} from '../src/lib/operations';
import {readPayroll,payrollQuery} from '../src/lib/payroll-read';
import {commissionExport} from '../src/lib/export-read';
import {readReport} from '../src/lib/report-read';
import {workspaceQuery} from '../src/lib/workspace-query';
import {spaDay} from '../src/lib/rules';
import {readInvoice} from '../src/lib/invoice-read';

// Only invoked by the integration harness after its spacare_test safety checks.
export async function productCommissionIntegration(extraSpaIds:mongoose.Types.ObjectId[]) {
  const spa=await Spa.create({name:'Synthetic product commission'});extraSpaIds.push(spa._id);
  const spaId=spa._id;
  const owner=await User.create({spaId,name:'Owner',role:'OWNER',active:true,passwordHash:'unused synthetic hash'});
  const staff=await User.create({spaId,name:'Seller snapshot',role:'STAFF',cashier:true,active:true,passwordHash:'unused synthetic hash',baseSalary:1000});
  const actor={spaId:String(spaId),id:String(owner._id),name:owner.name,role:'OWNER' as const,cashier:true};
  const seller={...actor,id:String(staff._id),name:staff.name,role:'STAFF' as const};
  const call=(action:string,data:any,key=randomUUID())=>operate(actor,action,withFixtureProductSeller(action,data,actor.id),key);
  await Control.create({spaId});
  const customer=await Customer.create({spaId,name:'Synthetic customer',phone:'0900000000'});
  const customerId=String(customer._id),day=spaDay(),month=day.slice(0,7);
  const service=await Service.create({spaId,name:'Service',price:600,commission:7,active:true});
  const template=await PackageTemplate.create({spaId,serviceId:service._id,name:'Package',price:600,totalSessions:3,packageType:'SESSIONS',active:true});
  const products=[];
  for(let i=0;i<2;i++)products.push(await Product.create({spaId,name:'Product snapshot '+i,sku:'PC'+i,unit:'bottle',price:200,stock:100,active:true}));
  const items=products.map(p=>({productId:String(p._id),quantity:1,unitPrice:200}));
  const pay=(amount:number)=>({amount,method:'CASH',receivedOn:day,receivedConfirmation:true});
  const sum=async(invoiceId:string,category='PRODUCT_SALE')=>(await SaleCommission.find({spaId,invoiceId,category}).lean()).reduce((n,r)=>n+r.amount,0);
  await call('openDay',{day,opening:0});
  const sale=await operate(actor,'productInvoice',{customerId,items,productSellerId:seller.id},randomUUID());
  const created=(await Invoice.findOne({spaId,_id:sale.id}).lean())!;
  assert.equal(String(created.createdBy),actor.id);assert.equal(String(created.productSellerId),seller.id);
  await assert.rejects(operate(actor,'productInvoice',{customerId,items},randomUUID()),/Chọn nhân viên bán sản phẩm/);
  await Product.updateOne({spaId,_id:products[0]._id},{$set:{name:'Renamed product'}});
  await User.updateOne({spaId,_id:staff._id},{$set:{name:'Renamed seller'}});
  const key=randomUUID(),payment={invoiceId:sale.id,...pay(19)};
  await Promise.all([call('payment',payment,key),call('payment',payment,key)]);
  assert.equal(await Payment.countDocuments({spaId,invoiceId:sale.id}),1);assert.equal(await sum(sale.id),0);
  await call('payment',{invoiceId:sale.id,...pay(381)});assert.equal(await sum(sale.id),20);
  const rows=await SaleCommission.find({spaId,invoiceId:sale.id,category:'PRODUCT_SALE'}).lean();
  assert.equal(rows[0].staffName,'Seller snapshot');assert.equal(rows[0].productItems[0].name,'Product snapshot 0');assert.equal(rows[0].serviceId,undefined);
  const mixed=await call('checkout',{customerId,actions:[{action:'productInvoice',data:{items}},{action:'sellPackage',data:{templateId:String(template._id)}}],payments:[pay(1000)]});
  assert.equal(await sum(mixed.id),20);assert.equal(await sum(mixed.id,'PACKAGE_SALE'),30);
  const serviceSale=await call('serviceInvoice',{customerId,items:[{serviceId:String(service._id),performerId:String(staff._id)}],additionalProducts:items,discount:{type:'PERCENT',value:10},payments:[pay(900)]});
  assert.equal(await sum(serviceSale.id),18);
  assert.equal((await InvoiceLineCommission.findOne({spaId,invoiceId:serviceSale.id}))!.amount,7);
  const salary=await readPayroll(actor,payrollQuery(new URLSearchParams({month,view:'salary',employee:String(staff._id)})));
  assert.equal(salary.rows[0].saleCommissionTotal,20);
  const commission=await readPayroll(seller,payrollQuery(new URLSearchParams({month,view:'commission'})));
  assert.equal(commission.summary.productCommission,20);
  const exported=await commissionExport(seller,month,'');
  assert.ok(exported.tables[1].rows.some(row=>String(row[2]).includes('Bán sản phẩm · 5%: Product snapshot 0')));
  const report=await readReport(actor,workspaceQuery(new URLSearchParams({section:'reports',from:day,to:day})));
  assert.equal(report.employees.find((r:any)=>String(r._id)===String(staff._id))?.saleCommission,20);
  // Payroll approval/settlement and later negative compensation use the existing IDs.
  const draft=await call('savePayroll',{staffId:String(staff._id),month,bonus:0,deductions:0,advance:0,note:'Synthetic'});
  const saved=(await Payroll.findOne({spaId,_id:draft.id}))!;
  assert.equal(saved.saleCommissionTotal,20);
  await call('approvePayroll',{id:draft.id,expectedTotal:saved.total});
  const locked=JSON.stringify(await Payroll.findOne({spaId,_id:draft.id}).lean());
  const bill=(await Invoice.findOne({spaId,_id:sale.id}))!;
  const input={id:sale.id,expectedUpdatedAt:bill.updatedAt.toISOString(),mode:'VOID',total:0,reason:'Synthetic void',stockHandling:'KEEP_OUT'};
  const preview=await call('previewInvoiceAdjustment',input);
  await call('applyInvoiceAdjustment',{...input,confirmed:true,expectedPreview:preview.previewToken});
  assert.equal(await sum(sale.id),0);assert.equal(JSON.stringify(await Payroll.findOne({spaId,_id:draft.id}).lean()),locked);
  const compensation=(await SaleCommission.findOne({spaId,invoiceId:sale.id,sourceType:'PRODUCT_INVOICE_ADJUSTMENT'}))!;
  assert.ok(spaDay(compensation.earnedAt).slice(0,7)>month);
  // Metadata-only correction after a refund must persist the transition from
  // legacy gross paid to net paid before collecting the outstanding balance.
  await call('refundPackage',{invoiceId:mixed.id,amount:100,exceptionApproved:true,method:'CASH',receivedConfirmation:true,reason:'Synthetic refund before metadata correction'});
  const refunded=(await Invoice.findOne({spaId,_id:mixed.id}))!;
  const metadataInput={id:mixed.id,expectedUpdatedAt:refunded.updatedAt.toISOString(),mode:'CORRECT',total:refunded.total,
    content:{description:'Synthetic corrected description'},reason:'Synthetic metadata after refund'};
  const metadataPreview=await call('previewInvoiceAdjustment',metadataInput);
  const adjustmentKey=randomUUID(),adjustmentData={...metadataInput,confirmed:true,expectedPreview:metadataPreview.previewToken};
  const adjusted=await call('applyInvoiceAdjustment',adjustmentData,adjustmentKey);
  assert.deepEqual(await call('applyInvoiceAdjustment',adjustmentData,adjustmentKey),adjusted);
  const receiptKey=randomUUID(),receiptData={invoiceId:mixed.id,...pay(100)};
  const receipt=await call('payment',receiptData,receiptKey);
  assert.deepEqual(await call('payment',receiptData,receiptKey),receipt);
  assert.equal(await sum(mixed.id),20);assert.equal(await sum(mixed.id,'PACKAGE_SALE'),30);
  assert.equal((await Invoice.findOne({spaId,_id:mixed.id}))!.financialRevision,1);
  const lateSingle=await call('sellPackage',{customerId,templateId:String(template._id),sellerId:seller.id});
  await call('payment',{invoiceId:lateSingle.invoiceId,...pay(600)});
  await call('refundPackage',{invoiceId:lateSingle.invoiceId,amount:100,exceptionApproved:true,method:'CASH',receivedConfirmation:true,reason:'Synthetic single settled-period refund'});
  const singleRows=await SaleCommission.find({spaId,invoiceId:lateSingle.invoiceId,category:'PACKAGE_SALE'}).lean();
  assert.equal(singleRows.reduce((n,r)=>n+r.amount,0),25);
  assert.equal(singleRows.length,2);
  assert.ok(singleRows.every(r=>spaDay(r.earnedAt).slice(0,7)===month));
  const latePackage=await call('sellPackage',{customerId,templateId:String(template._id),participantIds:[seller.id,actor.id]});
  await call('payment',{invoiceId:latePackage.invoiceId,...pay(600)});
  await call('refundPackage',{invoiceId:latePackage.invoiceId,amount:100,exceptionApproved:true,method:'CASH',receivedConfirmation:true,reason:'Synthetic settled-period package refund'});
  const {SharedSaleCommission}=await import('../src/lib/models');
  const lateRows=await SharedSaleCommission.find({spaId,invoiceId:latePackage.invoiceId}).lean();
  assert.equal(lateRows.reduce((n,r)=>n+r.amount,0),25);
  assert.ok(lateRows.filter(r=>String(r.staffId)===seller.id).every(r=>spaDay(r.earnedAt).slice(0,7)===month));
  assert.equal(JSON.stringify(await Payroll.findOne({spaId,_id:draft.id}).lean()),locked);
  // Explicit release acceptance: 50,000 VND, selected seller != invoice creator,
  // one receipt/ledger on retry, and exactly one contribution to reports/payroll.
  const releaseSeller=await User.create({spaId,name:'Release selected seller',role:'STAFF',active:true,passwordHash:'unused synthetic hash'});
  const beforeStock=(await Product.findOne({spaId,_id:products[0]._id}))!.stock;
  const releaseBill=await call('productInvoice',{customerId,productSellerId:String(releaseSeller._id),items:[{productId:String(products[0]._id),quantity:1,unitPrice:50000}]});
  const releaseKey=randomUUID(),releasePayment={invoiceId:releaseBill.id,...pay(50000)};
  await call('payment',releasePayment,releaseKey);await call('payment',releasePayment,releaseKey);
  assert.equal(await sum(releaseBill.id),2500);
  assert.equal(await SaleCommission.countDocuments({spaId,invoiceId:releaseBill.id,category:'PRODUCT_SALE'}),1);
  assert.equal(await Payment.countDocuments({spaId,invoiceId:releaseBill.id}),1);
  const detail=await readInvoice(actor,releaseBill.id);
  assert.equal(detail.invoice.total,50000);assert.equal(detail.invoice.paid,50000);
  assert.equal(String(detail.invoice.createdBy),actor.id);
  assert.equal(String(detail.invoice.productSellerId),String(releaseSeller._id));
  assert.equal(detail.invoice.productSellerName,'Release selected seller');
  const releaseReport=await readReport(actor,workspaceQuery(new URLSearchParams({section:'reports',from:day,to:day})));
  assert.equal(releaseReport.employees.find((row:any)=>String(row._id)===String(releaseSeller._id))?.saleCommission,2500);
  const releasePayroll=await readPayroll(actor,payrollQuery(new URLSearchParams({month,view:'commission',employee:String(releaseSeller._id)})));
  assert.equal(releasePayroll.summary.productCommission,2500);assert.equal(releasePayroll.summary.saleCommission,2500);
  const releaseExport=await commissionExport(actor,month,String(releaseSeller._id));
  assert.equal(releaseExport.tables[0].rows.at(-1)?.[2],'2.500 đ');
  const releaseReceipt=(await Payment.findOne({spaId,invoiceId:releaseBill.id}))!;
  const reverseKey=randomUUID(),reverseData={id:String(releaseReceipt.receiptId),reason:'Synthetic release reversal'};
  await call('reverseCash',reverseData,reverseKey);await call('reverseCash',reverseData,reverseKey);
  assert.equal(await sum(releaseBill.id),0);
  assert.equal((await Product.findOne({spaId,_id:products[0]._id}))!.stock,beforeStock-1);

  const sellerA=await User.create({spaId,name:'Line seller A',role:'STAFF',active:true,passwordHash:'synthetic unused',baseSalary:1000000});
  const sellerB=await User.create({spaId,name:'Line seller B',role:'STAFF',active:true,passwordHash:'synthetic unused',baseSalary:1000000});
  const draftA=await call('savePayroll',{staffId:String(sellerA._id),month,baseSalary:1000000});
  const draftB=await call('savePayroll',{staffId:String(sellerB._id),month,baseSalary:1000000});
  const draftBefore=(await Payroll.findOne({spaId,_id:draftA.id}).lean())!;
  const immutableDraftFields={_id:draftBefore._id,spaId:draftBefore.spaId,createdAt:draftBefore.createdAt};
  const multiPeople=await call('productInvoice',{customerId,items:[
    {productId:String(products[0]._id),quantity:1,unitPrice:1000,productSellerId:String(sellerA._id)},
    {productId:String(products[1]._id),quantity:1,unitPrice:2000,productSellerId:String(sellerB._id)},
  ]});
  const multiPay={invoiceId:multiPeople.id,...pay(3000)},multiKey=randomUUID();
  // Fail after the DRAFT has been saved, and verify the whole funding/ledger/
  // payroll/idempotency transaction rolls back, including timestamps.
  const snapshot=async()=>{
    const rows:any={};
    for(const model of [Invoice,Payment,CashEntry,SaleCommission,Payroll,Audit,Idempotency])rows[model.modelName]=await model.find({spaId}).sort({_id:1}).lean();
    return rows;
  };
  const beforeFailure=await snapshot(),originalAuditCreate=Audit.create;
  (Audit as any).create=async function(...args:any[]){
    if(args[0]?.[0]?.action==='recalculateDraftPayroll')throw new Error('INJECTED_DRAFT_AUDIT');
    return (originalAuditCreate as any).apply(this,args);
  };
  try { await assert.rejects(call('payment',multiPay,multiKey),/INJECTED_DRAFT_AUDIT/); }
  finally { Audit.create=originalAuditCreate; }
  assert.deepEqual(await snapshot(),beforeFailure);
  await call('payment',multiPay,multiKey);await call('payment',multiPay,multiKey);
  assert.equal(await sum(multiPeople.id),150);
  assert.equal((await Payroll.findOne({spaId,_id:draftA.id}))!.total,1000050);
  assert.equal((await Payroll.findOne({spaId,_id:draftB.id}))!.total,1000100);
  const draftAfter=(await Payroll.findOne({spaId,_id:draftA.id}).lean())!;
  assert.deepEqual({_id:draftAfter._id,spaId:draftAfter.spaId,createdAt:draftAfter.createdAt},immutableDraftFields);
  assert.ok(draftAfter.updatedAt>=draftBefore.updatedAt);
  const multiDetail=await readInvoice(actor,multiPeople.id);
  assert.deepEqual(multiDetail.invoice.productItems?.map((line:any)=>line.productSellerName),['Line seller A','Line seller B']);
  const duo=await call('serviceInvoice',{customerId,items:[{serviceId:String(service._id),total:600,
    performerId:String(sellerA._id),performerIds:[String(sellerA._id),String(sellerB._id)]}]});
  assert.equal((await readInvoice(actor,duo.id)).invoice.serviceItems?.[0].performerName,'Line seller A, Line seller B');
  const duoRows=await InvoiceLineCommission.find({spaId,invoiceId:duo.id}).lean();
  assert.equal(duoRows.length,1);assert.equal(String(duoRows[0].staffId),String(sellerA._id));assert.equal(duoRows[0].amount,7);
  assert.deepEqual((await Payroll.findOne({spaId,_id:draftA.id}).lean())!.createdAt,immutableDraftFields.createdAt);
}

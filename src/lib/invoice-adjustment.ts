import {productCommissionSourceId} from './product-commission';
import {invoiceCommissionDate, moveInvoiceCommissionPeriod} from './commission-business-date';
import {nextOpenPayrollMonth} from './commission-period';
import {settledCommissionLedgerIdSet} from './commission-settlement';
import {productCommissionShares} from './product-commission-rules';
import mongoose, {type ClientSession} from 'mongoose';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {Actor} from './auth';
import {Allocation, Appointment, Audit, CashCard, CashCardUse, CashEntry, Commission, Customer, Day, Deposit, Invoice, InvoiceAdjustment, InvoiceLineCommission, Payment, Payroll, Product, SaleCommission, Service, SharedSaleCommission, StockMovement, Treatment, TreatmentUse, TreatmentUseAdjustment, User} from './models';
import {adjustmentBalance, invoiceAdjustmentInput, invoiceAdjustmentRefundInput} from './invoice-adjustment-rules';
import {dayBounds, ensure, invoiceState, paymentEvidence, spaDay} from './rules';
import {stockBalance} from './product-rules';
import {monthBounds} from './payroll-rules';
import {sharedCommissionDeltas} from './sale-commission';
import {prepareInvoiceContent,applyInvoiceContent} from './invoice-content';
import {contentEqual} from './invoice-content-rules';
import {prepareMistakenReceipts,applyMistakenReceipts} from './invoice-void-receipts';
import {checkTreatmentUseReturnEligibility,normalizeAdjustmentSnapshot,verifiedTreatmentUseCount} from './treatment-use-adjustment-rules';

type Input=z.infer<typeof invoiceAdjustmentInput>;
const copy=(row:any)=>row.toObject();
const sum=(rows:any[],field:string)=>rows.reduce((n,row)=>n+(row[field]||0),0);

// Invoked only after operate has revalidated the active OWNER and acquired Control.
export async function adjustInvoice(actor:Actor,d:Input,session:ClientSession,commit:boolean) {
  ensure(actor.role==='OWNER','Chỉ chủ spa được xử lý hóa đơn.',403);
  const scope={spaId:actor.spaId};
  const get=async(model:mongoose.Model<any>,id:unknown)=>{
    const row=await model.findOne({...scope,_id:id}).session(session);
    ensure(row,'Không tìm thấy tham chiếu trong spa này.',404);return row;
  };
  const invoice=await get(Invoice,d.id);
  const wasCancelled=invoice.status==='CANCELLED';
  ensure(!wasCancelled||(d.mode==='VOID'&&!!d.mistakenPaymentIds?.length),'Hóa đơn đã hủy: chỉ xử lý khoản thu nhập nhầm còn lại.',409);
  if(wasCancelled)ensure(d.stockHandling===undefined&&d.entitlementHandling===undefined&&d.giftHandling===undefined,'Hóa đơn đã hủy: không xử lý lại kho, gói hoặc quà.',409);
  ensure(invoice.updatedAt.toISOString()===d.expectedUpdatedAt,'Hóa đơn đã thay đổi. Tải lại và đối chiếu lại.',409);
  await get(Customer,invoice.customerId);
  if(invoice.financialRevision)ensure(await InvoiceAdjustment.exists({...scope,_id:invoice.lastAdjustmentId,invoiceId:invoice._id,customerId:invoice.customerId}).session(session),'Chuỗi chứng từ điều chỉnh không thuộc hóa đơn/khách hiện tại.',409);
  for(const serviceId of new Set([invoice.serviceId,...(invoice.packageItems||[]).map((line:any)=>line.serviceId)].filter(Boolean).map(String)))await get(Service,serviceId);
  ensure(!invoice.openingBalance,'Chứng từ chuyển số dư chưa có đủ nguồn tiền gốc để điều chỉnh tài chính.',409);
  const before=copy(invoice),newTotal=d.mode==='VOID'?0:d.total;
  const content=d.content?await prepareInvoiceContent(actor.spaId,invoice,d.content,newTotal,session,d.issuedOn||spaDay(invoice.createdAt)):undefined;
  if(content?.serviceCorrections.length)ensure(d.mode==='CORRECT'&&d.total===invoice.total&&!d.paid&&!d.receiptCorrections&&(!d.issuedOn||d.issuedOn===spaDay(invoice.createdAt)),'Đính chính dịch vụ/KTV không thay đổi tổng tiền, khoản thu hoặc ngày hóa đơn.',409);
  ensure(d.mode==='VOID'||invoice.kind!=='GIFT'||newTotal===invoice.total,'Hóa đơn quà tặng luôn giữ giá gốc; không được điều chỉnh tổng tiền.',409);
  const oldDay=spaDay(invoice.createdAt),dateChanged=!!d.issuedOn&&d.issuedOn!==oldDay;
  if(d.issuedOn){
    ensure(d.issuedOn<=spaDay(),'Không nhập hóa đơn ngày tương lai.');
    if(dateChanged)for(const day of new Set([oldDay,d.issuedOn]))ensure(!await Day.exists({...scope,day,status:'CLOSED'}).session(session),'Ngày '+day+' đã chốt sổ. Chủ spa cần mở lại trước khi sửa ngày hóa đơn.',409);
  }
  const correctedDate=dateChanged?new Date(d.issuedOn+'T12:00:00+07:00'):undefined;
  const gifts=await Invoice.find({...scope,giftOfInvoiceId:invoice._id}).session(session);
  const family=[invoice,...gifts],ids=family.map(r=>r._id);
  ensure(family.every(row=>String(row.customerId)===String(invoice.customerId)),'Chứng từ quà không cùng khách.',409);
  const plans=await Treatment.find({...scope,invoiceId:{$in:ids}}).session(session);
  ensure(plans.every(p=>String(p.customerId)===String(invoice.customerId)),'Gói không cùng khách.',409);
  const treatmentUseAdjustments:any[]=[];
  const returnUseEvidence:any[]=[];
  if(d.returnUseIds?.length){
    ensure(d.mode==='VOID'&&!wasCancelled&&d.unperformedConfirmed===true,'Chỉ OWNER được xác nhận chưa thực hiện khi vô hiệu hóa hóa đơn lần đầu.',409);
    const packagePlans=plans.filter(plan=>String(plan.invoiceId)===String(invoice._id));
    const planIds=packagePlans.map(plan=>plan._id);
    const uses=await TreatmentUse.find({...scope,treatmentId:{$in:planIds}}).select('_id spaId customerId treatmentId sessionNumber method evidenceReference signatureDigest signature appointmentId confirmationUseId checkoutInvoiceId performedAt performedBy snapshot').sort({_id:1}).session(session).lean();
    const adjustmentRows=await TreatmentUseAdjustment.find({...scope,treatmentId:{$in:planIds}}).session(session).lean();
    const selected=await TreatmentUse.find({...scope,_id:{$in:d.returnUseIds}}).select('_id spaId customerId treatmentId sessionNumber method evidenceReference signatureDigest signature appointmentId confirmationUseId checkoutInvoiceId performedAt performedBy snapshot').session(session).lean();
    ensure(selected.length===d.returnUseIds.length,'Một hoặc nhiều lượt sử dụng không tồn tại trong spa này; tải lại và đối soát.',409);
    const useById=new Map(uses.map(use=>[String(use._id),use]));
    const planById=new Map(packagePlans.map(plan=>[String(plan._id),plan]));
    for(const use of selected){
      const plan=planById.get(String(use.treatmentId));
      ensure(plan&&useById.has(String(use._id)),'Lượt sử dụng không thuộc gói bán trên hóa đơn này.',409);
      ensure(!adjustmentRows.some(row=>String(row.treatmentUseId)===String(use._id)),'Lượt sử dụng này đã được hoàn buổi trước đó.',409);
      ensure(use.method==='STAFF_RECORDED'&&!use.signatureDigest&&!use.evidenceReference,
        'Lượt có chữ ký hoặc bằng chứng dịch vụ; không thể hoàn theo quy trình thông thường.',409);
      const invoiceEvidence=await checkTreatmentUseReturnEligibility(actor.spaId,use,session);
      ensure(false,invoiceEvidence.blockedReason,409);
      if(use.confirmationUseId){
        const confirmation=await TreatmentUse.findOne({...scope,_id:use.confirmationUseId}).select('signatureDigest method').session(session).lean();
        ensure(confirmation&&confirmation.method==='STAFF_RECORDED'&&!confirmation.signatureDigest,
          'Lượt xác nhận dùng chung có chữ ký hoặc thiếu dữ liệu; cần đối soát riêng.',409);
      }
    }
    for(const plan of packagePlans){
      const selectedForPlan=selected.filter(use=>String(use.treatmentId)===String(plan._id));
      if(!selectedForPlan.length)continue;
      ensure(['ACTIVE','COMPLETED','PAUSED'].includes(plan.status),'Trạng thái liệu trình không đủ căn cứ hoàn buổi; OWNER cần đối soát riêng.',409);
      const planUses=uses.filter(use=>String(use.treatmentId)===String(plan._id));
      const planAdjustments=adjustmentRows.filter(row=>String(row.treatmentId)===String(plan._id));
      const effectiveBefore=verifiedTreatmentUseCount(plan,planUses,planAdjustments);
      ensure(selectedForPlan.length<=effectiveBefore,'Số lượt chọn hoàn vượt số lượt sử dụng hiệu lực.',409);
      const beforeCounters=normalizeAdjustmentSnapshot({remaining:plan.remaining,usedSessions:plan.usedSessions,status:plan.status,effectiveUses:effectiveBefore});
      const afterCounters=normalizeAdjustmentSnapshot({remaining:plan.packageType==='SESSIONS'?plan.remaining!+selectedForPlan.length:plan.remaining,
        usedSessions:plan.usedSessions===undefined?undefined:plan.usedSessions-selectedForPlan.length,
        status:plan.status==='COMPLETED'?'ACTIVE':plan.status,effectiveUses:effectiveBefore-selectedForPlan.length});
      if(plan.packageType==='TIME'){
        ensure(Number.isSafeInteger(afterCounters.usedSessions)&&afterCounters.usedSessions!>=0,
          'Counter TIME sau điều chỉnh không hợp lệ; OWNER cần đối soát riêng.',409);
      }else ensure(afterCounters.remaining!<=plan.totalSessions!,'Hoàn buổi sẽ vượt quota ban đầu; OWNER cần đối soát riêng.',409);
      treatmentUseAdjustments.push(...selectedForPlan.map(use=>({treatmentUseId:use._id,treatmentId:plan._id,packageName:plan.name,
        before:beforeCounters,after:afterCounters})));
      plan.remaining=afterCounters.remaining;
      if(afterCounters.usedSessions!==undefined)plan.usedSessions=afterCounters.usedSessions;
      plan.status=afterCounters.status;
    }
  }
  const giftCards=await CashCard.find({...scope,sourceInvoiceId:invoice._id}).session(session);
  ensure(giftCards.every(c=>String(c.customerId)===String(invoice.customerId)),'Thẻ tặng không cùng khách.',409);
  const allocations=await Allocation.find({...scope,invoiceId:invoice._id,reversed:false}).sort({_id:1}).session(session);
  const cardUses=await CashCardUse.find({...scope,invoiceId:invoice._id,reversedAt:{$exists:false}}).sort({_id:1}).session(session);
  const payments=await Payment.find({...scope,invoiceId:invoice._id,reversed:false}).session(session);
  const receipts=[];
  for(const payment of payments){
    const receipt=await get(CashEntry,payment.receiptId);
    ensure(!receipt.reversed && receipt.kind==='PAYMENT' && receipt.direction==='IN' && receipt.amount===payment.amount && String(receipt.customerId)===String(invoice.customerId),'Khoản thu gốc không khớp; cần đối soát.',409);
    // Never infer a missing transaction date from the invoice or today's date.
    ensure(typeof receipt.day==='string' && /^\d{4}-\d{2}-\d{2}$/.test(receipt.day),'Khoản thu thiếu ngày giao dịch thực tế; cần xác minh trước khi sửa hóa đơn.',409);
    try{dayBounds(receipt.day);}catch{ensure(false,'Ngày giao dịch khoản thu không hợp lệ; cần xác minh trước khi sửa hóa đơn.',409);}
    ensure(!await Payment.exists({...scope,receiptId:receipt._id,_id:{$ne:payment._id}}).session(session),'Phiếu thu được nhiều khoản thanh toán tham chiếu; cần đối soát.',409);
    ensure(!await CashEntry.exists({...scope,originalId:receipt._id}).session(session),'Phiếu thu đã có chứng từ đảo; cần đối soát.',409);
    receipts.push(receipt);
  }
  const deposits=[];for(const a of allocations){const source=await get(Deposit,a.depositId);ensure(String(source.customerId)===String(invoice.customerId),'Cọc không cùng khách.',409);deposits.push(source);}
  const cards=[];for(const use of cardUses){const source=await get(CashCard,use.cardId);ensure(String(source.customerId)===String(invoice.customerId),'Thẻ không cùng khách.',409);cards.push(source);}
  const available=(row:any)=>{const value=row.amount-(row.adjustmentReturned||0);ensure(Number.isSafeInteger(value)&&value>=0,'Nguồn thanh toán đã điều chỉnh không hợp lệ.',409);return value;};
  const giftIds=gifts.map(gift=>gift._id);
  const giftPayments=giftIds.length?await Payment.find({...scope,invoiceId:{$in:giftIds},reversed:false}).sort({_id:1}).session(session):[];
  const giftAllocations=giftIds.length?await Allocation.find({...scope,invoiceId:{$in:giftIds},reversed:false}).sort({_id:1}).session(session):[];
  const giftCardUses=giftIds.length?await CashCardUse.find({...scope,invoiceId:{$in:giftIds},reversedAt:{$exists:false}}).sort({_id:1}).session(session):[];
  const giftReceipts=[],giftDeposits=[],giftCardSources=[];
  const giftFunding=[];
  for(const gift of gifts){
    const childPayments=giftPayments.filter(payment=>String(payment.invoiceId)===String(gift._id));
    const childAllocations=giftAllocations.filter(allocation=>String(allocation.invoiceId)===String(gift._id));
    const childCardUses=giftCardUses.filter(use=>String(use.invoiceId)===String(gift._id));
    for(const payment of childPayments){
      const receipt=await get(CashEntry,payment.receiptId);
      ensure(!receipt.reversed&&receipt.kind==='PAYMENT'&&receipt.direction==='IN'&&receipt.amount===payment.amount&&String(receipt.customerId)===String(gift.customerId),'Nguồn thu của hóa đơn quà không khớp; cần đối soát.',409);
      ensure(!await Payment.exists({...scope,receiptId:receipt._id,_id:{$ne:payment._id}}).session(session),'Phiếu thu của hóa đơn quà được dùng chung; cần đối soát.',409);
      ensure(!await CashEntry.exists({...scope,originalId:receipt._id}).session(session),'Phiếu thu của hóa đơn quà đã có chứng từ đảo; cần đối soát.',409);
      giftReceipts.push(receipt);
    }
    const childDeposits=[],childCards=[];
    for(const allocation of childAllocations){
      const source=await get(Deposit,allocation.depositId);
      ensure(String(source.customerId)===String(gift.customerId),'Cọc của hóa đơn quà không cùng khách.',409);
      childDeposits.push(source);giftDeposits.push(source);
    }
    for(const use of childCardUses){
      const source=await get(CashCard,use.cardId);
      ensure(String(source.customerId)===String(gift.customerId),'Thẻ của hóa đơn quà không cùng khách.',409);
      childCards.push(source);giftCardSources.push(source);
    }
    const sourceTotal=sum(childPayments,'amount')+childAllocations.reduce((n,row)=>n+available(row),0)+childCardUses.reduce((n,row)=>n+available(row),0)-(gift.refunded||0);
    const amountToResolve=gift.paid+(gift.adjustmentCredit||0)-(gift.financialRevision?0:(gift.refunded||0));
    ensure(amountToResolve>=0&&sourceTotal===amountToResolve,'Nguồn tiền của hóa đơn quà không khớp số đã thu/chờ xử lý/đã hoàn; cần đối soát trước.',409);
    if(d.mode==='VOID'&&d.giftHandling==='REVOKE_UNUSED')ensure(amountToResolve===0,'Hóa đơn quà còn tiền đã thu hoặc đang chờ xử lý/hoàn. Chọn giữ quà hoặc đối soát/hoàn tiền riêng trước khi thu hồi.',409);
    giftFunding.push({invoice:copy(gift),payments:childPayments.map(copy),receipts:giftReceipts.filter(receipt=>childPayments.some(payment=>String(payment.receiptId)===String(receipt._id))).map(copy),
      allocations:childAllocations.map(copy),deposits:childDeposits.map(copy),cardUses:childCardUses.map(copy),cards:childCards.map(copy),amountToResolve});
  }
  const depositBalance=allocations.reduce((n,r)=>n+available(r),0),cardBalance=cardUses.reduce((n,r)=>n+available(r),0);
  const sourceTotal=sum(payments,'amount')+depositBalance+cardBalance-(invoice.refunded||0);
  const funded=invoice.paid+(invoice.adjustmentCredit||0)-(invoice.financialRevision?0:(invoice.refunded||0));
  // Legacy cancellation may have cleared paid without retaining the still-linked direct sources.
  // Reconstruct only from verified Payment/CashEntry, never from the cancelled invoice total.
  const legacyCancelledSources=wasCancelled&&!invoice.financialRevision&&invoice.total===0&&invoice.paid===0&&!invoice.adjustmentCredit&&!invoice.refunded&&!depositBalance&&!cardBalance;
  ensure(sourceTotal===funded||legacyCancelledSources,'Tổng cọc/thẻ/khoản thu trừ hoàn tiền không khớp hóa đơn; cần đối soát nguồn trước. Không thể suy ra số tiền hoặc ngày thực thu từ tổng tiền hóa đơn.',409);
  const mistaken=d.mistakenPaymentIds?.length?await prepareMistakenReceipts(actor.spaId,invoice,d.mistakenPaymentIds,payments,receipts,session):undefined;
  const receiptChanges=[];
  for(const correction of d.receiptCorrections||[]){
    const payment=payments.find(row=>String(row._id)===correction.paymentId);
    ensure(payment,'Khoản thanh toán không còn hợp lệ hoặc không thuộc hóa đơn này.',409);
    const receipt=receipts.find(row=>String(row._id)===String(payment.receiptId))!;
    if(payment.amount===correction.amount&&receipt.day===correction.day)continue;
    ensure(!invoice.activeDocumentId,'Chứng từ đã thay tư vấn cần đối soát riêng trước khi sửa khoản thu.',409);
    ensure(!invoice.refunded,'Hóa đơn đã hoàn tiền cần đối soát riêng trước khi sửa khoản thu gốc.',409);
    ensure(!payment.lineAllocations?.length,'Khoản thu có phân bổ dòng lịch sử cần đối soát riêng trước khi sửa.',409);
    ensure(correction.day<=spaDay(),'Ngày thực nhận không được ở tương lai.');
    for(const day of new Set([receipt.day,correction.day])){
      ensure(await Day.exists({...scope,day,status:'OPEN'}).session(session),'Sổ ngày '+day+' chưa mở hoặc đã chốt. Chưa có quy trình điều chỉnh khoản thu của ngày đã chốt an toàn; không sửa snapshot. Chủ spa cần đối soát và mở lại sổ theo quy trình hiện có.',409);
    }
    receiptChanges.push({paymentId:String(payment._id),receiptId:String(receipt._id),method:receipt.method,
      before:{amount:payment.amount,day:receipt.day},after:{amount:correction.amount,day:correction.day}});
  }
  const receiptDelta=receiptChanges.reduce((total,change)=>total+change.after.amount-change.before.amount,0);
  // The amount field is a checked projection of existing sources, never a payment command.
  const correctedFunding=sourceTotal+receiptDelta;
  if(receiptChanges.length)ensure(correctedFunding>=0&&correctedFunding<=newTotal,'Số tiền đã thanh toán vượt tổng hóa đơn hoặc không hợp lệ. Luồng thu tiền hiện có chặn vượt công nợ; không tự chuyển tiền thừa thành cọc, tiền giữ hộ hoặc khoản thu ngoài sổ.',409);
  let balance:ReturnType<typeof adjustmentBalance>;
  try{balance=mistaken
    ?adjustmentBalance(sourceTotal-mistaken.total,0,0,true,newTotal,depositBalance,cardBalance)
    :receiptChanges.length
    ?adjustmentBalance(correctedFunding,0,0,true,newTotal,depositBalance,cardBalance)
    :adjustmentBalance(invoice.paid,invoice.adjustmentCredit||0,invoice.refunded||0,!!invoice.financialRevision,newTotal,depositBalance,cardBalance);}
  catch(e){ensure(false,(e as Error).message,409);}
  if(d.paid!==undefined)ensure(d.paid===balance!.paid,'Số tiền đã thanh toán phải khớp các khoản thu/cọc/thẻ hợp lệ sau điều chỉnh. Không nhập tổng để tạo khoản thu mới.',409);
  const invoiceMovements=await StockMovement.find({...scope,$or:[{invoiceId:invoice._id},{checkoutInvoiceId:invoice._id}]}).session(session);
  const movements=invoiceMovements.filter(m=>m.direction==='OUT');
  const products=[];for(const movement of movements)products.push(await get(Product,movement.productId));
  if(d.mode==='VOID'&&!wasCancelled){
    ensure(d.stockHandling!=='RETURN'||!(invoice.productId||invoice.productItems?.length)||movements.length>0,'Không có phiếu xuất gốc để nhập bù kho; cần đối soát kho trước.',409);
    ensure(!movements.length || !!d.stockHandling,'Chọn giữ xuất kho hoặc xác nhận đã nhận lại hàng vào kho.');
    ensure(!(plans.some(p=>String(p.invoiceId)===String(invoice._id))||invoice.packageItems?.length) || !!d.entitlementHandling,'Chọn giữ quyền lợi hoặc dừng phần quyền lợi còn lại.');
    ensure(!(gifts.length||giftCards.length) || !!d.giftHandling,'Chọn giữ quà hoặc thu hồi phần quà chưa dùng.');
  }
  const ledgers=[];
  for(const [kind,model] of [['commission',Commission],['line',InvoiceLineCommission],['sale',SaleCommission],['shared',SharedSaleCommission]] as const){
    const rows=await model.find({...scope,invoiceId:invoice._id,cancelledAt:{$exists:false}}).session(session);
    for(const row of rows) ledgers.push({kind,row});
  }
  const serviceGroups=new Map<string,any>(),saleGroups=new Map<string,any>(),productGroups=new Map<string,any>();
  for(const {kind,row} of ledgers){
    await get(User,row.staffId);
    if(row.serviceId)await get(Service,row.serviceId);
    const groups=row.category==='PRODUCT_SALE'?productGroups:row.category==='PACKAGE_SALE'||kind==='sale'||kind==='shared'?saleGroups:serviceGroups,key=String(row.staffId);
    const group=groups.get(key)||{staffId:row.staffId,staffName:row.staffName,serviceId:row.serviceId,amount:0,ids:[]};
    group.amount+=row.amount;group.ids.push(row._id);groups.set(key,group);
  }
  const packageEvidence=!!invoice.packageItems?.length||plans.some(p=>String(p.invoiceId)===String(invoice._id))||saleGroups.size>0;
  const otherLineEvidence=!!invoice.serviceItems?.length||!!invoice.treatmentSessions?.length||!!invoice.productItems?.length||serviceGroups.size>0||movements.length>0;
  const mixedPackageInvoice=packageEvidence&&otherLineEvidence;
  const purePackageInvoice=packageEvidence&&!mixedPackageInvoice;
  if(receiptChanges.length){
    ensure(!mixedPackageInvoice,'Hóa đơn hỗn hợp có gói cần đối soát phân bổ hoa hồng trước khi sửa khoản thu.',409);
    ensure(!purePackageInvoice||!(invoice.packageItems||[]).some((line:any)=>line.sellerId&&String(line.sellerId)!==String(invoice.sellerId)),'Các dòng gói có tư vấn khác nhau cần đối soát hoa hồng trước khi sửa khoản thu.',409);
  }
  if(d.mode==='VOID'&&!wasCancelled&&(packageEvidence||invoice.kind==='PACKAGE'))ensure(!!d.entitlementHandling,'Chọn giữ quyền lợi hoặc dừng phần quyền lợi còn lại.');
  // Fixed performed-service commission changes only on void. Sale commission follows
  // the existing 5% received-money rule and cumulative equal-share rounding.
  const salePool=[...saleGroups.values()].reduce((n,g)=>n+g.amount,0);
  ensure(d.mode==='VOID'||!mixedPackageInvoice||newTotal===invoice.total||!!content&&!payments.length&&!allocations.length&&!cardUses.length&&!ledgers.length,'Hóa đơn hỗn hợp có gói chưa hỗ trợ phân bổ chênh lệch giá theo dòng; chỉ sửa nội dung hoặc vô hiệu hóa.',409);
  ensure(d.mode==='VOID'||newTotal===invoice.total||!purePackageInvoice||!(invoice.packageItems||[]).some((line:any)=>line.sellerId&&String(line.sellerId)!==String(invoice.sellerId)), 'Các dòng gói có tư vấn khác nhau cần phân bổ chênh lệch theo dòng; chỉ sửa nội dung hoặc vô hiệu hóa.',409);
  ensure([...saleGroups.values()].every(g=>g.amount>=0),'Hoa hồng bán gói đã âm; cần đối soát.',409);
  const targetSale=d.mode==='VOID'?0:purePackageInvoice&&[1,2].includes(invoice.saleCommissionVersion)?Math.floor(balance!.paid/20):salePool;
  const desiredSale=new Map<string,number>();
  if(d.mode==='CORRECT'&&purePackageInvoice&&[1,2].includes(invoice.saleCommissionVersion)){
    ensure(salePool===(invoice.saleCommissionAccrued||0),'Hoa hồng tích lũy không khớp ledger gốc; cần đối soát.',409);
    const participants=invoice.saleCommissionVersion===2?invoice.saleParticipants||[]:[{staffId:invoice.sellerId,staffName:invoice.sellerName}];
    ensure(participants.length>0&&participants.every((p:any)=>p.staffId)&&new Set(participants.map((p:any)=>String(p.staffId))).size===participants.length,'Thiếu hoặc trùng người hưởng hoa hồng gốc.',409);
    const shares=sharedCommissionDeltas(targetSale,0,participants.map((p:any)=>String(p.staffId)));
    for(const share of shares){
      const participant=participants.find((p:any)=>String(p.staffId)===share.staffId),person=await get(User,share.staffId);
      desiredSale.set(share.staffId,share.total);
      if(!saleGroups.has(share.staffId))saleGroups.set(share.staffId,{staffId:person._id,staffName:participant.staffName||person.name,serviceId:invoice.serviceId||invoice.packageItems?.[0]?.serviceId,amount:0,ids:[]});
    }
    ensure([...saleGroups.values()].every(g=>!g.amount||desiredSale.has(String(g.staffId))),'Ledger có người hưởng khác với chứng từ hiện hành; cần đối soát.',409);
  }
  const commissionChanges:any[]=[...(content?.serviceCommissionChanges||[])];
  for(const g of serviceGroups.values())if(d.mode==='VOID'&&g.amount)commissionChanges.push({...g,category:'SERVICE',delta:-g.amount});
  const saleParts=[...saleGroups.values()].sort((a,b)=>String(a.staffId).localeCompare(String(b.staffId))).map(g=>({...g,target:d.mode==='VOID'?0:desiredSale.size?(desiredSale.get(String(g.staffId))||0):g.amount}));
  for(const g of saleParts)if(g.target!==g.amount)commissionChanges.push({...g,category:'PACKAGE_SALE',delta:g.target-g.amount});
  let productTarget=invoice.productCommissionAccrued||0;
  if(invoice.productCommissionVersion===1){
    const original=productCommissionShares(before);
    const productPool=[...productGroups.values()].reduce((n,g)=>n+g.amount,0);
    ensure(productPool===productTarget && [...productGroups.values()].every(g=>g.amount===(original.shares.find(s=>s.staffId===String(g.staffId))?.target||0)), 'Ledger hoa hồng sản phẩm không khớp nguồn gốc; cần đối soát.',409);
    const candidate={...before,...(content?.patch||{}),total:newTotal,paid:balance!.paid,financialRevision:1};
    const computed=productCommissionShares(candidate);
    productTarget=d.mode==='VOID'?0:computed.target;
    const staffIds=new Set([...productGroups.keys(),...computed.shares.map(s=>s.staffId)]);
    for(const staffId of staffIds){
      const group=productGroups.get(staffId),share=computed.shares.find(s=>s.staffId===staffId);
      const target=d.mode==='VOID'?0:share?.target||0, amount=group?.amount||0, delta=target-amount;
      if(delta)commissionChanges.push({staffId,staffName:share?.staffName||group?.staffName,
        category:'PRODUCT_SALE',amount,target,delta,
        productItems:share?.products||original.shares.find(s=>s.staffId===staffId)?.products||[],productReceived:share?.received||0,
        ids:group?.ids||[]});
    }
  }
  const now=new Date();
  const businessDate=invoiceCommissionDate({...invoice.toObject(),createdAt:correctedDate||invoice.createdAt});
  const commissionPeriods=dateChanged
    ? await moveInvoiceCommissionPeriod(actor.spaId,{...invoice.toObject(),createdAt:businessDate},invoice.createdAt,session,false)
    : {moved:[],kept:[],movedCount:0,keptCount:0,settledCount:0};
  // Compensations stay in the invoice business period unless the original ledger
  // is actually settled in an APPROVED/PAID payroll snapshot.
  const settledLedgerIds = commissionChanges.length ? await settledCommissionLedgerIdSet(scope, {
    commission: ledgers.filter(entry => entry.kind === 'commission').map(entry => entry.row),
    invoiceLineCommission: ledgers.filter(entry => entry.kind === 'line').map(entry => entry.row),
    saleCommission: ledgers.filter(entry => entry.kind === 'sale').map(entry => entry.row),
    sharedSaleCommission: ledgers.filter(entry => entry.kind === 'shared').map(entry => entry.row),
  }, session) : new Set<string>();
  const commissionMonths:Record<string,string>={};
  for(const change of commissionChanges){
    let month=change.commissionMonth||spaDay(businessDate).slice(0,7);
    const hasSettledSource=(change.ids||[]).some((id:unknown)=>settledLedgerIds.has(String(id)));
    if(hasSettledSource)month=await nextOpenPayrollMonth(actor.spaId,change.staffId,month,session);
    commissionMonths[String(change.staffId)]=month;
  }
  const {context:contentContext,serviceCommissionChanges:_,...contentReview}=content||{};
  const returnedTreatmentUseGroups=[...new Map(treatmentUseAdjustments.map(row=>[String(row.treatmentId),{
    treatmentId:String(row.treatmentId),packageName:row.packageName,treatmentUseIds:treatmentUseAdjustments.filter(item=>String(item.treatmentId)===String(row.treatmentId)).map(item=>String(item.treatmentUseId)),
    before:row.before,after:row.after,
  }])).values()];
  const reconciliation={
    ...(content?{content:{...contentReview,dependencyToken:createHash('sha256').update(JSON.stringify(contentContext)).digest('hex')}}:{}),
    cashImpact:{incoming:0,outgoing:0,directReceived:sum(payments,'amount')+receiptDelta-(mistaken?.total||0)},
    ...(mistaken?{mistakenReceipts:mistaken}:{}),
    receiptChanges,
    payments:payments.map(copy),receipts:receipts.map(copy),allocations:allocations.map(copy),cardUses:cardUses.map(copy),
    deposits:deposits.map(copy),cards:cards.map(copy),plans:plans.map(copy),gifts:gifts.map(copy),giftCards:giftCards.map(copy),
    movements:invoiceMovements.map(copy),products:products.map(copy),ledgers:ledgers.map(({kind,row})=>({kind,...copy(row)})),giftFunding,
    balance:balance!,commissionChanges,commissionMonths,commissionPeriods,
    returnedTreatmentUses:returnedTreatmentUseGroups,
    returnUseEvidence,
    stockHandling:d.stockHandling,entitlementHandling:d.entitlementHandling,giftHandling:d.giftHandling,
  };
  const after={...before,...(content?.patch||{}),total:newTotal,paid:balance!.paid,adjustmentCredit:balance!.credit,
    status:d.mode==='VOID'?'CANCELLED':invoiceState(newTotal,balance!.paid),...(correctedDate?{createdAt:correctedDate.toISOString(),recordedAt:invoice.recordedAt||invoice.createdAt}:{})};
  const previewToken=createHash('sha256').update(JSON.stringify({before,after,reconciliation})).digest('hex');
  const changedFields=[...(content?.changedFields||[]),...(dateChanged?['createdAt']:[]),...(commissionPeriods.movedCount?['commissionPeriod']:[]),...(newTotal!==invoice.total?['total']:[]),...(balance!.paid!==invoice.paid?['paid']:[]),...(balance!.credit!==(invoice.adjustmentCredit||0)?['adjustmentCredit']:[]),...(receiptChanges.length?['receipts']:[]),...(mistaken?['reversedReceipts']:[]),...(treatmentUseAdjustments.length?['treatmentUses']:[])];
  const noChanges=d.mode==='CORRECT'&&changedFields.length===0&&!balance!.depositReturn&&!balance!.cardReturn&&commissionChanges.length===0;
  const preview={before,after,reconciliation,previewToken,delta:newTotal-invoice.total,changedFields:[...new Set(changedFields)],noChanges};
  if(!commit)return preview;
  ensure(d.confirmed && d.expectedPreview===previewToken,'Cần xem trước và xác nhận lại đối soát mới nhất.',409);
  if(mistaken)ensure(d.mistakenReceiptsConfirmed===true,'Cần xác nhận các khoản được chọn là nhập nhầm, không phải tiền đã nhận thật.',409);
  if(noChanges)return {id:String(invoice._id),noChanges:true,message:'Không có thay đổi.'};
  // Re-read and move the source ledgers before creating this correction's
  // compensating ledgers. The preview describes the existing source set; a
  // second pass after compensation writes would incorrectly include those new
  // rows and make a valid preview appear stale. This remains inside the same
  // transaction, so any later failure rolls these updates back.
  if(dateChanged){
    const appliedPeriods=await moveInvoiceCommissionPeriod(actor.spaId,{...invoice.toObject(),createdAt:businessDate},invoice.createdAt,session);
    ensure(JSON.stringify(appliedPeriods.moved.map(row=>String(row.ledgerId)).sort())===JSON.stringify(commissionPeriods.moved.map(row=>String(row.ledgerId)).sort())
      &&JSON.stringify(appliedPeriods.kept.map(row=>String(row.ledgerId)).sort())===JSON.stringify(commissionPeriods.kept.map(row=>String(row.ledgerId)).sort()),
      'Hoa hồng thay đổi sau bước xem trước; tải lại và đối soát lại.',409);
  }
  const adjustmentId=new mongoose.Types.ObjectId();
  const createdReceiptReversals=mistaken?await applyMistakenReceipts(actor,mistaken,payments,receipts,adjustmentId,d.reason,session):[];
  if(treatmentUseAdjustments.length)await TreatmentUseAdjustment.create(treatmentUseAdjustments.map(({packageName:_,...row})=>({...scope,...row,
    invoiceId:invoice._id,actorId:actor.id,reason:d.reason,kind:'SESSION_RESTORATION',effectiveUseDelta:-1})),{session});
  if(content)await applyInvoiceContent(actor,invoice,content,session,{reason:d.reason,adjustmentId});
  for(const day of new Set(receiptChanges.flatMap(change=>[change.before.day,change.after.day]))){
    const book=await Day.findOneAndUpdate({...scope,day,status:'OPEN'},{$inc:{revision:1}},{session,returnDocument:'after'});
    ensure(book,'Sổ ngày '+day+' không còn mở. Tải lại để đối soát; không sửa snapshot đã chốt.',409);
  }
  for(const change of receiptChanges){
    const payment=payments.find(row=>String(row._id)===change.paymentId)!;
    const receipt=receipts.find(row=>String(row._id)===change.receiptId)!;
    payment.amount=change.after.amount;receipt.amount=change.after.amount;receipt.day=change.after.day;
    await payment.save({session});await receipt.save({session});
  }
  const returnSource=async(rows:any[],sources:any[],amount:number)=>{
    for(let i=0;i<rows.length&&amount>0;i++){
      const row=rows[i],restored=Math.min(amount,available(row));if(!restored)continue;
      // Reload sequentially: more than one allocation/use can point at the same balance.
      const model=row.depositId?Deposit:CashCard,source=await get(model,sources[i]._id);
      source.balance+=restored;ensure(source.balance<=source.amount,'Số dư nguồn vượt giá trị gốc.',409);
      row.adjustmentReturned=(row.adjustmentReturned||0)+restored;
      await source.save({session});await row.save({session});amount-=restored;
    }
    ensure(amount===0,'Không hoàn được đủ số dư nguồn.',409);
  };
  await returnSource(allocations,deposits,balance!.depositReturn);
  await returnSource(cardUses,cards,balance!.cardReturn);
  const createdCommissions=[];
  for(const change of commissionChanges){
    const month=commissionMonths[String(change.staffId)],earnedAt=month===spaDay(businessDate).slice(0,7)?businessDate:monthBounds(month).start;
    const values={...scope,staffId:change.staffId,staffName:change.staffName,serviceId:change.serviceId||invoice.serviceId,serviceName:change.serviceName||invoice.description,customerId:invoice.customerId,invoiceId:invoice._id,amount:change.delta,earnedAt,sourceType:'INVOICE_ADJUSTMENT',sourceId:adjustmentId};
    const lineId=new mongoose.Types.ObjectId();
    const row=change.category==='PRODUCT_SALE'
      ? (await SaleCommission.create([{...scope,staffId:change.staffId,staffName:change.staffName,customerId:invoice.customerId,invoiceId:invoice._id,category:'PRODUCT_SALE',productItems:change.productItems,productReceived:change.productReceived,rate:5,amount:change.delta,earnedAt,sourceType:'PRODUCT_INVOICE_ADJUSTMENT',sourceId:productCommissionSourceId('PRODUCT_INVOICE_ADJUSTMENT',String(adjustmentId),String(change.staffId)),adjustmentId,originalLedgerIds:change.ids}],{session}))[0]
      : change.category==='PACKAGE_SALE'
      ? (await SharedSaleCommission.create([{...values,shareCount:saleParts.length}],{session}))[0]
      : (await InvoiceLineCommission.create([{...values,lineId,sourceId:lineId,adjustmentId,originalLedgerIds:change.ids}],{session}))[0];
    createdCommissions.push(row._id);
    await Payroll.updateMany({...scope,staffId:change.staffId,status:'DRAFT'},{$set:{needsRecalculation:true}},{session});
  }
  if(d.mode==='VOID'&&!wasCancelled){
    for(const plan of plans){
      const gift=String(plan.invoiceId)!==String(invoice._id);
      if(gift ? d.giftHandling==='REVOKE_UNUSED' : d.entitlementHandling==='CANCEL_REMAINING')plan.status='CANCELLED';
      else if(!gift)plan.retainedAfterVoid=true;
      await plan.save({session});
    }
    if(d.giftHandling==='REVOKE_UNUSED'){
      for(const card of giftCards){card.balance=0;await card.save({session});}
      for(const gift of gifts){gift.cancelledTotal=gift.total;gift.total=0;gift.paid=0;gift.status='CANCELLED';gift.cancelledAt=now;gift.cancelledBy=actor.id;gift.cancelReason=d.reason;await gift.save({session});}
    }
    if(d.stockHandling==='RETURN'&&invoiceMovements.some(m=>m.direction==='IN')){
      const outstanding=new Map<string,number>();
      for(const movement of invoiceMovements){const id=String(movement.productId);outstanding.set(id,(outstanding.get(id)||0)+(movement.direction==='OUT'?movement.quantity:-movement.quantity));}
      for(const [id,quantity]of outstanding){
        ensure(quantity>=0,'Kho của hóa đơn không khớp; cần đối soát trước khi trả hàng.',409);if(!quantity)continue;
        const product=await get(Product,id),stockBefore=product.stock;product.stock=stockBalance(product.stock,'IN',quantity);await product.save({session});
        await StockMovement.create([{...scope,productId:product._id,productName:product.name,sku:product.sku,unit:product.unit,actorId:actor.id,actorName:actor.name,checkoutInvoiceId:invoice._id,direction:'IN',kind:'MANUAL',quantity,before:stockBefore,after:product.stock,reason:d.reason}],{session});
      }
    }else if(d.stockHandling==='RETURN')for(const movement of movements){
      ensure(!await StockMovement.exists({...scope,reversalOf:movement._id}).session(session),'Phiếu kho đã được bù trước đó.',409);
      const product=await get(Product,movement.productId),stockBefore=product.stock;
      product.stock=stockBalance(product.stock,'IN',movement.quantity);await product.save({session});
      await StockMovement.create([{...scope,productId:product._id,productName:product.name,sku:product.sku,unit:product.unit,actorId:actor.id,actorName:actor.name,direction:'IN',kind:'MANUAL',quantity:movement.quantity,before:stockBefore,after:product.stock,reason:d.reason,reversalOf:movement._id}],{session});
    }
    invoice.cancelledTotal=invoice.total;invoice.cancelledAt=now;invoice.cancelledBy=actor.id;invoice.cancelReason=d.reason;
  }
  // Even a metadata edit can normalize legacy gross paid after a refund into
  // net paid. Persist that semantic transition so later receipts/adjustments
  // never subtract the same historical refund for a second time.
  const financialChange=d.mode==='VOID'||newTotal!==before.total||receiptChanges.length>0||
    after.paid!==before.paid||after.adjustmentCredit!==(before.adjustmentCredit||0);
  const values={total:after.total,paid:after.paid,status:after.status,adjustmentCredit:after.adjustmentCredit,
    ...(financialChange?{financialRevision:(invoice.financialRevision||0)+1}:{}),lastAdjustmentId:adjustmentId,
    ...(balance!.cardReturn?{cardPaid:Math.max(0,(invoice.cardPaid||0)-balance!.cardReturn)}:{})};
  for(const [field,value]of Object.entries(values))if(!contentEqual(invoice[field],value)&&!(field==='adjustmentCredit'&&!value&&invoice[field]===undefined))invoice[field]=value;
  if((saleGroups.size||invoice.saleCommissionAccrued!==undefined)&&invoice.saleCommissionAccrued!==targetSale)invoice.saleCommissionAccrued=targetSale;
  if(invoice.productCommissionVersion===1)invoice.productCommissionAccrued=productTarget;
  await invoice.save({session});
  // createdAt is immutable under Mongoose timestamps; update only the invoice's
  // business issue date explicitly. Receipt dates and operational timestamps stay independent.
  if(correctedDate)await Invoice.updateOne({...scope,_id:invoice._id},{$set:{createdAt:correctedDate,recordedAt:invoice.recordedAt||invoice.createdAt}},{session,timestamps:false,overwriteImmutable:true});
  const savedAfter={...copy(invoice),...(correctedDate?{createdAt:correctedDate,recordedAt:invoice.recordedAt||invoice.createdAt}:{})};
  await InvoiceAdjustment.create([{...scope,_id:adjustmentId,invoiceId:invoice._id,customerId:invoice.customerId,actorId:actor.id,mode:d.mode,reason:d.reason,
    before,after:savedAfter,delta:preview.delta,reconciliation:{...reconciliation,changedFields:preview.changedFields,createdCommissions,createdReceiptReversals},previousAdjustmentId:before.lastAdjustmentId}],{session});
  await Audit.create([{...scope,actorId:actor.id,action:d.mode==='VOID'?'voidInvoice':'correctInvoice',targetId:invoice._id,
    details:{invoiceId:String(invoice._id),adjustmentId,reason:d.reason,mistakenReceiptsConfirmed:mistaken?true:undefined,before,after:savedAfter,delta:preview.delta,changedFields:preview.changedFields,reconciliation:{...reconciliation,commissionPeriods,createdCommissions,createdReceiptReversals}}}],{session});
  return {id:String(invoice._id),adjustmentId:String(adjustmentId),message:mistaken?'Đã hủy/đối soát hóa đơn và đảo khoản thu nhập nhầm; giữ lịch sử gốc.':'Đã lưu chứng từ điều chỉnh, giữ khoản thu và lịch sử gốc.'};
}

export async function refundInvoiceAdjustment(actor:Actor,d:z.infer<typeof invoiceAdjustmentRefundInput>,session:ClientSession,receipt:(values:Record<string,unknown>)=>Promise<any>) {
  ensure(actor.role==='OWNER','Chỉ chủ spa được hoàn tiền điều chỉnh.',403);
  const scope={spaId:actor.spaId};
  const invoice=await Invoice.findOne({...scope,_id:d.id}).session(session);
  ensure(invoice,'Không tìm thấy hóa đơn trong spa này.',404);
  ensure(invoice.updatedAt.toISOString()===d.expectedUpdatedAt,'Hóa đơn đã thay đổi. Tải lại trước khi hoàn.',409);
  ensure(invoice.financialRevision && d.amount<=(invoice.adjustmentCredit||0),'Số hoàn vượt tiền trực tiếp đang giữ chờ xử lý.',409);
  ensure(await Customer.exists({...scope,_id:invoice.customerId}).session(session),'Khách không thuộc spa.',409);
  ensure(await InvoiceAdjustment.exists({...scope,_id:invoice.lastAdjustmentId,invoiceId:invoice._id,customerId:invoice.customerId}).session(session),'Chuỗi điều chỉnh không thuộc hóa đơn/khách hiện tại.',409);
  paymentEvidence(d.method,d.receivedConfirmation,d.reason,d.transferReference);
  const before=copy(invoice),entry=await receipt({amount:d.amount,method:d.method,direction:'OUT',kind:'REFUND',customerId:invoice.customerId,note:d.reason,transferReference:d.transferReference});
  invoice.adjustmentCredit-=d.amount;invoice.refunded=(invoice.refunded||0)+d.amount;
  const adjustmentId=new mongoose.Types.ObjectId();invoice.lastAdjustmentId=adjustmentId;await invoice.save({session});
  await InvoiceAdjustment.create([{...scope,_id:adjustmentId,invoiceId:invoice._id,customerId:invoice.customerId,actorId:actor.id,mode:'REFUND',reason:d.reason,before,after:copy(invoice),delta:0,receiptId:entry._id,previousAdjustmentId:before.lastAdjustmentId}],{session});
  await Audit.create([{...scope,actorId:actor.id,action:'refundInvoiceAdjustment',targetId:invoice._id,details:{invoiceId:String(invoice._id),adjustmentId,receiptId:entry._id,amount:d.amount,reason:d.reason,before,after:copy(invoice)}}],{session});
  return {id:String(invoice._id),adjustmentId:String(adjustmentId),message:'Đã ghi nhận khoản hoàn thực tế.'};
}

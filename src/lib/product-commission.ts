import type {ClientSession} from 'mongoose';
import {Payroll, SaleCommission} from './models';
import {productCommissionTarget, productCommissionShares} from './product-commission-rules';
import {createHash} from 'node:crypto';
import {ensure} from './rules';
import {openAdjustedCommissionEarnedAt} from './commission-period';
import {invoiceCommissionDate} from './commission-business-date';

// Preserve the existing unique source index without changing operational indexes.
export function productCommissionSourceId(sourceType:string, sourceId:string, staffId:string) {
  return createHash('sha256').update(`${sourceType}:${sourceId}:${staffId.toLowerCase()}`).digest('hex').slice(0,24);
}

// Caller owns the per-spa Control transaction and validates the funding source.
export async function syncProductCommission(spaId:string,invoice:any,sourceType:string,sourceId:string,session:ClientSession) {
  if (invoice.productCommissionVersion !== 1) return;
  if (invoice.productItems?.some((line:any)=>line.productSellerId)) {
    const computed = productCommissionShares(invoice);
    const existing = await SaleCommission.find({spaId,invoiceId:invoice._id,category:'PRODUCT_SALE',cancelledAt:{$exists:false}}).session(session);
    const accrued = new Map<string,number>();
    for (const row of existing) accrued.set(String(row.staffId), (accrued.get(String(row.staffId))||0)+row.amount);
    ensure([...accrued.values()].reduce((n,amount)=>n+amount,0)===(invoice.productCommissionAccrued||0)
      && [...accrued].every(([staffId,amount])=>!amount||computed.shares.some(share=>share.staffId===staffId)),
      'Ledger hoa hồng sản phẩm không khớp hóa đơn; cần đối soát.',409);
    for (const share of computed.shares) {
      const delta = share.target-(accrued.get(share.staffId)||0);
      if (!delta) continue;
      const source='PRODUCT_'+sourceType, derivedId=productCommissionSourceId(source,sourceId,share.staffId);
      if (await SaleCommission.exists({spaId,sourceType:source,sourceId:derivedId}).session(session)) continue;
      await SaleCommission.create([{spaId,staffId:share.staffId,staffName:share.staffName,invoiceId:invoice._id,customerId:invoice.customerId,
        category:'PRODUCT_SALE',productItems:share.products,productReceived:share.received,rate:5,sourceType:source,sourceId:derivedId,
        ...(sourceType==='PAYMENT'?{paymentId:sourceId}:{}),amount:delta,
        earnedAt:await openAdjustedCommissionEarnedAt(spaId,share.staffId,{saleCommission:existing.filter(row=>String(row.staffId)===share.staffId)},session,invoiceCommissionDate(invoice))}],{session});
      await Payroll.updateMany({spaId,staffId:share.staffId,status:'DRAFT'},{$set:{needsRecalculation:true}},{session});
    }
    invoice.productCommissionAccrued=computed.target;
    await invoice.save({session});
    return;
  }
  if (!invoice.productSellerId) return;
  const scope={spaId};
  const source='PRODUCT_'+sourceType;
  if (await SaleCommission.exists({...scope,sourceType:source,sourceId}).session(session)) return;
  const {target,received,products}=productCommissionTarget(invoice);
  const delta=target-(invoice.productCommissionAccrued||0);
  if (delta) {
    const prior=(invoice.productCommissionAccrued||0)?await SaleCommission.find({...scope,invoiceId:invoice._id,staffId:invoice.productSellerId,category:'PRODUCT_SALE',cancelledAt:{$exists:false}}).session(session):[];
    const earnedAt=await openAdjustedCommissionEarnedAt(spaId,invoice.productSellerId,{saleCommission:prior},session,invoiceCommissionDate(invoice));
    await SaleCommission.create([{...scope,staffId:invoice.productSellerId,staffName:invoice.productSellerName,
      invoiceId:invoice._id,customerId:invoice.customerId,category:'PRODUCT_SALE',productItems:products,
      productReceived:received,rate:5,sourceType:source,sourceId,amount:delta,
      earnedAt}],{session});
    await Payroll.updateMany({...scope,staffId:invoice.productSellerId,status:'DRAFT'},{$set:{needsRecalculation:true}},{session});
  }
  invoice.productCommissionAccrued=target;
  await invoice.save({session});
}

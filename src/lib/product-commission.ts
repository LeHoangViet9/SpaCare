import type {ClientSession} from 'mongoose';
import {Payroll, SaleCommission} from './models';
import {productCommissionTarget} from './product-commission-rules';
import {openCommissionEarnedAt} from './commission-period';

// Caller owns the per-spa Control transaction and validates the funding source.
export async function syncProductCommission(spaId:string,invoice:any,sourceType:string,sourceId:string,session:ClientSession) {
  if (invoice.productCommissionVersion !== 1 || !invoice.productSellerId) return;
  const scope={spaId};
  const source='PRODUCT_'+sourceType;
  if (await SaleCommission.exists({...scope,sourceType:source,sourceId}).session(session)) return;
  const {target,received,products}=productCommissionTarget(invoice);
  const delta=target-(invoice.productCommissionAccrued||0);
  if (delta) {
    const earnedAt=await openCommissionEarnedAt(spaId,invoice.productSellerId,session);
    await SaleCommission.create([{...scope,staffId:invoice.productSellerId,staffName:invoice.productSellerName,
      invoiceId:invoice._id,customerId:invoice.customerId,category:'PRODUCT_SALE',productItems:products,
      productReceived:received,rate:5,sourceType:source,sourceId,amount:delta,
      earnedAt}],{session});
    await Payroll.updateMany({...scope,staffId:invoice.productSellerId,status:'DRAFT'},{$set:{needsRecalculation:true}},{session});
  }
  invoice.productCommissionAccrued=target;
  await invoice.save({session});
}

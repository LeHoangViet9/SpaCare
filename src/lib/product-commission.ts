import type {ClientSession} from 'mongoose';
import {Payroll, SaleCommission} from './models';
import {productCommissionTarget} from './product-commission-rules';
import {ensure,spaDay} from './rules';
import {monthBounds} from './payroll-rules';

// Caller owns the per-spa Control transaction and validates the funding source.
export async function syncProductCommission(spaId:string,invoice:any,sourceType:string,sourceId:string,session:ClientSession) {
  if (invoice.productCommissionVersion !== 1 || !invoice.productSellerId) return;
  const scope={spaId};
  const source='PRODUCT_'+sourceType;
  if (await SaleCommission.exists({...scope,sourceType:source,sourceId}).session(session)) return;
  const {target,received,products}=productCommissionTarget(invoice);
  const delta=target-(invoice.productCommissionAccrued||0);
  if (delta) {
    const now=new Date();
    let month=spaDay(now).slice(0,7);
    for(let i=0;i<120;i++) {
      if(!await Payroll.exists({...scope,staffId:invoice.productSellerId,month,status:{$in:['APPROVED','PAID']}}).session(session)) break;
      month=spaDay(monthBounds(month).end).slice(0,7);
    }
    ensure(!await Payroll.exists({...scope,staffId:invoice.productSellerId,month,status:{$in:['APPROVED','PAID']}}).session(session),'Không tìm thấy kỳ lương mở cho hoa hồng sản phẩm.',409);
    await SaleCommission.create([{...scope,staffId:invoice.productSellerId,staffName:invoice.productSellerName,
      invoiceId:invoice._id,customerId:invoice.customerId,category:'PRODUCT_SALE',productItems:products,
      productReceived:received,rate:5,sourceType:source,sourceId,amount:delta,
      earnedAt:month===spaDay(now).slice(0,7)?now:monthBounds(month).start}],{session});
    await Payroll.updateMany({...scope,staffId:invoice.productSellerId,status:'DRAFT'},{$set:{needsRecalculation:true}},{session});
  }
  invoice.productCommissionAccrued=target;
  await invoice.save({session});
}

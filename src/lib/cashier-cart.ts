import { parseMoney } from './currency';
import { useToken } from './treatment-rules';
import { createUuid } from './uuid';
type Row=Record<string,any>;
export function toggleCartItem(items:Row[],row:Row,defaults:Row={}):Row[]{
  if(items.some(item=>item._id===row._id))return items.filter(item=>item._id!==row._id);
  if(items.length>=30)throw new Error('Tối đa 30 mục mỗi loại trong giỏ.');
  return [...items,{...row,...defaults}];
}
export function addServiceItem(items:Row[],row:Row):Row[]{
  if(items.length>=30)throw new Error('Tối đa 30 dịch vụ trong giỏ.');
  return [...items,{...row,lineId:createUuid(),total:String(row.price),performerIds:[]}];
}
export function removeServiceItem(items:Row[],lineId:string):Row[]{
  return items.filter(item=>item.lineId!==lineId);
}
export function updateServiceItemPerformers(items:Row[],lineId:string,performerIds:string[]):Row[]{
  return items.map(item=>item.lineId===lineId?{...item,performerIds}:item);
}
export function addPackageItem(items:Row[],row:Row):Row[]{
  if(items.length>=30)throw new Error('Tối đa 30 gói trong giỏ.');
  return [...items,{...row,cartId:createUuid(),total:String(row.price),startsOn:new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}),promotion:'',giftCashCardAmount:'0',gifts:[]}];
}
export function removePackageItem(items:Row[],cartId:string):Row[]{
  return items.filter(item=>item.cartId!==cartId);
}
export function cashierActions(input:{
  customerId:string;services:Row[];sessions:Row[];products:Row[];packages:Row[];staffId?:string;productSellerId?:string;participantIds:string[];dueDate:string;signature?:unknown;cashCard?:unknown;
}){
  const {customerId,services,sessions,products,packages,staffId,productSellerId,participantIds,dueDate,signature,cashCard}=input;
  const productSeller=products.length&&productSellerId?{productSellerId}:{};
  const actions:{action:string;data:Row}[]=[];
  // Selection order defines the primary performer; the fixed commission is paid once.
  const items=services.map((item,index)=>{
    const performerId=Array.isArray(item.performerIds) ? (item.performerIds[0] || undefined) : (item.performerId || undefined);
    if(!performerId)throw new Error(`Chọn kỹ thuật viên cho dòng dịch vụ ${index+1} (${item.name || item._id}).`);
    return {serviceId:item._id,total:parseMoney(item.total),performerId,performerIds:item.performerIds?.length?item.performerIds:[performerId]};
  });
  sessions.forEach((item,index)=>{
    if(!item.performerId)throw new Error(`Chọn kỹ thuật viên cho lượt dùng gói ${index+1} (${item.name || item._id}).`);
  });
  const productItems=products.map((item,index)=>{
    const seller=item.productSellerId || productSellerId;
    if(!seller)throw new Error(`Chọn nhân viên bán sản phẩm cho dòng ${index+1} (${item.name || item._id}).`);
    return {productId:item._id,quantity:Number(item.quantity),unitPrice:parseMoney(item.unitPrice),productSellerId:seller};
  });
  if(sessions.length) actions.push({action:'invoice',data:{customerId,...productSeller,serviceId:sessions[0].serviceId,...(staffId?{staffId}:{}),treatments:sessions.map((item,index)=>({treatmentId:item._id,remainingBefore:useToken(item)-sessions.slice(0,index).filter(previous=>previous._id===item._id).length,...(item.performerId?{performerId:item.performerId}: {})})),additionalServices:items,additionalProducts:productItems,...(signature?{signature}:{}),...(dueDate?{dueDate}:{})}});
  else if(services.length)actions.push({action:'serviceInvoice',data:{customerId,...productSeller,...(staffId?{staffId}:{}),items,additionalProducts:productItems,...(dueDate?{dueDate}:{}),...(cashCard?{cashCard}:{})}});
  else if(products.length)actions.push({action:'productInvoice',data:{customerId,...productSeller,items:productItems,...(dueDate?{dueDate}:{})}});
  for(const item of packages)actions.push({action:'sellPackage',data:{customerId,templateId:item._id,total:parseMoney(item.total),...(dueDate?{dueDate}:{}),participantIds,startsOn:item.startsOn,promotion:item.promotion || '',giftCashCardAmount:parseMoney(item.giftCashCardAmount || '0'),gifts:(item.gifts || []).map((gift:Row)=>({serviceId:gift.serviceId}))}});
  if(!actions.length)throw new Error('Chọn ít nhất một dịch vụ, gói hoặc sản phẩm.');
  return actions;
}

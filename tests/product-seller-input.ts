// Existing money/stock regression fixtures explicitly choose their test actor as
// seller. Missing-selection/security tests call operate directly without this helper.
export function withFixtureProductSeller(action:string,data:unknown,staffId:string):any {
  if(!data||typeof data!=='object')return data;
  const value=data as Record<string,any>;
  if(action==='checkout'&&Array.isArray(value.actions))return {...value,actions:value.actions.map(line=>({
    ...line,data:withFixtureProductSeller(line.action,line.data,staffId),
  }))};
  if(['sellProduct','productInvoice'].includes(action)||(['invoice','serviceInvoice'].includes(action)&&value.additionalProducts?.length))
    return {productSellerId:staffId,...value};
  return value;
}

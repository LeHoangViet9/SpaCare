// Invoice-level receipts are apportioned by gross line value, so discounts and
// installments use the same weights. BigInt avoids loss of integer VND precision.
type Invoice = Record<string, any>;
export function productSnapshots(invoice: Invoice) {
  const lines = invoice.productItems?.length ? invoice.productItems : invoice.productId ? [{
    productId: invoice.productId, name: invoice.productName, unit: invoice.productUnit,
    quantity: invoice.quantity, unitPrice: invoice.unitPrice,
    total: invoice.quantity * invoice.unitPrice,
  }] : [];
  return lines.map((line: any) => ({productId:line.productId,name:line.name,unit:line.unit,
    quantity:line.quantity,unitPrice:line.unitPrice,total:line.total}));
}
export function productCommissionTarget(invoice: Invoice) {
  const products = productSnapshots(invoice);
  const valid = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000_000_000;
  const productTotal = products.reduce((n: number, line: any) => {
    if (!valid(line.total)) throw new Error('Giá trị sản phẩm không hợp lệ.');
    return n + line.total;
  }, 0);
  let gross = productTotal;
  for (const group of ['serviceItems','packageItems','treatmentSessions']) {
    for (const line of invoice[group] || []) {
      // SESSION serviceItems also contain the zero-value treatment session.
      if (group === 'treatmentSessions' && invoice.serviceItems?.some((s: any) => String(s.lineId) === String(line.lineId))) continue;
      if (!valid(line.total)) throw new Error('Giá trị dòng hóa đơn không hợp lệ.');
      gross += line.total;
    }
  }
  const refunded = invoice.financialRevision ? 0 : invoice.refunded || 0;
  if (![gross, invoice.paid, invoice.total, refunded].every(valid) || invoice.paid > invoice.total || refunded > invoice.paid)
    throw new Error('Nguồn tính hoa hồng sản phẩm không hợp lệ.');
  const received = gross ? Number(BigInt(invoice.paid - refunded) * BigInt(productTotal) / BigInt(gross)) : 0;
  const packageTotal=(invoice.packageItems || []).reduce((n:number,line:any)=>n+line.total,0);
  const packageReceived=gross ? Number(BigInt(invoice.paid-refunded)*BigInt(packageTotal)/BigInt(gross)) : 0;
  return {target:Math.floor(received / 20),received,products,packageReceived};
}

// Hamilton allocation of the existing invoice pool. Exact fractions represent
// each seller's received product value; ties use the normalized staff ID.
function weightedShares(pool: number, weights: {staffId:string;gross:number}[]) {
  const total = weights.reduce((sum, row) => sum + BigInt(row.gross), 0n);
  if (!total) return weights.map(row => ({...row, amount:0}));
  const rows = weights.map(row => ({...row, amount:Number(BigInt(pool)*BigInt(row.gross)/total),
    remainder:BigInt(pool)*BigInt(row.gross)%total}));
  const ranked = [...rows].sort((a,b) => a.remainder === b.remainder ? a.staffId.localeCompare(b.staffId) : a.remainder > b.remainder ? -1 : 1);
  const remaining = pool - rows.reduce((sum,row) => sum + row.amount, 0);
  for (let i=0;i<remaining;i++) ranked[i].amount++;
  return rows;
}

export function productCommissionShares(invoice: Invoice) {
  const computed = productCommissionTarget(invoice);
  const lines = invoice.productItems?.length ? invoice.productItems : computed.products;
  const groups = new Map<string,{staffId:string;staffName:string;gross:number;products:any[]}>();
  for (const line of lines) {
    const staffId = String(line.productSellerId || invoice.productSellerId || '').toLowerCase();
    if (!/^[a-f\d]{24}$/.test(staffId)) throw new Error('Thiếu người bán sản phẩm gốc.');
    const group = groups.get(staffId) || {staffId,staffName:line.productSellerName || invoice.productSellerName,gross:0,products:[] as any[]};
    group.gross += line.total;
    group.products.push({productId:line.productId,name:line.name,unit:line.unit,quantity:line.quantity,unitPrice:line.unitPrice,total:line.total});
    groups.set(staffId,group);
  }
  const weights = [...groups.values()].sort((a,b)=>a.staffId.localeCompare(b.staffId));
  const received = weightedShares(computed.received, weights);
  const shares = weightedShares(computed.target, weights).map(row => ({...groups.get(row.staffId)!,
    target:row.amount,received:received.find(value=>value.staffId===row.staffId)!.amount}));
  return {...computed, shares};
}

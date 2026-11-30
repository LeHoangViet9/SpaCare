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

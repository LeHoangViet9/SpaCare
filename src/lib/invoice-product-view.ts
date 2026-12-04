type Invoice = Record<string, any>;

// Read-only compatibility for the two saved product invoice shapes. Prefer
// line snapshots; never render the legacy single-product fields a second time.
export function invoiceProductLines(invoice: Invoice): Invoice[] {
  if (invoice.productItems?.length) return invoice.productItems.map((line:Invoice)=>({...line,
    ...(!line.productSellerId&&invoice.productSellerId?{productSellerId:invoice.productSellerId}:{}),
    ...(!line.productSellerName&&invoice.productSellerName?{productSellerName:invoice.productSellerName}:{})}));
  if (!invoice.productId) return [];
  const quantity = invoice.quantity, unitPrice = invoice.unitPrice;
  const total = Number.isSafeInteger(quantity) && quantity > 0 && Number.isSafeInteger(unitPrice) && unitPrice >= 0
    && Number.isSafeInteger(quantity * unitPrice) ? quantity * unitPrice : undefined;
  return [{productId:invoice.productId,name:invoice.productName || invoice.description,sku:invoice.productSku,
    unit:invoice.productUnit,quantity,unitPrice,total,...(invoice.productSellerId?{productSellerId:invoice.productSellerId}:{}),...(invoice.productSellerName?{productSellerName:invoice.productSellerName}:{})}];
}

export function redundantProductDescription(invoice: Invoice, lines: Invoice[]): boolean {
  return invoice.kind === 'PRODUCT' && lines.length > 0 &&
    invoice.description?.trim() === lines.map(line => line.name).join(' + ').trim();
}

// No data migration: legacy stored references are rendered through the guarded v2 URL.
export function productImageId(value?: string) {
  return value?.match(/^\/api\/product-images\/(?:v2\/)?([a-f\d]{24})$/i)?.[1]?.toLowerCase();
}
export function productImageUrl(value?: string) {
  const id = productImageId(value);
  return id ? `/api/product-images/v2/${id}` : value || '';
}

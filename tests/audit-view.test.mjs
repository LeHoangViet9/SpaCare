import test from 'node:test';
import assert from 'node:assert/strict';
import { tsImport } from 'tsx/esm/api';
const {auditLines,auditActions,auditActionLabel}=await tsImport('../src/lib/audit-view.ts',import.meta.url);

test('event labels translate product invoices, preserve existing labels and never expose unknown codes',()=>{
  assert.equal(auditActionLabel('productInvoice'),'Tạo hóa đơn bán sản phẩm');
  for(const [action,label] of Object.entries(auditActions))assert.equal(auditActionLabel(action),label);
  for(const action of ['untranslatedInternalEvent','','toString','constructor','__proto__'])
    assert.equal(auditActionLabel(action),'Thao tác khác');
});

test('audit formats money, customer references and payment method', () => {
  const lines = auditLines({ amount: 500000, method: 'BANK_TRANSFER', customerId: 'abc123456', reason: 'Thu lần hai' }, { customers: [{ _id: 'abc123456', name: 'Ngọc Anh' }] });
  assert.ok(lines.some(s => s.includes('500.000')));
  assert.ok(lines.some(s => s.includes('Ngọc Anh')));
  assert.ok(lines.some(s => s.includes('Chuyển khoản')));
  assert.equal(auditActions.payment, 'Thu tiền hóa đơn');
});
test('audit compares only recorded changes and hides internal or sensitive payloads', () => {
  const lines = auditLines({ before: { remaining: 10, status: 'ACTIVE' }, after: { remaining: 9, status: 'ACTIVE' }, signature: { strokes: [] }, password: 'secret', signatureDigest: 'hash', reason: 'Khách xác nhận' }, {});
  assert.ok(lines.includes('Số buổi còn lại: 10 → 9'));
  assert.ok(!lines.some(s => /secret|hash|strokes|Trạng thái/.test(s)));
  assert.ok(lines.includes('Lý do: Khách xác nhận'));
});
test('opening adjustment audit identifies its action, day and before/after amounts', () => {
  const details = {
    dayId: 'abcdef123456',
    before: { opening: 1241000 },
    after: { opening: 1246000 },
    reason: 'Điều chỉnh theo kiểm đếm',
  };
  const lines = auditLines(details, {});
  assert.equal(auditActionLabel('adjustDayOpening'), 'Điều chỉnh tiền đầu ngày');
  assert.ok(lines.includes('ID sổ ngày: abcdef123456'));
  assert.ok(lines.includes('Tiền mặt đầu ngày: 1.241.000 đ → 1.246.000 đ'));
  assert.ok(lines.includes('Lý do: Điều chỉnh theo kiểm đếm'));
});
test('legacy records do not invent previous values and keep missing references traceable', () => {
  assert.deepEqual(auditLines(null, {}), ['Bản ghi cũ chưa có thông tin chi tiết để hiển thị.']);
  assert.deepEqual(auditLines({ name: 'Tên mới' }, {}), ['Tên: Tên mới']);
  assert.ok(auditLines({ invoiceId: 'abc123456' }, {})[0].includes('Hóa đơn #123456'));
});

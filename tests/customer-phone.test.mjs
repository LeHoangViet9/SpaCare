import test from 'node:test';
import assert from 'node:assert/strict';
import { customerPhone } from '../src/lib/customer-phone.ts';

test('customer phone allows absent and whitespace values while retaining nonempty format validation', () => {
  for (const value of [undefined, '', '   ', '\t\n']) assert.equal(customerPhone.parse(value), undefined);
  assert.equal(customerPhone.parse('+84 (900) 000-099'), '0900000099');
  assert.equal(customerPhone.parse('0900000099'), '0900000099');
  for (const value of [null, 900000099, '123', 'phone', '090000009999', '   -  ']) assert.equal(customerPhone.safeParse(value).success, false);
});

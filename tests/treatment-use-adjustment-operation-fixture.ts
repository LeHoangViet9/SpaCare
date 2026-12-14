import assert from 'node:assert/strict';
import { mock } from 'node:test';
import mongoose from 'mongoose';

let readinessCalls = 0;
mock.module('../src/lib/db.ts', { namedExports: { connect: async () => {}, DatabaseUnavailableError: class extends Error {} } });
mock.module('../src/lib/treatment-use-adjustment-indexes.ts', { namedExports: {
  assertTreatmentUseAdjustmentIndexReady: async () => {
    readinessCalls++;
    throw Object.assign(new Error('Index unavailable'), { status: 503 });
  },
} });

const { operate } = await import('../src/lib/operations');
const connection = mongoose.connection as any;
const originalTransaction = connection.transaction;
let transactionCalls = 0;
connection.transaction = async () => { transactionCalls++; throw new Error('Transaction must not start'); };
try {
  await assert.rejects(operate({ id: 'a'.repeat(24), spaId: 'b'.repeat(24), name: 'Owner', role: 'OWNER', cashier: false },
    'applyInvoiceAdjustment', {
      id: 'c'.repeat(24), expectedUpdatedAt: '2026-12-13T00:00:00.000Z', mode: 'VOID', total: 0,
      reason: 'Verify unique index guard', returnUseIds: ['d'.repeat(24)], unperformedConfirmed: true,
      confirmed: true, expectedPreview: 'e'.repeat(64),
    }, 'index-readiness-test-key-12345'), (error: any) => error.status === 503);
  assert.equal(readinessCalls, 1);
  assert.equal(transactionCalls, 0, 'index readiness fails before the business transaction and any writes');
} finally {
  connection.transaction = originalTransaction;
}
console.log('TreatmentUse index operation guard fixture passed.');

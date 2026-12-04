import test from 'node:test';
import assert from 'node:assert/strict';
import { tsImport } from 'tsx/esm/api';

const demo = await tsImport('../scripts/lib/platform-preview-demo.ts', import.meta.url);
const spaId = 'a'.repeat(24);
const staffIds = ['b'.repeat(24), 'c'.repeat(24), 'd'.repeat(24)];
const day = '2026-12-01';

test('demo manifest is stable, tenant-scoped and has unique retry keys', () => {
  const first = demo.buildDemoManifest(spaId, staffIds, day);
  const replay = demo.buildDemoManifest(spaId, staffIds, day);
  assert.deepEqual(replay, first);
  assert.equal(first.version, 1);
  assert.equal(first.day, day);
  assert.deepEqual(first.months, ['2026-09', '2026-10', '2026-11']);
  assert.equal(new Set(first.keys).size, first.keys.length);
  assert.ok(first.keys.every(key => key.includes(spaId)));
  assert.notEqual(demo.idempotencyKey(spaId, 'invoice-0-2026-09'), demo.idempotencyKey('e'.repeat(24), 'invoice-0-2026-09'));
  assert.throws(() => demo.buildDemoManifest(spaId, [staffIds[0], staffIds[0], staffIds[2]], day), /duplicate staff IDs/);
});

test('CLI defaults to read-only dry-run and requires explicit apply confirmation', () => {
  const args = ['--spa-id', spaId, '--spa-id', 'e'.repeat(24)];
  assert.deepEqual(demo.parseDemoArgs(args), { apply: false, spaIds: [spaId, 'e'.repeat(24)] });
  assert.deepEqual(demo.parseDemoArgs([...args, '--apply', '--confirm-preview=spacare_preview']), {
    apply: true,
    spaIds: [spaId, 'e'.repeat(24)],
  });
  assert.throws(() => demo.parseDemoArgs([...args, '--apply']), /confirm-preview/);
  assert.throws(() => demo.parseDemoArgs(['--spa-id', spaId]), /at least two/);
});

test('Preview environment guard requires exact flags, pinned staging host and database', () => {
  const env = {
    VERCEL_ENV: 'preview',
    SPACARE_ENV: 'preview',
    SPACARE_TARGET_DATABASE: 'spacare_preview',
    MONGODB_URI: 'mongodb+srv://spacare-staging.vufhaa2.mongodb.net/spacare_preview?retryWrites=true',
  };
  assert.doesNotThrow(() => demo.assertPreviewDemoEnvironment(env));
  for (const [key, value] of [
    ['VERCEL_ENV', 'production'],
    ['SPACARE_ENV', 'production'],
    ['SPACARE_TARGET_DATABASE', 'spacare_test'],
    ['MONGODB_URI', 'mongodb+srv://other.mongodb.net/spacare_preview'],
    ['MONGODB_URI', 'mongodb+srv://spacare-staging.vufhaa2.mongodb.net/spacare_test'],
  ]) {
    assert.throws(() => demo.assertPreviewDemoEnvironment({ ...env, [key]: value }), /Blocked/);
  }
  for (const host of [
    'spacare-staging.vufhaa2.mongodb.net',
    'SPACARE-STAGING.VUFHAA2.MONGODB.NET',
    'ac-spacare-staging-shard-00-00.vufhaa2.mongodb.net',
    'AC-SPACARE-STAGING-SHARD-00-01.VUFHAA2.MONGODB.NET',
    'spacare-staging-shard-00-00.vufhaa2.mongodb.net',
    'shard-00-00.spacare-staging.vufhaa2.mongodb.net',
  ]) {
    assert.doesNotThrow(() => demo.assertConnectedPreviewDatabase({
      host,
      db: { databaseName: 'spacare_preview' },
    }));
  }

  for (const connection of [
    { host: 'other.mongodb.net', db: { databaseName: 'spacare_preview' } },
    { host: 'other.vufhaa2.mongodb.net', db: { databaseName: 'spacare_preview' } },
    { host: 'ac-other-shard-00-00.vufhaa2.mongodb.net', db: { databaseName: 'spacare_preview' } },
    { host: 'evil-spacare-staging-shard-00-00.vufhaa2.mongodb.net', db: { databaseName: 'spacare_preview' } },
    { host: 'attacker-spacare-staging.vufhaa2.mongodb.net', db: { databaseName: 'spacare_preview' } },
    { host: 'spacare-staging.vufhaa2.mongodb.net.attacker.example', db: { databaseName: 'spacare_preview' } },
    { host: 'ac-spacare-staging-shard-00-00.vufhaa2.mongodb.net.attacker.example', db: { databaseName: 'spacare_preview' } },
    { host: 'localhost', db: { databaseName: 'spacare_preview' } },
    { host: '', db: { databaseName: 'spacare_preview' } },
    { host: '   ', db: { databaseName: 'spacare_preview' } },
    { host: undefined, db: { databaseName: 'spacare_preview' } },
    { host: 'spacare-staging.vufhaa2.mongodb.net.', db: { databaseName: 'spacare_preview' } },
    { host: 'spacare-staging.vufhaa2.mongodb.net:27017', db: { databaseName: 'spacare_preview' } },
    { host: 'spacare-staging.vufhaa2.mongodb.net', db: { databaseName: 'spacare_live' } },
    { host: 'ac-spacare-staging-shard-00-00.vufhaa2.mongodb.net', db: { databaseName: 'spacare_test' } },
  ]) {
    assert.throws(
      () => demo.assertConnectedPreviewDatabase(connection),
      /connected database identity/
    );
  }
});

test('demo spa validation requires private reserved namespace and active state for seeding', () => {
  assert.doesNotThrow(() => demo.assertDemoSpa({
    slug: 'preview-demo-north-01',
    active: true,
    publicEnabled: false,
  }));
  assert.throws(() => demo.assertDemoSpa({
    slug: 'real-spa',
    active: true,
    publicEnabled: false,
  }), /private Preview demo spa/);
  assert.throws(() => demo.assertDemoSpa({
    slug: 'preview-demo-public',
    active: true,
    publicEnabled: true,
  }), /private Preview demo spa/);
});

test('invoice payment, adjustment credit and refund receipts reconcile exactly', () => {
  const invoice = {
    total: 150_000,
    paid: 150_000,
    adjustmentCredit: 0,
    refunded: 50_000,
    payments: [{ amount: 200_000, receiptId: 'payment-receipt' }],
    receipts: [{
      _id: 'payment-receipt',
      amount: 200_000,
      kind: 'PAYMENT',
      direction: 'IN',
    }],
    refundReceipts: [{
      amount: 50_000,
      kind: 'REFUND',
      direction: 'OUT',
    }],
  };
  assert.doesNotThrow(() => demo.assertInvoiceReconciliation(invoice));
  assert.throws(() => demo.assertInvoiceReconciliation({
    ...invoice,
    refundReceipts: [],
  }), /do not reconcile/);
  assert.throws(() => demo.assertInvoiceReconciliation({
    ...invoice,
    receipts: [{ ...invoice.receipts[0], amount: 199_000 }],
  }), /does not match its receipt/);
});

test('payroll totals, ledger ownership and paid receipt follow status', () => {
  const draft = {
    id: 'payroll-1',
    staffId: staffIds[0],
    status: 'DRAFT',
    earnedBase: 6_000_000,
    commissionTotal: 45_000,
    bonus: 50_000,
    deductions: 0,
    advance: 0,
    total: 6_095_000,
    ledgerAmounts: [45_000],
    ledgerPayrollIds: [null],
  };
  assert.doesNotThrow(() => demo.assertPayrollReconciliation(draft));

  const approved = {
    ...draft,
    status: 'APPROVED',
    ledgerPayrollIds: [draft.id],
    bonus: 0,
    total: 6_045_000,
  };
  assert.doesNotThrow(() => demo.assertPayrollReconciliation(approved));

  const paid = {
    ...approved,
    status: 'PAID',
    receipt: {
      payrollId: approved.id,
      employeeId: approved.staffId,
      amount: approved.total,
      kind: 'PAYROLL',
      direction: 'OUT',
    },
  };
  assert.doesNotThrow(() => demo.assertPayrollReconciliation(paid));
  assert.throws(() => demo.assertPayrollReconciliation({
    ...paid,
    receipt: { ...paid.receipt, employeeId: staffIds[1] },
  }), /payout receipt/);
  assert.throws(() => demo.assertPayrollReconciliation({
    ...approved,
    ledgerPayrollIds: [null],
  }), /ledger ownership/);
});

import assert from 'node:assert/strict';
import {
  assertTreatmentUseAdjustmentIndexReady,
  hasTreatmentUseAdjustmentUniqueIndex,
  TREATMENT_USE_ADJUSTMENT_INDEX_KEY,
  TREATMENT_USE_ADJUSTMENT_INDEX_NAME,
} from '../src/lib/treatment-use-adjustment-indexes';
import {
  runTreatmentUseAdjustmentIndexMigration,
  formatTreatmentUseAdjustmentIndexFailure,
  treatmentUseAdjustmentDuplicateGroupsPipeline,
} from '../scripts/treatment-use-adjustment-index';
import { TreatmentUseAdjustment } from '../src/lib/models';
import { MongoTargetConfigError } from '../src/lib/mongo-target.js';
import type { resolveMongoTarget } from '../src/lib/mongo-target.js';

const duplicatePipeline = treatmentUseAdjustmentDuplicateGroupsPipeline();
assert.deepEqual(duplicatePipeline, [
  { $group: { _id: {
    spaId: { $ifNull: ['$spaId', null] },
    treatmentUseId: { $ifNull: ['$treatmentUseId', null] },
  }, count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } },
  { $count: 'duplicateGroups' },
]);

function countDuplicateGroupsInMemory(documents: Record<string, unknown>[]) {
  const counts = new Map<string, number>();
  for (const document of documents) {
    const key = JSON.stringify([
      document.spaId == null ? null : document.spaId,
      document.treatmentUseId == null ? null : document.treatmentUseId,
    ]);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.values()].filter(count => count > 1).length;
}

assert.equal(countDuplicateGroupsInMemory([{ spaId: 'spa-a', treatmentUseId: 'use-a' }]), 0,
  'a complete valid compound key is accepted');
assert.equal(countDuplicateGroupsInMemory([
  { spaId: 'spa-a', treatmentUseId: 'use-a' },
  { spaId: 'spa-a', treatmentUseId: 'use-a' },
]), 1, 'identical compound keys form one duplicate group');
assert.equal(countDuplicateGroupsInMemory([
  { spaId: 'spa-a' },
  { spaId: 'spa-a', treatmentUseId: null },
]), 1, 'missing and null treatmentUseId collide like the unique index key');
assert.equal(countDuplicateGroupsInMemory([
  { treatmentUseId: 'use-a' },
  { spaId: null, treatmentUseId: 'use-a' },
]), 1, 'missing and null spaId collide like the unique index key');
assert.equal(countDuplicateGroupsInMemory([{}, {}]), 1, 'documents missing both fields share the null/null key');
assert.equal(countDuplicateGroupsInMemory([
  { spaId: 'spa-a', treatmentUseId: 'use-a' },
  { spaId: 'spa-a', treatmentUseId: 'use-b' },
  { spaId: 'spa-b', treatmentUseId: 'use-a' },
  { spaId: 'spa-c', treatmentUseId: null },
]), 0, 'distinct normalized compound keys are accepted');

const validIndex = { name: TREATMENT_USE_ADJUSTMENT_INDEX_NAME, key: { spaId: 1, treatmentUseId: 1 }, unique: true };
assert.equal(TreatmentUseAdjustment.collection.collectionName, 'treatmentuseadjustments');
assert.equal(hasTreatmentUseAdjustmentUniqueIndex([validIndex]), true);
for (const indexes of [
  [],
  [{ ...validIndex, name: 'wrong_name' }],
  [{ ...validIndex, key: { treatmentUseId: 1, spaId: 1 } }],
  [{ ...validIndex, unique: false }],
  [{ ...validIndex, sparse: true }],
  [{ ...validIndex, partialFilterExpression: { spaId: { $exists: true } } }],
  [validIndex, { ...validIndex, name: 'duplicate_name' }],
  [{ name: TREATMENT_USE_ADJUSTMENT_INDEX_NAME, key: { spaId: 1, wrongId: 1 }, unique: true }],
]) assert.equal(hasTreatmentUseAdjustmentUniqueIndex(indexes), false);

await assertTreatmentUseAdjustmentIndexReady(async () => [validIndex]);
await assert.rejects(assertTreatmentUseAdjustmentIndexReady(async () => []), (error: any) => error.status === 503);
await assert.rejects(assertTreatmentUseAdjustmentIndexReady(async () => { throw new Error('driver details are intentionally hidden'); }),
  (error: any) => error.status === 503 && !error.message.includes('driver details'));

type Target = ReturnType<typeof resolveMongoTarget>;
const previewTarget = (overrides: Partial<Target> = {}): Target => ({
  environment: 'preview', database: 'spacare_preview', hostname: 'preview.example.test', port: '27017',
  protocol: 'mongodb:', uri: 'mongodb://preview.example.test:27017/spacare_preview',
  fingerprint: 'synthetic-fingerprint', replicaSet: 'rs0', directConnection: false,
  allowedHosts: ['preview.example.test:27017'], productionHosts: ['production.example.test'],
  ...overrides,
});

const makeDependencies = (options: {
  database?: string; collection?: string; exists?: boolean; duplicates?: number; indexes?: any[];
  environment?: { SPACARE_ENV?: string; VERCEL_ENV?: string; VERCEL?: string };
  target?: Target;
  targetError?: unknown;
} = {}) => {
  let indexes = options.indexes || [];
  const calls = { connect: 0, disconnect: 0, create: 0 };
  const dependencies = {
    environment() { return options.environment || { SPACARE_ENV: 'preview' }; },
    resolveTarget() {
      if (options.targetError) throw options.targetError;
      return options.target || previewTarget({ database: options.database || 'spacare_preview' });
    },
    async connect() { calls.connect++; },
    async disconnect() { calls.disconnect++; },
    databaseName() { return options.database || 'spacare_preview'; },
    collectionName() { return options.collection || 'treatmentuseadjustments'; },
    async collectionExists() { return options.exists ?? true; },
    async listIndexes() { return indexes; },
    async countDuplicateGroups() { return options.duplicates || 0; },
    async createIndex() {
      calls.create++;
      indexes = [...indexes, { name: TREATMENT_USE_ADJUSTMENT_INDEX_NAME, key: { ...TREATMENT_USE_ADJUSTMENT_INDEX_KEY }, unique: true }];
    },
  };
  return { dependencies, calls };
};

const secretSentinels = {
  MONGODB_URI: 'mongodb://sentinel-user:sentinel-password@secret-host.invalid/secret-database',
  SPACARE_MONGODB_ALLOWED_HOSTS: 'allowlist-secret-sentinel',
  SPACARE_MONGODB_PRODUCTION_HOSTS: 'production-host-secret-sentinel',
};
const safeDiagnosticFailure = makeDependencies({
  environment: { SPACARE_ENV: 'preview', VERCEL_ENV: 'preview', ...secretSentinels },
  targetError: new MongoTargetConfigError('PRE_CONNECT_URI_INVALID'),
});
let capturedFailure: unknown;
try {
  await runTreatmentUseAdjustmentIndexMigration([], safeDiagnosticFailure.dependencies);
} catch (error) {
  capturedFailure = error;
}
assert.ok(capturedFailure);
const safeFailureLog = formatTreatmentUseAdjustmentIndexFailure(capturedFailure);
assert.match(safeFailureLog, /PREVIEW_TARGET_INVALID/);
assert.match(safeFailureLog, /PRE_CONNECT_URI_INVALID/);
for (const secret of Object.values(secretSentinels)) assert.equal(safeFailureLog.includes(secret), false);
assert.equal(safeFailureLog.includes('sentinel-password'), false);
assert.equal(safeFailureLog.includes('missing=MONGODB_URI'), false,
  'a present but invalid URI must not be reported as a missing variable');
assert.equal(safeDiagnosticFailure.calls.connect, 0);

const missingMongoUri = makeDependencies({
  environment: { SPACARE_ENV: 'preview' },
  targetError: new MongoTargetConfigError('PRE_CONNECT_URI_INVALID'),
});
let missingUriFailure: unknown;
try {
  await runTreatmentUseAdjustmentIndexMigration([], missingMongoUri.dependencies);
} catch (error) {
  missingUriFailure = error;
}
assert.match(formatTreatmentUseAdjustmentIndexFailure(missingUriFailure), /missing=MONGODB_URI/);
assert.equal(missingMongoUri.calls.connect, 0);

const dryRun = makeDependencies({ environment: { SPACARE_ENV: 'preview', VERCEL_ENV: 'preview' } });
assert.deepEqual(await runTreatmentUseAdjustmentIndexMigration([], dryRun.dependencies), {
  mode: 'dry-run', database: 'spacare_preview', collection: 'treatmentuseadjustments', duplicateGroups: 0,
  index: TREATMENT_USE_ADJUSTMENT_INDEX_NAME, status: 'would-create',
});
assert.equal(dryRun.calls.create, 0);
assert.equal(dryRun.calls.disconnect, 1);

const missingConfirmation = makeDependencies();
await assert.rejects(runTreatmentUseAdjustmentIndexMigration(['--apply'], missingConfirmation.dependencies),
  /EXPLICIT_CONFIRMATION_REQUIRED/);
assert.equal(missingConfirmation.calls.connect, 0);

const selectedDatabase = makeDependencies();
await assert.rejects(runTreatmentUseAdjustmentIndexMigration(['--expected-database=production_db'], selectedDatabase.dependencies),
  /INVALID_ARGUMENTS/);
assert.equal(selectedDatabase.calls.connect, 0);

const productionEnvironment = makeDependencies({ environment: { SPACARE_ENV: 'production' } });
await assert.rejects(runTreatmentUseAdjustmentIndexMigration([], productionEnvironment.dependencies), /PREVIEW_ENV_REQUIRED/);
assert.equal(productionEnvironment.calls.connect, 0);

const productionHostname = makeDependencies({ target: previewTarget({ hostname: 'production.example.test' }) });
await assert.rejects(runTreatmentUseAdjustmentIndexMigration([], productionHostname.dependencies), /PRODUCTION_HOST_REJECTED/);
assert.equal(productionHostname.calls.connect, 0);

const missingPreviewAllowlist = makeDependencies({ target: previewTarget({ allowedHosts: [] }) });
await assert.rejects(runTreatmentUseAdjustmentIndexMigration([], missingPreviewAllowlist.dependencies), /PREVIEW_HOST_NOT_ALLOWLISTED/);
assert.equal(missingPreviewAllowlist.calls.connect, 0);

const wrongTargetDatabase = makeDependencies({ target: previewTarget({ database: 'other_database' }) });
await assert.rejects(runTreatmentUseAdjustmentIndexMigration([], wrongTargetDatabase.dependencies), /DATABASE_MISMATCH/);
assert.equal(wrongTargetDatabase.calls.connect, 0);

const missingEnvironment = makeDependencies({ environment: {} });
await assert.rejects(runTreatmentUseAdjustmentIndexMigration([], missingEnvironment.dependencies), /PREVIEW_ENV_REQUIRED/);
assert.equal(missingEnvironment.calls.connect, 0);

const vercelProduction = makeDependencies({ environment: { SPACARE_ENV: 'preview', VERCEL_ENV: 'production' } });
await assert.rejects(runTreatmentUseAdjustmentIndexMigration([], vercelProduction.dependencies), /VERCEL_ENV_MISMATCH/);
assert.equal(vercelProduction.calls.connect, 0);

const vercelInvalid = makeDependencies({ environment: { SPACARE_ENV: 'preview', VERCEL_ENV: 'staging' } });
await assert.rejects(runTreatmentUseAdjustmentIndexMigration([], vercelInvalid.dependencies), /VERCEL_ENV_MISMATCH/);
assert.equal(vercelInvalid.calls.connect, 0);

const vercelMissingEnvironment = makeDependencies({ environment: { SPACARE_ENV: 'preview', VERCEL: '1' } });
await assert.rejects(runTreatmentUseAdjustmentIndexMigration([], vercelMissingEnvironment.dependencies), /VERCEL_ENV_MISMATCH/);
assert.equal(vercelMissingEnvironment.calls.connect, 0);

const duplicate = makeDependencies({ duplicates: 1 });
await assert.rejects(runTreatmentUseAdjustmentIndexMigration([
  '--apply', '--confirm-treatment-use-adjustment-index',
], duplicate.dependencies), /DUPLICATE_GROUPS_1/);
assert.equal(duplicate.calls.create, 0);
assert.equal(duplicate.calls.disconnect, 1);

const wrongDatabase = makeDependencies({ database: 'other_database' });
await assert.rejects(runTreatmentUseAdjustmentIndexMigration([], wrongDatabase.dependencies),
  /DATABASE_MISMATCH/);
assert.equal(wrongDatabase.calls.create, 0);

const wrongCollection = makeDependencies({ collection: 'another_collection' });
await assert.rejects(runTreatmentUseAdjustmentIndexMigration([], wrongCollection.dependencies),
  /COLLECTION_MISMATCH/);
assert.equal(wrongCollection.calls.create, 0);

const conflicting = makeDependencies({ indexes: [{ name: TREATMENT_USE_ADJUSTMENT_INDEX_NAME, key: { spaId: 1, treatmentUseId: 1 }, unique: false }] });
await assert.rejects(runTreatmentUseAdjustmentIndexMigration([], conflicting.dependencies), /INDEX_CONFLICT/);
assert.equal(conflicting.calls.create, 0);

const apply = makeDependencies();
const applied = await runTreatmentUseAdjustmentIndexMigration([
  '--apply', '--confirm-treatment-use-adjustment-index',
], apply.dependencies);
assert.equal(applied.status, 'created-and-verified');
assert.equal(apply.calls.create, 1);
assert.equal(apply.calls.disconnect, 1);
console.log('TreatmentUse index readiness and migration fixture passed.');

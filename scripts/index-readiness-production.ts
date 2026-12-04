import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { createMongoTopologyGuard, MongoTopologyError, resolveMongoTarget, verifyConnectedMongoTopology } from '../src/lib/mongo-target.js';
import { Commission, InvoiceLineCommission } from '../src/lib/models';
import manifest from './invoice-line-commission-index-manifest.json';
import { ReadinessError, safeError, checkPrivileges, checkConcerns, preserveLegacy } from './index-readiness-policy.mjs';

type IndexInfo = mongoose.mongo.IndexDescription;
const expected: Array<{ key: Record<string, 1 | -1>; unique: boolean }> = manifest.indexes.map(index => ({ key: index.key as unknown as Record<string, 1 | -1>, unique: index.unique }));
const expectedLegacy: Array<{ key: Record<string, 1 | -1>; unique: boolean }> = [
  { key: { spaId: 1, sourceType: 1, sourceId: 1 }, unique: true },
  { key: { spaId: 1, invoiceId: 1 }, unique: true },
  { key: { spaId: 1, staffId: 1, earnedAt: -1 }, unique: false },
];

function fail(message: string): never { throw new ReadinessError(message.split(':')[0]); }
function sha256(value: string) { return createHash('sha256').update(value).digest('hex'); }
function keyOf(key: Record<string, number>) { return Object.entries(key).map(([name, direction]) => `${name}:${direction}`).join(','); }
function optionOf(value: unknown) { return value === undefined ? null : value; }
function exactOptions(index: IndexInfo, wanted: { unique: boolean }) {
  return Boolean(index.unique) === wanted.unique
    && Boolean(index.sparse) === false
    && Boolean(index.hidden) === false
    && optionOf(index.expireAfterSeconds) === null
    && JSON.stringify(optionOf(index.partialFilterExpression)) === 'null'
    && JSON.stringify(optionOf(index.collation)) === 'null';
}
function inspect(indexes: IndexInfo[], wantedIndexes = expected) {
  const problems: string[] = [];
  for (const wanted of wantedIndexes) {
    const found = indexes.find(index => keyOf(index.key as Record<string, number>) === keyOf(wanted.key));
    if (!found) problems.push(`missing ${keyOf(wanted.key)}`);
    else if (!exactOptions(found, wanted)) problems.push(`mismatched options ${keyOf(wanted.key)}`);
  }
  return problems;
}

export function guardTarget(uri: string, env: NodeJS.ProcessEnv = process.env) {
  let configured: ReturnType<typeof resolveMongoTarget>;
  try { configured = resolveMongoTarget(env, uri); }
  catch { fail('BLOCKED_TARGET: MongoDB target does not match the explicit environment allowlist.'); }
  if (configured.environment !== 'production') fail('BLOCKED_TARGET: SPACARE_ENV must be production.');
  if (env.ATLAS_URI || env.MONGODB_ATLAS_URI) fail('BLOCKED_TARGET: Atlas variables are forbidden.');
  const parsed = new URL(uri);
  if (!parsed.hostname || ['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname)) fail('BLOCKED_TARGET: localhost is not a Production target.');
  const approvedHash = (env.SPACARE_APPROVED_URI_SHA256 || '').toLowerCase();
  const approvedHost = env.SPACARE_APPROVED_HOST || '';
  const approvedDb = env.SPACARE_APPROVED_DB_NAME || '';
  const approvedReplicaSet = env.SPACARE_APPROVED_REPLICA_SET || '';
  if (!/^[a-f0-9]{64}$/.test(approvedHash) || sha256(uri) !== approvedHash) fail('BLOCKED_TARGET: URI hash does not match the approved target.');
  if (parsed.hostname !== approvedHost || parsed.pathname.slice(1) !== approvedDb || approvedDb !== configured.database || !approvedReplicaSet) fail('BLOCKED_TARGET: host, database or replica-set pin is missing.');
  if (configured.replicaSet && configured.replicaSet !== approvedReplicaSet) fail('BLOCKED_TARGET: replica-set configuration conflicts with approved target.');
  return { ...configured, replicaSet: approvedReplicaSet, targetHash: approvedHash };
}

type GuardedTarget = ReturnType<typeof guardTarget>;

export type ProductionReadinessDependencies = {
  connect(target: GuardedTarget): Promise<void>;
  disconnect(): Promise<void>;
  assertVerified(): void;
  listCollections(name: string): Promise<number>;
  getConnectionStatus(): Promise<{ authInfo?: { authenticatedUserPrivileges?: unknown } }>;
  getDefaultRWConcern(): Promise<unknown>;
  listLegacyIndexes(): Promise<IndexInfo[]>;
  listTargetIndexes(): Promise<IndexInfo[]>;
  countDuplicates(): Promise<number>;
  createTargetCollection(): Promise<void>;
  createTargetIndex(key: Record<string, 1 | -1>, options: Record<string, unknown>): Promise<void>;
};

async function duplicateCount(collection: mongoose.mongo.Collection) {
  const groups = [
    ['spaId', 'invoiceId', 'lineId', 'category'],
    ['spaId', 'sourceType', 'sourceId'],
  ];
  let count = 0;
  for (const fields of groups) {
    const result = await collection.aggregate([
      { $group: { _id: Object.fromEntries(fields.map(field => [field, `$${field}`])), count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $count: 'duplicates' },
    ]).toArray();
    count += Number(result[0]?.duplicates || 0);
  }
  return count;
}

export function createProductionReadinessDependencies(
  mongooseClient: Pick<typeof mongoose, 'connect' | 'disconnect' | 'connection'> = mongoose,
): ProductionReadinessDependencies {
  let activeGuard: ReturnType<typeof createMongoTopologyGuard> | undefined;

  function assertVerified() {
    if (!activeGuard) throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
    activeGuard.assertVerified();
  }

  return {
    async connect(target) {
      if (mongooseClient.connection.readyState !== 0) fail('BLOCKED_TARGET: refusing to reuse an existing database pool.');
      await mongooseClient.connect(target.uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
      try {
        activeGuard = await verifyConnectedMongoTopology(mongooseClient.connection, target, activeGuard);
      } catch (error) {
        activeGuard?.dispose();
        activeGuard = undefined;
        await mongooseClient.disconnect().catch(() => {});
        throw error;
      }
    },
    async disconnect() {
      activeGuard?.dispose();
      activeGuard = undefined;
      if (mongooseClient.connection.readyState !== 0) await mongooseClient.disconnect();
    },
    assertVerified,
    async listCollections(name) {
      assertVerified();
      return (await mongooseClient.connection.db!.listCollections({ name }, { nameOnly: true }).toArray()).length;
    },
    async getConnectionStatus() {
      assertVerified();
      return mongooseClient.connection.db!.command({ connectionStatus: 1, showPrivileges: true });
    },
    async getDefaultRWConcern() {
      assertVerified();
      return mongooseClient.connection.db!.admin().command({ getDefaultRWConcern: 1 });
    },
    async listLegacyIndexes() {
      assertVerified();
      return Commission.collection.indexes();
    },
    async listTargetIndexes() {
      assertVerified();
      return InvoiceLineCommission.collection.indexes();
    },
    async countDuplicates() {
      assertVerified();
      return duplicateCount(InvoiceLineCommission.collection);
    },
    async createTargetCollection() {
      assertVerified();
      await mongooseClient.connection.db!.createCollection(manifest.collection);
    },
    async createTargetIndex(key, options) {
      assertVerified();
      await InvoiceLineCommission.collection.createIndex(key, options);
    },
  };
}

export async function runProductionIndexReadiness(
  args = process.argv.slice(2),
  env = process.env,
  dependencies: ProductionReadinessDependencies = createProductionReadinessDependencies(),
) {
  const uri = env.MONGODB_URI || '';
  if (!uri) fail('BLOCKED_TARGET: MONGODB_URI is required.');
  const target = guardTarget(uri, env);
  const apply = args.includes('--apply');
  if (apply && (!args.includes('--approve-index-readiness')
    || env.SPACARE_INDEX_READINESS_APPROVAL !== 'PRODUCTION_APPROVED'
    || !env.SPACARE_CHANGE_TICKET?.trim()
    || env.SPACARE_BACKUP_VERIFIED !== 'YES'
    || env.SPACARE_RESTORE_REHEARSAL !== 'YES')) {
    fail('BLOCKED_APPLY: explicit approval, change ticket, backup verification and restore rehearsal are required.');
  }

  await dependencies.connect(target);
  try {
    dependencies.assertVerified();
    const status = await dependencies.getConnectionStatus();
    checkPrivileges(status.authInfo?.authenticatedUserPrivileges, target.database, apply);
    checkConcerns(await dependencies.getDefaultRWConcern());
    const legacyIndexes = await dependencies.listLegacyIndexes();
    const legacyProblems = inspect(legacyIndexes, expectedLegacy);
    if (legacyProblems.length) fail('BLOCKED_LEGACY_INDEX: Commission legacy index manifest does not match.');
    const exists = (await dependencies.listCollections(manifest.collection)) > 0;
    let indexes = exists ? await dependencies.listTargetIndexes() : [];
    const duplicates = exists ? await dependencies.countDuplicates() : 0;
    if (duplicates) fail('BLOCKED_DATA: duplicate keys exist for a required unique index.');
    let problems = inspect(indexes);
    if (apply && problems.some(problem => problem.startsWith('mismatched'))) fail('BLOCKED_INDEX: existing index options do not match the approved manifest.');
    await preserveLegacy(() => dependencies.listLegacyIndexes(), async () => {
      if (apply && problems.length) {
        dependencies.assertVerified();
        if (!exists) await dependencies.createTargetCollection();
        for (const wanted of expected) {
          dependencies.assertVerified();
          const found = indexes.find(index => keyOf(index.key as Record<string, number>) === keyOf(wanted.key));
          if (!found) await dependencies.createTargetIndex(wanted.key, wanted.unique ? { unique: true } : {});
        }
        indexes = await dependencies.listTargetIndexes();
        problems = inspect(indexes);
      }
    });
    const report = { mode: apply ? 'apply' : 'dry-run', targetHash: target.targetHash, privileges: 'verified', legacyCommission: 'unchanged', duplicateGroups: duplicates, problems };
    console.log(JSON.stringify(report, null, 2));
    return { report, exitCode: problems.length ? 2 : 0 };
  } finally {
    await dependencies.disconnect();
  }
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  runProductionIndexReadiness()
    .then(({ exitCode }) => { if (exitCode) process.exitCode = exitCode; })
    .catch(error => { console.error(safeError(error)); process.exitCode = 1; });
}

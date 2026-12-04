import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import {
  createManagedMongoClient,
  MongoTopologyError,
  resolveMongoTarget,
} from '../src/lib/mongo-target.js';
import {
  assertPreviewEnvironment,
  duplicatePipeline,
  EXPECTED_PREVIEW_INDEXES,
  inspectIndexes,
  keySignature,
  PREVIEW_COLLECTIONS,
  PREVIEW_TARGET_DATABASE,
  PreviewReadinessError,
  safeError,
} from './index-readiness-preview-policy.mjs';

export const REQUIRED_APPLY_CONFIRMATION = 'YES_CREATE_ONLY_SIX_COMMISSION_INDEXES';
const TOPOLOGY_TIMEOUT_MS = 8000;
const QUERY_TIMEOUT_MS = 15000;

type PreviewCollectionName = (typeof PREVIEW_COLLECTIONS)[number];
type ExpectedIndexSpec = { key: Record<string, 1 | -1>; unique: boolean };

export type IndexMetadata = {
  name?: string;
  key?: Record<string, number>;
  unique?: boolean;
  sparse?: boolean;
  hidden?: boolean;
  expireAfterSeconds?: number;
  partialFilterExpression?: Record<string, unknown>;
  collation?: Record<string, unknown>;
};

export type IndexActionEntry = {
  collection: PreviewCollectionName;
  keySignature: string;
  unique: boolean;
  status: 'created' | 'already_existed' | 'failed' | 'timed_out';
  errorCode?: string;
  indexState?: 'present' | 'absent' | 'unknown';
  operationOutcome?: 'resolved' | 'rejected';
  verificationErrorCode?: string;
};

export type PreviewIndexApplyReport = {
  mode: 'PREVIEW_INDEX_APPLY';
  target: 'spacare_preview';
  topologyStatus: 'VERIFIED' | 'UNVERIFIED';
  verifiedCollections: PreviewCollectionName[];
  created: IndexActionEntry[];
  alreadyExisted: IndexActionEntry[];
  failed: IndexActionEntry[];
  verifiedAfter: boolean;
  result: 'APPLIED' | 'NO_OP' | 'FAILED';
  errorCode?: string;
  reconciliationRequired?: boolean;
};

type IndexCreateResult =
  | { status: 'created' }
  | {
      status: 'failed' | 'timed_out';
      indexState: 'present' | 'absent' | 'unknown';
      operationOutcome: 'resolved' | 'rejected';
      errorCode: string;
      verificationErrorCode?: string;
    };

export type PreviewIndexApplyDependencies = {
  connect(target: ReturnType<typeof resolveMongoTarget>): Promise<void>;
  disconnect(): Promise<void>;
  assertVerified(): void;
  listExistingCollections(names: readonly PreviewCollectionName[]): Promise<Set<PreviewCollectionName>>;
  listIndexes(collection: PreviewCollectionName): Promise<IndexMetadata[]>;
  hasDuplicates(collection: PreviewCollectionName, fields: string[]): Promise<boolean>;
  createIndex(
    collection: PreviewCollectionName,
    key: Record<string, 1 | -1>,
    options: { unique?: true },
  ): Promise<IndexCreateResult>;
};

const EXPECTED_MAP = EXPECTED_PREVIEW_INDEXES as Record<
  PreviewCollectionName,
  ReadonlyArray<ExpectedIndexSpec>
>;

export function defaultIndexName(key: Record<string, number>): string {
  return Object.entries(key)
    .map(([field, direction]) => `${field}_${String(direction)}`)
    .join('_');
}

function isApprovedIndex(collection: PreviewCollectionName, key: Record<string, 1 | -1>, options: { unique?: true }) {
  const allowed = EXPECTED_MAP[collection];
  if (!allowed) return false;
  const sig = keySignature(key);
  return allowed.some(spec => keySignature(spec.key) === sig && Boolean(options.unique) === Boolean(spec.unique));
}

export function validateApplyTarget(env: NodeJS.ProcessEnv) {
  assertPreviewEnvironment(env);
  if (env.SPACARE_PREVIEW_INDEX_APPLY !== REQUIRED_APPLY_CONFIRMATION) {
    throw new PreviewReadinessError('BLOCKED_APPLY_CONFIRMATION');
  }
  const target = resolveMongoTarget(env);
  if (target.environment !== 'preview' || target.database !== PREVIEW_TARGET_DATABASE) {
    throw new PreviewReadinessError('BLOCKED_TARGET');
  }
  if (!target.replicaSet) {
    throw new MongoTopologyError('TOPOLOGY_REPLICA_SET_REQUIRED');
  }
  const hostPort = target.port ? `${target.hostname}:${target.port}` : target.hostname;
  const allowed = target.allowedHosts.includes(target.hostname) || target.allowedHosts.includes(hostPort);
  const forbidden = target.productionHosts.includes(target.hostname) || target.productionHosts.includes(hostPort);
  if (!allowed || forbidden) {
    throw new PreviewReadinessError('BLOCKED_TARGET');
  }
  return target;
}

function assertAllowedCollection(collection: string): asserts collection is PreviewCollectionName {
  if (!(PREVIEW_COLLECTIONS as readonly string[]).includes(collection)) {
    throw new PreviewReadinessError('BLOCKED_COLLECTION_SCOPE');
  }
}

function findNameConflict(rawIndexes: IndexMetadata[], expected: ReadonlyArray<ExpectedIndexSpec>) {
  for (const wanted of expected) {
    const wantedName = defaultIndexName(wanted.key);
    const wantedSig = keySignature(wanted.key);
    const sameName = rawIndexes.find(index => index?.name === wantedName);
    if (sameName && keySignature(sameName.key) !== wantedSig) {
      return wantedName;
    }
  }
  return null;
}

async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, timeoutMs = QUERY_TIMEOUT_MS): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new PreviewReadinessError('BLOCKED_QUERY_TIMEOUT'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([run(controller.signal), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type OperationOutcome<T> =
  | { status: 'resolved'; value: T }
  | { status: 'rejected'; error: unknown };

async function waitForOperationSettlement<T>(
  run: () => Promise<T>,
  timeoutMs: number,
): Promise<{ timedOut: boolean; outcome: OperationOutcome<T> }> {
  const operation: Promise<OperationOutcome<T>> = Promise.resolve()
    .then(run)
    .then(
      value => ({ status: 'resolved', value }),
      error => ({ status: 'rejected', error }),
    );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ status: 'timed_out' }>(resolve => {
    timer = setTimeout(() => resolve({ status: 'timed_out' }), timeoutMs);
  });

  try {
    const first = await Promise.race([operation, timeout]);
    if (first.status !== 'timed_out') {
      return { timedOut: false, outcome: first };
    }

    // createIndex has no cancellation signal; keep the client open until the driver settles.
    return { timedOut: true, outcome: await operation };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createPreviewIndexApplyDependencies(
  createClient: (uri: string) => mongoose.mongo.MongoClient = uri =>
    new mongoose.mongo.MongoClient(uri, {
      serverSelectionTimeoutMS: TOPOLOGY_TIMEOUT_MS,
      connectTimeoutMS: TOPOLOGY_TIMEOUT_MS,
      socketTimeoutMS: QUERY_TIMEOUT_MS,
    }),
  { indexCreateTimeoutMs = QUERY_TIMEOUT_MS }: { indexCreateTimeoutMs?: number } = {},
): PreviewIndexApplyDependencies {
  let client: mongoose.mongo.MongoClient | undefined;
  let managed: ReturnType<typeof createManagedMongoClient> | undefined;
  let db: mongoose.mongo.Db | undefined;
  let closing: Promise<void> | undefined;

  function assertVerified() {
    if (!managed) throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
    managed.assertVerified();
  }

  async function closeActiveResources() {
    if (closing) return closing;
    db = undefined;
    const activeManaged = managed;
    if (!activeManaged) {
      const activeClient = client;
      client = undefined;
      if (!activeClient) return;
      closing = (async () => {
        try {
          await activeClient.close();
        } finally {
          closing = undefined;
        }
      })();
      return closing;
    }
    closing = (async () => {
      try {
        await activeManaged.close();
        if (activeManaged.phase === 'CLOSED') {
          if (managed === activeManaged) managed = undefined;
          client = undefined;
        }
      } finally {
        closing = undefined;
      }
    })();
    return closing;
  }

  return {
    async connect(target) {
      if (client || managed || closing) throw new PreviewReadinessError('BLOCKED_ALREADY_CONNECTED');
      const createdClient = createClient(target.uri);
      client = createdClient;
      const createdManaged = createManagedMongoClient(createdClient, target, { timeoutMs: TOPOLOGY_TIMEOUT_MS });
      managed = createdManaged;
      try {
        await createdManaged.verify();
        createdManaged.assertVerified();
        const targetDb = createdClient.db(PREVIEW_TARGET_DATABASE);
        if (!targetDb || targetDb.databaseName !== PREVIEW_TARGET_DATABASE) {
          throw new PreviewReadinessError('BLOCKED_TARGET');
        }
        db = targetDb;
      } catch (error) {
        await closeActiveResources().catch(() => {});
        throw error;
      }
    },
    async disconnect() {
      await closeActiveResources();
    },
    assertVerified,
    async listExistingCollections(names) {
      assertVerified();
      if (!db) throw new PreviewReadinessError('BLOCKED_NOT_CONNECTED');
      const targetDb = db;
      const rows = await withTimeout(signal =>
        targetDb.listCollections({ name: { $in: [...names] } }, { nameOnly: true, signal }).toArray(),
      );
      return new Set(
        rows
          .map(row => row.name)
          .filter((name): name is PreviewCollectionName =>
            (PREVIEW_COLLECTIONS as readonly string[]).includes(name),
          ),
      );
    },
    async listIndexes(collection) {
      assertVerified();
      assertAllowedCollection(collection);
      if (!db) throw new PreviewReadinessError('BLOCKED_NOT_CONNECTED');
      const targetCollection = db.collection(collection);
      return (await withTimeout(() =>
        targetCollection.listIndexes({ maxTimeMS: QUERY_TIMEOUT_MS }).toArray(),
      )) as IndexMetadata[];
    },
    async hasDuplicates(collection, fields) {
      assertVerified();
      assertAllowedCollection(collection);
      if (!db) throw new PreviewReadinessError('BLOCKED_NOT_CONNECTED');
      const targetCollection = db.collection(collection);
      const pipeline = duplicatePipeline(fields);
      const rows = await withTimeout(signal =>
        targetCollection.aggregate(pipeline, {
          maxTimeMS: QUERY_TIMEOUT_MS,
          allowDiskUse: false,
          signal,
        }).toArray(),
      );
      return rows.length > 0;
    },
    async createIndex(collection, key, options) {
      assertVerified();
      assertAllowedCollection(collection);
      if (!isApprovedIndex(collection, key, options)) {
        throw new PreviewReadinessError('BLOCKED_UNAPPROVED_INDEX');
      }
      if (!db) throw new PreviewReadinessError('BLOCKED_NOT_CONNECTED');
      const targetCollection = db.collection(collection);
      const { timedOut, outcome } = await waitForOperationSettlement(() =>
        targetCollection.createIndex(key, {
          ...(options.unique ? { unique: true } : {}),
          maxTimeMS: QUERY_TIMEOUT_MS,
        }),
        indexCreateTimeoutMs,
      );
      if (!timedOut && outcome.status === 'resolved') {
        return { status: 'created' };
      }

      let indexState: 'present' | 'absent' | 'unknown' = 'unknown';
      let verificationErrorCode: string | undefined;
      try {
        assertVerified();
        const indexes = (await targetCollection.listIndexes({ maxTimeMS: QUERY_TIMEOUT_MS }).toArray()) as IndexMetadata[];
        assertVerified();
        const inspection = inspectIndexes(indexes, [{
          key,
          unique: Boolean(options.unique),
        }]);
        if (inspection.ok && inspection.matched.length === 1) {
          indexState = 'present';
        } else if (inspection.missing.length === 1 && inspection.mismatched.length === 0) {
          indexState = 'absent';
        }
      } catch (error) {
        verificationErrorCode = safeError(error);
      }

      const errorCode = indexState === 'unknown'
        ? 'BLOCKED_INDEX_STATE_UNKNOWN_RECONCILE_BEFORE_RETRY'
        : timedOut
          ? 'BLOCKED_CREATE_INDEX_RESPONSE_TIMEOUT_RECONCILE_BEFORE_RETRY'
          : 'BLOCKED_CREATE_INDEX_OPERATION_FAILED_RECONCILE_BEFORE_RETRY';
      return {
        status: timedOut ? 'timed_out' : 'failed',
        indexState,
        operationOutcome: outcome.status,
        errorCode,
        ...(verificationErrorCode ? { verificationErrorCode } : {}),
      };
    },
  };
}

export async function runCreatePreviewCommissionIndexes(
  args: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  dependencies: PreviewIndexApplyDependencies = createPreviewIndexApplyDependencies(),
): Promise<{ report: PreviewIndexApplyReport; exitCode: number }> {
  if (args.length > 0) {
    throw new PreviewReadinessError('BLOCKED_UNSUPPORTED_ARGS');
  }

  const target = validateApplyTarget(env);
  const created: IndexActionEntry[] = [];
  const alreadyExisted: IndexActionEntry[] = [];
  const failed: IndexActionEntry[] = [];
  let connectAttempted = false;
  let primaryFailure = false;

  try {
    connectAttempted = true;
    await dependencies.connect(target);
    dependencies.assertVerified();

    // 1. Confirm both target collections already exist; never create collections.
    const existingCollections = await dependencies.listExistingCollections(PREVIEW_COLLECTIONS);
    for (const collectionName of PREVIEW_COLLECTIONS) {
      if (!existingCollections.has(collectionName)) {
        throw new PreviewReadinessError('BLOCKED_MISSING_COLLECTION');
      }
    }

    // 2. Inspect existing indexes for conflicts/mismatches before any mutation.
    const missingByCollection = new Map<PreviewCollectionName, Set<string>>();
    for (const collectionName of PREVIEW_COLLECTIONS) {
      dependencies.assertVerified();
      const expected = EXPECTED_MAP[collectionName];
      const rawIndexes = await dependencies.listIndexes(collectionName);
      const inspection = inspectIndexes(rawIndexes, [...expected]);
      if (inspection.mismatched.length > 0) {
        throw new PreviewReadinessError('BLOCKED_INDEX_MISMATCH');
      }
      if (findNameConflict(rawIndexes, expected)) {
        throw new PreviewReadinessError('BLOCKED_INDEX_NAME_CONFLICT');
      }
      missingByCollection.set(
        collectionName,
        new Set(inspection.missing.map(item => item.keySignature)),
      );
    }

    // 3. Scan duplicates for every unique index across both collections before creating any index.
    for (const collectionName of PREVIEW_COLLECTIONS) {
      const expected = EXPECTED_MAP[collectionName];
      for (const wanted of expected) {
        if (!wanted.unique) continue;
        dependencies.assertVerified();
        const hasDup = await dependencies.hasDuplicates(collectionName, Object.keys(wanted.key));
        if (hasDup) {
          throw new PreviewReadinessError('BLOCKED_DUPLICATE_KEY');
        }
      }
    }

    // 4. Create only missing indexes among the 6 approved definitions.
    const buildFailureReport = (
      error: unknown,
      reconciliationRequired = false,
    ): { report: PreviewIndexApplyReport; exitCode: number } => {
      const failReport: PreviewIndexApplyReport = {
        mode: 'PREVIEW_INDEX_APPLY',
        target: PREVIEW_TARGET_DATABASE,
        topologyStatus: (error as { name?: string } | null)?.name === 'MongoTopologyError' ? 'UNVERIFIED' : 'VERIFIED',
        verifiedCollections: [...PREVIEW_COLLECTIONS],
        created,
        alreadyExisted,
        failed,
        verifiedAfter: false,
        result: 'FAILED',
        errorCode: safeError(error),
        ...(reconciliationRequired ? { reconciliationRequired: true } : {}),
      };
      console.error(JSON.stringify(failReport, null, 2));
      return { report: failReport, exitCode: 1 };
    };

    for (const collectionName of PREVIEW_COLLECTIONS) {
      const expected = EXPECTED_MAP[collectionName];
      const missingSigs = missingByCollection.get(collectionName)!;
      for (const wanted of expected) {
        const sig = keySignature(wanted.key);
        if (!missingSigs.has(sig)) {
          alreadyExisted.push({
            collection: collectionName,
            keySignature: sig,
            unique: wanted.unique,
            status: 'already_existed',
          });
          continue;
        }
        try {
          dependencies.assertVerified();
          const options: { unique?: true } = wanted.unique ? { unique: true } : {};
          if (!isApprovedIndex(collectionName, wanted.key, options)) {
            throw new PreviewReadinessError('BLOCKED_UNAPPROVED_INDEX');
          }
          const createResult = await dependencies.createIndex(collectionName, wanted.key, options);
          if (createResult.status !== 'created') {
            failed.push({
              collection: collectionName,
              keySignature: sig,
              unique: wanted.unique,
              status: createResult.status,
              indexState: createResult.indexState,
              operationOutcome: createResult.operationOutcome,
              errorCode: createResult.errorCode,
              ...(createResult.verificationErrorCode
                ? { verificationErrorCode: createResult.verificationErrorCode }
                : {}),
            });
            return buildFailureReport(
              new PreviewReadinessError(createResult.errorCode),
              true,
            );
          }
          created.push({
            collection: collectionName,
            keySignature: sig,
            unique: wanted.unique,
            status: 'created',
          });
        } catch (error) {
          failed.push({
            collection: collectionName,
            keySignature: sig,
            unique: wanted.unique,
            status: 'failed',
            errorCode: safeError(error),
          });
          return buildFailureReport(error);
        }
      }
    }

    // 5. Re-read indexes on both collections and verify all 6 indexes match exactly.
    for (const collectionName of PREVIEW_COLLECTIONS) {
      try {
        dependencies.assertVerified();
        const expected = EXPECTED_MAP[collectionName];
        const afterIndexes = await dependencies.listIndexes(collectionName);
        const afterInspection = inspectIndexes(afterIndexes, [...expected]);
        if (!afterInspection.ok || afterInspection.matched.length !== expected.length) {
          throw new PreviewReadinessError('BLOCKED_POST_VERIFY_FAILED');
        }
      } catch (error) {
        failed.push({
          collection: collectionName,
          keySignature: 'post_verify',
          unique: false,
          status: 'failed',
          errorCode: safeError(error),
        });
        return buildFailureReport(error);
      }
    }

    const report: PreviewIndexApplyReport = {
      mode: 'PREVIEW_INDEX_APPLY',
      target: PREVIEW_TARGET_DATABASE,
      topologyStatus: 'VERIFIED',
      verifiedCollections: [...PREVIEW_COLLECTIONS],
      created,
      alreadyExisted,
      failed,
      verifiedAfter: true,
      result: created.length > 0 ? 'APPLIED' : 'NO_OP',
    };
    console.log(JSON.stringify(report, null, 2));
    return { report, exitCode: 0 };
  } catch (error) {
    primaryFailure = true;
    throw error;
  } finally {
    if (connectAttempted) {
      if (primaryFailure) {
        await dependencies.disconnect().catch(() => {});
      } else {
        await dependencies.disconnect();
      }
    }
  }
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  runCreatePreviewCommissionIndexes()
    .then(({ exitCode }) => {
      if (exitCode) process.exitCode = exitCode;
    })
    .catch(error => {
      const failureReport: PreviewIndexApplyReport = {
        mode: 'PREVIEW_INDEX_APPLY',
        target: PREVIEW_TARGET_DATABASE,
        topologyStatus: 'UNVERIFIED',
        verifiedCollections: [],
        created: [],
        alreadyExisted: [],
        failed: [],
        verifiedAfter: false,
        result: 'FAILED',
        errorCode: safeError(error),
      };
      console.error(JSON.stringify(failureReport, null, 2));
      process.exitCode = 1;
    });
}

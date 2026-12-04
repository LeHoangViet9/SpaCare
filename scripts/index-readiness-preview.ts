import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import {
  createManagedMongoClient,
  getMongoTopologyDiagnostic,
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

const TOPOLOGY_TIMEOUT_MS = 8000;
const QUERY_TIMEOUT_MS = 10000;

type PreviewCollectionName = (typeof PREVIEW_COLLECTIONS)[number];

type IndexMetadata = {
  name?: string;
  key?: Record<string, number>;
  unique?: boolean;
  sparse?: boolean;
  hidden?: boolean;
  expireAfterSeconds?: number;
  partialFilterExpression?: Record<string, unknown>;
  collation?: Record<string, unknown>;
};

type CollectionReport = {
  collection: PreviewCollectionName;
  exists: boolean;
  indexCount: number;
  indexes: Array<{
    name: string | null;
    keySignature: string;
    unique: boolean;
    sparse: boolean;
    hidden: boolean;
  }>;
  missing: Array<{ keySignature: string; unique: boolean }>;
  mismatched: Array<{ keySignature: string; reasons: string[] }>;
  uniqueDuplicateChecks: Array<{ keySignature: string; hasDuplicates: boolean }>;
  hasDuplicates: boolean;
};

type ReadinessStage =
  | 'target_resolution'
  | 'target_validation'
  | 'client_construct'
  | 'topology_verification'
  | 'database_selection'
  | 'list_collections'
  | 'list_indexes'
  | 'duplicate_scan'
  | 'cleanup';

type ReadinessDiagnostic = {
  stage: ReadinessStage;
  errorClass: string;
  internalCode: string;
  topologyVerified: boolean;
};

type MongoClientFactory = (
  uri: string,
  options: {
    serverSelectionTimeoutMS: number;
    connectTimeoutMS: number;
    socketTimeoutMS: number;
  },
) => mongoose.mongo.MongoClient;

type ReadinessResult = {
  report: PreviewReadinessReport;
  exitCode: number;
};

const SAFE_ERROR_CLASSES = new Set([
  'AbortError',
  'AggregateError',
  'DOMException',
  'Error',
  'MongoAPIError',
  'MongoCompatibilityError',
  'MongoDriverError',
  'MongoNetworkError',
  'MongoNetworkTimeoutError',
  'MongoNotConnectedError',
  'MongoOperationTimeoutError',
  'MongoParseError',
  'MongoServerClosedError',
  'MongoServerError',
  'MongoServerSelectionError',
  'MongoSystemError',
  'MongoTargetConfigError',
  'MongoTopologyClosedError',
  'MongoTopologyError',
  'MongoWriteConcernError',
  'PreviewReadinessError',
  'RangeError',
  'SystemError',
  'TimeoutError',
  'TypeError',
]);

const SAFE_INTERNAL_CODES = new Set([
  'BLOCKED_AUTHORIZATION',
  'BLOCKED_AUTHENTICATION',
  'BLOCKED_DUPLICATE_KEY',
  'BLOCKED_ENV',
  'BLOCKED_INDEX_METADATA',
  'BLOCKED_INDEX_SPEC',
  'BLOCKED_PIPELINE_SPEC',
  'BLOCKED_PREVIEW_READINESS',
  'BLOCKED_QUERY_TIMEOUT',
  'BLOCKED_TARGET',
  'BLOCKED_TARGET_DATABASE',
  'BLOCKED_UNSUPPORTED_ARGS',
  'BLOCKED_VERCEL_ENV',
  'BLOCKED_WRITE_FREEZE',
  'BLOCKED_TOPOLOGY_CLOSED',
  'BLOCKED_TOPOLOGY_INVALID_TYPE',
  'BLOCKED_TOPOLOGY_LOCKED',
  'BLOCKED_TOPOLOGY_MEMBER_REJECTED',
  'BLOCKED_TOPOLOGY_PRIMARY_REQUIRED',
  'BLOCKED_TOPOLOGY_PRODUCTION_MEMBER_REJECTED',
  'BLOCKED_TOPOLOGY_REPLICA_SET_MISMATCH',
  'BLOCKED_TOPOLOGY_REPLICA_SET_REQUIRED',
  'BLOCKED_TOPOLOGY_UNKNOWN',
  'BLOCKED_TOPOLOGY_UNKNOWN_TIMEOUT',
  'BLOCKED_TOPOLOGY_UNVERIFIED',
]);

export type PreviewReadinessReport = {
  mode: 'READ_ONLY_DRY_RUN';
  target: 'spacare_preview';
  topologyStatus: 'VERIFIED' | 'UNVERIFIED';
  collections: CollectionReport[];
  hasDuplicates: boolean;
  result: 'GO' | 'NO_GO';
  errorCode?: string;
  diagnostic?: ReadinessDiagnostic;
};

class PreviewReadinessDiagnosticError extends Error {
  readonly diagnostic: ReadinessDiagnostic;

  constructor(diagnostic: ReadinessDiagnostic) {
    super('Preview readiness failed.');
    this.name = 'PreviewReadinessDiagnosticError';
    this.diagnostic = diagnostic;
  }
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

function validateTarget(target: ReturnType<typeof resolveMongoTarget>) {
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

function safeErrorClass(error: unknown) {
  const topologyDiagnostic = getMongoTopologyDiagnostic(error);
  const rootCauseClass = topologyDiagnostic?.causes.find(cause => cause.depth === 0)?.errorClass;
  let name: unknown = rootCauseClass;
  if (typeof name !== 'string') {
    try {
      name = (error as { name?: unknown } | null)?.name;
    } catch {
      name = undefined;
    }
  }
  return typeof name === 'string' && SAFE_ERROR_CLASSES.has(name) ? name : 'UnknownError';
}

function safeInternalCode(error: unknown) {
  let code = 'BLOCKED_PREVIEW_READINESS';
  try {
    code = safeError(error);
  } catch {
    // Keep an allowlisted fallback if an unusual error object has unsafe accessors.
  }
  return SAFE_INTERNAL_CODES.has(code) ? code : 'BLOCKED_PREVIEW_READINESS';
}

function makeReadinessDiagnostic(
  error: unknown,
  stage: ReadinessStage,
  topologyVerified: boolean,
): ReadinessDiagnostic {
  return {
    stage,
    errorClass: safeErrorClass(error),
    internalCode: safeInternalCode(error),
    topologyVerified,
  };
}

export function createReadinessFailureReport(error: unknown): PreviewReadinessReport {
  const diagnostic = error instanceof PreviewReadinessDiagnosticError
    ? error.diagnostic
    : undefined;
  const errorCode = diagnostic?.internalCode ?? safeInternalCode(error);
  return {
    mode: 'READ_ONLY_DRY_RUN',
    target: PREVIEW_TARGET_DATABASE,
    topologyStatus: diagnostic?.topologyVerified ? 'VERIFIED' : 'UNVERIFIED',
    collections: [],
    hasDuplicates: false,
    result: 'NO_GO',
    errorCode,
    ...(diagnostic ? { diagnostic } : {}),
  };
}

function sanitizeIndexes(indexes: IndexMetadata[]) {
  return indexes.map(index => ({
    name: typeof index?.name === 'string' ? index.name : null,
    keySignature: keySignature(index?.key),
    unique: Boolean(index?.unique),
    sparse: Boolean(index?.sparse),
    hidden: Boolean(index?.hidden),
  }));
}

export async function runPreviewIndexReadiness(
  args: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  createClient: MongoClientFactory = (uri, options) => new mongoose.mongo.MongoClient(uri, options),
): Promise<ReadinessResult> {
  let stage: ReadinessStage = 'target_validation';
  let client: mongoose.mongo.MongoClient | undefined;
  let managed: ReturnType<typeof createManagedMongoClient> | undefined;
  let outcome:
    | { type: 'success'; value: ReadinessResult }
    | { type: 'failure'; error: PreviewReadinessDiagnosticError };
  try {
    // Strict read-only CLI: reject --apply or any unexpected flag.
    if (args.length > 0) {
      throw new PreviewReadinessError('BLOCKED_UNSUPPORTED_ARGS');
    }

    stage = 'target_validation';
    assertPreviewEnvironment(env);
    stage = 'target_resolution';
    const resolvedTarget = resolveMongoTarget(env);
    stage = 'target_validation';
    const target = validateTarget(resolvedTarget);

    stage = 'client_construct';
    client = createClient(target.uri, {
      serverSelectionTimeoutMS: TOPOLOGY_TIMEOUT_MS,
      connectTimeoutMS: TOPOLOGY_TIMEOUT_MS,
      socketTimeoutMS: QUERY_TIMEOUT_MS,
    });

    stage = 'topology_verification';
    managed = createManagedMongoClient(client, target, { timeoutMs: TOPOLOGY_TIMEOUT_MS });
    await managed.verify();
    managed.assertVerified();

    stage = 'database_selection';
    const db = client.db(PREVIEW_TARGET_DATABASE);
    if (!db || db.databaseName !== PREVIEW_TARGET_DATABASE) {
      throw new PreviewReadinessError('BLOCKED_TARGET');
    }

    stage = 'list_collections';
    const existingList = await withTimeout(signal =>
      db.listCollections(
        { name: { $in: [...PREVIEW_COLLECTIONS] } },
        { nameOnly: true, signal },
      ).toArray(),
    );
    const existingNames = new Set(existingList.map(item => item.name));

    const collectionReports: CollectionReport[] = [];
    let allIndexesOk = true;
    let anyDuplicates = false;

    for (const collectionName of PREVIEW_COLLECTIONS) {
      stage = 'list_indexes';
      managed.assertVerified();
      const expectedMap = EXPECTED_PREVIEW_INDEXES as Record<
        string,
        ReadonlyArray<{ key: Record<string, 1 | -1>; unique: boolean }>
      >;
      const expected = [...expectedMap[collectionName]];
      const exists = existingNames.has(collectionName);

      if (!exists) {
        allIndexesOk = false;
        collectionReports.push({
          collection: collectionName,
          exists: false,
          indexCount: 0,
          indexes: [],
          missing: expected.map(item => ({
            keySignature: keySignature(item.key),
            unique: Boolean(item.unique),
          })),
          mismatched: [],
          uniqueDuplicateChecks: [],
          hasDuplicates: false,
        });
        continue;
      }

      const collection = db.collection(collectionName);
      stage = 'list_indexes';
      const rawIndexes = (await withTimeout(() =>
        collection.listIndexes({ maxTimeMS: QUERY_TIMEOUT_MS }).toArray(),
      )) as IndexMetadata[];

      const inspection = inspectIndexes(rawIndexes, expected);
      if (!inspection.ok) {
        allIndexesOk = false;
      }

      const uniqueDuplicateChecks: Array<{ keySignature: string; hasDuplicates: boolean }> = [];
      let collectionHasDuplicates = false;

      for (const wanted of expected) {
        if (!wanted.unique) continue;
        stage = 'duplicate_scan';
        managed.assertVerified();
        const fields = Object.keys(wanted.key);
        const pipeline = duplicatePipeline(fields);
        const rows = await withTimeout(signal =>
          collection.aggregate(pipeline, {
            maxTimeMS: QUERY_TIMEOUT_MS,
            allowDiskUse: false,
            signal,
          }).toArray(),
        );
        const hasDuplicates = rows.length > 0;
        if (hasDuplicates) {
          collectionHasDuplicates = true;
          anyDuplicates = true;
        }
        uniqueDuplicateChecks.push({
          keySignature: keySignature(wanted.key),
          hasDuplicates,
        });
      }

      collectionReports.push({
        collection: collectionName,
        exists: true,
        indexCount: rawIndexes.length,
        indexes: sanitizeIndexes(rawIndexes),
        missing: inspection.missing,
        mismatched: inspection.mismatched,
        uniqueDuplicateChecks,
        hasDuplicates: collectionHasDuplicates,
      });
    }

    const result: 'GO' | 'NO_GO' = allIndexesOk && !anyDuplicates ? 'GO' : 'NO_GO';
    const report: PreviewReadinessReport = {
      mode: 'READ_ONLY_DRY_RUN',
      target: PREVIEW_TARGET_DATABASE,
      topologyStatus: 'VERIFIED',
      collections: collectionReports,
      hasDuplicates: anyDuplicates,
      result,
    };

    outcome = {
      type: 'success',
      value: { report, exitCode: result === 'GO' ? 0 : 2 },
    };
  } catch (error) {
    const verifiedNow = managed?.phase === 'VERIFIED';
    outcome = {
      type: 'failure',
      error: new PreviewReadinessDiagnosticError(makeReadinessDiagnostic(error, stage, verifiedNow)),
    };
  }

  let cleanupFailed = false;
  let cleanupError: unknown;
  try {
    if (managed) {
      await managed.close();
    } else {
      await client?.close();
    }
  } catch (error) {
    cleanupFailed = true;
    cleanupError = error;
  }

  if (outcome.type === 'failure') {
    throw outcome.error;
  }
  if (cleanupFailed) {
    throw new PreviewReadinessDiagnosticError(
      makeReadinessDiagnostic(cleanupError, 'cleanup', managed?.phase === 'VERIFIED'),
    );
  }

  console.log(JSON.stringify(outcome.value.report, null, 2));
  return outcome.value;
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  runPreviewIndexReadiness()
    .then(({ exitCode }) => {
      if (exitCode) process.exitCode = exitCode;
    })
    .catch(error => {
      const failureReport = createReadinessFailureReport(error);
      console.error(JSON.stringify(failureReport, null, 2));
      process.exitCode = 1;
    });
}

import mongoose from 'mongoose';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from '../src/lib/db';
import { MongoTargetConfigError, resolveMongoTarget } from '../src/lib/mongo-target.js';
import { TreatmentUseAdjustment } from '../src/lib/models';
import {
  hasTreatmentUseAdjustmentUniqueIndex,
  TREATMENT_USE_ADJUSTMENT_INDEX_KEY,
  TREATMENT_USE_ADJUSTMENT_INDEX_NAME,
  type TreatmentUseAdjustmentIndex,
} from '../src/lib/treatment-use-adjustment-indexes';

const COLLECTION_NAME = 'treatmentuseadjustments';
const EXPECTED_DATABASE = 'spacare_preview';
const CONFIRM_FLAG = '--confirm-treatment-use-adjustment-index';

class IndexMigrationError extends Error {
  constructor(readonly code: string, readonly targetDiagnostic?: { code?: string; missingVariables: string[] }) { super(code); }
}

type MigrationEnvironment = {
  SPACARE_ENV?: string;
  VERCEL_ENV?: string;
  VERCEL?: string;
  SPACARE_MONGODB_PRODUCTION_HOSTS?: string;
  SPACARE_MONGODB_ALLOWED_HOSTS?: string;
  SPACARE_TARGET_DATABASE?: string;
  MONGODB_URI?: string;
};

function isMissing(value: string | undefined) {
  return value === undefined || value.trim() === '';
}

function safeMongoTargetDiagnostic(error: unknown, environment: MigrationEnvironment) {
  const code = error instanceof MongoTargetConfigError && /^PRE_CONNECT_[A-Z0-9_]+$/.test(error.code)
    ? error.code
    : undefined;
  const missingVariables: string[] = [];
  if (code === 'PRE_CONNECT_SPACARE_ENV_INVALID' && isMissing(environment.SPACARE_ENV)) missingVariables.push('SPACARE_ENV');
  if (code === 'PRE_CONNECT_VERCEL_ENV_INVALID' && environment.VERCEL && isMissing(environment.VERCEL_ENV)) missingVariables.push('VERCEL_ENV');
  if (code === 'PRE_CONNECT_PRODUCTION_HOSTS_INVALID' && isMissing(environment.SPACARE_MONGODB_PRODUCTION_HOSTS)) {
    missingVariables.push('SPACARE_MONGODB_PRODUCTION_HOSTS');
  }
  if (code === 'PRE_CONNECT_ALLOWLIST_INVALID' && isMissing(environment.SPACARE_MONGODB_ALLOWED_HOSTS)) {
    missingVariables.push('SPACARE_MONGODB_ALLOWED_HOSTS');
  }
  if (code === 'PRE_CONNECT_DATABASE_MISMATCH' && isMissing(environment.SPACARE_TARGET_DATABASE)) {
    missingVariables.push('SPACARE_TARGET_DATABASE');
  }
  if (code === 'PRE_CONNECT_URI_INVALID' && isMissing(environment.MONGODB_URI)) missingVariables.push('MONGODB_URI');
  return { code, missingVariables };
}

export function formatTreatmentUseAdjustmentIndexFailure(error: unknown) {
  const code = error instanceof IndexMigrationError ? error.code : 'DATABASE_OPERATION_FAILED';
  const details = error instanceof IndexMigrationError && error.targetDiagnostic;
  const safeDetails = details
    ? [details.code, details.missingVariables.length ? `missing=${details.missingVariables.join(',')}` : undefined]
      .filter(Boolean).join('; ')
    : '';
  return `BLOCKED [TREATMENT_USE_ADJUSTMENT_INDEX]: ${code}${safeDetails ? ` (${safeDetails})` : ''}`;
}

type MigrationDependencies = {
  environment(): MigrationEnvironment;
  resolveTarget(): ReturnType<typeof resolveMongoTarget>;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  databaseName(): string | undefined;
  collectionName(): string;
  collectionExists(): Promise<boolean>;
  listIndexes(): Promise<TreatmentUseAdjustmentIndex[]>;
  countDuplicateGroups(): Promise<number>;
  createIndex(): Promise<void>;
};

function parseArgs(args: string[]) {
  const allowed = new Set(['--apply', CONFIRM_FLAG]);
  if (args.some(value => !allowed.has(value)) || new Set(args).size !== args.length) {
    throw new IndexMigrationError('INVALID_ARGUMENTS');
  }
  const apply = args.includes('--apply');
  const confirmed = args.includes(CONFIRM_FLAG);
  if (apply !== confirmed) throw new IndexMigrationError('EXPLICIT_CONFIRMATION_REQUIRED');
  return { expectedDatabase: EXPECTED_DATABASE, apply };
}

function assertPreviewTarget(
  environment: { SPACARE_ENV?: string; VERCEL_ENV?: string; VERCEL?: string },
  target: ReturnType<typeof resolveMongoTarget>,
) {
  if (environment.SPACARE_ENV !== 'preview' || target.environment !== 'preview') {
    throw new IndexMigrationError('PREVIEW_ENV_REQUIRED');
  }
  if (environment.VERCEL_ENV !== undefined && environment.VERCEL_ENV !== 'preview') {
    throw new IndexMigrationError('VERCEL_ENV_MISMATCH');
  }
  if (environment.VERCEL && !environment.VERCEL_ENV) {
    throw new IndexMigrationError('VERCEL_ENV_MISMATCH');
  }
  if (target.database !== EXPECTED_DATABASE) throw new IndexMigrationError('DATABASE_MISMATCH');

  const endpoint = target.protocol === 'mongodb+srv:'
    ? target.hostname
    : `${target.hostname}:${target.port}`;
  if (!Array.isArray(target.productionHosts) || target.productionHosts.includes(target.hostname)) {
    throw new IndexMigrationError('PRODUCTION_HOST_REJECTED');
  }
  if (!target.hostname || !Array.isArray(target.allowedHosts) || !target.allowedHosts.includes(endpoint)) {
    throw new IndexMigrationError('PREVIEW_HOST_NOT_ALLOWLISTED');
  }
}

export function treatmentUseAdjustmentDuplicateGroupsPipeline() {
  return [
    { $group: {
      _id: {
        spaId: { $ifNull: ['$spaId', null] },
        treatmentUseId: { $ifNull: ['$treatmentUseId', null] },
      },
      count: { $sum: 1 },
    } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'duplicateGroups' },
  ];
}

export async function runTreatmentUseAdjustmentIndexMigration(
  args: string[],
  dependencies: MigrationDependencies,
) {
  const options = parseArgs(args);
  const environment = dependencies.environment();
  let target: ReturnType<typeof resolveMongoTarget>;
  try {
    target = dependencies.resolveTarget();
  } catch (error) {
    throw new IndexMigrationError('PREVIEW_TARGET_INVALID', safeMongoTargetDiagnostic(error, environment));
  }
  assertPreviewTarget(environment, target);

  try {
    await dependencies.connect();
    if (dependencies.databaseName() !== options.expectedDatabase) throw new IndexMigrationError('DATABASE_MISMATCH');
    if (dependencies.collectionName() !== COLLECTION_NAME) throw new IndexMigrationError('COLLECTION_MISMATCH');
    if (!await dependencies.collectionExists()) throw new IndexMigrationError('COLLECTION_MISSING');

    const indexes = await dependencies.listIndexes();
    const sameName = indexes.filter(index => index.name === TREATMENT_USE_ADJUSTMENT_INDEX_NAME);
    const sameKey = indexes.filter(index => JSON.stringify(Object.entries(index.key || {}))
      === JSON.stringify(Object.entries(TREATMENT_USE_ADJUSTMENT_INDEX_KEY)));
    if ((sameName.length || sameKey.length) && !hasTreatmentUseAdjustmentUniqueIndex(indexes)) {
      throw new IndexMigrationError('INDEX_CONFLICT');
    }

    const duplicateGroups = await dependencies.countDuplicateGroups();
    if (duplicateGroups > 0) throw new IndexMigrationError(`DUPLICATE_GROUPS_${duplicateGroups}`);

    if (hasTreatmentUseAdjustmentUniqueIndex(indexes)) {
      return { mode: options.apply ? 'apply' : 'dry-run', database: options.expectedDatabase,
        collection: COLLECTION_NAME, duplicateGroups, index: TREATMENT_USE_ADJUSTMENT_INDEX_NAME, status: 'already-ready' };
    }
    if (!options.apply) {
      return { mode: 'dry-run', database: options.expectedDatabase, collection: COLLECTION_NAME,
        duplicateGroups, index: TREATMENT_USE_ADJUSTMENT_INDEX_NAME, status: 'would-create' };
    }

    await dependencies.createIndex();
    const after = await dependencies.listIndexes();
    if (!hasTreatmentUseAdjustmentUniqueIndex(after)) throw new IndexMigrationError('POSTCHECK_FAILED');
    return { mode: 'apply', database: options.expectedDatabase, collection: COLLECTION_NAME,
      duplicateGroups, index: TREATMENT_USE_ADJUSTMENT_INDEX_NAME, status: 'created-and-verified' };
  } finally {
    await dependencies.disconnect();
  }
}

const defaultDependencies: MigrationDependencies = {
  environment() {
    return {
      SPACARE_ENV: process.env.SPACARE_ENV,
      VERCEL_ENV: process.env.VERCEL_ENV,
      VERCEL: process.env.VERCEL,
      SPACARE_MONGODB_PRODUCTION_HOSTS: process.env.SPACARE_MONGODB_PRODUCTION_HOSTS,
      SPACARE_MONGODB_ALLOWED_HOSTS: process.env.SPACARE_MONGODB_ALLOWED_HOSTS,
      SPACARE_TARGET_DATABASE: process.env.SPACARE_TARGET_DATABASE,
      MONGODB_URI: process.env.MONGODB_URI,
    };
  },
  resolveTarget() { return resolveMongoTarget(process.env); },
  async connect() { await connect(); },
  async disconnect() { await mongoose.disconnect(); },
  databaseName() { return mongoose.connection.db?.databaseName; },
  collectionName() { return TreatmentUseAdjustment.collection.collectionName; },
  async collectionExists() {
    const rows = await mongoose.connection.db!.listCollections({ name: COLLECTION_NAME }, { nameOnly: true }).toArray();
    return rows.length === 1;
  },
  async listIndexes() {
    return await TreatmentUseAdjustment.collection.listIndexes().toArray() as TreatmentUseAdjustmentIndex[];
  },
  async countDuplicateGroups() {
    const rows = await TreatmentUseAdjustment.collection.aggregate(treatmentUseAdjustmentDuplicateGroupsPipeline()).toArray();
    return Number(rows[0]?.duplicateGroups || 0);
  },
  async createIndex() {
    await TreatmentUseAdjustment.collection.createIndex(TREATMENT_USE_ADJUSTMENT_INDEX_KEY, {
      unique: true, name: TREATMENT_USE_ADJUSTMENT_INDEX_NAME,
    });
  },
};

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  runTreatmentUseAdjustmentIndexMigration(process.argv.slice(2), defaultDependencies)
    .then(result => console.log(JSON.stringify(result)))
    .catch(error => {
      console.error(formatTreatmentUseAdjustmentIndexFailure(error));
      process.exitCode = 1;
    });
}

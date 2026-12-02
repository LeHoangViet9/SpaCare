import mongoose from 'mongoose';
import { recordDatabaseConfigDiagnostic, type DatabaseDiagnosticStage } from './logger';
import {
  assertConnectedMongoTarget,
  createMongoTopologyGuard,
  installMongooseTopologyGuard,
  MongoTargetConfigError,
  MongoTopologyError,
  resolveMongoTarget,
  verifyConnectedMongoTopology,
} from './mongo-target.js';

let pending: Promise<typeof mongoose> | undefined;
let pendingTarget: string | undefined;
let connectedTarget: string | undefined;
let activeGuard: ReturnType<typeof createMongoTopologyGuard> | undefined;
let disconnectHooked = false;
let previewDiagnosticLogged = false;

export function getTopologyState() {
  return activeGuard?.state ?? 'UNVERIFIED';
}

export function assertTopologyVerified() {
  if (!activeGuard) throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
  activeGuard.assertVerified();
}

function ensureMongooseHooks() {
  installMongooseTopologyGuard(mongoose, assertTopologyVerified);
  if (!disconnectHooked && typeof mongoose.connection?.on === 'function') {
    disconnectHooked = true;
    mongoose.connection.on('disconnected', () => {
      connectedTarget = undefined;
      activeGuard?.dispose();
      activeGuard = undefined;
    });
  }
}

ensureMongooseHooks();

async function verifyConnectedTopology(
  connection: typeof mongoose.connection,
  target: ReturnType<typeof resolveMongoTarget>,
) {
  activeGuard = await verifyConnectedMongoTopology(connection, target, activeGuard);
}

function logPreviewDatabaseTarget(connection: typeof mongoose.connection) {
  if (process.env.VERCEL_ENV !== 'preview' || !connection.db || previewDiagnosticLogged) return;
  try {
    console.info(JSON.stringify({
      hostname: connection.host,
      database: connection.db.databaseName,
    }));
    previewDiagnosticLogged = true;
  } catch { /* Diagnostics must not fail a successful connection. */ }
}

export type DatabaseErrorCode = 'DB_CONFIG_MISSING' | 'DB_CONFIG_INVALID' | 'DB_AUTH_FAILED' | 'DB_DNS_FAILED' | 'DB_CONNECTION_FAILED';

export class DatabaseUnavailableError extends Error {
  constructor(public code: DatabaseErrorCode) {
    super('Không thể kết nối cơ sở dữ liệu. Vui lòng báo chủ spa kiểm tra cấu hình máy chủ.');
    this.name = 'DatabaseUnavailableError';
  }
}

// Driver messages can contain credentials. Only expose these fixed codes.
export function databaseErrorCode(error: unknown): DatabaseErrorCode {
  const e = error as { name?: string; code?: string | number; message?: string } | null;
  if (e?.code === 18 || /AuthenticationFailed|bad auth|authentication failed/i.test(e?.message || '')) return 'DB_AUTH_FAILED';
  if (/querySrv|queryTxt|ENOTFOUND|EAI_AGAIN/i.test(`${e?.code || ''} ${e?.message || ''}`)) return 'DB_DNS_FAILED';
  if (e?.name === 'MongoParseError') return 'DB_CONFIG_INVALID';
  return 'DB_CONNECTION_FAILED';
}

function configInvalidError(diagnostic: {
  diagnosticCode?: unknown;
  stage: DatabaseDiagnosticStage;
  exceptionName: string;
  readyState?: number;
}): DatabaseUnavailableError {
  const error = new DatabaseUnavailableError('DB_CONFIG_INVALID');
  recordDatabaseConfigDiagnostic(error, diagnostic);
  return error;
}

export async function connect() {
  ensureMongooseHooks();
  let target: ReturnType<typeof resolveMongoTarget>;
  try {
    target = resolveMongoTarget(process.env);
  } catch (error) {
    if (!process.env.MONGODB_URI?.trim()) {
      throw new DatabaseUnavailableError('DB_CONFIG_MISSING');
    }
    throw configInvalidError({
      diagnosticCode: error instanceof MongoTargetConfigError ? error.code : 'PRE_CONNECT_CONFIG_INVALID',
      stage: 'pre_connect',
      exceptionName: error instanceof MongoTargetConfigError ? 'MongoTargetConfigError' : 'Error',
      readyState: mongoose.connection.readyState,
    });
  }
  if (mongoose.connection.readyState === 1) {
    let stage: DatabaseDiagnosticStage = 'post_connect';
    try {
      if (connectedTarget !== target.fingerprint) {
        stage = 'pre_connect';
        throw new MongoTargetConfigError('CONNECTION_TARGET_CHANGED');
      }
      if (activeGuard?.targetFingerprint === target.fingerprint && activeGuard.state === 'VERIFIED') {
        assertConnectedMongoTarget(mongoose.connection, target);
      } else {
        stage = 'topology';
        await verifyConnectedTopology(mongoose.connection, target);
      }
    } catch (error) {
      const stateBeforeDisconnect = mongoose.connection.readyState;
      await mongoose.disconnect().catch(() => {});
      connectedTarget = undefined;
      if (error instanceof MongoTopologyError) {
        throw configInvalidError({
          diagnosticCode: error.code,
          stage: 'topology',
          exceptionName: 'MongoTopologyError',
          readyState: stateBeforeDisconnect,
        });
      }
      if (error instanceof MongoTargetConfigError) {
        throw configInvalidError({
          diagnosticCode: error.code,
          stage: error.code === 'CONNECTION_TARGET_CHANGED' ? 'pre_connect' : 'post_connect',
          exceptionName: 'MongoTargetConfigError',
          readyState: stateBeforeDisconnect,
        });
      }
      throw configInvalidError({
        diagnosticCode: stage === 'topology' ? 'TOPOLOGY_UNVERIFIED' : 'CONNECTED_TARGET_MISMATCH',
        stage,
        exceptionName: 'Error',
        readyState: stateBeforeDisconnect,
      });
    }
    logPreviewDatabaseTarget(mongoose.connection);
    return mongoose;
  }
  if (pending) {
    if (pendingTarget !== target.fingerprint) {
      throw configInvalidError({
        diagnosticCode: 'CONNECTION_PENDING_MISMATCH',
        stage: 'connecting',
        exceptionName: 'DatabaseUnavailableError',
        readyState: mongoose.connection.readyState,
      });
    }
    return pending;
  }
  if (mongoose.connection.readyState !== 0) {
    throw configInvalidError({
      diagnosticCode: 'CONNECTION_STATE_INVALID',
      stage: 'pre_connect',
      exceptionName: 'DatabaseUnavailableError',
      readyState: mongoose.connection.readyState,
    });
  }
  connectedTarget = undefined;
  activeGuard?.dispose();
  activeGuard = createMongoTopologyGuard(target);
  pendingTarget = target.fingerprint;
  let stateAtFailure: number | undefined;
  pending = mongoose
    .connect(target.uri, { serverSelectionTimeoutMS: 8000, autoIndex: false })
    .then(async client => {
      try {
        await verifyConnectedTopology(client.connection, target);
      } catch (error) {
        stateAtFailure = typeof client?.connection?.readyState === 'number'
          ? client.connection.readyState
          : mongoose.connection.readyState;
        await mongoose.disconnect().catch(() => {});
        if (error instanceof MongoTopologyError || error instanceof MongoTargetConfigError) throw error;
        throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
      }
      connectedTarget = target.fingerprint;
      logPreviewDatabaseTarget(client.connection);
      return client;
    })
    .catch(e => {
      if (e instanceof MongoTopologyError) {
        throw configInvalidError({
          diagnosticCode: e.code,
          stage: 'topology',
          exceptionName: 'MongoTopologyError',
          readyState: stateAtFailure ?? mongoose.connection.readyState,
        });
      }
      if (e instanceof MongoTargetConfigError) {
        throw configInvalidError({
          diagnosticCode: e.code,
          stage: 'post_connect',
          exceptionName: 'MongoTargetConfigError',
          readyState: stateAtFailure ?? mongoose.connection.readyState,
        });
      }
      const code = databaseErrorCode(e);
      if (code === 'DB_CONFIG_INVALID') {
        throw configInvalidError({
          diagnosticCode: 'MONGO_PARSE_ERROR',
          stage: 'connecting',
          exceptionName: 'MongoParseError',
          readyState: mongoose.connection.readyState,
        });
      }
      throw new DatabaseUnavailableError(code);
    })
    .finally(() => {
      // A settled promise is not proof of a live connection after a disconnect.
      pending = undefined;
      pendingTarget = undefined;
    });
  return pending;
}

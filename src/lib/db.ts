import mongoose from 'mongoose';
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

export async function connect() {
  ensureMongooseHooks();
  let target: ReturnType<typeof resolveMongoTarget>;
  try {
    target = resolveMongoTarget(process.env);
  } catch {
    throw new DatabaseUnavailableError(process.env.MONGODB_URI?.trim() ? 'DB_CONFIG_INVALID' : 'DB_CONFIG_MISSING');
  }
  if (mongoose.connection.readyState === 1) {
    try {
      if (connectedTarget !== target.fingerprint) throw new MongoTargetConfigError();
      if (activeGuard?.targetFingerprint === target.fingerprint && activeGuard.state === 'VERIFIED') {
        assertConnectedMongoTarget(mongoose.connection, target);
      } else {
        await verifyConnectedTopology(mongoose.connection, target);
      }
    } catch {
      await mongoose.disconnect().catch(() => {});
      connectedTarget = undefined;
      throw new DatabaseUnavailableError('DB_CONFIG_INVALID');
    }
    logPreviewDatabaseTarget(mongoose.connection);
    return mongoose;
  }
  if (pending) {
    if (pendingTarget !== target.fingerprint) throw new DatabaseUnavailableError('DB_CONFIG_INVALID');
    return pending;
  }
  if (mongoose.connection.readyState !== 0) throw new DatabaseUnavailableError('DB_CONFIG_INVALID');
  connectedTarget = undefined;
  activeGuard?.dispose();
  activeGuard = createMongoTopologyGuard(target);
  pendingTarget = target.fingerprint;
  pending = mongoose
    .connect(target.uri, { serverSelectionTimeoutMS: 8000, autoIndex: false })
    .then(async client => {
      try {
        await verifyConnectedTopology(client.connection, target);
      } catch (error) {
        await mongoose.disconnect().catch(() => {});
        throw error instanceof MongoTopologyError ? error : new MongoTargetConfigError();
      }
      connectedTarget = target.fingerprint;
      logPreviewDatabaseTarget(client.connection);
      return client;
    })
    .catch(e => {
      throw new DatabaseUnavailableError(
        e instanceof MongoTargetConfigError || e instanceof MongoTopologyError
          ? 'DB_CONFIG_INVALID'
          : databaseErrorCode(e),
      );
    })
    .finally(() => {
      // A settled promise is not proof of a live connection after a disconnect.
      pending = undefined;
      pendingTarget = undefined;
    });
  return pending;
}

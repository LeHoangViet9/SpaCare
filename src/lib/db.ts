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

const CONNECTION_STATE_SYMBOL = Symbol.for('spacare.db.connectionState');

type ConnectionRuntimeState = {
  pending?: Promise<typeof mongoose>;
  pendingTarget?: string;
  pendingEpoch?: number;
  connectDriverPending?: Promise<unknown>;
  reverifyPending?: Promise<typeof mongoose>;
  reverifyTarget?: string;
  reverifyEpoch?: number;
  connectedTarget?: string;
  activeGuard?: ReturnType<typeof createMongoTopologyGuard>;
  disconnectPending?: Promise<void>;
  disconnectEpoch: number;
  disconnectHooked: boolean;
  previewDiagnosticLogged: boolean;
};

function getConnectionState(): ConnectionRuntimeState {
  const holder = (mongoose.connection ?? globalThis) as unknown as Record<symbol, ConnectionRuntimeState | undefined>;
  let state = holder[CONNECTION_STATE_SYMBOL];
  if (!state) {
    state = {
      disconnectEpoch: 0,
      disconnectHooked: false,
      previewDiagnosticLogged: false,
    };
    holder[CONNECTION_STATE_SYMBOL] = state;
  }
  return state;
}

function clearVerifiedState(state: ConnectionRuntimeState) {
  state.connectedTarget = undefined;
  state.activeGuard?.dispose();
  state.activeGuard = undefined;
  state.reverifyPending = undefined;
  state.reverifyTarget = undefined;
  state.reverifyEpoch = undefined;
}

function invalidateStalePending(state: ConnectionRuntimeState) {
  if (state.pending && state.pendingEpoch !== state.disconnectEpoch) {
    state.pending = undefined;
    state.pendingTarget = undefined;
    state.pendingEpoch = undefined;
  }
}

export function getTopologyState() {
  const state = getConnectionState();
  if (state.disconnectPending || mongoose.connection?.readyState === 3) {
    return 'UNVERIFIED';
  }
  return state.activeGuard?.state ?? 'UNVERIFIED';
}

export function assertTopologyVerified() {
  const state = getConnectionState();
  if (state.disconnectPending || mongoose.connection?.readyState === 3 || !state.activeGuard) {
    throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
  }
  state.activeGuard.assertVerified();
}

function ensureMongooseHooks(state: ConnectionRuntimeState) {
  installMongooseTopologyGuard(mongoose, assertTopologyVerified);
  if (!state.disconnectHooked && typeof mongoose.connection?.on === 'function') {
    state.disconnectHooked = true;
    mongoose.connection.on('disconnected', () => {
      state.disconnectEpoch++;
      clearVerifiedState(state);
      invalidateStalePending(state);
    });
  }
}

ensureMongooseHooks(getConnectionState());

async function verifyConnectedTopology(
  state: ConnectionRuntimeState,
  connection: typeof mongoose.connection,
  target: ReturnType<typeof resolveMongoTarget>,
  expectedEpoch: number,
) {
  const isCurrent = () => state.disconnectEpoch === expectedEpoch && !state.disconnectPending;
  if (!isCurrent()) {
    throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
  }
  const existingGuard = state.activeGuard;
  const verifiedGuard = await verifyConnectedMongoTopology(connection, target, existingGuard, isCurrent);
  if (!isCurrent()) {
    if (verifiedGuard !== existingGuard) {
      verifiedGuard.dispose();
    }
    throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
  }
  state.activeGuard = verifiedGuard;
}

function logPreviewDatabaseTarget(
  state: ConnectionRuntimeState,
  connection: typeof mongoose.connection,
) {
  if (process.env.VERCEL_ENV !== 'preview' || !connection.db || state.previewDiagnosticLogged) return;
  try {
    console.info(JSON.stringify({
      hostname: connection.host,
      database: connection.db.databaseName,
    }));
    state.previewDiagnosticLogged = true;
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

function mapVerificationError(
  error: unknown,
  defaultStage: DatabaseDiagnosticStage,
  readyState: number | undefined,
): DatabaseUnavailableError {
  if (error instanceof MongoTopologyError) {
    return configInvalidError({
      diagnosticCode: error.code,
      stage: 'topology',
      exceptionName: 'MongoTopologyError',
      readyState,
    });
  }
  if (error instanceof MongoTargetConfigError) {
    return configInvalidError({
      diagnosticCode: error.code,
      stage: error.code === 'CONNECTION_TARGET_CHANGED' ? 'pre_connect' : 'post_connect',
      exceptionName: 'MongoTargetConfigError',
      readyState,
    });
  }
  return configInvalidError({
    diagnosticCode: defaultStage === 'topology' ? 'TOPOLOGY_UNVERIFIED' : 'CONNECTED_TARGET_MISMATCH',
    stage: defaultStage,
    exceptionName: 'Error',
    readyState,
  });
}

async function performDisconnect(
  state: ConnectionRuntimeState,
  options: { expectedEpoch?: number; force?: boolean } = {},
): Promise<void> {
  if (
    options.expectedEpoch !== undefined
    && state.disconnectEpoch !== options.expectedEpoch
  ) {
    return;
  }
  if (state.disconnectPending) {
    return state.disconnectPending;
  }
  const readyState = mongoose.connection.readyState;
  if (readyState === 3 || (readyState === 0 && !options.force)) {
    clearVerifiedState(state);
    return;
  }
  let run!: Promise<void>;
  run = (async () => {
    try {
      await mongoose.disconnect().catch(() => {});
    } finally {
      state.disconnectEpoch++;
      clearVerifiedState(state);
      invalidateStalePending(state);
      if (state.disconnectPending === run) {
        state.disconnectPending = undefined;
      }
    }
  })();
  state.disconnectPending = run;
  return run;
}

export async function connect() {
  const state = getConnectionState();
  ensureMongooseHooks(state);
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

  const assertNotDisconnecting = () => {
    if (mongoose.connection.readyState === 3 || state.disconnectPending) {
      throw configInvalidError({
        diagnosticCode: 'CONNECTION_STATE_INVALID',
        stage: 'pre_connect',
        exceptionName: 'DatabaseUnavailableError',
        readyState: mongoose.connection.readyState,
      });
    }
  };

  assertNotDisconnecting();
  invalidateStalePending(state);

  // If a prior disconnect invalidated state.pending while mongoose.connect() itself is still in flight,
  // wait for that driver call to settle before starting a new one so mongoose.connect() never overlaps.
  while (!state.pending && state.connectDriverPending) {
    await state.connectDriverPending.catch(() => {});
    assertNotDisconnecting();
    invalidateStalePending(state);
  }

  // Check in-flight connect before readyState === 1: readyState can flip to 1 before connectedTarget is committed.
  if (state.pending && state.pendingEpoch === state.disconnectEpoch) {
    if (state.pendingTarget !== target.fingerprint) {
      throw configInvalidError({
        diagnosticCode: 'CONNECTION_PENDING_MISMATCH',
        stage: 'connecting',
        exceptionName: 'DatabaseUnavailableError',
        readyState: mongoose.connection.readyState,
      });
    }
    return state.pending;
  }
  if (mongoose.connection.readyState === 1) {
    if (state.connectedTarget !== target.fingerprint) {
      const stateBeforeDisconnect = mongoose.connection.readyState;
      await performDisconnect(state, { expectedEpoch: state.disconnectEpoch });
      throw configInvalidError({
        diagnosticCode: 'CONNECTION_TARGET_CHANGED',
        stage: 'pre_connect',
        exceptionName: 'MongoTargetConfigError',
        readyState: stateBeforeDisconnect,
      });
    }
    if (state.activeGuard?.targetFingerprint === target.fingerprint && state.activeGuard.state === 'VERIFIED') {
      try {
        assertConnectedMongoTarget(mongoose.connection, target);
      } catch (error) {
        const stateBeforeDisconnect = mongoose.connection.readyState;
        await performDisconnect(state, { expectedEpoch: state.disconnectEpoch });
        throw mapVerificationError(error, 'post_connect', stateBeforeDisconnect);
      }
      logPreviewDatabaseTarget(state, mongoose.connection);
      return mongoose;
    }
    if (state.reverifyPending && state.reverifyEpoch === state.disconnectEpoch) {
      if (state.reverifyTarget !== target.fingerprint) {
        throw configInvalidError({
          diagnosticCode: 'CONNECTION_PENDING_MISMATCH',
          stage: 'connecting',
          exceptionName: 'DatabaseUnavailableError',
          readyState: mongoose.connection.readyState,
        });
      }
      return state.reverifyPending;
    }
    const startEpoch = state.disconnectEpoch;
    state.reverifyTarget = target.fingerprint;
    state.reverifyEpoch = startEpoch;
    let currentReverify!: Promise<typeof mongoose>;
    currentReverify = (async () => {
      let stage: DatabaseDiagnosticStage = 'post_connect';
      try {
        assertConnectedMongoTarget(mongoose.connection, target);
        stage = 'topology';
        await verifyConnectedTopology(state, mongoose.connection, target, startEpoch);
        if (
          state.disconnectEpoch !== startEpoch
          || state.disconnectPending
          || mongoose.connection.readyState !== 1
        ) {
          throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
        }
        logPreviewDatabaseTarget(state, mongoose.connection);
        return mongoose;
      } catch (error) {
        const stateBeforeDisconnect = mongoose.connection.readyState;
        await performDisconnect(state, { expectedEpoch: startEpoch });
        throw mapVerificationError(error, stage, stateBeforeDisconnect);
      } finally {
        if (state.reverifyPending === currentReverify) {
          state.reverifyPending = undefined;
          state.reverifyTarget = undefined;
          state.reverifyEpoch = undefined;
        }
      }
    })();
    state.reverifyPending = currentReverify;
    return currentReverify;
  }
  if (mongoose.connection.readyState !== 0) {
    throw configInvalidError({
      diagnosticCode: 'CONNECTION_STATE_INVALID',
      stage: 'pre_connect',
      exceptionName: 'DatabaseUnavailableError',
      readyState: mongoose.connection.readyState,
    });
  }
  clearVerifiedState(state);
  state.activeGuard = createMongoTopologyGuard(target);
  const startEpoch = state.disconnectEpoch;
  state.pendingTarget = target.fingerprint;
  state.pendingEpoch = startEpoch;
  let stateAtFailure: number | undefined;
  const driverConnect = mongoose.connect(target.uri, { serverSelectionTimeoutMS: 8000, autoIndex: false });
  state.connectDriverPending = driverConnect;
  driverConnect.then(
    () => { if (state.connectDriverPending === driverConnect) state.connectDriverPending = undefined; },
    () => { if (state.connectDriverPending === driverConnect) state.connectDriverPending = undefined; },
  );
  const currentPending = driverConnect
    .then(async client => {
      try {
        const targetConnection = client?.connection ?? mongoose.connection;
        await verifyConnectedTopology(state, targetConnection, target, startEpoch);
        if (
          state.disconnectEpoch !== startEpoch
          || state.disconnectPending
          || mongoose.connection.readyState === 3
        ) {
          throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
        }
        state.connectedTarget = target.fingerprint;
        logPreviewDatabaseTarget(state, targetConnection);
        return client;
      } catch (error) {
        stateAtFailure = typeof client?.connection?.readyState === 'number'
          ? client.connection.readyState
          : mongoose.connection.readyState;
        const disconnectedAlready = state.disconnectEpoch !== startEpoch
          || Boolean(state.disconnectPending)
          || mongoose.connection.readyState === 3;
        await performDisconnect(state, { expectedEpoch: startEpoch, force: !disconnectedAlready });
        if (error instanceof MongoTopologyError || error instanceof MongoTargetConfigError) throw error;
        throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
      }
    })
    .catch(e => {
      if (e instanceof MongoTopologyError || e instanceof MongoTargetConfigError) {
        throw mapVerificationError(e, 'topology', stateAtFailure ?? mongoose.connection.readyState);
      }
      if (state.disconnectEpoch === startEpoch) {
        clearVerifiedState(state);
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
      if (state.pending === currentPending) {
        state.pending = undefined;
        state.pendingTarget = undefined;
        state.pendingEpoch = undefined;
      }
    });
  state.pending = currentPending;
  return currentPending;
}

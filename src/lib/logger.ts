import { randomUUID } from 'node:crypto';

// Fixed fields only: never serialize requests, errors, or arbitrary business data.
export type LogContext = { requestId?: string; actorId?: string; spaId?: string; action?: string; durationMs?: number; status?: number; code?: string };
const events = ['request.failed', 'operation.completed', 'auth.login.completed'] as const;
export function log(level: 'info' | 'warn' | 'error', event: typeof events[number], context: LogContext = {}) {
  const record: Record<string, unknown> = { timestamp: new Date().toISOString(), level, event };
  for (const field of ['requestId', 'actorId', 'spaId'] as const) {
    const value = context[field];
    if (typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value)) record[field] = value;
  }
  if (context.action && /^[a-zA-Z]{1,64}$/.test(context.action)) record.action = context.action;
  if (context.code && /^[A-Z0-9_]{1,64}$/.test(context.code)) record.code = context.code;
  for (const field of ['durationMs', 'status'] as const) {
    if (typeof context[field] === 'number' && Number.isFinite(context[field])) record[field] = context[field];
  }
  // Diagnostics must never turn a committed operation into a failed HTTP request.
  try { console[level](JSON.stringify(record)); } catch { /* unavailable log sink */ }
}
export function requestId() { return randomUUID(); }

const DB_DIAGNOSTIC_STAGES = new Set(['pre_connect', 'connecting', 'post_connect', 'topology'] as const);
const DB_DIAGNOSTIC_EXCEPTIONS = new Set([
  'MongoTargetConfigError',
  'MongoTopologyError',
  'MongoParseError',
  'DatabaseUnavailableError',
  'Error',
] as const);
const DB_DIAGNOSTIC_CODES = new Set([
  'PRE_CONNECT_CONFIG_INVALID',
  'PRE_CONNECT_SPACARE_ENV_INVALID',
  'PRE_CONNECT_VERCEL_ENV_INVALID',
  'PRE_CONNECT_PRODUCTION_HOSTS_INVALID',
  'PRE_CONNECT_ALLOWLIST_INVALID',
  'PRE_CONNECT_ALLOWLIST_TARGET_MISSING',
  'PRE_CONNECT_DATABASE_MISMATCH',
  'PRE_CONNECT_PRODUCTION_ALLOWLIST_INVALID',
  'PRE_CONNECT_URI_INVALID',
  'PRE_CONNECT_URI_DATABASE_MISMATCH',
  'PRE_CONNECT_REPLICA_SET_CONFIG_MISMATCH',
  'PRE_CONNECT_URI_HOST_PRODUCTION_REJECTED',
  'PRE_CONNECT_URI_HOST_NOT_ALLOWED',
  'CONNECTION_TARGET_CHANGED',
  'CONNECTION_PENDING_MISMATCH',
  'CONNECTION_STATE_INVALID',
  'MONGO_PARSE_ERROR',
  'CONNECTED_TARGET_MISMATCH',
  'TOPOLOGY_UNVERIFIED',
  'TOPOLOGY_LOCKED',
  'TOPOLOGY_UNKNOWN',
  'TOPOLOGY_UNKNOWN_TIMEOUT',
  'TOPOLOGY_INVALID_TYPE',
  'TOPOLOGY_PRIMARY_REQUIRED',
  'TOPOLOGY_REPLICA_SET_REQUIRED',
  'TOPOLOGY_REPLICA_SET_MISMATCH',
  'TOPOLOGY_MEMBER_REJECTED',
  'TOPOLOGY_PRODUCTION_MEMBER_REJECTED',
  'TOPOLOGY_CLOSED',
] as const);

export type DatabaseDiagnosticStage = typeof DB_DIAGNOSTIC_STAGES extends Set<infer T> ? T : never;
export type DatabaseDiagnosticExceptionName = typeof DB_DIAGNOSTIC_EXCEPTIONS extends Set<infer T> ? T : never;
export type DatabaseConfigDiagnosticCode = typeof DB_DIAGNOSTIC_CODES extends Set<infer T> ? T : never;

export type DatabaseConfigDiagnostic = {
  diagnosticCode: DatabaseConfigDiagnosticCode;
  stage: DatabaseDiagnosticStage;
  exceptionName: DatabaseDiagnosticExceptionName;
  readyState?: number;
};

const databaseDiagnostics = new WeakMap<object, DatabaseConfigDiagnostic>();

/** Records strictly whitelisted DB_CONFIG_INVALID metadata without retaining raw errors or env values. */
export function recordDatabaseConfigDiagnostic(
  error: unknown,
  input: { diagnosticCode?: unknown; stage?: unknown; exceptionName?: unknown; readyState?: unknown },
): void {
  try {
    if (!error || typeof error !== 'object') return;
    const stage: DatabaseDiagnosticStage = DB_DIAGNOSTIC_STAGES.has(input.stage as DatabaseDiagnosticStage)
      ? (input.stage as DatabaseDiagnosticStage)
      : 'pre_connect';
    const fallbackCode: DatabaseConfigDiagnosticCode = stage === 'topology' ? 'TOPOLOGY_UNVERIFIED' : 'PRE_CONNECT_CONFIG_INVALID';
    const diagnosticCode: DatabaseConfigDiagnosticCode = DB_DIAGNOSTIC_CODES.has(input.diagnosticCode as DatabaseConfigDiagnosticCode)
      ? (input.diagnosticCode as DatabaseConfigDiagnosticCode)
      : fallbackCode;
    const exceptionName: DatabaseDiagnosticExceptionName = DB_DIAGNOSTIC_EXCEPTIONS.has(input.exceptionName as DatabaseDiagnosticExceptionName)
      ? (input.exceptionName as DatabaseDiagnosticExceptionName)
      : 'Error';
    const diagnostic: DatabaseConfigDiagnostic = { diagnosticCode, stage, exceptionName };
    if (typeof input.readyState === 'number' && Number.isInteger(input.readyState)) {
      diagnostic.readyState = input.readyState;
    }
    databaseDiagnostics.set(error, diagnostic);
  } catch { /* Diagnostics must never alter database error handling. */ }
}

/** Returns a safe copy of recorded DB_CONFIG_INVALID diagnostic metadata for the given error instance. */
export function getDatabaseConfigDiagnostic(error: unknown): DatabaseConfigDiagnostic | undefined {
  try {
    if (!error || typeof error !== 'object') return undefined;
    const diagnostic = databaseDiagnostics.get(error);
    return diagnostic ? { ...diagnostic } : undefined;
  } catch {
    return undefined;
  }
}

/** Emits a sanitized db.config.diagnostic JSON log linked to requestId without ever throwing. */
export function logDatabaseConfigDiagnostic(
  error: unknown,
  context: { requestId?: string; action?: string; durationMs?: number } = {},
): void {
  try {
    const diagnostic = getDatabaseConfigDiagnostic(error);
    if (!diagnostic) return;
    const record: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      level: 'error',
      event: 'db.config.diagnostic',
    };
    if (typeof context.requestId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(context.requestId)) {
      record.requestId = context.requestId;
    }
    if (context.action && /^[a-zA-Z]{1,64}$/.test(context.action)) {
      record.action = context.action;
    }
    record.code = 'DB_CONFIG_INVALID';
    record.diagnosticCode = diagnostic.diagnosticCode;
    record.stage = diagnostic.stage;
    record.exceptionName = diagnostic.exceptionName;
    if (diagnostic.readyState !== undefined) {
      record.readyState = diagnostic.readyState;
    }
    if (typeof context.durationMs === 'number' && Number.isFinite(context.durationMs)) {
      record.durationMs = context.durationMs;
    }
    console.error(JSON.stringify(record));
  } catch { /* unavailable log sink */ }
}

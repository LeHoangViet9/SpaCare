import { createHash } from 'node:crypto';

const ENVIRONMENTS = new Set(['local', 'test', 'integration', 'preview', 'production']);

export class MongoTargetConfigError extends Error {
  constructor(code = 'PRE_CONNECT_CONFIG_INVALID') {
    super('MongoDB target configuration is invalid.');
    this.name = 'MongoTargetConfigError';
    this.code = code;
  }
}

const TOPOLOGY_ERROR_MESSAGES = {
  TOPOLOGY_UNVERIFIED: 'MongoDB topology has not been verified.',
  TOPOLOGY_LOCKED: 'MongoDB connection is locked pending topology re-verification.',
  TOPOLOGY_UNKNOWN: 'MongoDB topology is Unknown.',
  TOPOLOGY_UNKNOWN_TIMEOUT: 'MongoDB topology remained Unknown beyond verification timeout.',
  TOPOLOGY_INVALID_TYPE: 'MongoDB topology type is not an authorized replica set.',
  TOPOLOGY_PRIMARY_REQUIRED: 'MongoDB replica set has no writable primary.',
  TOPOLOGY_REPLICA_SET_REQUIRED: 'Expected MongoDB replica set name is required.',
  TOPOLOGY_REPLICA_SET_MISMATCH: 'MongoDB replica set name does not match the audited target.',
  TOPOLOGY_MEMBER_REJECTED: 'MongoDB replica set member is outside the audited host allowlist.',
  TOPOLOGY_PRODUCTION_MEMBER_REJECTED: 'MongoDB replica set member targets a Production host in a non-Production environment.',
  TOPOLOGY_CLOSED: 'MongoDB topology closed before or after verification.',
};

const MAX_CAUSE_DEPTH = 4;
const MAX_CAUSE_NODES = 6;
const MAX_ERROR_LABELS = 5;
const MAX_ERROR_LABELS_SCANNED = 20;
const MAX_STRING_LEN = 64;
const FAILURE_STAGE = Symbol('spacareTopologyFailureStage');

const ALLOWED_DIAGNOSTIC_STAGES = new Set(['connect', 'topology_watch', 'hello']);
const ALLOWED_GUARD_CODES = new Set([
  ...Object.keys(TOPOLOGY_ERROR_MESSAGES),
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
]);
const MONGO_SERVER_ERROR_CLASSES = new Set(['MongoServerError', 'MongoWriteConcernError']);
const MONGO_DRIVER_ERROR_CLASSES = new Set([
  ...MONGO_SERVER_ERROR_CLASSES,
  'MongoServerSelectionError',
  'MongoNetworkError',
  'MongoNetworkTimeoutError',
  'MongoOperationTimeoutError',
  'MongoAPIError',
  'MongoCompatibilityError',
  'MongoDriverError',
  'MongoExpiredSessionError',
  'MongoInvalidArgumentError',
  'MongoMissingCredentialsError',
  'MongoMissingDependencyError',
  'MongoNotConnectedError',
  'MongoParseError',
  'MongoRuntimeError',
  'MongoServerClosedError',
  'MongoSystemError',
  'MongoTopologyClosedError',
]);
const ALLOWED_ERROR_CLASSES = new Set([
  'MongoTopologyError',
  'MongoTargetConfigError',
  ...MONGO_DRIVER_ERROR_CLASSES,
  'Error',
  'TypeError',
  'RangeError',
  'AggregateError',
  'AbortError',
  'TimeoutError',
  'SystemError',
  'DOMException',
]);
const ALLOWED_SYSTEM_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENETDOWN',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EAI_FAIL',
  'EAI_NONAME',
  'ENODATA',
  'EREFUSED',
  'ESERVFAIL',
  'EBADRESP',
  'EFORMERR',
  'ENOTIMP',
  'ETIMEOUT',
  'ECANCELED',
  'EPIPE',
  'EACCES',
  'EPERM',
  'ABORT_ERR',
  'ERR_DNS_SET_SERVERS_FAILED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_TLS_HANDSHAKE_TIMEOUT',
  'ERR_SSL_WRONG_VERSION_NUMBER',
  'ERR_SOCKET_CLOSED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
]);
const ALLOWED_MONGO_SERVER_CODES = new Set([
  6, 7, 11, 13, 18, 50, 89, 91, 189, 211, 8000, 10107, 11600, 11602, 13435, 13436,
]);
const ALLOWED_MONGO_CODE_NAMES = new Set([
  'AuthenticationFailed',
  'Unauthorized',
  'HostUnreachable',
  'HostNotFound',
  'NetworkTimeout',
  'MaxTimeMSExpired',
  'NotWritablePrimary',
  'NotPrimaryNoSecondaryOk',
  'NotPrimaryOrSecondary',
  'PrimarySteppedDown',
  'ShutdownInProgress',
  'InterruptedAtShutdown',
  'InterruptedDueToReplStateChange',
  'InternalError',
  'CommandNotFound',
  'MechanismUnavailable',
  'BadValue',
  'AtlasError',
]);
const ALLOWED_SYSCALLS = new Set([
  'querySrv',
  'queryTxt',
  'resolveSrv',
  'resolveTxt',
  'getaddrinfo',
  'connect',
  'tlsConnect',
  'read',
  'write',
]);
const ALLOWED_ERROR_LABELS = new Set([
  'HandshakeError',
  'ResetPool',
  'RetryableReadError',
  'RetryableWriteError',
  'NetworkError',
  'TransientTransactionError',
  'UnknownTransactionCommitResult',
  'InterruptInUseConnections',
  'PoolRequestedRetry',
  'NoWritesPerformed',
  'SystemOverloadedError',
  'RetryableError',
]);

function safeRead(obj, key) {
  try {
    return obj?.[key];
  } catch {
    return undefined;
  }
}

function safeReadConstructorName(obj) {
  try {
    return obj?.constructor?.name;
  } catch {
    return undefined;
  }
}

function safeInstanceOf(value, Ctor) {
  try {
    return value instanceof Ctor;
  } catch {
    return false;
  }
}

function safeIsArray(value) {
  try {
    return Array.isArray(value);
  } catch {
    return false;
  }
}

function safeArrayLength(arr) {
  try {
    return typeof arr?.length === 'number' && arr.length >= 0 ? arr.length : 0;
  } catch {
    return 0;
  }
}

function safeReadArrayItem(arr, index) {
  try {
    return arr[index];
  } catch {
    return undefined;
  }
}

function pickAllowedString(value, allowlist) {
  return typeof value === 'string' && value.length <= MAX_STRING_LEN && allowlist.has(value)
    ? value
    : undefined;
}

function classifyErrorClass(error) {
  const propName = pickAllowedString(safeRead(error, 'name'), ALLOWED_ERROR_CLASSES);
  const ctorName = pickAllowedString(safeReadConstructorName(error), ALLOWED_ERROR_CLASSES);
  if (propName && propName !== 'Error') return propName;
  if (ctorName) return ctorName;
  if (propName) return propName;
  return 'UnknownError';
}

function collectSafeErrorLabels(error, errorClass) {
  if (!MONGO_DRIVER_ERROR_CLASSES.has(errorClass)) return undefined;
  const labels = [];
  const labelSet = safeRead(error, 'errorLabelSet');
  if (safeInstanceOf(labelSet, Set)) {
    try {
      const iterator = Set.prototype.values.call(labelSet);
      for (let scanned = 0; scanned < MAX_ERROR_LABELS_SCANNED; scanned++) {
        const next = iterator.next();
        if (next.done) break;
        const allowed = pickAllowedString(next.value, ALLOWED_ERROR_LABELS);
        if (allowed && !labels.includes(allowed)) {
          labels.push(allowed);
          if (labels.length >= MAX_ERROR_LABELS) break;
        }
      }
    } catch {
      // Keep valid labels already collected before iterator failure.
    }
    return labels.length > 0 ? labels : undefined;
  }

  const labelArray = safeRead(error, 'errorLabels');
  if (safeIsArray(labelArray)) {
    const len = Math.min(safeArrayLength(labelArray), MAX_ERROR_LABELS_SCANNED);
    for (let i = 0; i < len; i++) {
      const allowed = pickAllowedString(safeReadArrayItem(labelArray, i), ALLOWED_ERROR_LABELS);
      if (allowed && !labels.includes(allowed)) {
        labels.push(allowed);
        if (labels.length >= MAX_ERROR_LABELS) break;
      }
    }
  }
  return labels.length > 0 ? labels : undefined;
}

function sanitizeCauseEntry(rawEntry) {
  if (!rawEntry || typeof rawEntry !== 'object') return null;
  const rawDepth = safeRead(rawEntry, 'depth');
  const depth = Number.isInteger(rawDepth) && rawDepth >= 0 && rawDepth <= MAX_CAUSE_DEPTH
    ? rawDepth
    : null;
  if (depth === null) return null;
  const rawClass = safeRead(rawEntry, 'errorClass');
  const errorClass = rawClass === 'UnknownError'
    ? 'UnknownError'
    : (pickAllowedString(rawClass, ALLOWED_ERROR_CLASSES) || 'UnknownError');
  const entry = { depth, errorClass };

  if (errorClass === 'MongoTopologyError' || errorClass === 'MongoTargetConfigError') {
    const guardCode = pickAllowedString(safeRead(rawEntry, 'guardCode'), ALLOWED_GUARD_CODES);
    if (guardCode) entry.guardCode = guardCode;
  }

  const systemCode = pickAllowedString(safeRead(rawEntry, 'systemCode'), ALLOWED_SYSTEM_CODES);
  if (systemCode) entry.systemCode = systemCode;

  const isMongoServer = MONGO_SERVER_ERROR_CLASSES.has(errorClass);
  const rawServerCode = safeRead(rawEntry, 'serverCode');
  if (isMongoServer && Number.isInteger(rawServerCode) && ALLOWED_MONGO_SERVER_CODES.has(rawServerCode)) {
    entry.serverCode = rawServerCode;
  }
  if (isMongoServer) {
    const codeName = pickAllowedString(safeRead(rawEntry, 'codeName'), ALLOWED_MONGO_CODE_NAMES);
    if (codeName) entry.codeName = codeName;
  }

  const syscall = pickAllowedString(safeRead(rawEntry, 'syscall'), ALLOWED_SYSCALLS);
  if (syscall) entry.syscall = syscall;

  const rawLabels = safeRead(rawEntry, 'errorLabels');
  if (MONGO_DRIVER_ERROR_CLASSES.has(errorClass) && safeIsArray(rawLabels)) {
    const labels = [];
    const len = Math.min(safeArrayLength(rawLabels), MAX_ERROR_LABELS_SCANNED);
    for (let i = 0; i < len; i++) {
      const allowed = pickAllowedString(safeReadArrayItem(rawLabels, i), ALLOWED_ERROR_LABELS);
      if (allowed && !labels.includes(allowed)) {
        labels.push(allowed);
        if (labels.length >= MAX_ERROR_LABELS) break;
      }
    }
    if (labels.length > 0) entry.errorLabels = labels;
  }

  if (safeRead(rawEntry, 'unlistedCode') === true) {
    entry.unlistedCode = true;
  }
  return entry;
}

function sanitizeTopologyDiagnostic(rawDiagnostic) {
  try {
    if (!rawDiagnostic || typeof rawDiagnostic !== 'object') return undefined;
    const stage = pickAllowedString(safeRead(rawDiagnostic, 'stage'), ALLOWED_DIAGNOSTIC_STAGES);
    const rawCauses = safeRead(rawDiagnostic, 'causes');
    if (!stage || !safeIsArray(rawCauses)) return undefined;
    const causes = [];
    const len = Math.min(safeArrayLength(rawCauses), MAX_CAUSE_NODES);
    for (let i = 0; i < len; i++) {
      if (causes.length >= MAX_CAUSE_NODES) break;
      const clean = sanitizeCauseEntry(safeReadArrayItem(rawCauses, i));
      if (clean) causes.push(clean);
    }
    return { stage, causes };
  } catch {
    return undefined;
  }
}

function buildTopologyDiagnostic(rootError, stage) {
  const safeStage = pickAllowedString(stage, ALLOWED_DIAGNOSTIC_STAGES) || 'connect';
  if (!rootError || typeof rootError !== 'object') {
    return { stage: safeStage, causes: [] };
  }
  try {
    const causes = [];
    const seen = new Set();
    const queue = [];

    function enqueue(candidate, depth) {
      if (causes.length + queue.length >= MAX_CAUSE_NODES) return false;
      if (depth > MAX_CAUSE_DEPTH || !candidate || typeof candidate !== 'object' || seen.has(candidate)) {
        return false;
      }
      seen.add(candidate);
      queue.push({ error: candidate, depth });
      return true;
    }

    enqueue(rootError, 0);

    while (queue.length > 0 && causes.length < MAX_CAUSE_NODES) {
      const { error, depth } = queue.shift();
      if (!error || typeof error !== 'object' || depth > MAX_CAUSE_DEPTH) {
        continue;
      }

      const errorClass = classifyErrorClass(error);
      const node = { depth, errorClass };
      const isGuardError = safeInstanceOf(error, MongoTopologyError) || safeInstanceOf(error, MongoTargetConfigError);
      const isMongoServer = MONGO_SERVER_ERROR_CLASSES.has(errorClass);
      const rawCode = safeRead(error, 'code');

      if (isGuardError) {
        const guardCode = pickAllowedString(rawCode, ALLOWED_GUARD_CODES);
        if (guardCode) node.guardCode = guardCode;
        else if (rawCode !== undefined) node.unlistedCode = true;
      } else if (isMongoServer) {
        if (typeof rawCode === 'number') {
          if (Number.isInteger(rawCode) && ALLOWED_MONGO_SERVER_CODES.has(rawCode)) {
            node.serverCode = rawCode;
          } else {
            node.unlistedCode = true;
          }
        } else if (typeof rawCode === 'string') {
          const systemCode = pickAllowedString(rawCode, ALLOWED_SYSTEM_CODES);
          if (systemCode) node.systemCode = systemCode;
          else node.unlistedCode = true;
        }
        const codeName = pickAllowedString(safeRead(error, 'codeName'), ALLOWED_MONGO_CODE_NAMES);
        if (codeName) node.codeName = codeName;
      } else if (rawCode !== undefined) {
        const systemCode = pickAllowedString(rawCode, ALLOWED_SYSTEM_CODES);
        if (systemCode) node.systemCode = systemCode;
        else node.unlistedCode = true;
      }

      const syscall = pickAllowedString(safeRead(error, 'syscall'), ALLOWED_SYSCALLS);
      if (syscall) node.syscall = syscall;

      const errorLabels = collectSafeErrorLabels(error, errorClass);
      if (errorLabels) node.errorLabels = errorLabels;

      causes.push(node);

      if (depth < MAX_CAUSE_DEPTH) {
        enqueue(safeRead(error, 'cause'), depth + 1);
        const innerErrors = safeRead(error, 'errors');
        if (safeIsArray(innerErrors)) {
          const len = Math.min(safeArrayLength(innerErrors), MAX_CAUSE_NODES);
          for (let i = 0; i < len; i++) {
            if (causes.length + queue.length >= MAX_CAUSE_NODES) break;
            enqueue(safeReadArrayItem(innerErrors, i), depth + 1);
          }
        }
      }
    }

    return sanitizeTopologyDiagnostic({ stage: safeStage, causes }) || { stage: safeStage, causes: [] };
  } catch {
    return { stage: safeStage, causes: [] };
  }
}

export function getMongoTopologyDiagnostic(error) {
  if (!error || typeof error !== 'object') return undefined;
  return sanitizeTopologyDiagnostic(safeRead(error, 'diagnostic'));
}

export class MongoTopologyError extends Error {
  constructor(code = 'TOPOLOGY_UNVERIFIED', diagnostic = undefined) {
    super(TOPOLOGY_ERROR_MESSAGES[code] || 'MongoDB topology verification failed.');
    this.name = 'MongoTopologyError';
    this.code = code;
    const sanitized = sanitizeTopologyDiagnostic(diagnostic);
    if (sanitized) {
      this.diagnostic = sanitized;
    }
  }
}

function reject(code = 'PRE_CONNECT_CONFIG_INVALID') {
  throw new MongoTargetConfigError(code);
}

function logDatabaseMismatchDiagnostic(environment, target, expectedDatabase) {
  if (!ENVIRONMENTS.has(environment)) return;
  const targetDatabaseExists = typeof target?.database === 'string' && target.database.length > 0;
  const expectedDatabaseExists = typeof expectedDatabase === 'string' && expectedDatabase.length > 0;
  const databaseMatch = targetDatabaseExists && expectedDatabaseExists && target.database === expectedDatabase;
  try {
    console.error(JSON.stringify({ event: 'mongo.database_mismatch', environment, targetDatabaseExists, expectedDatabaseExists, databaseMatch }));
  } catch { /* Diagnostics must not alter database error handling. */ }
}

function logUriDatabaseMismatchDiagnostic(environment, database, targetDatabase, pathExists, pathCanonical, uriDatabaseMatchesTarget) {
  if (!ENVIRONMENTS.has(environment)) return;
  const uriDatabaseMatchesTargetIgnoringCase = typeof database === 'string'
    && typeof targetDatabase === 'string'
    && database.toLowerCase() === targetDatabase.toLowerCase();
  const uriDatabaseMatchesTargetAfterTrim = typeof database === 'string'
    && typeof targetDatabase === 'string'
    && database.trim() === targetDatabase.trim();
  const uriDatabaseHasLeadingOrTrailingSlash = typeof database === 'string'
    && (database.startsWith('/') || database.endsWith('/'));
  try {
    console.error(JSON.stringify({
      event: 'mongo.uri_database_mismatch',
      environment,
      pathExists,
      pathCanonical,
      uriDatabaseMatchesTarget,
      uriDatabaseLength: typeof database === 'string' ? database.length : null,
      targetDatabaseLength: typeof targetDatabase === 'string' ? targetDatabase.length : null,
      uriDatabaseMatchesTargetIgnoringCase,
      uriDatabaseMatchesTargetAfterTrim,
      uriDatabaseHasLeadingOrTrailingSlash,
    }));
  } catch { /* Diagnostics must not alter database error handling. */ }
}

function isLoopback(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '::1' || /^127(?:\.\d{1,3}){3}$/.test(host);
}

function parseAllowlist(raw) {
  if (!raw?.trim()) reject('PRE_CONNECT_ALLOWLIST_INVALID');
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    reject('PRE_CONNECT_ALLOWLIST_INVALID');
  }
  if (!value || Array.isArray(value) || typeof value !== 'object') reject('PRE_CONNECT_ALLOWLIST_INVALID');

  const result = new Map();
  for (const [environment, entry] of Object.entries(value)) {
    if (!ENVIRONMENTS.has(environment) || !entry || Array.isArray(entry) || typeof entry !== 'object'
      || Object.keys(entry).sort().join(',') !== 'database,hosts'
      || typeof entry.database !== 'string'
      || !/^[a-z][a-z0-9_-]{2,62}$/.test(entry.database)
      || !Array.isArray(entry.hosts)
      || entry.hosts.length === 0
      || !entry.hosts.every(host => typeof host === 'string' && host.length > 0)) reject('PRE_CONNECT_ALLOWLIST_INVALID');

    const hosts = new Set();
    for (const host of entry.hosts) {
      if (host !== host.trim() || /[*\/@?#\s]/.test(host)) reject('PRE_CONNECT_ALLOWLIST_INVALID');
      let parsed;
      try {
        parsed = new URL(`mongodb://${host}/`);
      } catch {
        reject('PRE_CONNECT_ALLOWLIST_INVALID');
      }
      if (!parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash
        || parsed.pathname !== '/') reject('PRE_CONNECT_ALLOWLIST_INVALID');
      const hostname = parsed.hostname.toLowerCase();
      if (hostname.endsWith('.')) reject('PRE_CONNECT_ALLOWLIST_INVALID');
      if (['local', 'test', 'integration'].includes(environment) && !isLoopback(hostname)) reject('PRE_CONNECT_ALLOWLIST_INVALID');
      if (['preview', 'production'].includes(environment) && isLoopback(hostname)) reject('PRE_CONNECT_ALLOWLIST_INVALID');
      const normalized = parsed.port ? `${hostname}:${parsed.port}` : hostname;
      if (hosts.has(normalized)) reject('PRE_CONNECT_ALLOWLIST_INVALID');
      hosts.add(normalized);
    }
    result.set(environment, { database: entry.database, hosts });
  }
  return result;
}

function parseProductionHostnames(raw) {
  if (!raw?.trim()) reject('PRE_CONNECT_PRODUCTION_HOSTS_INVALID');
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    reject('PRE_CONNECT_PRODUCTION_HOSTS_INVALID');
  }
  if (!Array.isArray(value) || value.length === 0) reject('PRE_CONNECT_PRODUCTION_HOSTS_INVALID');

  const hostnames = new Set();
  for (const host of value) {
    if (typeof host !== 'string' || !host || host !== host.trim() || /[*\/@?#:\s]/.test(host)) reject('PRE_CONNECT_PRODUCTION_HOSTS_INVALID');
    let parsed;
    try {
      parsed = new URL(`mongodb://${host}/`);
    } catch {
      reject('PRE_CONNECT_PRODUCTION_HOSTS_INVALID');
    }
    if (!parsed.hostname || parsed.port || parsed.username || parsed.password || parsed.search || parsed.hash
      || parsed.pathname !== '/' || parsed.hostname.endsWith('.') || isLoopback(parsed.hostname)) reject('PRE_CONNECT_PRODUCTION_HOSTS_INVALID');
    const hostname = parsed.hostname.toLowerCase();
    if (hostnames.has(hostname)) reject('PRE_CONNECT_PRODUCTION_HOSTS_INVALID');
    hostnames.add(hostname);
  }
  return hostnames;
}

function validateVercelEnvironment(env, targetEnvironment) {
  const vercelEnvironment = env.VERCEL_ENV;
  if (env.VERCEL && !vercelEnvironment) reject('PRE_CONNECT_VERCEL_ENV_INVALID');
  if (vercelEnvironment === 'preview' && targetEnvironment !== 'preview') reject('PRE_CONNECT_VERCEL_ENV_INVALID');
  if (vercelEnvironment === 'production' && targetEnvironment !== 'production') reject('PRE_CONNECT_VERCEL_ENV_INVALID');
  if (vercelEnvironment === 'development' && targetEnvironment !== 'local') reject('PRE_CONNECT_VERCEL_ENV_INVALID');
  if (vercelEnvironment && !['preview', 'production', 'development'].includes(vercelEnvironment)) reject('PRE_CONNECT_VERCEL_ENV_INVALID');
}

export function resolveMongoTarget(env, rawUri = env.MONGODB_URI) {
  const environment = env.SPACARE_ENV;
  if (!ENVIRONMENTS.has(environment)) reject('PRE_CONNECT_SPACARE_ENV_INVALID');
  validateVercelEnvironment(env, environment);

  const productionHostnames = environment === 'preview' || env.SPACARE_MONGODB_PRODUCTION_HOSTS?.trim()
    ? parseProductionHostnames(env.SPACARE_MONGODB_PRODUCTION_HOSTS)
    : new Set();
  const allowlist = parseAllowlist(env.SPACARE_MONGODB_ALLOWED_HOSTS);
  const target = allowlist.get(environment);
  const expectedDatabase = env.SPACARE_TARGET_DATABASE;
  if (!target) reject('PRE_CONNECT_ALLOWLIST_TARGET_MISSING');
  if (!expectedDatabase || target.database !== expectedDatabase) {
    logDatabaseMismatchDiagnostic(environment, target, expectedDatabase);
    reject('PRE_CONNECT_DATABASE_MISMATCH');
  }

  if (environment === 'preview') {
    const production = allowlist.get('production');
    if (!production || (production.database === target.database
      && [...target.hosts].some(host => production.hosts.has(host)))) reject('PRE_CONNECT_PRODUCTION_ALLOWLIST_INVALID');
  }
  if (environment === 'production') {
    const preview = allowlist.get('preview');
    if (preview && preview.database === target.database
      && [...target.hosts].some(host => preview.hosts.has(host))) reject('PRE_CONNECT_PRODUCTION_ALLOWLIST_INVALID');
  }
  const productionHosts = new Set(productionHostnames);
  if (environment !== 'production') {
    for (const host of allowlist.get('production')?.hosts || []) productionHosts.add(host);
  }

  if (typeof rawUri !== 'string' || !rawUri.trim()) reject('PRE_CONNECT_URI_INVALID');
  let uri;
  try {
    uri = new URL(rawUri);
  } catch {
    reject('PRE_CONNECT_URI_INVALID');
  }
  if (!['mongodb:', 'mongodb+srv:'].includes(uri.protocol) || uri.searchParams.has('dbName')) reject('PRE_CONNECT_URI_INVALID');

  let database;
  try {
    database = decodeURIComponent(uri.pathname.slice(1));
  } catch {
    logUriDatabaseMismatchDiagnostic(environment, undefined, target.database, false, false, false);
    reject('PRE_CONNECT_URI_DATABASE_MISMATCH');
  }
  const pathExists = Boolean(database);
  const pathCanonical = uri.pathname === `/${database}`;
  const uriDatabaseMatchesTarget = database === target.database;
  if (!pathExists || !pathCanonical || !uriDatabaseMatchesTarget) {
    logUriDatabaseMismatchDiagnostic(environment, database, target.database, pathExists, pathCanonical, uriDatabaseMatchesTarget);
    reject('PRE_CONNECT_URI_DATABASE_MISMATCH');
  }

  const uriReplicaSet = uri.searchParams.get('replicaSet')?.trim() || '';
  const envReplicaSet = env.SPACARE_MONGODB_REPLICA_SET?.trim() || '';
  if (uri.searchParams.has('replicaSet') && !uriReplicaSet) reject('PRE_CONNECT_REPLICA_SET_CONFIG_MISMATCH');
  if (envReplicaSet && uriReplicaSet && envReplicaSet !== uriReplicaSet) reject('PRE_CONNECT_REPLICA_SET_CONFIG_MISMATCH');
  const replicaSet = envReplicaSet || uriReplicaSet || undefined;

  const hostname = uri.hostname.toLowerCase();
  if (!hostname || hostname.endsWith('.')) reject('PRE_CONNECT_URI_INVALID');
  if (productionHostnames.has(hostname)) reject('PRE_CONNECT_URI_HOST_PRODUCTION_REJECTED');
  if (uri.protocol === 'mongodb+srv:') {
    if (uri.port || !target.hosts.has(hostname)) reject('PRE_CONNECT_URI_HOST_NOT_ALLOWED');
    if ([...target.hosts].some(host => host.startsWith(`${hostname}:`))) reject('PRE_CONNECT_URI_HOST_NOT_ALLOWED');
  } else {
    const port = uri.port || '27017';
    if (!target.hosts.has(`${hostname}:${port}`)) reject('PRE_CONNECT_URI_HOST_NOT_ALLOWED');
  }
  if (['local', 'test', 'integration'].includes(environment) && !isLoopback(hostname)) reject('PRE_CONNECT_URI_HOST_NOT_ALLOWED');
  if (['preview', 'production'].includes(environment) && isLoopback(hostname)) reject('PRE_CONNECT_URI_HOST_NOT_ALLOWED');

  return {
    environment,
    database,
    hostname,
    port: uri.port || (uri.protocol === 'mongodb:' ? '27017' : ''),
    protocol: uri.protocol,
    uri: rawUri,
    fingerprint: createHash('sha256').update(rawUri).digest('hex'),
    replicaSet,
    directConnection: uri.searchParams.get('directConnection') === 'true',
    allowedHosts: [...target.hosts],
    productionHosts: environment === 'production' ? [] : [...productionHosts],
  };
}

export function assertConnectedMongoTarget(connection, target) {
  if (connection?.db?.databaseName !== target.database) reject('CONNECTED_TARGET_MISMATCH');
  if (target.protocol === 'mongodb:'
    && (connection.host?.toLowerCase() !== target.hostname
      || String(connection.port || '27017') !== target.port)) reject('CONNECTED_TARGET_MISMATCH');
}

function parseTopologyMember(rawMember) {
  if (typeof rawMember !== 'string') return null;
  const member = rawMember.trim();
  if (!member || /[*\/@?#\s]/.test(member)) return null;
  let parsed;
  try {
    parsed = new URL(`mongodb://${member}/`);
  } catch {
    return null;
  }
  if (!parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
    return null;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (hostname.endsWith('.')) return null;
  const port = parsed.port || '27017';
  return { hostname, port, hostPort: `${hostname}:${port}` };
}

function checkTopologyMembers(members, target) {
  if (!members.length) return 'TOPOLOGY_PRIMARY_REQUIRED';
  const allowedSet = new Set(target?.allowedHosts || []);
  const productionSet = new Set(target?.productionHosts || []);
  const isLocalEnv = ['local', 'test', 'integration'].includes(target?.environment);
  const isHostedEnv = ['preview', 'production'].includes(target?.environment);

  for (const raw of members) {
    const parsed = parseTopologyMember(raw);
    if (!parsed) return 'TOPOLOGY_MEMBER_REJECTED';
    if (target?.environment !== 'production'
      && (productionSet.has(parsed.hostname) || productionSet.has(parsed.hostPort))) {
      return 'TOPOLOGY_PRODUCTION_MEMBER_REJECTED';
    }
    if (isLocalEnv && !isLoopback(parsed.hostname)) return 'TOPOLOGY_MEMBER_REJECTED';
    if (isHostedEnv && isLoopback(parsed.hostname)) return 'TOPOLOGY_MEMBER_REJECTED';
    const allowed = allowedSet.has(parsed.hostPort) || (parsed.port === '27017' && allowedSet.has(parsed.hostname));
    if (!allowed) return 'TOPOLOGY_MEMBER_REJECTED';
  }
  return null;
}

function collectDescriptionMembers(entries) {
  const members = new Set();
  for (const [address, server] of entries) {
    if (address) members.add(address);
    if (server?.address) members.add(server.address);
    if (server?.primary) members.add(server.primary);
    for (const list of [server?.hosts, server?.passives, server?.arbiters]) {
      if (Array.isArray(list)) {
        for (const host of list) if (host) members.add(host);
      }
    }
  }
  return [...members];
}

export function evaluateMongoTopology(description, target, { allowNoPrimaryPending = false } = {}) {
  if (!description || description.type === 'Unknown') {
    return { status: 'PENDING', code: 'TOPOLOGY_UNKNOWN' };
  }
  if (!target?.replicaSet) {
    return { status: 'REJECTED', code: 'TOPOLOGY_REPLICA_SET_REQUIRED' };
  }
  const waitForPrimary = allowNoPrimaryPending && description.type === 'ReplicaSetNoPrimary';
  const allowSingleDirect = target.directConnection === true && description.type === 'Single';
  if (description.type !== 'ReplicaSetWithPrimary' && !allowSingleDirect && !waitForPrimary) {
    return {
      status: 'REJECTED',
      code: description.type === 'ReplicaSetNoPrimary' ? 'TOPOLOGY_PRIMARY_REQUIRED' : 'TOPOLOGY_INVALID_TYPE',
    };
  }

  const entries = description.servers instanceof Map
    ? [...description.servers.entries()]
    : Array.isArray(description.servers)
      ? description.servers
      : Object.entries(description.servers || {});
  if (!entries.length && !waitForPrimary) {
    return { status: 'REJECTED', code: 'TOPOLOGY_PRIMARY_REQUIRED' };
  }

  const primaries = entries.filter(([, server]) => server?.type === 'RSPrimary');
  if (primaries.length !== 1 && !waitForPrimary) {
    return { status: 'REJECTED', code: 'TOPOLOGY_PRIMARY_REQUIRED' };
  }

  if ((description.type !== 'Single' || description.setName != null) && description.setName !== target.replicaSet) {
    return { status: 'REJECTED', code: 'TOPOLOGY_REPLICA_SET_MISMATCH' };
  }
  for (const [, server] of entries) {
    if (server?.type && server.type !== 'Unknown' && server.setName !== target.replicaSet) {
      return { status: 'REJECTED', code: 'TOPOLOGY_REPLICA_SET_MISMATCH' };
    }
  }

  const members = collectDescriptionMembers(entries);
  const memberError = checkTopologyMembers(members, target);
  if (memberError && !(waitForPrimary && memberError === 'TOPOLOGY_PRIMARY_REQUIRED')) {
    return { status: 'REJECTED', code: memberError };
  }

  if (waitForPrimary) {
    return { status: 'PENDING', code: 'TOPOLOGY_PRIMARY_REQUIRED' };
  }

  const [primaryAddress, primaryServer] = primaries[0];
  return {
    status: 'VERIFIED',
    replicaSet: target.replicaSet,
    primary: primaryServer?.address || primaryAddress || primaryServer?.primary || null,
    members,
  };
}

export function evaluateHelloTopology(hello, connection, target) {
  if (!hello || typeof hello !== 'object') {
    return { status: 'REJECTED', code: 'TOPOLOGY_UNVERIFIED' };
  }
  if (!target?.replicaSet) {
    return { status: 'REJECTED', code: 'TOPOLOGY_REPLICA_SET_REQUIRED' };
  }
  if (hello.setName !== target.replicaSet) {
    return { status: 'REJECTED', code: 'TOPOLOGY_REPLICA_SET_MISMATCH' };
  }
  if (hello.isWritablePrimary !== true) {
    return { status: 'REJECTED', code: 'TOPOLOGY_PRIMARY_REQUIRED' };
  }

  const members = new Set();
  if (connection?.host) {
    const port = String(connection.port || target.port || '27017');
    members.add(`${connection.host}:${port}`);
  }
  if (hello.me) members.add(hello.me);
  if (hello.primary) members.add(hello.primary);
  for (const list of [hello.hosts, hello.passives, hello.arbiters]) {
    if (Array.isArray(list)) {
      for (const host of list) if (host) members.add(host);
    }
  }

  const memberList = [...members];
  const memberError = checkTopologyMembers(memberList, target);
  if (memberError) {
    return { status: 'REJECTED', code: memberError };
  }

  return {
    status: 'VERIFIED',
    replicaSet: hello.setName,
    primary: hello.primary || hello.me || null,
    members: memberList,
  };
}

export function createMongoTopologyGuard(target) {
  let state = 'UNVERIFIED';
  let lockedCode = 'TOPOLOGY_UNVERIFIED';
  let detachClient = () => {};
  let activeTimer;
  let cancelPendingWatch = null;

  function lock(code = 'TOPOLOGY_LOCKED') {
    state = 'LOCKED';
    lockedCode = code;
  }

  function assertVerified() {
    if (state !== 'VERIFIED') {
      throw new MongoTopologyError(state === 'LOCKED' ? lockedCode : 'TOPOLOGY_UNVERIFIED');
    }
  }

  function applyResult(result) {
    if (result.status === 'VERIFIED') {
      state = 'VERIFIED';
      lockedCode = 'TOPOLOGY_UNVERIFIED';
      return result;
    }
    const code = result.code || 'TOPOLOGY_UNVERIFIED';
    lock(code);
    throw new MongoTopologyError(code);
  }

  function verifyDescription(description) {
    return applyResult(evaluateMongoTopology(description, target));
  }

  function verifyHello(hello, connection) {
    return applyResult(evaluateHelloTopology(hello, connection, target));
  }

  function attachListeners(client, onEvent) {
    detachClient();
    if (!client || typeof client.on !== 'function') return;
    const remove = typeof client.off === 'function'
      ? (event, fn) => client.off(event, fn)
      : typeof client.removeListener === 'function'
        ? (event, fn) => client.removeListener(event, fn)
        : () => {};

    const onTopologyChanged = event => {
      const description = event?.newDescription ?? event;
      if (onEvent) {
        onEvent(description);
        return;
      }
      if (state === 'VERIFIED') {
        const evaluation = evaluateMongoTopology(description, target);
        if (evaluation.status === 'VERIFIED') {
          return;
        }
        // Keep TOPOLOGY_LOCKED on transient/primary-loss transitions; surface explicit rejection codes.
        const lockCode = evaluation.status === 'PENDING' || evaluation.code === 'TOPOLOGY_PRIMARY_REQUIRED'
          ? 'TOPOLOGY_LOCKED'
          : (evaluation.code || 'TOPOLOGY_LOCKED');
        lock(lockCode);
      }
    };
    const onClosed = () => {
      lock('TOPOLOGY_CLOSED');
      if (onEvent) onEvent(null, 'TOPOLOGY_CLOSED');
    };

    client.on('topologyDescriptionChanged', onTopologyChanged);
    client.on('topologyClosed', onClosed);
    client.on('close', onClosed);

    detachClient = () => {
      remove('topologyDescriptionChanged', onTopologyChanged);
      remove('topologyClosed', onClosed);
      remove('close', onClosed);
      detachClient = () => {};
    };
  }

  function attachPostConnectClient(client) {
    attachListeners(client);
  }

  function watchClient(client, { timeoutMs = 5000, initialDescription } = {}) {
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = undefined;
    }
    state = 'UNVERIFIED';
    lockedCode = 'TOPOLOGY_UNVERIFIED';

    return new Promise((resolve, rejectWait) => {
      let settled = false;
      let sawNoPrimary = false;

      const finishReject = code => {
        if (settled) return;
        settled = true;
        cancelPendingWatch = null;
        if (activeTimer) {
          clearTimeout(activeTimer);
          activeTimer = undefined;
        }
        lock(code);
        rejectWait(new MongoTopologyError(code));
      };

      const finishResolve = result => {
        if (settled) return;
        settled = true;
        cancelPendingWatch = null;
        if (activeTimer) {
          clearTimeout(activeTimer);
          activeTimer = undefined;
        }
        state = 'VERIFIED';
        lockedCode = 'TOPOLOGY_UNVERIFIED';
        // Switch attached listener into post-verification lock-on-change mode.
        attachListeners(client);
        resolve(result);
      };

      const handleDescription = (description, closedCode) => {
        if (closedCode) {
          finishReject(closedCode);
          return;
        }
        if (description?.type === 'ReplicaSetNoPrimary') sawNoPrimary = true;
        const evaluation = evaluateMongoTopology(description, target, { allowNoPrimaryPending: true });
        if (evaluation.status === 'VERIFIED') {
          finishResolve(evaluation);
        } else if (evaluation.status === 'REJECTED') {
          finishReject(evaluation.code);
        }
      };

      attachListeners(client, handleDescription);

      if (initialDescription !== undefined) {
        handleDescription(initialDescription);
        if (settled) return;
      }

      cancelPendingWatch = () => finishReject('TOPOLOGY_CLOSED');

      activeTimer = setTimeout(() => {
        finishReject(sawNoPrimary ? 'TOPOLOGY_PRIMARY_REQUIRED' : 'TOPOLOGY_UNKNOWN_TIMEOUT');
      }, timeoutMs);
    });
  }

  function dispose() {
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = undefined;
    }
    detachClient();
    if (cancelPendingWatch) {
      const cancel = cancelPendingWatch;
      cancelPendingWatch = null;
      cancel();
    }
    if (state === 'VERIFIED') {
      state = 'UNVERIFIED';
    }
  }

  return {
    get state() {
      return state;
    },
    get targetFingerprint() {
      return target.fingerprint;
    },
    verifyDescription,
    verifyHello,
    watchClient,
    attachPostConnectClient,
    lock,
    assertVerified,
    runVerified(fn) {
      assertVerified();
      return fn();
    },
    dispose,
  };
}

const GUARD_INSTALLED = Symbol.for('spacare.mongooseTopologyGuardInstalled');
const MODEL_GUARDED = Symbol.for('spacare.modelTopologyGuarded');

export function installMongooseTopologyGuard(mongooseInstance, assertVerified) {
  if (!mongooseInstance || mongooseInstance[GUARD_INSTALLED]) return;
  mongooseInstance[GUARD_INSTALLED] = true;

  const ensureVerified = () => {
    assertVerified();
  };

  if (typeof mongooseInstance.plugin === 'function') {
    mongooseInstance.plugin(schema => {
      schema.pre(['save', 'deleteOne', 'updateOne'], ensureVerified);
      schema.pre(/^find|update|delete|replace|count|distinct|estimatedDocumentCount/, ensureVerified);
      schema.pre('aggregate', ensureVerified);
    });
  }

  if (mongooseInstance.Query?.prototype?.exec) {
    const originalQueryExec = mongooseInstance.Query.prototype.exec;
    mongooseInstance.Query.prototype.exec = async function guardedQueryExec(...args) {
      ensureVerified();
      return originalQueryExec.apply(this, args);
    };
  }

  if (mongooseInstance.Aggregate?.prototype?.exec) {
    const originalAggregateExec = mongooseInstance.Aggregate.prototype.exec;
    mongooseInstance.Aggregate.prototype.exec = async function guardedAggregateExec(...args) {
      ensureVerified();
      return originalAggregateExec.apply(this, args);
    };
  }

  if (mongooseInstance.Model) {
    for (const method of ['create', 'insertMany', 'bulkWrite']) {
      if (typeof mongooseInstance.Model[method] === 'function') {
        const original = mongooseInstance.Model[method];
        mongooseInstance.Model[method] = async function guardedModelWrite(...args) {
          ensureVerified();
          return original.apply(this, args);
        };
      }
    }
  }

  if (typeof mongooseInstance.startSession === 'function') {
    const originalStartSession = mongooseInstance.startSession.bind(mongooseInstance);
    mongooseInstance.startSession = async function guardedStartSession(...args) {
      ensureVerified();
      return originalStartSession(...args);
    };
  }

  if (mongooseInstance.connection) {
    for (const method of ['transaction', 'startSession']) {
      if (typeof mongooseInstance.connection[method] === 'function') {
        const original = mongooseInstance.connection[method];
        mongooseInstance.connection[method] = async function guardedConnectionOp(...args) {
          ensureVerified();
          return original.apply(this, args);
        };
      }
    }
  }

  for (const model of Object.values(mongooseInstance.models || {})) {
    if (!model || model[MODEL_GUARDED]) continue;
    model[MODEL_GUARDED] = true;
    for (const method of ['save', 'deleteOne', 'updateOne']) {
      if (typeof model.prototype?.[method] === 'function') {
        const original = model.prototype[method];
        model.prototype[method] = async function guardedDocOp(...args) {
          ensureVerified();
          return original.apply(this, args);
        };
      }
    }
  }
}

export async function verifyConnectedMongoTopology(connection, target, existingGuard, isCurrent = () => true) {
  assertConnectedMongoTarget(connection, target);
  if (!connection?.db || typeof connection.db.admin !== 'function') {
    throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
  }
  let hello;
  try {
    hello = await connection.db.admin().command({ hello: 1 });
  } catch {
    throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
  }
  if (!isCurrent()) {
    throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
  }
  let guard = existingGuard;
  if (!guard || guard.targetFingerprint !== target.fingerprint) {
    guard?.dispose();
    guard = createMongoTopologyGuard(target);
  }
  guard.verifyHello(hello, connection);
  const mongoClient = typeof connection.getClient === 'function' ? connection.getClient() : undefined;
  if (mongoClient) guard.attachPostConnectClient(mongoClient);
  return guard;
}

export async function verifyMongoClientTopology(
  client,
  target,
  { timeoutMs = 8000, initialDescription, signal, onGuardCreated, runPendingOperation } = {},
) {
  if (signal?.aborted) {
    throw new MongoTopologyError(
      'TOPOLOGY_CLOSED',
      buildTopologyDiagnostic(new MongoTopologyError('TOPOLOGY_CLOSED'), 'connect'),
    );
  }

  let stage = 'connect';
  let connectTimer;
  let abortCleanup = () => {};
  let guardTransferred = false;
  const clearConnectTimer = () => {
    if (connectTimer) {
      clearTimeout(connectTimer);
      connectTimer = undefined;
    }
  };

  const guard = createMongoTopologyGuard(target);
  const abortPromise = signal
    ? new Promise((_, rejectAbort) => {
        if (signal.aborted) {
          rejectAbort(new MongoTopologyError('TOPOLOGY_CLOSED'));
          return;
        }
        const onAbort = () => {
          clearConnectTimer();
          rejectAbort(new MongoTopologyError('TOPOLOGY_CLOSED'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        abortCleanup = () => signal.removeEventListener('abort', onAbort);
      })
    : null;
  abortPromise?.catch(() => {});

  try {
    if (signal?.aborted) throw new MongoTopologyError('TOPOLOGY_CLOSED');

    if (typeof onGuardCreated === 'function') {
      onGuardCreated(guard);
      guardTransferred = true;
    }
    if (signal?.aborted) throw new MongoTopologyError('TOPOLOGY_CLOSED');

    const startWatch = () => guard.watchClient(client, { timeoutMs, initialDescription });
    const watchPromise = typeof runPendingOperation === 'function'
      ? runPendingOperation(startWatch)
      : Promise.resolve().then(() => {
          if (signal?.aborted) throw new MongoTopologyError('TOPOLOGY_CLOSED');
          return startWatch();
        });
    const taggedWatch = watchPromise.catch(error => {
      throw { [FAILURE_STAGE]: 'topology_watch', error };
    });
    const taggedConnect = new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new MongoTopologyError('TOPOLOGY_CLOSED'));
        return;
      }
      connectTimer = setTimeout(
        () => reject(new MongoTopologyError('TOPOLOGY_UNKNOWN_TIMEOUT')),
        timeoutMs,
      );
      Promise.resolve()
        .then(() => {
          if (signal?.aborted) throw new MongoTopologyError('TOPOLOGY_CLOSED');
          return client.connect();
        })
        .then(resolve, reject);
    })
      .catch(error => {
        throw { [FAILURE_STAGE]: 'connect', error };
      })
      .finally(clearConnectTimer);
    // Mark secondary branch rejection as handled so losing Promise.all / Promise.race never triggers UnhandledPromiseRejection.
    const allStartup = Promise.all([taggedConnect, taggedWatch]);
    taggedWatch.catch(() => {});
    taggedConnect.catch(() => {});
    allStartup.catch(() => {});

    await (abortPromise ? Promise.race([allStartup, abortPromise]) : allStartup);
    if (signal?.aborted) throw new MongoTopologyError('TOPOLOGY_CLOSED');

    stage = 'hello';
    const db = client.db(target.database);
    if (!db || typeof db.admin !== 'function') {
      throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
    }
    const startHello = () => db.admin().command({ hello: 1 }, signal ? { signal } : undefined);
    const helloPromise = typeof runPendingOperation === 'function'
      ? runPendingOperation(startHello)
      : Promise.resolve().then(() => {
          if (signal?.aborted) throw new MongoTopologyError('TOPOLOGY_CLOSED');
          return startHello();
        });
    helloPromise.catch(() => {});
    const hello = await (abortPromise ? Promise.race([helloPromise, abortPromise]) : helloPromise);
    if (signal?.aborted) throw new MongoTopologyError('TOPOLOGY_CLOSED');

    guard.verifyHello(hello, { db: { databaseName: db.databaseName ?? target.database } });
    return guard;
  } catch (caught) {
    clearConnectTimer();
    if (!guardTransferred) {
      try {
        await guard.dispose();
      } catch {
        // Cleanup failure must never mask the original verification error.
      }
    }
    let failureStage = stage;
    let rawError = caught;
    try {
      if (caught && typeof caught === 'object' && Object.prototype.hasOwnProperty.call(caught, FAILURE_STAGE)) {
        failureStage = caught[FAILURE_STAGE];
        rawError = caught.error;
      }
    } catch {
      failureStage = stage;
      rawError = caught;
    }
    if (safeInstanceOf(rawError, MongoTargetConfigError)) throw rawError;
    const diagnostic = buildTopologyDiagnostic(rawError, failureStage);
    if (safeInstanceOf(rawError, MongoTopologyError)) {
      if (diagnostic && getMongoTopologyDiagnostic(rawError) === undefined) {
        try {
          Object.defineProperty(rawError, 'diagnostic', {
            value: diagnostic,
            configurable: true,
            writable: true,
            enumerable: true,
          });
        } catch {
          // Preserve original MongoTopologyError instance even if non-extensible.
        }
      }
      throw rawError;
    }
    throw new MongoTopologyError('TOPOLOGY_UNVERIFIED', diagnostic);
  } finally {
    clearConnectTimer();
    abortCleanup();
  }
}

export class MongoCleanupIncompleteError extends Error {
  constructor(code = 'CLEANUP_INCOMPLETE') {
    super('MongoDB client cleanup did not reach quiescence.');
    this.name = 'MongoCleanupIncompleteError';
    this.code = code;
  }
}

export function createManagedMongoClient(
  client,
  target,
  { timeoutMs = 8000, shutdownTimeoutMs = 15000 } = {},
) {
  let phase = 'IDLE'; // IDLE | CONNECTING | VERIFYING | VERIFIED | CLOSING | CLOSE_INCOMPLETE | CLOSE_FAILED | CLOSED
  let shutdownRequested = false;

  let connectState = 'not_started'; // 'not_started' | 'pending' | 'settled'
  let connectPromise = null;
  const pendingOps = new Set();

  let activeClosePromise = null;
  let activeClientClosePromise = null;
  let lateCleanupPromise = null;
  let lateCleanupState = 'not_needed'; // 'not_needed' | 'pending' | 'succeeded' | 'failed'
  let lateCleanupError = null;

  let verifyAbortController = null;
  let guard = null;
  let guardDisposeState = 'not_needed'; // 'not_needed' | 'pending' | 'disposing' | 'disposed' | 'failed'
  let guardDisposePromise = null;
  let guardDisposeError = null;

  let pass1CloseState = 'pending'; // 'pending' | 'succeeded' | 'failed'
  let pass1CloseError = null;
  let postSettleCloseState = 'not_needed'; // 'not_needed' | 'pending' | 'succeeded' | 'failed'
  let postSettleCloseError = null;

  function disposeGuardStep() {
    if (guardDisposeState === 'not_needed' || guardDisposeState === 'disposed') {
      return Promise.resolve(true);
    }
    if (guardDisposePromise) {
      return guardDisposePromise;
    }
    if (!guard) {
      guardDisposeState = 'not_needed';
      return Promise.resolve(true);
    }

    guardDisposeState = 'disposing';
    const task = (async () => {
      try {
        await guard.dispose();
        guardDisposeState = 'disposed';
        guardDisposeError = null;
        return true;
      } catch (err) {
        guardDisposeState = 'failed';
        guardDisposeError = err;
        return false;
      }
    })();

    const tracked = task.finally(() => {
      if (guardDisposePromise === tracked) guardDisposePromise = null;
    });
    tracked.catch(() => {});
    guardDisposePromise = tracked;
    return tracked;
  }

  function runClientCloseSingleFlight() {
    if (activeClientClosePromise) return activeClientClosePromise;
    const p = Promise.resolve()
      .then(() => client.close?.())
      .finally(() => {
        if (activeClientClosePromise === p) activeClientClosePromise = null;
      });
    p.catch(() => {});
    activeClientClosePromise = p;
    return p;
  }

  function startConnect() {
    if (shutdownRequested || phase !== 'CONNECTING') {
      return Promise.reject(new MongoTopologyError('TOPOLOGY_CLOSED'));
    }
    if (connectPromise) return connectPromise;

    connectState = 'pending';
    connectPromise = Promise.resolve()
      .then(() => {
        if (shutdownRequested || phase !== 'CONNECTING') {
          throw new MongoTopologyError('TOPOLOGY_CLOSED');
        }
        return client.connect();
      })
      .then(
        value => {
          connectState = 'settled';
          if (!shutdownRequested && phase === 'CONNECTING') phase = 'VERIFYING';
          return value;
        },
        err => {
          connectState = 'settled';
          throw err;
        },
      );
    connectPromise.catch(() => {});
    return connectPromise;
  }

  function registerPendingOperation(startOpFn) {
    if (shutdownRequested || (phase !== 'CONNECTING' && phase !== 'VERIFYING')) {
      throw new MongoTopologyError('TOPOLOGY_CLOSED');
    }
    let opPromise;
    try {
      opPromise = Promise.resolve(startOpFn());
    } catch (syncErr) {
      opPromise = Promise.reject(syncErr);
    }
    opPromise.catch(() => {});

    const tracked = opPromise.then(
      () => { pendingOps.delete(tracked); },
      () => { pendingOps.delete(tracked); },
    );
    tracked.catch(() => {});
    pendingOps.add(tracked);
    return opPromise;
  }

  function collectInFlightPromises() {
    const list = [];
    if (connectState === 'pending' && connectPromise) list.push(connectPromise);
    if (pendingOps.size > 0) list.push(...pendingOps);
    return list;
  }

  function isLifecycleQuiescent() {
    const guardOk = (guardDisposeState === 'not_needed' || guardDisposeState === 'disposed')
      && guardDisposePromise === null;
    const opsOk = (connectState === 'not_started' || connectState === 'settled')
      && pendingOps.size === 0;
    const hadAsyncOps = connectState === 'settled' || postSettleCloseState !== 'not_needed';
    const closeOk = hadAsyncOps
      ? postSettleCloseState === 'succeeded'
      : pass1CloseState === 'succeeded';
    return shutdownRequested && guardOk && opsOk && closeOk;
  }

  function pickRelevantCleanupError() {
    if (guardDisposeError) return guardDisposeError;
    if (lateCleanupState === 'failed' && lateCleanupError) return lateCleanupError;
    if (connectState === 'not_started' && postSettleCloseState === 'not_needed') {
      return pass1CloseError;
    }
    return postSettleCloseError ?? (postSettleCloseState === 'succeeded' ? null : pass1CloseError);
  }

  async function waitWithTimeout(promise, ms) {
    let timer;
    try {
      return await Promise.race([
        promise.then(() => true, () => true),
        new Promise(resolve => {
          timer = setTimeout(() => resolve(false), ms);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function ensureLateCleanup() {
    if (lateCleanupPromise) return lateCleanupPromise;
    lateCleanupState = 'pending';
    lateCleanupError = null;
    postSettleCloseState = 'pending';

    const task = (async () => {
      while (true) {
        const inFlight = collectInFlightPromises();
        if (inFlight.length === 0) break;
        await Promise.allSettled(inFlight);
      }

      await disposeGuardStep();

      try {
        await runClientCloseSingleFlight();
        postSettleCloseState = 'succeeded';
        postSettleCloseError = null;
        lateCleanupState = 'succeeded';
        lateCleanupError = null;
      } catch (err) {
        postSettleCloseState = 'failed';
        postSettleCloseError = err;
        lateCleanupState = 'failed';
        lateCleanupError = err;
      }

      phase = isLifecycleQuiescent() ? 'CLOSED' : 'CLOSE_FAILED';
    })();

    const tracked = task
      .catch(unexpected => {
        lateCleanupState = 'failed';
        lateCleanupError ??= unexpected;
        postSettleCloseState = 'failed';
        postSettleCloseError ??= unexpected;
        phase = 'CLOSE_FAILED';
      })
      .finally(() => {
        if (lateCleanupPromise === tracked) lateCleanupPromise = null;
      });
    tracked.catch(() => {});
    lateCleanupPromise = tracked;
    return tracked;
  }

  async function verify() {
    if (shutdownRequested || phase !== 'IDLE') {
      throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
    }
    phase = 'CONNECTING';
    verifyAbortController = new AbortController();

    const guardedClient = new Proxy(client, {
      get(obj, prop, receiver) {
        if (prop === 'connect') return startConnect;
        return Reflect.get(obj, prop, receiver);
      },
    });

    try {
      const verifiedGuard = await verifyMongoClientTopology(guardedClient, target, {
        timeoutMs,
        signal: verifyAbortController.signal,
        onGuardCreated: createdGuard => {
          guard = createdGuard;
          guardDisposeState = 'pending';
          if (shutdownRequested) {
            verifyAbortController.abort();
            void disposeGuardStep();
          }
        },
        runPendingOperation: registerPendingOperation,
      });
      if (shutdownRequested || (phase !== 'CONNECTING' && phase !== 'VERIFYING')) {
        await disposeGuardStep();
        throw new MongoTopologyError('TOPOLOGY_CLOSED');
      }
      guard = verifiedGuard;
      phase = 'VERIFIED';
      return verifiedGuard;
    } catch (primaryError) {
      await close().catch(() => {});
      throw primaryError;
    }
  }

  async function close() {
    shutdownRequested = true;
    if (phase === 'CLOSED') return;
    if (activeClosePromise) return activeClosePromise;

    const run = async () => {
      const previousPhase = phase;
      phase = 'CLOSING';
      verifyAbortController?.abort();

      await disposeGuardStep();

      if (lateCleanupPromise) {
        const finished = await waitWithTimeout(lateCleanupPromise, shutdownTimeoutMs);
        if (!finished) {
          phase = 'CLOSE_INCOMPLETE';
          throw new MongoCleanupIncompleteError('CLEANUP_OPERATIONS_STILL_PENDING');
        }
        if (isLifecycleQuiescent()) {
          phase = 'CLOSED';
          return;
        }
        phase = 'CLOSE_FAILED';
        throw pickRelevantCleanupError() ?? new MongoCleanupIncompleteError('CLEANUP_FAILED');
      }

      let didCloseInThisAttempt = false;
      if (pass1CloseState !== 'succeeded') {
        didCloseInThisAttempt = true;
        try {
          await runClientCloseSingleFlight();
          pass1CloseState = 'succeeded';
          pass1CloseError = null;
        } catch (err) {
          pass1CloseState = 'failed';
          pass1CloseError = err;
        }
      }

      const inFlight = collectInFlightPromises();
      if (inFlight.length > 0) {
        postSettleCloseState = 'pending';
        const settled = await waitWithTimeout(Promise.allSettled(inFlight), shutdownTimeoutMs);
        if (!settled) {
          ensureLateCleanup();
          phase = 'CLOSE_INCOMPLETE';
          throw new MongoCleanupIncompleteError('CLEANUP_OPERATIONS_STILL_PENDING');
        }
        await disposeGuardStep();
        try {
          await runClientCloseSingleFlight();
          postSettleCloseState = 'succeeded';
          postSettleCloseError = null;
          lateCleanupState = 'succeeded';
          lateCleanupError = null;
        } catch (err) {
          postSettleCloseState = 'failed';
          postSettleCloseError = err;
        }
      } else if (didCloseInThisAttempt && connectState === 'settled') {
        postSettleCloseState = pass1CloseState;
        postSettleCloseError = pass1CloseError;
        if (pass1CloseState === 'succeeded') {
          lateCleanupState = 'succeeded';
          lateCleanupError = null;
        }
      } else if (previousPhase === 'CLOSE_FAILED' && (postSettleCloseState === 'failed' || lateCleanupState === 'failed')) {
        try {
          await runClientCloseSingleFlight();
          postSettleCloseState = 'succeeded';
          postSettleCloseError = null;
          lateCleanupState = 'succeeded';
          lateCleanupError = null;
        } catch (err) {
          postSettleCloseState = 'failed';
          postSettleCloseError = err;
          lateCleanupState = 'failed';
          lateCleanupError = err;
        }
      }

      if (isLifecycleQuiescent()) {
        phase = 'CLOSED';
        return;
      }
      phase = 'CLOSE_FAILED';
      throw pickRelevantCleanupError() ?? new MongoCleanupIncompleteError('CLEANUP_FAILED');
    };

    const tracked = run().finally(() => {
      if (activeClosePromise === tracked) activeClosePromise = null;
    });
    activeClosePromise = tracked;
    return tracked;
  }

  return {
    get phase() { return phase; },
    get shutdownRequested() { return shutdownRequested; },
    get connectState() { return connectState; },
    get cleanupError() { return pickRelevantCleanupError(); },
    get lateCleanupState() { return lateCleanupState; },
    get lateCleanupError() { return lateCleanupError; },
    get lateCleanupPromise() { return lateCleanupPromise; },
    verify,
    close,
    assertVerified() {
      if (shutdownRequested || phase !== 'VERIFIED' || !guard) {
        throw new MongoTopologyError(shutdownRequested ? 'TOPOLOGY_CLOSED' : 'TOPOLOGY_UNVERIFIED');
      }
      guard.assertVerified();
    },
  };
}

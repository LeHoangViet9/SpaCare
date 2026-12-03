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

export class MongoTopologyError extends Error {
  constructor(code = 'TOPOLOGY_UNVERIFIED') {
    super(TOPOLOGY_ERROR_MESSAGES[code] || 'MongoDB topology verification failed.');
    this.name = 'MongoTopologyError';
    this.code = code;
  }
}

function reject(code = 'PRE_CONNECT_CONFIG_INVALID') {
  throw new MongoTargetConfigError(code);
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
  if (!expectedDatabase || target.database !== expectedDatabase) reject('PRE_CONNECT_DATABASE_MISMATCH');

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
    reject('PRE_CONNECT_URI_DATABASE_MISMATCH');
  }
  if (!database || uri.pathname !== `/${database}` || database !== target.database) reject('PRE_CONNECT_URI_DATABASE_MISMATCH');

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

export function evaluateMongoTopology(description, target) {
  if (!description || description.type === 'Unknown') {
    return { status: 'PENDING', code: 'TOPOLOGY_UNKNOWN' };
  }
  if (!target?.replicaSet) {
    return { status: 'REJECTED', code: 'TOPOLOGY_REPLICA_SET_REQUIRED' };
  }
  const allowSingleDirect = target.directConnection === true && description.type === 'Single';
  if (description.type !== 'ReplicaSetWithPrimary' && !allowSingleDirect) {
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
  if (!entries.length) {
    return { status: 'REJECTED', code: 'TOPOLOGY_PRIMARY_REQUIRED' };
  }

  const primaries = entries.filter(([, server]) => server?.type === 'RSPrimary');
  if (primaries.length !== 1) {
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
  if (memberError) {
    return { status: 'REJECTED', code: memberError };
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

      const finishReject = code => {
        if (settled) return;
        settled = true;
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
        const evaluation = evaluateMongoTopology(description, target);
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

      activeTimer = setTimeout(() => {
        finishReject('TOPOLOGY_UNKNOWN_TIMEOUT');
      }, timeoutMs);
    });
  }

  function dispose() {
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = undefined;
    }
    detachClient();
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

export async function verifyMongoClientTopology(client, target, { timeoutMs = 8000, initialDescription } = {}) {
  const guard = createMongoTopologyGuard(target);
  try {
    const watchPromise = guard.watchClient(client, { timeoutMs, initialDescription });
    await Promise.race([
      Promise.resolve(client.connect()).then(() => watchPromise),
      watchPromise,
    ]);
    const db = client.db(target.database);
    if (!db || typeof db.admin !== 'function') {
      throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
    }
    const hello = await db.admin().command({ hello: 1 });
    guard.verifyHello(hello, { db: { databaseName: db.databaseName ?? target.database } });
    return guard;
  } catch (error) {
    guard.dispose();
    if (error instanceof MongoTopologyError || error instanceof MongoTargetConfigError) throw error;
    throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
  }
}

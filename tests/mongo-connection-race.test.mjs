import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { tsImport } from 'tsx/esm/api';

const {
  connect,
  getTopologyState,
  assertTopologyVerified,
  getDatabaseConfigDiagnostic,
  evaluateMongoTopology,
  MongoTopologyError,
  resolveMongoTarget,
} = await tsImport('./db-fixture.ts', import.meta.url);

const previewAllowlist = JSON.stringify({
  preview: {
    database: 'spacare_preview',
    hosts: [
      'preview.example.test',
      'preview-shard-00-00.example.test',
      'preview-shard-00-01.example.test',
      'preview-shard-00-02.example.test',
    ],
  },
  production: {
    database: 'spacare_live',
    hosts: [
      'production.example.test',
      'production-shard-00-00.example.test',
    ],
  },
});

const previewEnv = {
  SPACARE_ENV: 'preview',
  SPACARE_TARGET_DATABASE: 'spacare_preview',
  SPACARE_MONGODB_ALLOWED_HOSTS: previewAllowlist,
  SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify([
    'production.example.test',
    'production-shard-00-00.example.test',
  ]),
  SPACARE_MONGODB_REPLICA_SET: 'atlas-preview-rs0',
  VERCEL: '1',
  VERCEL_ENV: 'preview',
  MONGODB_URI: 'mongodb+srv://test-user:test-pass@preview.example.test/spacare_preview',
};

const validHello = {
  isWritablePrimary: true,
  setName: 'atlas-preview-rs0',
  hosts: [
    'preview-shard-00-00.example.test:27017',
    'preview-shard-00-01.example.test:27017',
    'preview-shard-00-02.example.test:27017',
  ],
  me: 'preview-shard-00-00.example.test:27017',
};

function validReplicaSetDescription() {
  const hosts = validHello.hosts;
  const servers = new Map();
  for (const address of hosts) {
    servers.set(address, {
      address,
      type: address === hosts[0] ? 'RSPrimary' : 'RSSecondary',
      setName: 'atlas-preview-rs0',
      hosts,
      passives: [],
      arbiters: [],
      primary: hosts[0],
    });
  }
  return {
    type: 'ReplicaSetWithPrimary',
    setName: 'atlas-preview-rs0',
    servers,
  };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function saveEnv(keys) {
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  return () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

const ENV_KEYS = [
  'MONGODB_URI',
  'SPACARE_ENV',
  'SPACARE_TARGET_DATABASE',
  'SPACARE_MONGODB_ALLOWED_HOSTS',
  'SPACARE_MONGODB_PRODUCTION_HOSTS',
  'SPACARE_MONGODB_REPLICA_SET',
  'VERCEL',
  'VERCEL_ENV',
];

function snapshotConnection() {
  return {
    readyState: mongoose.connection.readyState,
    host: mongoose.connection.host,
    port: mongoose.connection.port,
    db: mongoose.connection.db,
    getClient: mongoose.connection.getClient,
  };
}

function restoreConnection(snapshot) {
  mongoose.connection.readyState = 0;
  mongoose.connection.emit('disconnected');
  mongoose.connection.readyState = snapshot.readyState;
  mongoose.connection.host = snapshot.host;
  mongoose.connection.port = snapshot.port;
  mongoose.connection.db = snapshot.db;
  mongoose.connection.getClient = snapshot.getClient;
}

test('Test 1: readyState=1 before topology verification completes must not trigger CONNECTION_TARGET_CHANGED or disconnect', async t => {
  const restore = saveEnv(ENV_KEYS);
  const connSnapshot = snapshotConnection();
  const mongoClient = new EventEmitter();
  const helloDeferreds = [];
  const helloStarted = createDeferred();

  t.mock.method(mongoose, 'connect', async () => {
    // Transition readyState 0 -> 1 before mongoose.connect() promise settles.
    mongoose.connection.readyState = 1;
    Object.assign(mongoose.connection, {
      host: 'preview-shard-00-00.example.test',
      port: 27017,
      db: {
        databaseName: 'spacare_preview',
        admin: () => ({
          command: cmd => {
            assert.deepEqual(cmd, { hello: 1 });
            const deferred = createDeferred();
            helloDeferreds.push(deferred);
            helloStarted.resolve();
            return deferred.promise;
          },
        }),
      },
      getClient: () => mongoClient,
    });
    await Promise.resolve();
    return { connection: mongoose.connection };
  });

  const disconnectMock = t.mock.method(mongoose, 'disconnect', async () => {
    mongoose.connection.readyState = 0;
    mongoose.connection.db = undefined;
    mongoose.connection.emit('disconnected');
    while (helloDeferreds.length > 0) {
      helloDeferreds.shift().reject(new Error('MongoClientClosedError: Client must be connected before running operations'));
    }
  });

  try {
    mongoose.connection.readyState = 0;
    mongoose.connection.emit('disconnected');
    Object.assign(process.env, previewEnv);

    // 1. Request A starts connect().
    const requestA = connect().then(
      value => ({ status: 'fulfilled', value }),
      reason => ({ status: 'rejected', reason }),
    );

    // 2 & 3. Wait until readyState=1 and hello: 1 is pending inside verifyConnectedTopology.
    await helloStarted.promise;
    assert.equal(mongoose.connection.readyState, 1);
    assert.equal(helloDeferreds.length, 1);

    // 4. Request B calls connect() concurrently with the exact same target fingerprint.
    const requestB = connect().then(
      value => ({ status: 'fulfilled', value }),
      reason => ({ status: 'rejected', reason }),
    );

    await new Promise(resolve => setImmediate(resolve));

    // 7. Release any still-pending hello: 1 calls so both requests settle cleanly.
    while (helloDeferreds.length > 0) {
      helloDeferreds.shift().resolve(validHello);
    }

    const [outcomeA, outcomeB] = await Promise.all([requestA, requestB]);
    const diagA = outcomeA.status === 'rejected'
      ? getDatabaseConfigDiagnostic(outcomeA.reason)
      : undefined;
    const diagB = outcomeB.status === 'rejected'
      ? getDatabaseConfigDiagnostic(outcomeB.reason)
      : undefined;

    t.diagnostic(
      `Test 1 observed: reqA=${outcomeA.status}(${diagA?.diagnosticCode ?? 'ok'}), reqB=${outcomeB.status}(${diagB?.diagnosticCode ?? 'ok'}), disconnectCalls=${disconnectMock.mock.callCount()}`,
    );

    // 5. Request B must not emit CONNECTION_TARGET_CHANGED.
    assert.notEqual(
      diagB?.diagnosticCode,
      'CONNECTION_TARGET_CHANGED',
      `Request B threw CONNECTION_TARGET_CHANGED while Request A was awaiting hello: 1 (readyState=${diagB?.readyState})`,
    );
    // 6. mongoose.disconnect() must not be called.
    assert.equal(
      disconnectMock.mock.callCount(),
      0,
      'mongoose.disconnect() must not be called while topology verification is in progress',
    );
    // 7. Both requests must complete cleanly.
    assert.equal(
      outcomeA.status,
      'fulfilled',
      `Request A failed with ${diagA?.diagnosticCode ?? outcomeA.reason?.code}`,
    );
    assert.equal(outcomeB.status, 'fulfilled');
    assert.equal(getTopologyState(), 'VERIFIED');
  } finally {
    while (helloDeferreds.length > 0) {
      helloDeferreds.shift().resolve(validHello);
    }
    restoreConnection(connSnapshot);
    restore();
  }
});

test('Test 2: Concurrent connect() during topology re-verification does not destroy connection or disconnect unexpectedly', async t => {
  const restore = saveEnv(ENV_KEYS);
  const connSnapshot = snapshotConnection();
  const mongoClient = new EventEmitter();
  let holdHelloPending = false;
  const helloDeferreds = [];

  t.mock.method(mongoose, 'connect', async () => {
    mongoose.connection.readyState = 1;
    Object.assign(mongoose.connection, {
      host: 'preview-shard-00-00.example.test',
      port: 27017,
      db: {
        databaseName: 'spacare_preview',
        admin: () => ({
          command: async cmd => {
            assert.deepEqual(cmd, { hello: 1 });
            if (!holdHelloPending) return validHello;
            const deferred = createDeferred();
            helloDeferreds.push(deferred);
            return deferred.promise;
          },
        }),
      },
      getClient: () => mongoClient,
    });
    return { connection: mongoose.connection };
  });

  const disconnectMock = t.mock.method(mongoose, 'disconnect', async () => {
    mongoose.connection.readyState = 0;
    mongoose.connection.db = undefined;
    mongoose.connection.emit('disconnected');
  });

  try {
    mongoose.connection.readyState = 0;
    mongoose.connection.emit('disconnected');
    Object.assign(process.env, previewEnv);

    // 1. Initial connection is VERIFIED.
    await connect();
    assert.equal(getTopologyState(), 'VERIFIED');

    // 2. Trigger re-verification state via transient primary loss.
    mongoClient.emit('topologyDescriptionChanged', {
      newDescription: {
        type: 'ReplicaSetNoPrimary',
        setName: 'atlas-preview-rs0',
        servers: new Map(),
      },
    });
    assert.equal(getTopologyState(), 'LOCKED');

    // 3. Hold hello: 1 pending.
    holdHelloPending = true;

    // 4. Call multiple connect() concurrently with the same target.
    const calls = [connect(), connect(), connect()].map(p =>
      p.then(
        value => ({ status: 'fulfilled', value }),
        reason => ({ status: 'rejected', reason }),
      ),
    );

    await new Promise(resolve => setImmediate(resolve));

    // 5 & 6. Single-flight re-verification issues only ONE hello: 1 and zero unexpected disconnects.
    assert.equal(helloDeferreds.length, 1, 'Concurrent re-verification must coalesce into a single hello: 1 command');
    assert.equal(disconnectMock.mock.callCount(), 0);
    assert.equal(mongoose.connection.readyState, 1);

    // Release pending hello: 1 calls.
    while (helloDeferreds.length > 0) {
      helloDeferreds.shift().resolve(validHello);
    }

    const outcomes = await Promise.all(calls);
    for (const outcome of outcomes) {
      assert.equal(outcome.status, 'fulfilled');
      assert.equal(outcome.value, mongoose);
    }
    assert.equal(disconnectMock.mock.callCount(), 0);
    assert.equal(mongoose.connection.readyState, 1);
    assert.equal(getTopologyState(), 'VERIFIED');
    assert.doesNotThrow(() => assertTopologyVerified());
  } finally {
    while (helloDeferreds.length > 0) {
      helloDeferreds.shift().resolve(validHello);
    }
    restoreConnection(connSnapshot);
    restore();
  }
});

test('Test 3: Concurrent connect() while readyState=3 (disconnecting) triggers no overlapping disconnect and recovers cleanly', async t => {
  const restore = saveEnv(ENV_KEYS);
  const connSnapshot = snapshotConnection();
  const mongoClient = new EventEmitter();
  const disconnectGate = createDeferred();
  let holdDisconnect = false;

  const connectMock = t.mock.method(mongoose, 'connect', async () => {
    mongoose.connection.readyState = 1;
    Object.assign(mongoose.connection, {
      host: 'preview-shard-00-00.example.test',
      port: 27017,
      db: {
        databaseName: 'spacare_preview',
        admin: () => ({
          command: async cmd => {
            assert.deepEqual(cmd, { hello: 1 });
            return validHello;
          },
        }),
      },
      getClient: () => mongoClient,
    });
    return { connection: mongoose.connection };
  });

  const disconnectMock = t.mock.method(mongoose, 'disconnect', async () => {
    mongoose.connection.readyState = 3;
    if (holdDisconnect) {
      await disconnectGate.promise;
    }
    mongoose.connection.readyState = 0;
    mongoose.connection.db = undefined;
    mongoose.connection.emit('disconnected');
  });

  try {
    mongoose.connection.readyState = 0;
    mongoose.connection.emit('disconnected');
    Object.assign(process.env, previewEnv);

    await connect();
    assert.equal(getTopologyState(), 'VERIFIED');
    assert.equal(connectMock.mock.callCount(), 1);

    // Start an in-progress disconnect (readyState = 3).
    holdDisconnect = true;
    const disconnecting = mongoose.disconnect();
    assert.equal(mongoose.connection.readyState, 3);
    assert.equal(getTopologyState(), 'UNVERIFIED');
    assert.throws(
      () => assertTopologyVerified(),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_UNVERIFIED',
    );

    // Call connect() concurrently while readyState === 3.
    const concurrentResults = await Promise.allSettled([connect(), connect()]);

    // Must not issue overlapping mongoose.disconnect() calls.
    assert.equal(disconnectMock.mock.callCount(), 1);
    assert.equal(mongoose.connection.readyState, 3);

    // Must return clear, deterministic error + diagnostic.
    for (const result of concurrentResults) {
      assert.equal(result.status, 'rejected');
      assert.equal(result.reason.name, 'DatabaseUnavailableError');
      assert.equal(result.reason.code, 'DB_CONFIG_INVALID');
      assert.deepEqual(getDatabaseConfigDiagnostic(result.reason), {
        diagnosticCode: 'CONNECTION_STATE_INVALID',
        stage: 'pre_connect',
        exceptionName: 'DatabaseUnavailableError',
        readyState: 3,
      });
    }

    // Complete disconnect and verify subsequent connect() establishes a healthy connection.
    disconnectGate.resolve();
    await disconnecting;
    assert.equal(mongoose.connection.readyState, 0);
    assert.equal(getTopologyState(), 'UNVERIFIED');

    await connect();
    assert.equal(connectMock.mock.callCount(), 2);
    assert.equal(disconnectMock.mock.callCount(), 1);
    assert.equal(mongoose.connection.readyState, 1);
    assert.equal(getTopologyState(), 'VERIFIED');
  } finally {
    disconnectGate.resolve();
    restoreConnection(connSnapshot);
    restore();
  }
});

test('Test 4: Valid topologyDescriptionChanged after VERIFIED — evaluate topology and record guard lock behavior', async t => {
  const restore = saveEnv(ENV_KEYS);
  const connSnapshot = snapshotConnection();
  const mongoClient = new EventEmitter();

  t.mock.method(mongoose, 'connect', async () => {
    mongoose.connection.readyState = 1;
    Object.assign(mongoose.connection, {
      host: 'preview-shard-00-00.example.test',
      port: 27017,
      db: {
        databaseName: 'spacare_preview',
        admin: () => ({
          command: async cmd => {
            assert.deepEqual(cmd, { hello: 1 });
            return validHello;
          },
        }),
      },
      getClient: () => mongoClient,
    });
    return { connection: mongoose.connection };
  });

  t.mock.method(mongoose, 'disconnect', async () => {
    mongoose.connection.readyState = 0;
    mongoose.connection.db = undefined;
    mongoose.connection.emit('disconnected');
  });

  try {
    mongoose.connection.readyState = 0;
    mongoose.connection.emit('disconnected');
    Object.assign(process.env, previewEnv);

    await connect();
    assert.equal(getTopologyState(), 'VERIFIED');

    const target = resolveMongoTarget(previewEnv);
    const validDescription = validReplicaSetDescription();
    const evaluation = evaluateMongoTopology(validDescription, target);
    assert.equal(evaluation.status, 'VERIFIED');
    assert.equal(evaluation.replicaSet, 'atlas-preview-rs0');

    // Emit valid topologyDescriptionChanged with same cluster and allowlisted members.
    mongoClient.emit('topologyDescriptionChanged', {
      newDescription: validDescription,
    });

    assert.equal(getTopologyState(), 'VERIFIED');
    assert.doesNotThrow(() => assertTopologyVerified());

    // Dangerous topology change (e.g. production member) must still lock immediately.
    const prodHosts = [
      'preview-shard-00-00.example.test:27017',
      'production-shard-00-00.example.test:27017',
    ];
    mongoClient.emit('topologyDescriptionChanged', {
      newDescription: {
        type: 'ReplicaSetWithPrimary',
        setName: 'atlas-preview-rs0',
        servers: new Map(prodHosts.map((address, index) => [address, {
          address,
          type: index === 0 ? 'RSPrimary' : 'RSSecondary',
          setName: 'atlas-preview-rs0',
          hosts: prodHosts,
          passives: [],
          arbiters: [],
          primary: prodHosts[0],
        }])),
      },
    });
    assert.equal(getTopologyState(), 'LOCKED');
    assert.throws(
      () => assertTopologyVerified(),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_PRODUCTION_MEMBER_REJECTED',
    );

    // Re-verifying via healthy connect() restores VERIFIED.
    await connect();
    assert.equal(getTopologyState(), 'VERIFIED');
  } finally {
    restoreConnection(connSnapshot);
    restore();
  }
});

test('Test 5: Two db.ts module instances sharing one mongoose singleton must not misread connectedTarget or guard state', () => {
  const fixturePath = fileURLToPath(new URL('./mongo-singleton-race-fixture.mjs', import.meta.url));
  execFileSync(process.execPath, ['--import', 'tsx', fixturePath], {
    env: { ...process.env },
    stdio: 'pipe',
    timeout: 30000,
  });
});

test('Test 6: Real verification failure disconnects once, rejects all concurrent callers, and allows clean recovery', async t => {
  const restore = saveEnv(ENV_KEYS);
  const connSnapshot = snapshotConnection();
  const mongoClient = new EventEmitter();
  const helloDeferreds = [];
  const helloStarted = createDeferred();
  let returnHealthy = false;

  t.mock.method(mongoose, 'connect', async () => {
    mongoose.connection.readyState = 1;
    Object.assign(mongoose.connection, {
      host: 'preview-shard-00-00.example.test',
      port: 27017,
      db: {
        databaseName: 'spacare_preview',
        admin: () => ({
          command: cmd => {
            assert.deepEqual(cmd, { hello: 1 });
            if (returnHealthy) return Promise.resolve(validHello);
            const deferred = createDeferred();
            helloDeferreds.push(deferred);
            helloStarted.resolve();
            return deferred.promise;
          },
        }),
      },
      getClient: () => mongoClient,
    });
    return { connection: mongoose.connection };
  });

  const disconnectMock = t.mock.method(mongoose, 'disconnect', async () => {
    mongoose.connection.readyState = 0;
    mongoose.connection.db = undefined;
    mongoose.connection.emit('disconnected');
  });

  try {
    mongoose.connection.readyState = 0;
    mongoose.connection.emit('disconnected');
    Object.assign(process.env, previewEnv);

    const reqA = connect();
    await helloStarted.promise;
    const reqB = connect();

    helloDeferreds.shift().resolve({
      isWritablePrimary: false,
      setName: 'atlas-preview-rs0',
      hosts: validHello.hosts,
      me: validHello.me,
    });

    const outcomes = await Promise.allSettled([reqA, reqB]);
    assert.equal(disconnectMock.mock.callCount(), 1);
    assert.equal(mongoose.connection.readyState, 0);
    assert.equal(getTopologyState(), 'UNVERIFIED');
    for (const outcome of outcomes) {
      assert.equal(outcome.status, 'rejected');
      assert.equal(outcome.reason.code, 'DB_CONFIG_INVALID');
      assert.equal(
        getDatabaseConfigDiagnostic(outcome.reason)?.diagnosticCode,
        'TOPOLOGY_PRIMARY_REQUIRED',
      );
    }

    returnHealthy = true;
    await connect();
    assert.equal(mongoose.connection.readyState, 1);
    assert.equal(getTopologyState(), 'VERIFIED');
  } finally {
    while (helloDeferreds.length > 0) {
      helloDeferreds.shift().resolve(validHello);
    }
    restoreConnection(connSnapshot);
    restore();
  }
});

test('Test 7: Concurrent connect() with a different target fingerprint fails with CONNECTION_PENDING_MISMATCH without disconnecting', async t => {
  const restore = saveEnv(ENV_KEYS);
  const connSnapshot = snapshotConnection();
  const mongoClient = new EventEmitter();
  const helloDeferred = createDeferred();
  const helloStarted = createDeferred();

  t.mock.method(mongoose, 'connect', async () => {
    mongoose.connection.readyState = 1;
    Object.assign(mongoose.connection, {
      host: 'preview-shard-00-00.example.test',
      port: 27017,
      db: {
        databaseName: 'spacare_preview',
        admin: () => ({
          command: () => {
            helloStarted.resolve();
            return helloDeferred.promise;
          },
        }),
      },
      getClient: () => mongoClient,
    });
    return { connection: mongoose.connection };
  });

  const disconnectMock = t.mock.method(mongoose, 'disconnect', async () => {
    mongoose.connection.readyState = 0;
    mongoose.connection.db = undefined;
    mongoose.connection.emit('disconnected');
  });

  try {
    mongoose.connection.readyState = 0;
    mongoose.connection.emit('disconnected');
    Object.assign(process.env, previewEnv);

    const reqA = connect();
    await helloStarted.promise;

    // Switch target URI while reqA is still verifying topology (readyState === 1).
    process.env.MONGODB_URI = 'mongodb+srv://other-user:other-pass@preview-shard-00-00.example.test/spacare_preview';
    let errorB;
    try {
      await connect();
    } catch (error) {
      errorB = error;
    }

    assert.ok(errorB);
    assert.equal(errorB.code, 'DB_CONFIG_INVALID');
    assert.deepEqual(getDatabaseConfigDiagnostic(errorB), {
      diagnosticCode: 'CONNECTION_PENDING_MISMATCH',
      stage: 'connecting',
      exceptionName: 'DatabaseUnavailableError',
      readyState: 1,
    });
    assert.equal(disconnectMock.mock.callCount(), 0);

    helloDeferred.resolve(validHello);
    await reqA;
    assert.equal(getTopologyState(), 'VERIFIED');
  } finally {
    helloDeferred.resolve(validHello);
    restoreConnection(connSnapshot);
    restore();
  }
});

test('Test 8: External disconnect during verifyConnectedTopology prevents false VERIFIED success and avoids duplicate disconnect', async t => {
  const restore = saveEnv(ENV_KEYS);
  const connSnapshot = snapshotConnection();
  const mongoClient = new EventEmitter();
  const helloDeferred = createDeferred();
  const helloStarted = createDeferred();
  let autoResolveHello = false;

  t.mock.method(mongoose, 'connect', async () => {
    mongoose.connection.readyState = 1;
    Object.assign(mongoose.connection, {
      host: 'preview-shard-00-00.example.test',
      port: 27017,
      db: {
        databaseName: 'spacare_preview',
        admin: () => ({
          command: () => {
            if (autoResolveHello) return Promise.resolve(validHello);
            helloStarted.resolve();
            return helloDeferred.promise;
          },
        }),
      },
      getClient: () => mongoClient,
    });
    return { connection: mongoose.connection };
  });

  const disconnectMock = t.mock.method(mongoose, 'disconnect', async () => {
    mongoose.connection.readyState = 0;
    mongoose.connection.db = undefined;
    mongoose.connection.emit('disconnected');
  });

  try {
    mongoose.connection.readyState = 0;
    mongoose.connection.emit('disconnected');
    Object.assign(process.env, previewEnv);

    const reqA = connect();
    await helloStarted.promise;

    // External disconnect finishes while hello: 1 is still pending, then hello: 1 resolves late.
    await mongoose.disconnect();
    helloDeferred.resolve(validHello);

    let errA;
    try {
      await reqA;
    } catch (error) {
      errA = error;
    }

    assert.ok(errA);
    assert.equal(errA.code, 'DB_CONFIG_INVALID');
    assert.equal(getDatabaseConfigDiagnostic(errA)?.diagnosticCode, 'TOPOLOGY_UNVERIFIED');
    assert.equal(disconnectMock.mock.callCount(), 1);
    assert.equal(getTopologyState(), 'UNVERIFIED');

    autoResolveHello = true;
    await connect();
    assert.equal(getTopologyState(), 'VERIFIED');
  } finally {
    helloDeferred.resolve(validHello);
    restoreConnection(connSnapshot);
    restore();
  }
});

test('Test 9: Rejected mongoose.connect() cleans up pending state and activeGuard so next connect() succeeds', async t => {
  const restore = saveEnv(ENV_KEYS);
  const connSnapshot = snapshotConnection();
  const mongoClient = new EventEmitter();
  let shouldFail = true;

  t.mock.method(mongoose, 'connect', async () => {
    if (shouldFail) {
      throw Object.assign(new Error('Invalid URI syntax'), { name: 'MongoParseError' });
    }
    mongoose.connection.readyState = 1;
    Object.assign(mongoose.connection, {
      host: 'preview-shard-00-00.example.test',
      port: 27017,
      db: {
        databaseName: 'spacare_preview',
        admin: () => ({ command: async () => validHello }),
      },
      getClient: () => mongoClient,
    });
    return { connection: mongoose.connection };
  });

  t.mock.method(mongoose, 'disconnect', async () => {
    mongoose.connection.readyState = 0;
    mongoose.connection.db = undefined;
    mongoose.connection.emit('disconnected');
  });

  try {
    mongoose.connection.readyState = 0;
    mongoose.connection.emit('disconnected');
    Object.assign(process.env, previewEnv);

    await assert.rejects(
      connect(),
      error => error.code === 'DB_CONFIG_INVALID'
        && getDatabaseConfigDiagnostic(error)?.diagnosticCode === 'MONGO_PARSE_ERROR',
    );
    assert.equal(getTopologyState(), 'UNVERIFIED');

    shouldFail = false;
    await connect();
    assert.equal(getTopologyState(), 'VERIFIED');
  } finally {
    restoreConnection(connSnapshot);
    restore();
  }
});

test('Test 10 (HIGH): Stale reverifyPending from old epoch must not mutate guard or disconnect a newer valid connection', async t => {
  const restore = saveEnv(ENV_KEYS);
  const connSnapshot = snapshotConnection();
  const mongoClient = new EventEmitter();
  const staleHello = createDeferred();
  const staleHelloStarted = createDeferred();
  let helloCount = 0;

  const connectMock = t.mock.method(mongoose, 'connect', async () => {
    mongoose.connection.readyState = 1;
    Object.assign(mongoose.connection, {
      host: 'preview-shard-00-00.example.test',
      port: 27017,
      db: {
        databaseName: 'spacare_preview',
        admin: () => ({
          command: cmd => {
            assert.deepEqual(cmd, { hello: 1 });
            helloCount++;
            // Call 1: initial connect; Call 2: Request A reverify (held pending); Call 3+: Request B fresh connect.
            if (helloCount === 2) {
              staleHelloStarted.resolve();
              return staleHello.promise;
            }
            return Promise.resolve(validHello);
          },
        }),
      },
      getClient: () => mongoClient,
    });
    return { connection: mongoose.connection };
  });

  const disconnectMock = t.mock.method(mongoose, 'disconnect', async () => {
    mongoose.connection.readyState = 0;
    mongoose.connection.db = undefined;
    mongoose.connection.emit('disconnected');
  });

  try {
    mongoose.connection.readyState = 0;
    mongoose.connection.emit('disconnected');
    Object.assign(process.env, previewEnv);

    // 1. Connection is READY and VERIFIED, then locked via primary loss.
    await connect();
    assert.equal(getTopologyState(), 'VERIFIED');
    mongoClient.emit('topologyDescriptionChanged', {
      newDescription: {
        type: 'ReplicaSetNoPrimary',
        setName: 'atlas-preview-rs0',
        servers: new Map(),
      },
    });
    assert.equal(getTopologyState(), 'LOCKED');

    // 2. Request A starts re-verification and waits for hello: 1.
    const reqA = connect().then(
      value => ({ status: 'fulfilled', value }),
      reason => ({ status: 'rejected', reason }),
    );
    await staleHelloStarted.promise;

    // 3 & 4. External disconnect completes and invalidates the old epoch.
    await mongoose.disconnect();
    assert.equal(disconnectMock.mock.callCount(), 1);
    assert.equal(mongoose.connection.readyState, 0);
    assert.equal(getTopologyState(), 'UNVERIFIED');

    // 5. Request B establishes a new valid connection before Request A's hello: 1 resolves.
    await connect();
    assert.equal(connectMock.mock.callCount(), 2);
    assert.equal(mongoose.connection.readyState, 1);
    assert.equal(getTopologyState(), 'VERIFIED');
    assert.doesNotThrow(() => assertTopologyVerified());

    // 6. Now Request A's old hello: 1 resolves.
    staleHello.resolve(validHello);
    const outcomeA = await reqA;

    assert.equal(outcomeA.status, 'rejected');
    assert.equal(outcomeA.reason.code, 'DB_CONFIG_INVALID');
    assert.equal(getDatabaseConfigDiagnostic(outcomeA.reason)?.diagnosticCode, 'TOPOLOGY_UNVERIFIED');

    // Request B's newer connection must remain untouched and usable.
    assert.equal(disconnectMock.mock.callCount(), 1);
    assert.equal(mongoose.connection.readyState, 1);
    assert.equal(getTopologyState(), 'VERIFIED');
    assert.doesNotThrow(() => assertTopologyVerified());

    // Follow-up connect() reuses Request B's connection without re-connecting.
    await connect();
    assert.equal(connectMock.mock.callCount(), 2);
    assert.equal(disconnectMock.mock.callCount(), 1);
  } finally {
    staleHello.resolve(validHello);
    restoreConnection(connSnapshot);
    restore();
  }
});

test('Test 11 (MEDIUM): Stale initial pending promise after external disconnect is invalidated so new callers reconnect without overlap', async t => {
  const restore = saveEnv(ENV_KEYS);
  const connSnapshot = snapshotConnection();
  const mongoClient = new EventEmitter();
  const staleHello = createDeferred();
  const staleHelloStarted = createDeferred();
  let helloCount = 0;

  const connectMock = t.mock.method(mongoose, 'connect', async () => {
    mongoose.connection.readyState = 1;
    Object.assign(mongoose.connection, {
      host: 'preview-shard-00-00.example.test',
      port: 27017,
      db: {
        databaseName: 'spacare_preview',
        admin: () => ({
          command: cmd => {
            assert.deepEqual(cmd, { hello: 1 });
            helloCount++;
            if (helloCount === 1) {
              staleHelloStarted.resolve();
              return staleHello.promise;
            }
            return Promise.resolve(validHello);
          },
        }),
      },
      getClient: () => mongoClient,
    });
    return { connection: mongoose.connection };
  });

  const disconnectMock = t.mock.method(mongoose, 'disconnect', async () => {
    mongoose.connection.readyState = 0;
    mongoose.connection.db = undefined;
    mongoose.connection.emit('disconnected');
  });

  try {
    mongoose.connection.readyState = 0;
    mongoose.connection.emit('disconnected');
    Object.assign(process.env, previewEnv);

    // 1. Request A starts initial connect and waits on hello: 1.
    const reqA = connect().then(
      value => ({ status: 'fulfilled', value }),
      reason => ({ status: 'rejected', reason }),
    );
    await staleHelloStarted.promise;

    // 2. External disconnect completes and advances disconnectEpoch while Request A's hello: 1 is still pending.
    await mongoose.disconnect();
    assert.equal(disconnectMock.mock.callCount(), 1);
    assert.equal(mongoose.connection.readyState, 0);

    // 3. Request B and Request C call connect() concurrently before Request A settles.
    const [resB, resC] = await Promise.all([connect(), connect()]);
    assert.equal(resB.connection, mongoose.connection);
    assert.equal(resC.connection, mongoose.connection);
    assert.equal(connectMock.mock.callCount(), 2, 'New generation must coalesce into a single mongoose.connect()');
    assert.equal(helloCount, 2, 'New generation must coalesce into a single hello: 1');
    assert.equal(mongoose.connection.readyState, 1);
    assert.equal(getTopologyState(), 'VERIFIED');

    // Now settle Request A's stale hello: 1 so its catch + finally run against the newer generation.
    staleHello.resolve(validHello);
    const outcomeA = await reqA;
    assert.equal(outcomeA.status, 'rejected');
    assert.equal(outcomeA.reason.code, 'DB_CONFIG_INVALID');
    assert.equal(getDatabaseConfigDiagnostic(outcomeA.reason)?.diagnosticCode, 'TOPOLOGY_UNVERIFIED');

    // Old finally/catch must not disconnect or clear the new connection's state.
    assert.equal(disconnectMock.mock.callCount(), 1);
    assert.equal(mongoose.connection.readyState, 1);
    assert.equal(getTopologyState(), 'VERIFIED');
    assert.doesNotThrow(() => assertTopologyVerified());

    // Subsequent connect() must reuse the verified connection.
    await connect();
    assert.equal(connectMock.mock.callCount(), 2);
  } finally {
    staleHello.resolve(validHello);
    restoreConnection(connSnapshot);
    restore();
  }
});

test('Test 12: Two independent mongo-target.js module instances sharing one mongoose singleton do not duplicate guards or wrappers', () => {
  const fixturePath = fileURLToPath(new URL('./mongo-singleton-race-fixture.mjs', import.meta.url));
  execFileSync(process.execPath, ['--import', 'tsx', fixturePath, '--mode=target-guard'], {
    env: { ...process.env },
    stdio: 'pipe',
    timeout: 30000,
  });
});

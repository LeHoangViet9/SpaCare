import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import mongoose from 'mongoose';
import { tsImport } from 'tsx/esm/api';

const {
  connect,
  getTopologyState,
  assertTopologyVerified,
  failure,
  createMongoTopologyGuard,
  evaluateHelloTopology,
  evaluateMongoTopology,
  MongoTargetConfigError,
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

function makePreviewTarget(overrides = {}) {
  return resolveMongoTarget({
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
    MONGODB_URI: 'mongodb+srv://secret-user:secret-password@preview.example.test/spacare_preview',
    ...overrides,
  });
}

function makeDirectIntegrationTarget(overrides = {}) {
  return resolveMongoTarget({
    SPACARE_ENV: 'integration',
    SPACARE_TARGET_DATABASE: 'spacare_test',
    SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({
      integration: { database: 'spacare_test', hosts: ['127.0.0.1:27019'] },
      production: { database: 'spacare_live', hosts: ['production.example.test'] },
    }),
    SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify(['production.example.test']),
    MONGODB_URI: 'mongodb://127.0.0.1:27019/spacare_test?replicaSet=rs0&directConnection=true',
    ...overrides,
  });
}

function validReplicaSetDescription({
  setName = 'atlas-preview-rs0',
  hosts = [
    'preview-shard-00-00.example.test:27017',
    'preview-shard-00-01.example.test:27017',
    'preview-shard-00-02.example.test:27017',
  ],
  type = 'ReplicaSetWithPrimary',
  primaryAddress = hosts[0],
  includePrimary = true,
} = {}) {
  const servers = new Map();
  for (const address of hosts) {
    const isPrimary = includePrimary && address === primaryAddress;
    servers.set(address, {
      address,
      type: isPrimary ? 'RSPrimary' : 'RSSecondary',
      setName,
      hosts,
      passives: [],
      arbiters: [],
      primary: includePrimary ? primaryAddress : null,
    });
  }
  return { type, setName, servers };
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

test('1. Replica set with matching name and all members in allowlist passes verification', async () => {
  const target = makePreviewTarget();
  const description = validReplicaSetDescription();
  const result = evaluateMongoTopology(description, target);
  assert.equal(result.status, 'VERIFIED');
  assert.equal(result.replicaSet, 'atlas-preview-rs0');
  assert.equal(result.primary, 'preview-shard-00-00.example.test:27017');

  const client = new EventEmitter();
  const guard = createMongoTopologyGuard(target);
  const watched = await guard.watchClient(client, {
    timeoutMs: 100,
    initialDescription: description,
  });
  assert.equal(watched.status, 'VERIFIED');
  assert.equal(guard.state, 'VERIFIED');
  assert.equal(guard.runVerified(() => 'ok'), 'ok');
  guard.dispose();

  const localTarget = makeDirectIntegrationTarget();
  const localSingle = {
    type: 'Single',
    setName: null,
    servers: new Map([
      ['127.0.0.1:27019', {
        address: '127.0.0.1:27019',
        type: 'RSPrimary',
        setName: 'rs0',
        hosts: ['127.0.0.1:27019'],
        passives: [],
        arbiters: [],
        primary: '127.0.0.1:27019',
      }],
    ]),
  };
  assert.equal(evaluateMongoTopology(localSingle, localTarget).status, 'VERIFIED');
  assert.equal(
    evaluateHelloTopology(
      { isWritablePrimary: true, setName: 'rs0', hosts: ['127.0.0.1:27019'], me: '127.0.0.1:27019' },
      { host: '127.0.0.1', port: 27019 },
      localTarget,
    ).status,
    'VERIFIED',
  );
});

test('2. Rejects topology when any member points to Production or outside allowlist', () => {
  const target = makePreviewTarget();

  const withProductionMember = validReplicaSetDescription({
    hosts: [
      'preview-shard-00-00.example.test:27017',
      'production-shard-00-00.example.test:27017',
    ],
  });
  assert.deepEqual(
    evaluateMongoTopology(withProductionMember, target),
    { status: 'REJECTED', code: 'TOPOLOGY_PRODUCTION_MEMBER_REJECTED' },
  );

  const withUnknownHost = validReplicaSetDescription({
    hosts: [
      'preview-shard-00-00.example.test:27017',
      'rogue-node.example.test:27017',
    ],
  });
  assert.deepEqual(
    evaluateMongoTopology(withUnknownHost, target),
    { status: 'REJECTED', code: 'TOPOLOGY_MEMBER_REJECTED' },
  );

  const helloWithProductionHost = evaluateHelloTopology(
    {
      isWritablePrimary: true,
      setName: 'atlas-preview-rs0',
      hosts: ['preview-shard-00-00.example.test:27017', 'production.example.test:27017'],
      me: 'preview-shard-00-00.example.test:27017',
    },
    { host: 'preview-shard-00-00.example.test' },
    target,
  );
  assert.deepEqual(helloWithProductionHost, { status: 'REJECTED', code: 'TOPOLOGY_PRODUCTION_MEMBER_REJECTED' });
});

test('3. Rejects Unknown topology after verification timeout, and allows transition before timeout', async () => {
  const target = makePreviewTarget();
  const guardTimeout = createMongoTopologyGuard(target);
  const clientTimeout = new EventEmitter();

  const pendingReject = guardTimeout.watchClient(clientTimeout, {
    timeoutMs: 40,
    initialDescription: { type: 'Unknown', setName: null, servers: new Map() },
  });
  await assert.rejects(
    pendingReject,
    error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_UNKNOWN_TIMEOUT',
  );
  assert.equal(guardTimeout.state, 'LOCKED');
  guardTimeout.dispose();

  const guardRecover = createMongoTopologyGuard(target);
  const clientRecover = new EventEmitter();
  const pendingRecover = guardRecover.watchClient(clientRecover, {
    timeoutMs: 250,
    initialDescription: { type: 'Unknown', setName: null, servers: new Map() },
  });
  setTimeout(() => {
    clientRecover.emit('topologyDescriptionChanged', {
      newDescription: validReplicaSetDescription(),
    });
  }, 15);
  const verified = await pendingRecover;
  assert.equal(verified.status, 'VERIFIED');
  assert.equal(guardRecover.state, 'VERIFIED');
  guardRecover.dispose();
});

test('4. Rejects wrong replica set name and missing expected replica set configuration', () => {
  const target = makePreviewTarget();
  const wrongSet = validReplicaSetDescription({ setName: 'wrong-rs' });
  assert.deepEqual(
    evaluateMongoTopology(wrongSet, target),
    { status: 'REJECTED', code: 'TOPOLOGY_REPLICA_SET_MISMATCH' },
  );

  const helloWrongSet = evaluateHelloTopology(
    {
      isWritablePrimary: true,
      setName: 'wrong-rs',
      hosts: ['preview-shard-00-00.example.test:27017'],
      me: 'preview-shard-00-00.example.test:27017',
    },
    { host: 'preview-shard-00-00.example.test' },
    target,
  );
  assert.deepEqual(helloWrongSet, { status: 'REJECTED', code: 'TOPOLOGY_REPLICA_SET_MISMATCH' });

  const missingRsTarget = makePreviewTarget({ SPACARE_MONGODB_REPLICA_SET: undefined });
  assert.deepEqual(
    evaluateMongoTopology(validReplicaSetDescription(), missingRsTarget),
    { status: 'REJECTED', code: 'TOPOLOGY_REPLICA_SET_REQUIRED' },
  );
});

test('5. Rejects replica set topology without a writable primary', () => {
  const target = makePreviewTarget();
  const noPrimaryDesc = validReplicaSetDescription({
    type: 'ReplicaSetNoPrimary',
    includePrimary: false,
  });
  assert.deepEqual(
    evaluateMongoTopology(noPrimaryDesc, target),
    { status: 'REJECTED', code: 'TOPOLOGY_PRIMARY_REQUIRED' },
  );

  const secondaryOnlyWithWrongType = validReplicaSetDescription({
    type: 'ReplicaSetWithPrimary',
    includePrimary: false,
  });
  assert.deepEqual(
    evaluateMongoTopology(secondaryOnlyWithWrongType, target),
    { status: 'REJECTED', code: 'TOPOLOGY_PRIMARY_REQUIRED' },
  );

  const helloNoPrimary = evaluateHelloTopology(
    {
      isWritablePrimary: false,
      setName: 'atlas-preview-rs0',
      hosts: ['preview-shard-00-00.example.test:27017'],
      me: 'preview-shard-00-00.example.test:27017',
    },
    { host: 'preview-shard-00-00.example.test' },
    target,
  );
  assert.deepEqual(helloNoPrimary, { status: 'REJECTED', code: 'TOPOLOGY_PRIMARY_REQUIRED' });
});

test('6. Topology change after verification locks connection and blocks new operations until re-verified', async t => {
  const restore = saveEnv([
    'MONGODB_URI', 'SPACARE_ENV', 'SPACARE_TARGET_DATABASE',
    'SPACARE_MONGODB_ALLOWED_HOSTS', 'SPACARE_MONGODB_PRODUCTION_HOSTS',
    'SPACARE_MONGODB_REPLICA_SET', 'VERCEL', 'VERCEL_ENV',
  ]);
  const originalReadyState = mongoose.connection.readyState;
  const originalHasOpened = mongoose.connection._hasOpened;
  const originalHost = mongoose.connection.host;
  const originalPort = mongoose.connection.port;
  const originalDb = mongoose.connection.db;
  const originalGetClient = mongoose.connection.getClient;
  const mongoClient = new EventEmitter();
  let helloResponse = {
    isWritablePrimary: true,
    setName: 'rs0',
    hosts: ['127.0.0.1:27019'],
    me: '127.0.0.1:27019',
  };
  const fakeConnection = {
    host: '127.0.0.1',
    port: 27019,
    db: {
      databaseName: 'spacare_test',
      admin: () => ({ command: async () => helloResponse }),
    },
    getClient: () => mongoClient,
  };
  const Probe = mongoose.models.TopologyChangeProbe
    || mongoose.model('TopologyChangeProbe', new mongoose.Schema({ name: String }));

  t.mock.method(mongoose, 'connect', async () => {
    mongoose.connection.readyState = 1;
    Object.assign(mongoose.connection, {
      host: fakeConnection.host,
      port: fakeConnection.port,
      db: fakeConnection.db,
      getClient: fakeConnection.getClient,
    });
    return { connection: mongoose.connection };
  });
  const disconnectMock = t.mock.method(mongoose, 'disconnect', async () => {
    mongoose.connection.readyState = 0;
    mongoose.connection.emit('disconnected');
  });

  try {
    mongoose.connection.readyState = 0;
    Object.assign(process.env, {
      SPACARE_ENV: 'integration',
      SPACARE_TARGET_DATABASE: 'spacare_test',
      SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({
        integration: { database: 'spacare_test', hosts: ['127.0.0.1:27019'] },
        production: { database: 'spacare_live', hosts: ['production.example.test'] },
      }),
      SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify(['production.example.test']),
      MONGODB_URI: 'mongodb://127.0.0.1:27019/spacare_test?replicaSet=rs0&directConnection=true',
      VERCEL: '',
      VERCEL_ENV: '',
    });

    await connect();
    assert.equal(getTopologyState(), 'VERIFIED');

    // Emit topologyDescriptionChanged after verification -> connection must lock immediately.
    mongoClient.emit('topologyDescriptionChanged', {
      newDescription: {
        type: 'ReplicaSetNoPrimary',
        setName: 'rs0',
        servers: new Map(),
      },
    });

    assert.equal(getTopologyState(), 'LOCKED');
    assert.throws(
      () => assertTopologyVerified(),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_LOCKED',
    );
    await assert.rejects(
      Probe.findOne({}).exec(),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_LOCKED',
    );
    await assert.rejects(
      Probe.create({ name: 'blocked' }),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_LOCKED',
    );
    await assert.rejects(
      () => mongoose.connection.transaction(async () => 'should-not-run'),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_LOCKED',
    );

    // Attempt reconnect/re-verify while topology is still invalid -> stays rejected and disconnects.
    helloResponse = {
      isWritablePrimary: false,
      setName: 'rs0',
      hosts: ['127.0.0.1:27019'],
      me: '127.0.0.1:27019',
    };
    await assert.rejects(connect(), error => error.code === 'DB_CONFIG_INVALID');
    assert.ok(disconnectMock.mock.callCount() >= 1);

    // Recover topology and re-verify -> operations allowed again.
    helloResponse = {
      isWritablePrimary: true,
      setName: 'rs0',
      hosts: ['127.0.0.1:27019'],
      me: '127.0.0.1:27019',
    };
    await connect();
    assert.equal(getTopologyState(), 'VERIFIED');
    assert.doesNotThrow(() => assertTopologyVerified());
  } finally {
    await mongoose.disconnect();
    mongoose.connection.readyState = originalReadyState;
    mongoose.connection._hasOpened = originalHasOpened;
    mongoose.connection.host = originalHost;
    mongoose.connection.port = originalPort;
    mongoose.connection.db = originalDb;
    mongoose.connection.getClient = originalGetClient;
    restore();
  }
});

test('7. Blocks queries, writes, aggregations, sessions, and transactions before state is VERIFIED', async t => {
  const restore = saveEnv([
    'MONGODB_URI', 'SPACARE_ENV', 'SPACARE_TARGET_DATABASE',
    'SPACARE_MONGODB_ALLOWED_HOSTS', 'SPACARE_MONGODB_PRODUCTION_HOSTS',
    'SPACARE_MONGODB_REPLICA_SET', 'VERCEL', 'VERCEL_ENV',
  ]);
  const originalReadyState = mongoose.connection.readyState;
  const PreVerifyModel = mongoose.models.PreVerifyProbe
    || mongoose.model('PreVerifyProbe', new mongoose.Schema({ name: String }));

  try {
    await mongoose.disconnect().catch(() => {});
    mongoose.connection.readyState = 0;
    assert.equal(getTopologyState(), 'UNVERIFIED');

    const guard = createMongoTopologyGuard(makePreviewTarget());
    assert.throws(
      () => guard.runVerified(() => 'never'),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_UNVERIFIED',
    );

    await assert.rejects(
      PreVerifyModel.findOne({}).exec(),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_UNVERIFIED',
    );
    await assert.rejects(
      PreVerifyModel.create({ name: 'early-write' }),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_UNVERIFIED',
    );
    await assert.rejects(
      PreVerifyModel.updateOne({}, { $set: { name: 'early-update' } }).exec(),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_UNVERIFIED',
    );
    await assert.rejects(
      PreVerifyModel.aggregate([{ $match: {} }]).exec(),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_UNVERIFIED',
    );
    await assert.rejects(
      () => mongoose.connection.transaction(async () => 'early-tx'),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_UNVERIFIED',
    );
    await assert.rejects(
      mongoose.connection.startSession(),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_UNVERIFIED',
    );

    // Even while connect() is pending, operations must remain blocked until verification completes.
    let releaseConnect;
    t.mock.method(mongoose, 'connect', () => new Promise(resolve => { releaseConnect = resolve; }));
    Object.assign(process.env, {
      SPACARE_ENV: 'integration',
      SPACARE_TARGET_DATABASE: 'spacare_test',
      SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({
        integration: { database: 'spacare_test', hosts: ['127.0.0.1:27019'] },
      }),
      MONGODB_URI: 'mongodb://127.0.0.1:27019/spacare_test?replicaSet=rs0&directConnection=true',
      VERCEL: '',
      VERCEL_ENV: '',
    });
    const pendingConnect = connect();
    await assert.rejects(
      PreVerifyModel.findOne({}).exec(),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_UNVERIFIED',
    );
    releaseConnect({
      connection: {
        host: '127.0.0.1',
        port: 27019,
        db: {
          databaseName: 'spacare_test',
          admin: () => ({ command: async () => ({ isWritablePrimary: true, setName: 'rs0', hosts: ['127.0.0.1:27019'] }) }),
        },
      },
    });
    await pendingConnect;
    assert.equal(getTopologyState(), 'VERIFIED');
  } finally {
    await mongoose.disconnect().catch(() => {});
    mongoose.connection.readyState = originalReadyState;
    restore();
  }
});

test('8. Verification errors and logs never expose MongoDB URI, username, or password', async t => {
  const restore = saveEnv([
    'MONGODB_URI', 'SPACARE_ENV', 'SPACARE_TARGET_DATABASE',
    'SPACARE_MONGODB_ALLOWED_HOSTS', 'SPACARE_MONGODB_PRODUCTION_HOSTS',
    'SPACARE_MONGODB_REPLICA_SET', 'VERCEL', 'VERCEL_ENV',
  ]);
  const originalReadyState = mongoose.connection.readyState;
  const secretUser = 'private-atlas-user';
  const secretPass = 'super-secret-password-999';
  const secretUri = `mongodb+srv://${secretUser}:${secretPass}@preview.example.test/spacare_preview`;
  const logs = [];
  for (const method of ['log', 'info', 'warn', 'error']) {
    t.mock.method(console, method, (...args) => { logs.push(JSON.stringify(args)); });
  }

  const assertNoSecrets = value => {
    const serialized = typeof value === 'string'
      ? value
      : `${value?.message || ''} ${value?.stack || ''} ${JSON.stringify(value || {})}`;
    assert.ok(!serialized.includes(secretUri));
    assert.ok(!serialized.includes(secretUser));
    assert.ok(!serialized.includes(secretPass));
  };

  try {
    // 1) Invalid config rejection with secret URI
    try {
      resolveMongoTarget({
        SPACARE_ENV: 'preview',
        SPACARE_TARGET_DATABASE: 'spacare_preview',
        SPACARE_MONGODB_ALLOWED_HOSTS: previewAllowlist,
        SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify(['preview.example.test']),
        VERCEL: '1',
        VERCEL_ENV: 'preview',
        MONGODB_URI: secretUri,
      });
      assert.fail('Expected resolveMongoTarget to throw');
    } catch (error) {
      assert.ok(error instanceof MongoTargetConfigError);
      assertNoSecrets(error);
    }

    // 2) Timeout rejection on Unknown topology
    const target = makePreviewTarget({ MONGODB_URI: secretUri });
    const guard = createMongoTopologyGuard(target);
    try {
      await guard.watchClient(new EventEmitter(), {
        timeoutMs: 25,
        initialDescription: { type: 'Unknown', setName: null, servers: new Map() },
      });
      assert.fail('Expected watchClient to reject');
    } catch (error) {
      assert.ok(error instanceof MongoTopologyError);
      assertNoSecrets(error);
    } finally {
      guard.dispose();
    }

    // 3) db.connect() rejection when topology reports Production member, plus HTTP failure() response
    mongoose.connection.readyState = 0;
    t.mock.method(mongoose, 'connect', async () => ({
      connection: {
        host: 'preview-shard-00-00.example.test',
        db: {
          databaseName: 'spacare_preview',
          admin: () => ({
            command: async () => ({
              isWritablePrimary: true,
              setName: 'atlas-preview-rs0',
              hosts: ['production.example.test:27017'],
            }),
          }),
        },
      },
    }));
    t.mock.method(mongoose, 'disconnect', async () => { mongoose.connection.readyState = 0; });

    Object.assign(process.env, {
      SPACARE_ENV: 'preview',
      SPACARE_TARGET_DATABASE: 'spacare_preview',
      SPACARE_MONGODB_ALLOWED_HOSTS: previewAllowlist,
      SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify(['production.example.test', 'production-shard-00-00.example.test']),
      SPACARE_MONGODB_REPLICA_SET: 'atlas-preview-rs0',
      VERCEL: '1',
      VERCEL_ENV: 'preview',
      MONGODB_URI: secretUri,
    });

    try {
      await connect();
      assert.fail('Expected connect() to reject');
    } catch (error) {
      assertNoSecrets(error);
      const response = failure(error);
      assert.equal(response.status, 503);
      assertNoSecrets(await response.text());
    }

    for (const entry of logs) {
      assertNoSecrets(entry);
    }
  } finally {
    mongoose.connection.readyState = originalReadyState;
    restore();
  }
});

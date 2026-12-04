import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { tsImport } from 'tsx/esm/api';
import { MongoTopologyError } from '../src/lib/mongo-target.js';

const {
  createPlatformAdminSetupDependencies,
  runPlatformAdminSetup,
} = await tsImport('../scripts/setup-platform-admin.ts', import.meta.url);
const {
  createProductionReadinessDependencies,
  runProductionIndexReadiness,
} = await tsImport('../scripts/index-readiness-production.ts', import.meta.url);
const {
  createLiveBackupDependencies,
  runLiveBackup,
} = await tsImport('../scripts/backup-live.mjs', import.meta.url);

function isTopologyError(error, code) {
  return error?.name === 'MongoTopologyError' && error?.code === code;
}

const productionUri = 'mongodb+srv://backup-user:secret-pass@prod.example.test/spacare_live?replicaSet=atlas-prod-rs0';
const productionAllowlist = JSON.stringify({
  preview: {
    database: 'spacare_preview',
    hosts: ['preview.example.test'],
  },
  production: {
    database: 'spacare_live',
    hosts: [
      'prod.example.test',
      'prod-shard-00-00.example.test',
      'prod-shard-00-01.example.test',
    ],
  },
});

function prodEnv(overrides = {}) {
  return {
    SPACARE_ENV: 'production',
    SPACARE_TARGET_DATABASE: 'spacare_live',
    SPACARE_MONGODB_ALLOWED_HOSTS: productionAllowlist,
    SPACARE_MONGODB_REPLICA_SET: 'atlas-prod-rs0',
    SPACARE_APPROVED_URI_SHA256: createHash('sha256').update(productionUri).digest('hex'),
    SPACARE_APPROVED_HOST: 'prod.example.test',
    SPACARE_APPROVED_DB_NAME: 'spacare_live',
    SPACARE_APPROVED_REPLICA_SET: 'atlas-prod-rs0',
    SPACARE_INDEX_READINESS_APPROVAL: 'PRODUCTION_APPROVED',
    SPACARE_CHANGE_TICKET: 'CHG-2026-001',
    SPACARE_BACKUP_VERIFIED: 'YES',
    SPACARE_RESTORE_REHEARSAL: 'YES',
    MONGODB_URI: productionUri,
    USERDOMAIN: 'TEST',
    USERNAME: 'operator',
    ...overrides,
  };
}

function makeReplicaSetDescription({
  type = 'ReplicaSetWithPrimary',
  setName = 'atlas-prod-rs0',
  hosts = ['prod-shard-00-00.example.test:27017', 'prod-shard-00-01.example.test:27017'],
  hasPrimary = true,
} = {}) {
  const servers = new Map();
  for (const [index, address] of hosts.entries()) {
    servers.set(address, {
      address,
      type: hasPrimary && index === 0 ? 'RSPrimary' : 'RSSecondary',
      setName,
      hosts,
      passives: [],
      arbiters: [],
      primary: hasPrimary ? hosts[0] : null,
    });
  }
  return { type, setName, servers };
}

function makeMockMongoose({ hello, client = new EventEmitter() }) {
  const state = { connects: 0, disconnects: 0 };
  const connection = {
    readyState: 0,
    host: 'prod-shard-00-00.example.test',
    port: 27017,
    db: {
      databaseName: 'spacare_live',
      admin: () => ({
        command: async cmd => {
          if (cmd.hello) return typeof hello === 'function' ? hello() : hello;
          if (cmd.getDefaultRWConcern) {
            return { ok: 1, defaultReadConcern: { level: 'majority' }, defaultWriteConcern: { w: 'majority', j: true } };
          }
          return {};
        },
      }),
      command: async cmd => {
        if (cmd.connectionStatus) {
          return {
            authInfo: {
              authenticatedUserPrivileges: [
                { resource: { db: 'spacare_live', collection: '' }, actions: ['listCollections'] },
                { resource: { db: 'spacare_live', collection: 'commissions' }, actions: ['listIndexes'] },
                { resource: { db: 'spacare_live', collection: 'invoicelinecommissions' }, actions: ['find', 'listIndexes', 'createIndex', 'createCollection'] },
                { resource: { cluster: true }, actions: ['getDefaultRWConcern'] },
              ],
            },
          };
        }
        return {};
      },
      listCollections: () => ({ toArray: async () => [] }),
      createCollection: async () => {},
    },
    getClient: () => client,
    transaction: async fn => fn({}),
  };
  const mongooseMock = {
    connection,
    async connect() {
      state.connects++;
      connection.readyState = 1;
      return { connection };
    },
    async disconnect() {
      state.disconnects++;
      connection.readyState = 0;
    },
  };
  return { mongooseMock, state, client };
}

function makeMockBackupClient({ description, hello, onConnect }) {
  const client = new EventEmitter();
  let closed = false;
  client.connect = async () => {
    if (onConnect) onConnect(client);
    if (description) {
      queueMicrotask(() => client.emit('topologyDescriptionChanged', { newDescription: description }));
    }
    return client;
  };
  client.db = () => ({
    databaseName: 'spacare_live',
    admin: () => ({
      command: async () => (typeof hello === 'function' ? hello() : hello),
    }),
  });
  client.close = async () => { closed = true; };
  client.isClosed = () => closed;
  return client;
}

function makeFakeFs({ exeExists = true } = {}) {
  const state = { writes: [], mkdirs: 0, removed: 0 };
  const gzipHeader = Buffer.concat([Buffer.from([31, 139, 8, 0]), Buffer.alloc(32, 1)]);
  return {
    state,
    fsImpl: {
      existsSync: () => exeExists,
      mkdirSync: () => { state.mkdirs++; },
      mkdtempSync: () => 'C:\\temp\\spacare-backup-mock',
      chmodSync: () => {},
      writeFileSync: (file, data) => { state.writes.push({ file, data: String(data) }); },
      readFileSync: () => gzipHeader,
      rmSync: () => { state.removed++; },
    },
  };
}

test('setup-platform-admin rejects host outside allowlist, wrong replica set, and missing primary before writes', async () => {
  const invalidCases = [
    {
      label: 'member outside allowlist',
      hello: { isWritablePrimary: true, setName: 'atlas-prod-rs0', hosts: ['unlisted-node.example.test:27017'], me: 'unlisted-node.example.test:27017' },
      code: 'TOPOLOGY_MEMBER_REJECTED',
    },
    {
      label: 'wrong replica set name',
      hello: { isWritablePrimary: true, setName: 'wrong-rs', hosts: ['prod-shard-00-00.example.test:27017'], me: 'prod-shard-00-00.example.test:27017' },
      code: 'TOPOLOGY_REPLICA_SET_MISMATCH',
    },
    {
      label: 'missing primary',
      hello: { isWritablePrimary: false, setName: 'atlas-prod-rs0', hosts: ['prod-shard-00-00.example.test:27017'], me: 'prod-shard-00-00.example.test:27017' },
      code: 'TOPOLOGY_PRIMARY_REQUIRED',
    },
  ];

  for (const item of invalidCases) {
    const { mongooseMock, state } = makeMockMongoose({ hello: item.hello });
    const deps = createPlatformAdminSetupDependencies(mongooseMock);
    let writes = 0;
    const wrappedDeps = {
      ...deps,
      async ensureIndexes() { writes++; await deps.ensureIndexes(); },
      async checkDuplicateSlugs() {},
    };

    await assert.rejects(
      runPlatformAdminSetup(
        ['--mode=indexes', '--database=spacare_live', '--confirm=production:spacare_live', '--allow-production', '--apply'],
        prodEnv(),
        wrappedDeps,
      ),
      error => isTopologyError(error, item.code),
      item.label,
    );
    assert.equal(state.connects, 1);
    assert.equal(state.disconnects, 1);
    assert.equal(writes, 0);
  }
});

test('setup-platform-admin locks operations when topology changes after connect', async () => {
  const { mongooseMock, client } = makeMockMongoose({
    hello: {
      isWritablePrimary: true,
      setName: 'atlas-prod-rs0',
      hosts: ['prod-shard-00-00.example.test:27017'],
      me: 'prod-shard-00-00.example.test:27017',
    },
  });
  const deps = createPlatformAdminSetupDependencies(mongooseMock);
  let indexWrites = 0;

  await assert.rejects(
    runPlatformAdminSetup(
      ['--mode=indexes', '--database=spacare_live', '--confirm=production:spacare_live', '--allow-production', '--apply'],
      prodEnv(),
      {
        ...deps,
        async checkDuplicateSlugs() {
          client.emit('topologyDescriptionChanged', {
            newDescription: makeReplicaSetDescription({ type: 'ReplicaSetNoPrimary', hasPrimary: false }),
          });
        },
        async ensureIndexes() {
          await deps.ensureIndexes();
          indexWrites++;
        },
      },
    ),
    error => isTopologyError(error, 'TOPOLOGY_LOCKED'),
  );
  assert.equal(indexWrites, 0);
});

test('index-readiness-production rejects host outside allowlist, wrong replica set, missing primary, and mid-run lock before writes', async () => {
  const invalidCases = [
    {
      hello: { isWritablePrimary: true, setName: 'atlas-prod-rs0', hosts: ['rogue.example.test:27017'], me: 'rogue.example.test:27017' },
      code: 'TOPOLOGY_MEMBER_REJECTED',
    },
    {
      hello: { isWritablePrimary: true, setName: 'other-rs', hosts: ['prod-shard-00-00.example.test:27017'], me: 'prod-shard-00-00.example.test:27017' },
      code: 'TOPOLOGY_REPLICA_SET_MISMATCH',
    },
    {
      hello: { isWritablePrimary: false, setName: 'atlas-prod-rs0', hosts: ['prod-shard-00-00.example.test:27017'], me: 'prod-shard-00-00.example.test:27017' },
      code: 'TOPOLOGY_PRIMARY_REQUIRED',
    },
  ];

  for (const item of invalidCases) {
    const { mongooseMock, state } = makeMockMongoose({ hello: item.hello });
    const baseDeps = createProductionReadinessDependencies(mongooseMock);
    let writes = 0;
    await assert.rejects(
      runProductionIndexReadiness(
        ['--apply', '--approve-index-readiness'],
        prodEnv(),
        {
          ...baseDeps,
          async createTargetCollection() { writes++; },
          async createTargetIndex() { writes++; },
        },
      ),
      error => isTopologyError(error, item.code),
    );
    assert.equal(state.connects, 1);
    assert.equal(state.disconnects, 1);
    assert.equal(writes, 0);
  }

  // Topology change mid-run locks before createTargetCollection / createTargetIndex
  const { mongooseMock, client } = makeMockMongoose({
    hello: {
      isWritablePrimary: true,
      setName: 'atlas-prod-rs0',
      hosts: ['prod-shard-00-00.example.test:27017'],
      me: 'prod-shard-00-00.example.test:27017',
    },
  });
  const baseDeps = createProductionReadinessDependencies(mongooseMock);
  let writes = 0;
  await assert.rejects(
    runProductionIndexReadiness(
      ['--apply', '--approve-index-readiness'],
      prodEnv(),
      {
        ...baseDeps,
        async listLegacyIndexes() {
          return [
            { key: { spaId: 1, sourceType: 1, sourceId: 1 }, unique: true },
            { key: { spaId: 1, invoiceId: 1 }, unique: true },
            { key: { spaId: 1, staffId: 1, earnedAt: -1 }, unique: false },
          ];
        },
        async listCollections() { return 0; },
        async createTargetCollection() {
          client.emit('topologyDescriptionChanged', {
            newDescription: makeReplicaSetDescription({ type: 'ReplicaSetNoPrimary', hasPrimary: false }),
          });
          baseDeps.assertVerified();
          writes++;
        },
        async createTargetIndex() {
          baseDeps.assertVerified();
          writes++;
        },
      },
    ),
    error => isTopologyError(error, 'TOPOLOGY_LOCKED'),
  );
  assert.equal(writes, 0);
});

test('backup-live rejects unverified target, host outside allowlist, wrong replica set, missing primary, and Unknown topology before mongodump', async () => {
  const invalidBackups = [
    {
      label: 'missing replica set config',
      env: prodEnv({ SPACARE_MONGODB_REPLICA_SET: undefined, MONGODB_URI: 'mongodb+srv://backup-user:secret-pass@prod.example.test/spacare_live' }),
      description: makeReplicaSetDescription(),
      hello: { isWritablePrimary: true, setName: 'atlas-prod-rs0', hosts: ['prod-shard-00-00.example.test:27017'] },
      code: 'TOPOLOGY_REPLICA_SET_REQUIRED',
    },
    {
      label: 'member outside allowlist',
      env: prodEnv(),
      description: makeReplicaSetDescription({ hosts: ['prod-shard-00-00.example.test:27017', 'rogue.example.test:27017'] }),
      hello: { isWritablePrimary: true, setName: 'atlas-prod-rs0', hosts: ['prod-shard-00-00.example.test:27017'] },
      code: 'TOPOLOGY_MEMBER_REJECTED',
    },
    {
      label: 'wrong replica set',
      env: prodEnv(),
      description: makeReplicaSetDescription({ setName: 'wrong-rs' }),
      hello: { isWritablePrimary: true, setName: 'wrong-rs', hosts: ['prod-shard-00-00.example.test:27017'] },
      code: 'TOPOLOGY_REPLICA_SET_MISMATCH',
    },
    {
      label: 'missing primary',
      env: prodEnv(),
      description: makeReplicaSetDescription({ type: 'ReplicaSetNoPrimary', hasPrimary: false }),
      hello: { isWritablePrimary: false, setName: 'atlas-prod-rs0', hosts: ['prod-shard-00-00.example.test:27017'] },
      code: 'TOPOLOGY_PRIMARY_REQUIRED',
    },
    {
      label: 'Unknown topology timeout',
      env: prodEnv(),
      description: { type: 'Unknown', setName: null, servers: new Map() },
      hello: { isWritablePrimary: false, setName: 'atlas-prod-rs0', hosts: [] },
      code: 'TOPOLOGY_UNKNOWN_TIMEOUT',
    },
  ];

  for (const item of invalidBackups) {
    const { fsImpl, state: fsState } = makeFakeFs();
    let spawns = 0;
    const deps = createLiveBackupDependencies({
      createClient: () => makeMockBackupClient({ description: item.description, hello: item.hello }),
      fsImpl,
      spawnImpl: () => { spawns++; return { status: 0 }; },
      timeoutMs: 30,
    });

    await assert.rejects(
      runLiveBackup(['C:\\tools\\mongodump.exe'], item.env, deps),
      error => isTopologyError(error, item.code),
      item.label,
    );
    assert.equal(spawns, 0);
    assert.equal(fsState.writes.length, 0);
    assert.equal(fsState.mkdirs, 0);
  }
});

test('backup-live rejects when preflight verifyTopology fails and records separate-connection caveat when preflight passes', async () => {
  // Unverified connection injected directly -> mongodump must never spawn
  const { fsImpl: unverifiedFs, state: unverifiedState } = makeFakeFs();
  let blockedSpawns = 0;
  await assert.rejects(
    runLiveBackup(['C:\\tools\\mongodump.exe'], prodEnv(), {
      fsImpl: unverifiedFs,
      spawnImpl: () => { blockedSpawns++; return { status: 0 }; },
      async verifyTopology() {
        throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
      },
    }),
    error => isTopologyError(error, 'TOPOLOGY_UNVERIFIED'),
  );
  assert.equal(blockedSpawns, 0);
  assert.equal(unverifiedState.writes.length, 0);

  // Valid preflight -> creates backup & sidecar manifest without URI/credentials
  const { fsImpl: validFs, state: validState } = makeFakeFs();
  const spawnedCommands = [];
  const deps = createLiveBackupDependencies({
    createClient: () => makeMockBackupClient({
      description: makeReplicaSetDescription(),
      hello: {
        isWritablePrimary: true,
        setName: 'atlas-prod-rs0',
        hosts: ['prod-shard-00-00.example.test:27017', 'prod-shard-00-01.example.test:27017'],
        me: 'prod-shard-00-00.example.test:27017',
      },
    }),
    fsImpl: validFs,
    spawnImpl: (cmd, args) => {
      spawnedCommands.push({ cmd, args });
      return { status: 0 };
    },
    timeoutMs: 100,
  });

  const { manifest } = await runLiveBackup(['C:\\tools\\mongodump.exe'], prodEnv(), deps);
  assert.equal(spawnedCommands.length, 2); // icacls (win32) or chmod + mongodump
  assert.equal(manifest.database, 'spacare_live');
  assert.equal(manifest.preflightVerified, true);
  assert.equal(manifest.separateMongodumpConnection, true);
  assert.equal(manifest.restoreTested, false);
  const manifestWrite = validState.writes.find(w => w.file.endsWith('.json'));
  assert.ok(manifestWrite);
  assert.ok(!manifestWrite.data.includes('secret-pass'));
  assert.ok(!manifestWrite.data.includes('mongodb+srv://'));
});

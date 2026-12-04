import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mock } from 'node:test';
import mongoose from 'mongoose';

if (process.argv.includes('--mode=target-guard')) {
  const ProbeModel = mongoose.models.TargetGuardSingletonProbe
    || mongoose.model('TargetGuardSingletonProbe', new mongoose.Schema({ name: String }));

  const targetMod1 = await import('../src/lib/mongo-target.js?targetInstance=1');
  const targetMod2 = await import('../src/lib/mongo-target.js?targetInstance=2');

  assert.notEqual(
    targetMod1.installMongooseTopologyGuard,
    targetMod2.installMongooseTopologyGuard,
    'Expected two distinct mongo-target.js module instances',
  );

  const rawQueryExec = mongoose.Query.prototype.exec;
  const rawAggregateExec = mongoose.Aggregate.prototype.exec;
  const rawModelCreate = mongoose.Model.create;
  const rawStartSession = mongoose.startSession;
  const rawConnTx = mongoose.connection.transaction;
  const rawDocSave = ProbeModel.prototype.save;

  let calls1 = 0;
  let calls2 = 0;

  targetMod1.installMongooseTopologyGuard(mongoose, () => {
    calls1++;
    throw new targetMod1.MongoTopologyError('TOPOLOGY_UNVERIFIED');
  });

  const wrappedQueryExec1 = mongoose.Query.prototype.exec;
  const wrappedAggregateExec1 = mongoose.Aggregate.prototype.exec;
  const wrappedModelCreate1 = mongoose.Model.create;
  const wrappedStartSession1 = mongoose.startSession;
  const wrappedConnTx1 = mongoose.connection.transaction;
  const wrappedDocSave1 = ProbeModel.prototype.save;

  assert.notEqual(wrappedQueryExec1, rawQueryExec);
  assert.notEqual(wrappedAggregateExec1, rawAggregateExec);
  assert.notEqual(wrappedModelCreate1, rawModelCreate);
  assert.notEqual(wrappedStartSession1, rawStartSession);
  assert.notEqual(wrappedConnTx1, rawConnTx);
  assert.notEqual(wrappedDocSave1, rawDocSave);

  targetMod2.installMongooseTopologyGuard(mongoose, () => {
    calls2++;
    throw new targetMod2.MongoTopologyError('TOPOLOGY_UNVERIFIED');
  });

  assert.equal(mongoose.Query.prototype.exec, wrappedQueryExec1);
  assert.equal(mongoose.Aggregate.prototype.exec, wrappedAggregateExec1);
  assert.equal(mongoose.Model.create, wrappedModelCreate1);
  assert.equal(mongoose.startSession, wrappedStartSession1);
  assert.equal(mongoose.connection.transaction, wrappedConnTx1);
  assert.equal(ProbeModel.prototype.save, wrappedDocSave1);

  await assert.rejects(
    ProbeModel.findOne({}).exec(),
    error => error instanceof targetMod1.MongoTopologyError && error.code === 'TOPOLOGY_UNVERIFIED',
  );
  assert.equal(calls1, 1);
  assert.equal(calls2, 0);
  process.exit(0);
}

const initialDisconnectListeners = mongoose.connection.listenerCount('disconnected');
const originalQueryExec = mongoose.Query.prototype.exec;

const dbInstance1 = await import('../src/lib/db.ts?moduleInstance=1');
const dbInstance2 = await import('../src/lib/db.ts?moduleInstance=2');
const { getDatabaseConfigDiagnostic } = await import('../src/lib/logger.ts');

assert.notEqual(dbInstance1.connect, dbInstance2.connect, 'Expected two distinct db.ts module instances');
assert.notEqual(dbInstance1.getTopologyState, dbInstance2.getTopologyState, 'Expected distinct guard state accessors');
assert.equal(
  mongoose.connection.listenerCount('disconnected') - initialDisconnectListeners,
  1,
  'Loading two db.ts module instances must register only one disconnected listener on mongoose.connection',
);
const guardedExecAfterInstance1And2 = mongoose.Query.prototype.exec;
assert.notEqual(guardedExecAfterInstance1And2, originalQueryExec);
const dbInstance3 = await import('../src/lib/db.ts?moduleInstance=3');
assert.equal(
  mongoose.Query.prototype.exec,
  guardedExecAfterInstance1And2,
  'Reloading db.ts must not wrap Query.prototype.exec more than once',
);
assert.equal(
  mongoose.connection.listenerCount('disconnected') - initialDisconnectListeners,
  1,
  'Loading a third db.ts module instance must not register duplicate disconnected listeners',
);
void dbInstance3;

const allowlist = JSON.stringify({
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
    hosts: ['production.example.test', 'production-shard-00-00.example.test'],
  },
});

const savedEnv = {
  MONGODB_URI: process.env.MONGODB_URI,
  SPACARE_ENV: process.env.SPACARE_ENV,
  SPACARE_TARGET_DATABASE: process.env.SPACARE_TARGET_DATABASE,
  SPACARE_MONGODB_ALLOWED_HOSTS: process.env.SPACARE_MONGODB_ALLOWED_HOSTS,
  SPACARE_MONGODB_PRODUCTION_HOSTS: process.env.SPACARE_MONGODB_PRODUCTION_HOSTS,
  SPACARE_MONGODB_REPLICA_SET: process.env.SPACARE_MONGODB_REPLICA_SET,
  VERCEL: process.env.VERCEL,
  VERCEL_ENV: process.env.VERCEL_ENV,
};

const originalReadyState = mongoose.connection.readyState;
const originalHost = mongoose.connection.host;
const originalPort = mongoose.connection.port;
const originalDb = mongoose.connection.db;
const originalGetClient = mongoose.connection.getClient;
const mongoClient = new EventEmitter();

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

const connectMock = mock.method(mongoose, 'connect', async () => {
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

const disconnectMock = mock.method(mongoose, 'disconnect', async () => {
  mongoose.connection.readyState = 0;
  mongoose.connection.db = undefined;
  mongoose.connection.emit('disconnected');
});

try {
  mongoose.connection.readyState = 0;
  Object.assign(process.env, {
    SPACARE_ENV: 'preview',
    SPACARE_TARGET_DATABASE: 'spacare_preview',
    SPACARE_MONGODB_ALLOWED_HOSTS: allowlist,
    SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify([
      'production.example.test',
      'production-shard-00-00.example.test',
    ]),
    SPACARE_MONGODB_REPLICA_SET: 'atlas-preview-rs0',
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    MONGODB_URI: 'mongodb+srv://test-user:test-pass@preview.example.test/spacare_preview',
  });

  await dbInstance1.connect();
  assert.equal(connectMock.mock.callCount(), 1);
  assert.equal(mongoose.connection.readyState, 1);
  assert.equal(dbInstance1.getTopologyState(), 'VERIFIED');

  const secondStateBeforeConnect = dbInstance2.getTopologyState();

  let secondError;
  try {
    await dbInstance2.connect();
  } catch (error) {
    secondError = error;
  }

  const diagnostic = secondError ? getDatabaseConfigDiagnostic(secondError) : undefined;
  assert.equal(
    secondError,
    undefined,
    `Second module instance failed with ${diagnostic?.diagnosticCode ?? secondError?.code ?? 'UNKNOWN'} (stateBeforeConnect=${secondStateBeforeConnect}, disconnectCalls=${disconnectMock.mock.callCount()})`,
  );
  assert.equal(
    secondStateBeforeConnect,
    'VERIFIED',
    'Second module instance should recognize VERIFIED topology on shared mongoose singleton',
  );
  assert.equal(
    disconnectMock.mock.callCount(),
    0,
    'Second module instance must not disconnect a connection verified by the first module instance',
  );
  assert.equal(mongoose.connection.readyState, 1);
  assert.equal(dbInstance1.getTopologyState(), 'VERIFIED');
  assert.equal(dbInstance2.getTopologyState(), 'VERIFIED');
} finally {
  mongoose.connection.readyState = originalReadyState;
  mongoose.connection.host = originalHost;
  mongoose.connection.port = originalPort;
  mongoose.connection.db = originalDb;
  mongoose.connection.getClient = originalGetClient;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

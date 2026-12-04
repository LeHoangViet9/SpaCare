import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';
import mongoose from 'mongoose';
import {
  createManagedMongoClient,
  MongoCleanupIncompleteError,
  MongoTopologyError,
  resolveMongoTarget,
} from '../src/lib/mongo-target.js';

const require = createRequire(import.meta.url);
const connectionString = require('mongodb/lib/connection_string.js');
const driverConnect = require('mongodb/lib/cmap/connect.js');
const { HostAddress } = require('mongodb/lib/utils.js');
const { MongoClient } = mongoose.mongo;

const previewAllowlist = JSON.stringify({
  preview: {
    database: 'spacare_preview',
    hosts: [
      'cluster.example.test',
      'preview-shard-00-00.example.test',
      'preview-shard-00-01.example.test',
      'preview-shard-00-02.example.test',
    ],
  },
  production: {
    database: 'spacare_live',
    hosts: ['production.example.test'],
  },
});

function makePreviewTarget(uri = 'mongodb+srv://cluster.example.test/spacare_preview') {
  return resolveMongoTarget({
    SPACARE_ENV: 'preview',
    SPACARE_TARGET_DATABASE: 'spacare_preview',
    SPACARE_MONGODB_ALLOWED_HOSTS: previewAllowlist,
    SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify(['production.example.test']),
    SPACARE_MONGODB_REPLICA_SET: 'atlas-preview-rs0',
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    MONGODB_URI: uri,
  });
}

function makeLocalTarget(uri = 'mongodb://127.0.0.1:27017/spacare_test?tls=true') {
  return resolveMongoTarget({
    SPACARE_ENV: 'integration',
    SPACARE_TARGET_DATABASE: 'spacare_test',
    SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({
      integration: { database: 'spacare_test', hosts: ['127.0.0.1:27017'] },
      production: { database: 'spacare_live', hosts: ['production.example.test'] },
    }),
    SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify(['production.example.test']),
    SPACARE_MONGODB_REPLICA_SET: 'rs0',
    MONGODB_URI: uri,
  });
}

function validReplicaSetDescription() {
  const hosts = [
    'preview-shard-00-00.example.test:27017',
    'preview-shard-00-01.example.test:27017',
    'preview-shard-00-02.example.test:27017',
  ];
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
  return { type: 'ReplicaSetWithPrimary', setName: 'atlas-preview-rs0', servers };
}

function makeDeferred() {
  let resolvePromise;
  let rejectPromise;
  let state = 'pending';
  const promise = new Promise((resolve, reject) => {
    resolvePromise = value => {
      state = 'fulfilled';
      resolve(value);
    };
    rejectPromise = error => {
      state = 'rejected';
      reject(error);
    };
  });
  return {
    promise,
    resolve: resolvePromise,
    reject: rejectPromise,
    get state() {
      return state;
    },
  };
}

function blockSocketCreation(t) {
  const attempts = [];
  const rejectSocket = name => (..._args) => {
    attempts.push(name);
    throw new Error(`Network disabled by test: ${name}`);
  };
  let driverSocketFactoryCalls = 0;
  t.mock.method(driverConnect, 'makeSocket', async () => {
    driverSocketFactoryCalls += 1;
    throw new Error('Network disabled by test: MongoDB socket factory');
  });
  t.mock.method(net, 'createConnection', rejectSocket('net.createConnection'));
  t.mock.method(net, 'connect', rejectSocket('net.connect'));
  t.mock.method(tls, 'connect', rejectSocket('tls.connect'));
  return {
    attempts,
    get driverSocketFactoryCalls() {
      return driverSocketFactoryCalls;
    },
  };
}

async function waitFor(predicate, description, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      assert.fail(`Timed out waiting for ${description}`);
    }
    await new Promise(resolve => setImmediate(resolve));
  }
}

function trackUnhandledRejections(t) {
  const unhandled = [];
  const handler = reason => unhandled.push(reason);
  process.on('unhandledRejection', handler);
  t.after(() => process.off('unhandledRejection', handler));
  return unhandled;
}

test('1. SRV pending -> close -> SRV settles late -> Pass 2 closes driver resources without real sockets', { timeout: 5000 }, async t => {
  const unhandled = trackUnhandledRejections(t);
  const socketGuard = blockSocketCreation(t);
  const srvResolution = makeDeferred();
  let srvCalls = 0;
  t.mock.method(connectionString, 'resolveSRVRecord', () => {
    srvCalls += 1;
    return srvResolution.promise;
  });

  const client = new MongoClient('mongodb+srv://cluster.example.test/spacare_preview', {
    serverSelectionTimeoutMS: 200,
    connectTimeoutMS: 50,
  });
  const managed = createManagedMongoClient(client, makePreviewTarget(), {
    timeoutMs: 5000,
    shutdownTimeoutMs: 3000,
  });

  let capturedTopology;
  let capturedServer;
  let pass1CloseCompleted = false;
  let closeCalls = 0;
  const originalClose = client.close.bind(client);
  t.mock.method(client, 'close', async (...args) => {
    closeCalls += 1;
    const result = await originalClose(...args);
    if (closeCalls === 1) pass1CloseCompleted = true;
    return result;
  });
  client.once('topologyOpening', () => {
    capturedTopology = client.topology;
  });
  client.once('serverOpening', () => {
    queueMicrotask(() => {
      if (capturedTopology?.s?.servers?.size) {
        [capturedServer] = capturedTopology.s.servers.values();
      }
    });
  });

  t.after(async () => {
    if (srvResolution.state === 'pending') {
      srvResolution.resolve([HostAddress.fromString('preview-shard-00-00.example.test:27017')]);
    }
    await managed.close().catch(() => {});
  });

  const verifyPromise = managed.verify();
  await waitFor(() => srvCalls === 1, 'stubbed SRV lookup');

  let closeResolved = false;
  const closePromise = managed.close().then(() => {
    closeResolved = true;
  });

  // Confirm Pass 1 client.close() resolved while SRV is still pending, and close() did NOT declare CLOSED.
  await waitFor(() => pass1CloseCompleted, 'Pass 1 client.close() completion');
  assert.equal(managed.shutdownRequested, true);
  assert.equal(managed.phase, 'CLOSING');
  assert.equal(closeResolved, false);
  assert.notEqual(managed.phase, 'CLOSED');
  assert.equal(capturedTopology, undefined);

  // Resolve SRV late -> driver creates topology/server/monitor/pool, then Pass 2 closes them.
  srvResolution.resolve([HostAddress.fromString('preview-shard-00-00.example.test:27017')]);
  await Promise.all([
    closePromise,
    assert.rejects(verifyPromise, error => error instanceof MongoTopologyError),
  ]);

  assert.equal(closeResolved, true);
  assert.equal(managed.phase, 'CLOSED');
  assert.equal(managed.connectState, 'settled');
  assert.equal(client.topology, undefined);
  assert.ok(capturedTopology, 'Expected topology to have been created after late SRV');
  assert.ok(capturedServer, 'Expected server to have been created after late SRV');
  assert.equal(capturedTopology.s.state, 'closed');
  assert.equal(capturedTopology.s.servers.size, 0);
  assert.equal(capturedServer.s.state, 'closed');
  assert.equal(capturedServer.monitor.s.state, 'closed');
  assert.equal(capturedServer.monitor.monitorId, undefined);
  assert.equal(capturedServer.pool.poolState, 'closed');
  assert.deepEqual(socketGuard.attempts, []);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(unhandled, []);
});

test('2. TLS file read pending -> close -> TLS settles late -> Pass 2 closes driver resources without real sockets', { timeout: 5000 }, async t => {
  const unhandled = trackUnhandledRejections(t);
  const socketGuard = blockSocketCreation(t);
  const fileRead = makeDeferred();
  const caFile = 'C:\\test-only\\managed-ca.pem';
  let fileReadCalls = 0;
  t.mock.method(fs.promises, 'readFile', path => {
    assert.equal(path, caFile);
    fileReadCalls += 1;
    return fileRead.promise;
  });

  const client = new MongoClient('mongodb://127.0.0.1:27017/spacare_test?tls=true', {
    tlsCAFile: caFile,
    serverSelectionTimeoutMS: 200,
    connectTimeoutMS: 50,
  });
  const managed = createManagedMongoClient(client, makeLocalTarget(), {
    timeoutMs: 5000,
    shutdownTimeoutMs: 3000,
  });

  let capturedTopology;
  let capturedServer;
  let pass1CloseCompleted = false;
  let closeCalls = 0;
  const originalClose = client.close.bind(client);
  t.mock.method(client, 'close', async (...args) => {
    closeCalls += 1;
    const result = await originalClose(...args);
    if (closeCalls === 1) pass1CloseCompleted = true;
    return result;
  });
  client.once('topologyOpening', () => {
    capturedTopology = client.topology;
  });
  client.once('serverOpening', () => {
    queueMicrotask(() => {
      if (capturedTopology?.s?.servers?.size) {
        [capturedServer] = capturedTopology.s.servers.values();
      }
    });
  });

  t.after(async () => {
    if (fileRead.state === 'pending') {
      fileRead.resolve(Buffer.from('test-only-ca-bytes'));
    }
    await managed.close().catch(() => {});
  });

  const verifyPromise = managed.verify();
  await waitFor(() => fileReadCalls === 1, 'stubbed TLS file read');

  let closeResolved = false;
  const closePromise = managed.close().then(() => {
    closeResolved = true;
  });

  // Confirm Pass 1 client.close() resolved while TLS file read is still pending, and close() did NOT declare CLOSED.
  await waitFor(() => pass1CloseCompleted, 'Pass 1 client.close() completion');
  assert.equal(managed.shutdownRequested, true);
  assert.equal(managed.phase, 'CLOSING');
  assert.equal(closeResolved, false);
  assert.notEqual(managed.phase, 'CLOSED');
  assert.equal(capturedTopology, undefined);

  fileRead.resolve(Buffer.from('test-only-ca-bytes'));
  await Promise.all([
    closePromise,
    assert.rejects(verifyPromise, error => error instanceof MongoTopologyError),
  ]);

  assert.equal(managed.phase, 'CLOSED');
  assert.equal(managed.connectState, 'settled');
  assert.equal(client.topology, undefined);
  assert.ok(capturedTopology);
  assert.ok(capturedServer);
  assert.equal(capturedTopology.s.state, 'closed');
  assert.equal(capturedServer.s.state, 'closed');
  assert.equal(capturedServer.monitor.s.state, 'closed');
  assert.equal(capturedServer.pool.poolState, 'closed');
  assert.deepEqual(socketGuard.attempts, []);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(unhandled, []);
});

test('3. Watcher pending on close stays non-CLOSED while watcher is pending and closes after watcher settles', { timeout: 2000 }, async t => {
  const unhandled = trackUnhandledRejections(t);
  const client = new EventEmitter();
  let offCalls = 0;
  let throwOnOff = true;
  const originalOff = EventEmitter.prototype.off;
  client.off = function guardedOff(event, fn) {
    offCalls += 1;
    if (throwOnOff) {
      throw new Error('DETACH_WATCHER_TEMPORARY_ERROR');
    }
    return originalOff.call(this, event, fn);
  };
  client.connect = async () => client;
  client.close = async () => {};

  const managed = createManagedMongoClient(client, makePreviewTarget(), {
    timeoutMs: 1000,
    shutdownTimeoutMs: 40,
  });

  const verifyPromise = managed.verify();
  await waitFor(() => client.listenerCount('topologyDescriptionChanged') === 1, 'watcher attached');

  // Attempt 1: detach throws synchronously inside guard.dispose() before cancelPendingWatch settles watcher.
  // Therefore watcher remains pending in pendingOps and managed.close() MUST NOT report CLOSED.
  await assert.rejects(
    managed.close(),
    error => error instanceof MongoCleanupIncompleteError && error.code === 'CLEANUP_OPERATIONS_STILL_PENDING',
  );
  assert.ok(offCalls >= 1);
  assert.equal(managed.phase, 'CLOSE_INCOMPLETE');
  assert.notEqual(managed.phase, 'CLOSED');
  assert.equal(managed.cleanupError?.message, 'DETACH_WATCHER_TEMPORARY_ERROR');
  await assert.rejects(verifyPromise, error => error instanceof MongoTopologyError);

  // Allow detach to succeed on retry -> guard.dispose() settles watcher -> late cleanup / retry reaches CLOSED.
  throwOnOff = false;
  await managed.close();
  assert.equal(managed.phase, 'CLOSED');
  assert.equal(client.listenerCount('topologyDescriptionChanged'), 0);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(unhandled, []);
});

test('4. Hello pending on close cannot reach CLOSED until hello settles', { timeout: 2000 }, async t => {
  const unhandled = trackUnhandledRejections(t);
  const helloDeferred = makeDeferred();
  const client = new EventEmitter();
  let closeCalls = 0;
  client.connect = async () => {
    client.emit('topologyDescriptionChanged', { newDescription: validReplicaSetDescription() });
    return client;
  };
  client.db = databaseName => ({
    databaseName,
    admin: () => ({
      command: () => helloDeferred.promise,
    }),
  });
  client.close = async () => {
    closeCalls += 1;
  };

  const managed = createManagedMongoClient(client, makePreviewTarget(), {
    timeoutMs: 1000,
    shutdownTimeoutMs: 40,
  });

  const verifyPromise = managed.verify();
  await waitFor(() => managed.phase === 'VERIFYING', 'VERIFYING phase');
  await new Promise(resolve => setImmediate(resolve));

  await assert.rejects(
    managed.close(),
    error => error instanceof MongoCleanupIncompleteError && error.code === 'CLEANUP_OPERATIONS_STILL_PENDING',
  );
  assert.equal(managed.phase, 'CLOSE_INCOMPLETE');
  assert.notEqual(managed.phase, 'CLOSED');
  await assert.rejects(verifyPromise, error => error instanceof MongoTopologyError);

  helloDeferred.reject(new Error('HELLO_ABORTED_LATE'));
  await managed.lateCleanupPromise;
  assert.equal(managed.phase, 'CLOSED');
  assert.equal(closeCalls, 2);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(unhandled, []);
});

test('5 & 6. Concurrent close() calls share single-flight client.close() and wait for pending guard disposal', { timeout: 2000 }, async t => {
  const unhandled = trackUnhandledRejections(t);
  const closeDeferred = makeDeferred();
  let closeCalls = 0;
  const client = new EventEmitter();
  client.connect = async () => {
    client.emit('topologyDescriptionChanged', { newDescription: validReplicaSetDescription() });
    return client;
  };
  client.db = databaseName => ({
    databaseName,
    admin: () => ({
      command: async () => ({
        isWritablePrimary: true,
        setName: 'atlas-preview-rs0',
        hosts: [
          'preview-shard-00-00.example.test:27017',
          'preview-shard-00-01.example.test:27017',
          'preview-shard-00-02.example.test:27017',
        ],
        me: 'preview-shard-00-00.example.test:27017',
      }),
    }),
  });
  client.close = () => {
    closeCalls += 1;
    return closeDeferred.promise;
  };

  const managed = createManagedMongoClient(client, makePreviewTarget(), {
    timeoutMs: 1000,
    shutdownTimeoutMs: 1000,
  });
  await managed.verify();
  assert.equal(managed.phase, 'VERIFIED');

  let done1 = false;
  let done2 = false;
  const c1 = managed.close().then(() => { done1 = true; });
  const c2 = managed.close().then(() => { done2 = true; });

  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closeCalls, 1);
  assert.equal(done1, false);
  assert.equal(done2, false);
  assert.notEqual(managed.phase, 'CLOSED');

  closeDeferred.resolve();
  await Promise.all([c1, c2]);
  assert.equal(closeCalls, 1);
  assert.equal(managed.phase, 'CLOSED');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(unhandled, []);
});

test('7. Client close failure moves to CLOSE_FAILED and allows retry to CLOSED', { timeout: 2000 }, async t => {
  const unhandled = trackUnhandledRejections(t);
  let closeCalls = 0;
  const client = new EventEmitter();
  client.connect = async () => {
    client.emit('topologyDescriptionChanged', { newDescription: validReplicaSetDescription() });
    return client;
  };
  client.db = databaseName => ({
    databaseName,
    admin: () => ({
      command: async () => ({
        isWritablePrimary: true,
        setName: 'atlas-preview-rs0',
        hosts: [
          'preview-shard-00-00.example.test:27017',
          'preview-shard-00-01.example.test:27017',
          'preview-shard-00-02.example.test:27017',
        ],
        me: 'preview-shard-00-00.example.test:27017',
      }),
    }),
  });
  client.close = async () => {
    closeCalls += 1;
    if (closeCalls === 1) throw new Error('CLOSE_FAILURE_FIRST');
  };

  const managed = createManagedMongoClient(client, makePreviewTarget(), { timeoutMs: 1000 });
  await managed.verify();

  await assert.rejects(managed.close(), /CLOSE_FAILURE_FIRST/);
  assert.equal(managed.phase, 'CLOSE_FAILED');

  await managed.close();
  assert.equal(managed.phase, 'CLOSED');
  assert.equal(closeCalls, 2);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(unhandled, []);
});

test('7b. Synchronous guard.dispose() failure moves to CLOSE_FAILED, preserves error, and retries to CLOSED', { timeout: 2000 }, async t => {
  const unhandled = trackUnhandledRejections(t);
  let throwOnOff = false;
  const originalOff = EventEmitter.prototype.off;
  const client = new EventEmitter();
  client.off = function guardedOff(event, fn) {
    if (throwOnOff) throw new Error('SYNC_GUARD_DISPOSE_FAILURE');
    return originalOff.call(this, event, fn);
  };
  client.connect = async () => {
    client.emit('topologyDescriptionChanged', { newDescription: validReplicaSetDescription() });
    return client;
  };
  client.db = databaseName => ({
    databaseName,
    admin: () => ({
      command: async () => ({
        isWritablePrimary: true,
        setName: 'atlas-preview-rs0',
        hosts: [
          'preview-shard-00-00.example.test:27017',
          'preview-shard-00-01.example.test:27017',
          'preview-shard-00-02.example.test:27017',
        ],
        me: 'preview-shard-00-00.example.test:27017',
      }),
    }),
  });
  client.close = async () => {};

  const managed = createManagedMongoClient(client, makePreviewTarget(), { timeoutMs: 1000 });
  await managed.verify();
  assert.equal(managed.phase, 'VERIFIED');

  throwOnOff = true;
  await assert.rejects(managed.close(), /SYNC_GUARD_DISPOSE_FAILURE/);
  assert.equal(managed.phase, 'CLOSE_FAILED');
  assert.equal(managed.cleanupError?.message, 'SYNC_GUARD_DISPOSE_FAILURE');

  throwOnOff = false;
  await managed.close();
  assert.equal(managed.phase, 'CLOSED');
  assert.equal(managed.cleanupError, null);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(unhandled, []);
});

test('8 & 9. Late cleanup timeout -> CLOSE_INCOMPLETE; late cleanup failure preserves error on close() #2 and allows retry #3', { timeout: 2000 }, async t => {
  const unhandled = trackUnhandledRejections(t);
  const connectDeferred = makeDeferred();
  let closeCalls = 0;
  const client = new EventEmitter();
  client.connect = () => connectDeferred.promise;
  client.close = async () => {
    closeCalls += 1;
    // Pass 1 (closeCalls === 1) ok; late cleanup Pass 2 (closeCalls === 2) fails; retry (closeCalls === 3) ok
    if (closeCalls === 2) throw new Error('LATE_CLOSE_SENTINEL');
  };

  const managed = createManagedMongoClient(client, makePreviewTarget(), {
    timeoutMs: 1000,
    shutdownTimeoutMs: 40,
  });

  const verifyPromise = managed.verify();
  await new Promise(resolve => setImmediate(resolve));

  await assert.rejects(
    managed.close(),
    error => error instanceof MongoCleanupIncompleteError,
  );
  assert.equal(managed.phase, 'CLOSE_INCOMPLETE');
  await assert.rejects(verifyPromise, error => error instanceof MongoTopologyError);

  const latePromise = managed.lateCleanupPromise;
  assert.ok(latePromise);
  connectDeferred.reject(new Error('CONNECT_SETTLED_LATE'));

  // Close #2 coordinates with lateCleanupPromise and observes LATE_CLOSE_SENTINEL
  await assert.rejects(managed.close(), /LATE_CLOSE_SENTINEL/);
  assert.equal(managed.phase, 'CLOSE_FAILED');
  assert.match(managed.lateCleanupError?.message || '', /LATE_CLOSE_SENTINEL/);

  // Close #3 explicitly retries and reaches CLOSED
  await managed.close();
  assert.equal(managed.phase, 'CLOSED');
  assert.equal(closeCalls, 3);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(unhandled, []);
});

test('10. Primary verification error is preserved even when cleanup times out or fails', { timeout: 2000 }, async t => {
  const unhandled = trackUnhandledRejections(t);
  const connectDeferred = makeDeferred();
  const client = new EventEmitter();
  client.connect = () => connectDeferred.promise;
  client.close = async () => {
    throw new Error('CLEANUP_FAILURE_SENTINEL');
  };

  const managed = createManagedMongoClient(client, makePreviewTarget(), {
    timeoutMs: 30,
    shutdownTimeoutMs: 30,
  });

  await assert.rejects(
    managed.verify(),
    error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_UNKNOWN_TIMEOUT',
  );
  assert.equal(managed.phase, 'CLOSE_INCOMPLETE');
  assert.ok(managed.cleanupError);

  connectDeferred.reject(new Error('LATE_CONNECT_ERR'));
  await managed.lateCleanupPromise;
  assert.equal(managed.phase, 'CLOSE_FAILED');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(unhandled, []);
});

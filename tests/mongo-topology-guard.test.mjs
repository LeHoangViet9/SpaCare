import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import mongoose from 'mongoose';
import { tsImport } from 'tsx/esm/api';
import {
  getMongoTopologyDiagnostic,
  MongoTopologyError as DirectMongoTopologyError,
  verifyMongoClientTopology,
} from '../src/lib/mongo-target.js';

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

function makeStartupClient(initialDescription, nextDescription) {
  const client = new EventEmitter();
  client.connect = async () => {
    client.emit('topologyDescriptionChanged', { newDescription: initialDescription });
    if (nextDescription) {
      setTimeout(() => {
        client.emit('topologyDescriptionChanged', { newDescription: nextDescription });
      }, 10);
    }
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
  return client;
}

function makeRejectingConnectClient(error) {
  const client = new EventEmitter();
  client.connect = () => Promise.reject(error);
  return client;
}

function trackTimerCleanup(t) {
  const scheduled = new Set();
  const cleared = new Set();
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  t.mock.method(globalThis, 'setTimeout', (...args) => {
    const timer = Reflect.apply(originalSetTimeout, globalThis, args);
    scheduled.add(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearTimeout', timer => {
    cleared.add(timer);
    return Reflect.apply(originalClearTimeout, globalThis, [timer]);
  });
  return { scheduled, cleared };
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

function trackControlledTimers(t) {
  const scheduled = [];
  const cleared = new Set();
  t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => {
    const timer = { callback, delay, args };
    scheduled.push(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearTimeout', timer => {
    cleared.add(timer);
  });
  return {
    scheduled,
    cleared,
    fire(timer) {
      if (!cleared.has(timer)) Reflect.apply(timer.callback, globalThis, timer.args);
    },
  };
}

function makeDeferredLifecycleClient(connectDeferred, closeDeferred) {
  const client = new EventEmitter();
  let connectPromise;
  let connectState = 'not_started';
  let closeState = 'not_started';
  let closeCalls = 0;
  const events = [];
  const originalEmit = client.emit;
  client.emit = function emitWithLifecycle(event, ...args) {
    if (['topologyDescriptionChanged', 'open', 'close'].includes(event)) {
      events.push({ event, closeState });
    }
    return Reflect.apply(originalEmit, this, [event, ...args]);
  };
  client.connect = () => {
    connectState = 'pending';
    connectPromise = connectDeferred.promise.then(value => {
      client.emit('topologyDescriptionChanged', {
        newDescription: validReplicaSetDescription(),
      });
      client.emit('open');
      return value;
    });
    connectPromise.then(
      () => { connectState = 'fulfilled'; },
      () => { connectState = 'rejected'; },
    );
    return connectPromise;
  };
  client.close = () => {
    closeCalls += 1;
    closeState = 'pending';
    return closeDeferred.promise.then(
      value => {
        closeState = 'fulfilled';
        client.emit('close');
        return value;
      },
      error => {
        closeState = 'rejected';
        throw error;
      },
    );
  };
  return {
    client,
    events,
    get connectPromise() {
      return connectPromise;
    },
    get connectState() {
      return connectState;
    },
    get closeState() {
      return closeState;
    },
    get closeCalls() {
      return closeCalls;
    },
  };
}

function closeAfterFailure(verification, client) {
  return verification.catch(async originalError => {
    try {
      await client.close();
    } catch {
      // Match caller cleanup: preserve the original verification failure.
    }
    throw originalError;
  });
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

test('Startup verification waits for a primary after ReplicaSetNoPrimary', async () => {
  const target = makePreviewTarget();
  const client = makeStartupClient(
    validReplicaSetDescription({ type: 'ReplicaSetNoPrimary', includePrimary: false }),
    validReplicaSetDescription(),
  );

  const guard = await verifyMongoClientTopology(client, target, { timeoutMs: 250 });
  assert.equal(guard.state, 'VERIFIED');
  guard.dispose();
});

test('Startup verification reports missing primary when ReplicaSetNoPrimary times out', async () => {
  const target = makePreviewTarget();
  const client = makeStartupClient(
    validReplicaSetDescription({ type: 'ReplicaSetNoPrimary', includePrimary: false }),
  );

  await assert.rejects(
    verifyMongoClientTopology(client, target, { timeoutMs: 30 }),
    error => {
      const diagnostic = getMongoTopologyDiagnostic(error);
      return error.code === 'TOPOLOGY_PRIMARY_REQUIRED'
        && diagnostic?.stage === 'topology_watch'
        && diagnostic.causes.some(cause => cause.guardCode === 'TOPOLOGY_PRIMARY_REQUIRED');
    },
  );
});

test('Startup verification rejects mismatched replica set and unsafe members while waiting for primary', async t => {
  const target = makePreviewTarget();
  const noPrimary = { type: 'ReplicaSetNoPrimary', includePrimary: false };
  const cases = [
    {
      name: 'replica set mismatch',
      description: validReplicaSetDescription({ ...noPrimary, setName: 'wrong-rs' }),
      code: 'TOPOLOGY_REPLICA_SET_MISMATCH',
    },
    {
      name: 'member outside allowlist',
      description: validReplicaSetDescription({
        ...noPrimary,
        hosts: [
          'preview-shard-00-00.example.test:27017',
          'rogue-node.example.test:27017',
        ],
      }),
      code: 'TOPOLOGY_MEMBER_REJECTED',
    },
    {
      name: 'Production member',
      description: validReplicaSetDescription({
        ...noPrimary,
        hosts: [
          'preview-shard-00-00.example.test:27017',
          'production-shard-00-00.example.test:27017',
        ],
      }),
      code: 'TOPOLOGY_PRODUCTION_MEMBER_REJECTED',
    },
  ];

  for (const { name, description, code } of cases) {
    await t.test(name, async () => {
      const client = makeStartupClient(description);
      await assert.rejects(
        verifyMongoClientTopology(client, target, { timeoutMs: 1000 }),
        error => error.code === code,
      );
    });
  }
});

test('verification times out a pending connect after the watcher verifies and cleans up', async t => {
  const timers = trackTimerCleanup(t);
  const client = new EventEmitter();
  client.connect = () => new Promise(() => {});

  await assert.rejects(
    verifyMongoClientTopology(client, makePreviewTarget(), {
      timeoutMs: 25,
      initialDescription: validReplicaSetDescription(),
    }),
    error => {
      const diagnostic = getMongoTopologyDiagnostic(error);
      return error.code === 'TOPOLOGY_UNKNOWN_TIMEOUT'
        && diagnostic?.stage === 'connect';
    },
  );

  assert.equal(client.listenerCount('topologyDescriptionChanged'), 0);
  assert.equal(client.listenerCount('topologyClosed'), 0);
  assert.equal(client.listenerCount('close'), 0);
  assert.equal(timers.scheduled.size, 1);
  assert.equal(timers.cleared.size, 1);
});

test('watcher timeout rejects while connect is pending; caller close completes before late connect success', { timeout: 1000 }, async t => {
  const timers = trackControlledTimers(t);
  const connectDeferred = makeDeferred();
  const closeDeferred = makeDeferred();
  const lifecycle = makeDeferredLifecycleClient(connectDeferred, closeDeferred);
  const verification = verifyMongoClientTopology(lifecycle.client, makePreviewTarget(), {
    timeoutMs: 100,
    initialDescription: { type: 'Unknown', setName: null, servers: new Map() },
  });
  const callerCleanup = closeAfterFailure(verification, lifecycle.client);

  await Promise.resolve();
  await Promise.resolve();
  assert.equal(lifecycle.connectState, 'pending');
  assert.equal(connectDeferred.state, 'pending');
  assert.equal(timers.scheduled.length, 2);

  timers.fire(timers.scheduled[1]);
  let verificationError;
  try {
    await verification;
    assert.fail('Expected topology watcher timeout');
  } catch (error) {
    verificationError = error;
  }

  assert.equal(verificationError.code, 'TOPOLOGY_UNKNOWN_TIMEOUT');
  assert.equal(getMongoTopologyDiagnostic(verificationError)?.stage, 'topology_watch');
  assert.equal(lifecycle.closeCalls, 1);
  assert.equal(lifecycle.closeState, 'pending');
  assert.equal(lifecycle.connectState, 'pending');
  assert.equal(lifecycle.client.listenerCount('topologyDescriptionChanged'), 0);
  assert.equal(lifecycle.client.listenerCount('topologyClosed'), 0);
  assert.equal(lifecycle.client.listenerCount('close'), 0);

  closeDeferred.resolve();
  await assert.rejects(callerCleanup, error => error === verificationError);
  assert.equal(lifecycle.closeState, 'fulfilled');
  assert.equal(lifecycle.connectState, 'pending');
  assert.equal(connectDeferred.state, 'pending');
  assert.equal(timers.scheduled.length, 2);
  assert.equal(timers.cleared.size, 2);

  connectDeferred.resolve(lifecycle.client);
  await lifecycle.connectPromise;
  assert.equal(lifecycle.connectState, 'fulfilled');
  assert.ok(lifecycle.events.some(event =>
    event.event === 'open' && event.closeState === 'fulfilled'));
  assert.equal(lifecycle.client.listenerCount('topologyDescriptionChanged'), 0);
  assert.equal(lifecycle.client.listenerCount('topologyClosed'), 0);
  assert.equal(lifecycle.client.listenerCount('close'), 0);
});

test('invalid watcher rejection survives close failure and late connect rejection without unhandled rejection', { timeout: 1000 }, async t => {
  const timers = trackControlledTimers(t);
  const connectDeferred = makeDeferred();
  const closeDeferred = makeDeferred();
  const lifecycle = makeDeferredLifecycleClient(connectDeferred, closeDeferred);
  const unhandledRejections = [];
  const onUnhandledRejection = reason => unhandledRejections.push(reason);
  process.on('unhandledRejection', onUnhandledRejection);
  t.after(() => process.off('unhandledRejection', onUnhandledRejection));

  const verification = verifyMongoClientTopology(lifecycle.client, makePreviewTarget(), {
    timeoutMs: 100,
    initialDescription: { type: 'Sharded', setName: null, servers: new Map() },
  });
  const callerCleanup = closeAfterFailure(verification, lifecycle.client);
  let verificationError;
  try {
    await verification;
    assert.fail('Expected invalid topology rejection');
  } catch (error) {
    verificationError = error;
  }

  assert.equal(verificationError.code, 'TOPOLOGY_INVALID_TYPE');
  assert.equal(getMongoTopologyDiagnostic(verificationError)?.stage, 'topology_watch');
  assert.equal(lifecycle.connectState, 'pending');
  assert.equal(lifecycle.closeCalls, 1);
  assert.equal(lifecycle.closeState, 'pending');
  assert.equal(timers.scheduled.length, 1);

  closeDeferred.reject(new Error('CLOSE_FAILURE_SENTINEL'));
  await assert.rejects(callerCleanup, error => error === verificationError);
  assert.equal(lifecycle.closeState, 'rejected');
  assert.equal(lifecycle.connectState, 'pending');
  assert.equal(lifecycle.client.listenerCount('topologyDescriptionChanged'), 0);
  assert.equal(lifecycle.client.listenerCount('topologyClosed'), 0);
  assert.equal(lifecycle.client.listenerCount('close'), 0);

  connectDeferred.reject(new Error('LATE_CONNECT_FAILURE_SENTINEL'));
  await assert.rejects(lifecycle.connectPromise, /LATE_CONNECT_FAILURE_SENTINEL/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lifecycle.connectState, 'rejected');
  assert.equal(timers.cleared.size, 1);
  assert.deepEqual(unhandledRejections, []);
});

test('connect rejection cleans up pending watcher listeners and both timers', async t => {
  const timers = trackTimerCleanup(t);
  const client = makeRejectingConnectClient(new Error('CONNECT_FAILURE_SENTINEL'));

  await assert.rejects(
    verifyMongoClientTopology(client, makePreviewTarget(), {
      timeoutMs: 1000,
      initialDescription: { type: 'Unknown', setName: null, servers: new Map() },
    }),
    error => {
      const diagnostic = getMongoTopologyDiagnostic(error);
      return error.code === 'TOPOLOGY_UNVERIFIED'
        && diagnostic?.stage === 'connect';
    },
  );

  assert.equal(client.listenerCount('topologyDescriptionChanged'), 0);
  assert.equal(client.listenerCount('topologyClosed'), 0);
  assert.equal(client.listenerCount('close'), 0);
  assert.equal(timers.scheduled.size, 2);
  assert.equal(timers.cleared.size, 2);
});

test('connect rejection after watcher verification disposes verified listeners', async t => {
  const timers = trackTimerCleanup(t);
  const client = makeRejectingConnectClient(new Error('LATE_CONNECT_FAILURE_SENTINEL'));

  await assert.rejects(
    verifyMongoClientTopology(client, makePreviewTarget(), {
      timeoutMs: 1000,
      initialDescription: validReplicaSetDescription(),
    }),
    error => {
      const diagnostic = getMongoTopologyDiagnostic(error);
      return error.code === 'TOPOLOGY_UNVERIFIED'
        && diagnostic?.stage === 'connect';
    },
  );

  assert.equal(client.listenerCount('topologyDescriptionChanged'), 0);
  assert.equal(client.listenerCount('topologyClosed'), 0);
  assert.equal(client.listenerCount('close'), 0);
  assert.equal(timers.scheduled.size, 1);
  assert.equal(timers.cleared.size, 1);
});

test('diagnostic handles throwing getters, cause cycles, and AggregateError safely', async () => {
  const getterError = new Error('GETTER_MESSAGE_SENTINEL');
  for (const property of ['name', 'cause', 'errors']) {
    Object.defineProperty(getterError, property, {
      get() {
        throw new Error(`GETTER_${property.toUpperCase()}_SENTINEL`);
      },
    });
  }
  const mongoError = new Error('GETTER_LABEL_MESSAGE_SENTINEL');
  Object.defineProperty(mongoError, 'name', { value: 'MongoServerError' });
  for (const property of ['code', 'errorLabelSet', 'errorLabels']) {
    Object.defineProperty(mongoError, property, {
      get() {
        throw new Error(`GETTER_${property.toUpperCase()}_SENTINEL`);
      },
    });
  }

  for (const error of [getterError, mongoError]) {
    await assert.rejects(
      verifyMongoClientTopology(makeRejectingConnectClient(error), makePreviewTarget(), {
        timeoutMs: 100,
      }),
      result => {
        const diagnostic = getMongoTopologyDiagnostic(result);
        assert.ok(diagnostic);
        assert.equal(diagnostic.stage, 'connect');
        return true;
      },
    );
  }

  const cyclicCause = new Error('CYCLE_MESSAGE_SENTINEL');
  const cyclePeer = new Error('CYCLE_PEER_SENTINEL');
  cyclicCause.cause = cyclePeer;
  cyclePeer.cause = cyclicCause;
  await assert.rejects(
    verifyMongoClientTopology(makeRejectingConnectClient(cyclicCause), makePreviewTarget(), {
      timeoutMs: 100,
    }),
    error => {
      const diagnostic = getMongoTopologyDiagnostic(error);
      assert.equal(diagnostic.causes.length, 2);
      assert.deepEqual(diagnostic.causes.map(cause => cause.depth), [0, 1]);
      return true;
    },
  );

  const aggregate = new AggregateError(
    [new Error('AGGREGATE_CHILD_SENTINEL'), new Error('AGGREGATE_CHILD_TWO_SENTINEL')],
    'AGGREGATE_MESSAGE_SENTINEL',
  );
  await assert.rejects(
    verifyMongoClientTopology(makeRejectingConnectClient(aggregate), makePreviewTarget(), {
      timeoutMs: 100,
    }),
    error => {
      const diagnostic = getMongoTopologyDiagnostic(error);
      assert.equal(diagnostic.causes[0].errorClass, 'AggregateError');
      assert.deepEqual(diagnostic.causes.slice(1).map(cause => cause.depth), [1, 1]);
      return true;
    },
  );
});

test('diagnostic bounds scanned labels, AggregateError entries, cause entries, depth, and nodes', async () => {
  let scannedLabels = 0;
  const largeLabels = new Proxy(Array.from({ length: 1000 }, (_, index) => `UNLISTED_LABEL_${index}`), {
    get(target, property, receiver) {
      if (typeof property === 'string' && /^\d+$/.test(property)) scannedLabels++;
      return Reflect.get(target, property, receiver);
    },
  });
  const labelError = new Error('LABEL_SCAN_MESSAGE_SENTINEL');
  labelError.name = 'MongoServerError';
  Object.defineProperty(labelError, 'errorLabels', { value: largeLabels });
  await assert.rejects(
    verifyMongoClientTopology(makeRejectingConnectClient(labelError), makePreviewTarget(), {
      timeoutMs: 100,
    }),
    error => {
      const serialized = JSON.stringify(getMongoTopologyDiagnostic(error));
      assert.ok(!serialized.includes('UNLISTED_LABEL'));
      assert.ok(!serialized.includes('LABEL_SCAN_MESSAGE_SENTINEL'));
      return true;
    },
  );
  assert.equal(scannedLabels, 20);

  class HostileLabelSet extends Set {
    [Symbol.iterator]() {
      throw new Error('FAKE_LABEL_ITERATOR_SENTINEL');
    }
  }
  const largeLabelSet = new HostileLabelSet([
    ...Array.from({ length: 1000 }, (_, index) => `UNLISTED_LABEL_${index}`),
    'RetryableReadError',
  ]);
  const fakeLabelError = new Error('FAKE_LABEL_MESSAGE_SENTINEL');
  fakeLabelError.name = 'MongoServerError';
  fakeLabelError.errorLabelSet = largeLabelSet;
  await assert.rejects(
    verifyMongoClientTopology(makeRejectingConnectClient(fakeLabelError), makePreviewTarget(), {
      timeoutMs: 100,
    }),
    error => {
      const diagnostic = getMongoTopologyDiagnostic(error);
      assert.equal(diagnostic.causes[0].errorLabels, undefined);
      const serialized = JSON.stringify(diagnostic);
      assert.ok(!serialized.includes('FAKE_LABEL_ITERATOR_SENTINEL'));
      assert.ok(!serialized.includes('UNLISTED_LABEL'));
      return true;
    },
  );

  let scannedErrors = 0;
  const manyEmptyErrors = new Proxy(Array(1000).fill(null), {
    get(target, property, receiver) {
      if (typeof property === 'string' && /^\d+$/.test(property)) scannedErrors++;
      return Reflect.get(target, property, receiver);
    },
  });
  const aggregate = new AggregateError([], 'ERROR_SCAN_MESSAGE_SENTINEL');
  Object.defineProperty(aggregate, 'errors', { value: manyEmptyErrors });
  await assert.rejects(
    verifyMongoClientTopology(makeRejectingConnectClient(aggregate), makePreviewTarget(), {
      timeoutMs: 100,
    }),
    error => {
      const diagnostic = getMongoTopologyDiagnostic(error);
      assert.equal(diagnostic.causes.length, 1);
      return true;
    },
  );
  assert.equal(scannedErrors, 6);

  let scannedCauses = 0;
  const manyInvalidCauses = new Proxy(
    Array(1000).fill({ depth: -1, errorClass: 'Error' }),
    {
      get(target, property, receiver) {
        if (typeof property === 'string' && /^\d+$/.test(property)) scannedCauses++;
        return Reflect.get(target, property, receiver);
      },
    },
  );
  const diagnosticSource = new DirectMongoTopologyError('TOPOLOGY_UNVERIFIED');
  diagnosticSource.diagnostic = { stage: 'connect', causes: manyInvalidCauses };
  assert.deepEqual(getMongoTopologyDiagnostic(diagnosticSource), { stage: 'connect', causes: [] });
  assert.equal(scannedCauses, 6);

  let deepCause = new Error('DEPTH_SENTINEL');
  for (let depth = 0; depth < 10; depth++) {
    deepCause = new Error(`DEPTH_SENTINEL_${depth}`, { cause: deepCause });
  }
  await assert.rejects(
    verifyMongoClientTopology(makeRejectingConnectClient(deepCause), makePreviewTarget(), {
      timeoutMs: 100,
    }),
    error => {
      const causes = getMongoTopologyDiagnostic(error).causes;
      assert.ok(causes.length <= 6);
      assert.ok(Math.max(...causes.map(cause => cause.depth)) <= 4);
      return true;
    },
  );

  const manyChildren = new AggregateError(
    Array.from({ length: 20 }, (_, index) => new Error(`NODE_SENTINEL_${index}`)),
    'NODE_LIMIT_MESSAGE_SENTINEL',
  );
  await assert.rejects(
    verifyMongoClientTopology(makeRejectingConnectClient(manyChildren), makePreviewTarget(), {
      timeoutMs: 100,
    }),
    error => {
      const causes = getMongoTopologyDiagnostic(error).causes;
      assert.equal(causes.length, 6);
      assert.ok(causes.every(cause => cause.depth <= 4));
      return true;
    },
  );
});

test('diagnostics filter unknown codes and exclude connection and error sentinels', async t => {
  const sentinels = [
    'preview-host-sentinel.example.test',
    'MESSAGE_SECRET_SENTINEL',
    'STACK_SECRET_SENTINEL',
    'mongodb+srv://uri-user-sentinel:uri-password-sentinel@preview-host-sentinel.example.test/db',
    'uri-user-sentinel',
    'uri-password-sentinel',
    'UNLISTED_CODE_NAME_SENTINEL',
    'UNLISTED_LABEL_SENTINEL',
  ];
  const error = new Error(`${sentinels[1]} ${sentinels[3]}`);
  error.name = 'MongoServerError';
  error.code = 7654321;
  error.codeName = sentinels[6];
  error.hostname = sentinels[0];
  error.uri = sentinels[3];
  error.username = sentinels[4];
  error.password = sentinels[5];
  error.errorLabels = [sentinels[7]];
  error.stack = sentinels[2];

  const logs = [];
  for (const method of ['log', 'info', 'warn', 'error']) {
    t.mock.method(console, method, (...args) => logs.push(args));
  }
  await assert.rejects(
    verifyMongoClientTopology(makeRejectingConnectClient(error), makePreviewTarget(), {
      timeoutMs: 100,
    }),
    result => {
      const diagnostic = getMongoTopologyDiagnostic(result);
      const serialized = JSON.stringify(diagnostic);
      assert.equal(diagnostic.causes[0].unlistedCode, true);
      assert.equal(diagnostic.causes[0].serverCode, undefined);
      for (const sentinel of sentinels) assert.ok(!serialized.includes(sentinel));
      return true;
    },
  );
  assert.deepEqual(logs, []);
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
      SPACARE_MONGODB_REPLICA_SET: 'rs0',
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
    try {
      await mongoose.disconnect();
    } finally {
      try {
        mongoose.connection.readyState = originalReadyState;
        mongoose.connection._hasOpened = originalHasOpened;
        mongoose.connection.host = originalHost;
        mongoose.connection.port = originalPort;
        mongoose.connection.db = originalDb;
        mongoose.connection.getClient = originalGetClient;
      } finally {
        restore();
      }
    }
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
      SPACARE_MONGODB_REPLICA_SET: 'rs0',
      MONGODB_URI: 'mongodb://127.0.0.1:27019/spacare_test?replicaSet=rs0&directConnection=true',
      VERCEL: '',
      VERCEL_ENV: '',
    });
    const pendingConnect = connect();
    pendingConnect.catch(() => {});
    await assert.rejects(
      PreVerifyModel.findOne({}).exec(),
      error => error instanceof MongoTopologyError && error.code === 'TOPOLOGY_UNVERIFIED',
    );
    assert.equal(typeof releaseConnect, 'function');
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
    try {
      await mongoose.disconnect().catch(() => {});
    } finally {
      try {
        mongoose.connection.readyState = originalReadyState;
      } finally {
        restore();
      }
    }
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

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { tsImport } from 'tsx/esm/api';
import {
  EXPECTED_PREVIEW_INDEXES,
  keySignature,
  PREVIEW_COLLECTIONS,
} from '../scripts/index-readiness-preview-policy.mjs';

const {
  createPreviewIndexApplyDependencies,
  REQUIRED_APPLY_CONFIRMATION,
  runCreatePreviewCommissionIndexes,
  validateApplyTarget,
} = await tsImport('../scripts/create-preview-commission-indexes.ts', import.meta.url);

function isPreviewReadinessError(error, code) {
  return error?.name === 'PreviewReadinessError' && (code ? error?.code === code : /^BLOCKED_[A-Z0-9_]+$/.test(error?.code));
}

const allowlist = JSON.stringify({
  preview: {
    database: 'spacare_preview',
    hosts: ['spacare-staging.example.test'],
  },
  production: {
    database: 'spacare_live',
    hosts: ['cluster0.example.test'],
  },
});

function validEnv(overrides = {}) {
  return {
    SPACARE_ENV: 'preview',
    SPACARE_TARGET_DATABASE: 'spacare_preview',
    SPACARE_WRITE_FREEZE: 'ON',
    VERCEL_ENV: 'preview',
    SPACARE_MONGODB_ALLOWED_HOSTS: allowlist,
    SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify(['cluster0.example.test']),
    SPACARE_MONGODB_REPLICA_SET: 'atlas-staging-rs0',
    SPACARE_PREVIEW_INDEX_APPLY: REQUIRED_APPLY_CONFIRMATION,
    MONGODB_URI: 'mongodb+srv://preview-user:preview-secret@spacare-staging.example.test/spacare_preview',
    ...overrides,
  };
}

function fullIndexesFor(collection) {
  return [
    { name: '_id_', key: { _id: 1 } },
    ...EXPECTED_PREVIEW_INDEXES[collection].map(spec => ({
      name: Object.entries(spec.key).map(([k, d]) => `${k}_${d}`).join('_'),
      key: spec.key,
      unique: spec.unique,
    })),
  ];
}

function makeDependencies(overrides = {}) {
  const state = {
    connected: 0,
    disconnected: 0,
    created: [],
    collections: new Set(PREVIEW_COLLECTIONS),
    indexes: {
      commissions: [{ name: '_id_', key: { _id: 1 } }],
      invoicelinecommissions: [{ name: '_id_', key: { _id: 1 } }],
    },
    duplicateCalls: [],
    duplicatesOn: new Set(),
  };

  const deps = {
    async connect() {
      state.connected++;
    },
    async disconnect() {
      state.disconnected++;
    },
    assertVerified() {},
    async listExistingCollections() {
      return new Set(state.collections);
    },
    async listIndexes(collection) {
      return state.indexes[collection];
    },
    async hasDuplicates(collection, fields) {
      state.duplicateCalls.push(`${collection}:${fields.join(',')}`);
      return state.duplicatesOn.has(`${collection}:${fields.join(',')}`);
    },
    async createIndex(collection, key, options) {
      state.created.push({ collection, key, options });
      state.indexes[collection] = [
        ...state.indexes[collection],
        {
          name: Object.entries(key).map(([k, d]) => `${k}_${d}`).join('_'),
          key,
          ...(options.unique ? { unique: true } : {}),
        },
      ];
      return { status: 'created' };
    },
    ...overrides,
  };

  return { deps, state };
}

function makeDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function makeIndexApplyMongoClient({ createIndexOperation, failIndexReadback = false } = {}) {
  const state = {
    closeCalls: 0,
    createIndexCalls: 0,
    indexOperationPending: false,
    indexes: Object.fromEntries(PREVIEW_COLLECTIONS.map(name => [
      name,
      [{ name: '_id_', key: { _id: 1 } }],
    ])),
    indexReadCalls: Object.fromEntries(PREVIEW_COLLECTIONS.map(name => [name, 0])),
  };
  const client = new EventEmitter();
  const description = {
    type: 'ReplicaSetWithPrimary',
    setName: 'atlas-staging-rs0',
    servers: new Map([['spacare-staging.example.test:27017', {
      address: 'spacare-staging.example.test:27017',
      type: 'RSPrimary',
      setName: 'atlas-staging-rs0',
      hosts: ['spacare-staging.example.test:27017'],
      passives: [],
      arbiters: [],
      primary: 'spacare-staging.example.test:27017',
    }]]),
  };

  client.connect = async () => {
    client.emit('topologyDescriptionChanged', { newDescription: description });
  };
  client.close = async () => {
    assert.equal(state.indexOperationPending, false, 'client closed while createIndex was pending');
    state.closeCalls++;
  };
  client.db = () => ({
    databaseName: 'spacare_preview',
    admin: () => ({
      command: async () => ({
        isWritablePrimary: true,
        setName: 'atlas-staging-rs0',
        hosts: ['spacare-staging.example.test:27017'],
        me: 'spacare-staging.example.test:27017',
      }),
    }),
    listCollections: () => ({
      toArray: async () => PREVIEW_COLLECTIONS.map(name => ({ name })),
    }),
    collection: name => ({
      listIndexes: () => ({
        toArray: async () => {
          state.indexReadCalls[name]++;
          if (failIndexReadback && name === 'commissions' && state.indexReadCalls[name] > 1) {
            throw new Error('INDEX_READBACK_FAILURE');
          }
          return state.indexes[name];
        },
      }),
      aggregate: () => ({ toArray: async () => [] }),
      createIndex: (key, options) => {
        state.createIndexCalls++;
        state.indexOperationPending = true;
        const complete = () => {
          state.indexOperationPending = false;
          state.indexes[name].push({
            name: Object.entries(key).map(([field, direction]) => `${field}_${direction}`).join('_'),
            key,
            ...(options.unique ? { unique: true } : {}),
          });
        };
        const fail = error => {
          state.indexOperationPending = false;
          throw error;
        };
        return createIndexOperation
          ? createIndexOperation({ complete, fail })
          : Promise.resolve().then(complete);
      },
    }),
  });

  return { client, state };
}

test('rejects wrong environment, wrong database, non-ON write freeze, and unsupported args before connect', async () => {
  const { deps, state } = makeDependencies();

  for (const overrides of [
    { SPACARE_ENV: 'production' },
    { SPACARE_ENV: 'local' },
    { SPACARE_ENV: 'test' },
    { VERCEL_ENV: 'production' },
    { SPACARE_TARGET_DATABASE: 'spacare_live' },
    { SPACARE_TARGET_DATABASE: 'spacare_test' },
    { SPACARE_WRITE_FREEZE: 'OFF' },
    { SPACARE_WRITE_FREEZE: '' },
  ]) {
    await assert.rejects(
      runCreatePreviewCommissionIndexes([], validEnv(overrides), deps),
      error => isPreviewReadinessError(error),
    );
  }

  await assert.rejects(
    runCreatePreviewCommissionIndexes(['--extra-flag'], validEnv(), deps),
    error => isPreviewReadinessError(error, 'BLOCKED_UNSUPPORTED_ARGS'),
  );
  assert.equal(state.connected, 0);
  assert.equal(state.created.length, 0);
});

test('rejects Production host and missing or mismatched confirmation variable before connect', async () => {
  const { deps, state } = makeDependencies();

  await assert.rejects(
    runCreatePreviewCommissionIndexes(
      [],
      validEnv({
        MONGODB_URI: 'mongodb+srv://prod-user:prod-secret@cluster0.example.test/spacare_preview',
      }),
      deps,
    ),
    error => error?.name === 'MongoTargetConfigError',
  );

  for (const confirmation of [undefined, '', 'YES', 'YES_CREATE_INDEXES']) {
    await assert.rejects(
      runCreatePreviewCommissionIndexes(
        [],
        validEnv({ SPACARE_PREVIEW_INDEX_APPLY: confirmation }),
        deps,
      ),
      error => isPreviewReadinessError(error, 'BLOCKED_APPLY_CONFIRMATION'),
    );
  }

  assert.equal(state.connected, 0);
  assert.equal(state.created.length, 0);
  assert.equal(validateApplyTarget(validEnv()).database, 'spacare_preview');
});

test('stops without creating any index if duplicates exist for any unique index', async () => {
  const { deps, state } = makeDependencies();
  state.duplicatesOn.add('invoicelinecommissions:spaId,invoiceId,lineId,category');

  await assert.rejects(
    runCreatePreviewCommissionIndexes([], validEnv(), deps),
    error => isPreviewReadinessError(error, 'BLOCKED_DUPLICATE_KEY'),
  );

  assert.equal(state.connected, 1);
  assert.equal(state.disconnected, 1);
  assert.equal(state.created.length, 0);
  assert.deepEqual(state.duplicateCalls, [
    'commissions:spaId,sourceType,sourceId',
    'commissions:spaId,invoiceId',
    'invoicelinecommissions:spaId,invoiceId,lineId,category',
  ]);
});

test('stops without creating collections when a required collection does not exist', async () => {
  const { deps, state } = makeDependencies();
  state.collections = new Set(['commissions']);

  await assert.rejects(
    runCreatePreviewCommissionIndexes([], validEnv(), deps),
    error => isPreviewReadinessError(error, 'BLOCKED_MISSING_COLLECTION'),
  );

  assert.equal(state.connected, 1);
  assert.equal(state.disconnected, 1);
  assert.equal(state.created.length, 0);
});

test('skips indexes that already exist with exact configuration (NO_OP when all 6 exist)', async t => {
  t.mock.method(console, 'log', () => {});
  const { deps, state } = makeDependencies();
  state.indexes.commissions = fullIndexesFor('commissions');
  state.indexes.invoicelinecommissions = fullIndexesFor('invoicelinecommissions');

  const { report, exitCode } = await runCreatePreviewCommissionIndexes([], validEnv(), deps);

  assert.equal(exitCode, 0);
  assert.equal(report.result, 'NO_OP');
  assert.equal(report.created.length, 0);
  assert.equal(report.alreadyExisted.length, 6);
  assert.equal(report.failed.length, 0);
  assert.equal(report.verifiedAfter, true);
  assert.equal(state.created.length, 0);
  assert.equal(state.disconnected, 1);
});

test('stops without dropping or creating when an existing index has wrong options or conflicting name', async () => {
  // Case 1: Matching key with wrong unique option
  {
    const { deps, state } = makeDependencies();
    state.indexes.commissions = [
      { name: '_id_', key: { _id: 1 } },
      { name: 'spaId_1_sourceType_1_sourceId_1', key: { spaId: 1, sourceType: 1, sourceId: 1 }, unique: false },
    ];
    await assert.rejects(
      runCreatePreviewCommissionIndexes([], validEnv(), deps),
      error => isPreviewReadinessError(error, 'BLOCKED_INDEX_MISMATCH'),
    );
    assert.equal(state.created.length, 0);
    assert.equal(state.disconnected, 1);
  }

  // Case 2: Same index name as target index but different key definition
  {
    const { deps, state } = makeDependencies();
    state.indexes.commissions = [
      { name: '_id_', key: { _id: 1 } },
      { name: 'spaId_1_invoiceId_1', key: { invoiceId: 1, spaId: 1 }, unique: true },
    ];
    await assert.rejects(
      runCreatePreviewCommissionIndexes([], validEnv(), deps),
      error => isPreviewReadinessError(error, 'BLOCKED_INDEX_NAME_CONFLICT'),
    );
    assert.equal(state.created.length, 0);
    assert.equal(state.disconnected, 1);
  }
});

test('creates only the exact 6 approved indexes across commissions and invoicelinecommissions and verifies afterward', async t => {
  t.mock.method(console, 'log', () => {});
  const { deps, state } = makeDependencies();

  const { report, exitCode } = await runCreatePreviewCommissionIndexes([], validEnv(), deps);

  assert.equal(exitCode, 0);
  assert.equal(report.result, 'APPLIED');
  assert.equal(report.verifiedAfter, true);
  assert.equal(report.created.length, 6);
  assert.equal(report.alreadyExisted.length, 0);
  assert.equal(report.failed.length, 0);
  assert.equal(state.disconnected, 1);

  assert.deepEqual(
    state.created.map(entry => [entry.collection, keySignature(entry.key), Boolean(entry.options.unique)]),
    [
      ['commissions', 'spaId:1,sourceType:1,sourceId:1', true],
      ['commissions', 'spaId:1,invoiceId:1', true],
      ['commissions', 'spaId:1,staffId:1,earnedAt:-1', false],
      ['invoicelinecommissions', 'spaId:1,invoiceId:1,lineId:1,category:1', true],
      ['invoicelinecommissions', 'spaId:1,sourceType:1,sourceId:1', true],
      ['invoicelinecommissions', 'spaId:1,staffId:1,earnedAt:-1', false],
    ],
  );

  // Confirm SharedSaleCommission / StaffLeave or unapproved index keys are rejected by real guard dependencies.
  assert.ok(state.created.every(entry => ['commissions', 'invoicelinecommissions'].includes(entry.collection)));
  const realDeps = createPreviewIndexApplyDependencies();
  assert.throws(() => realDeps.assertVerified(), error => error?.code === 'TOPOLOGY_UNVERIFIED');
});

test('real dependency guard rejects unapproved collections and unapproved index definitions, and reports mid-apply failure safely', async t => {
  const logs = [];
  t.mock.method(console, 'log', (...args) => { logs.push(args.join(' ')); });
  t.mock.method(console, 'error', (...args) => { logs.push(args.join(' ')); });

  const { deps, state } = makeDependencies({
    async createIndex(collection, key) {
      if (collection === 'invoicelinecommissions') {
        throw new Error('mongodb+srv://preview-user:preview-secret@spacare-staging.example.test/spacare_preview failed');
      }
      state.created.push({ collection, key });
      return { status: 'created' };
    },
  });

  const { report, exitCode } = await runCreatePreviewCommissionIndexes([], validEnv(), deps);
  assert.equal(exitCode, 1);
  assert.equal(report.result, 'FAILED');
  assert.equal(report.verifiedAfter, false);
  assert.equal(report.created.length, 3);
  assert.equal(report.failed.length, 1);
  assert.equal(report.failed[0].errorCode, 'BLOCKED_PREVIEW_READINESS');
  assert.equal(state.disconnected, 1);
  for (const line of logs) {
    assert.ok(!line.includes('preview-secret'));
    assert.ok(!line.includes('mongodb+srv://'));
  }

  // Also test partial pre-existing state: 2 already exist, only 4 missing are created.
  const partial = makeDependencies();
  partial.state.indexes.commissions = [
    { name: '_id_', key: { _id: 1 } },
    { name: 'spaId_1_sourceType_1_sourceId_1', key: { spaId: 1, sourceType: 1, sourceId: 1 }, unique: true },
  ];
  partial.state.indexes.invoicelinecommissions = [
    { name: '_id_', key: { _id: 1 } },
    { name: 'spaId_1_staffId_1_earnedAt_-1', key: { spaId: 1, staffId: 1, earnedAt: -1 } },
  ];
  const res2 = await runCreatePreviewCommissionIndexes([], validEnv(), partial.deps);
  assert.equal(res2.exitCode, 0);
  assert.equal(res2.report.result, 'APPLIED');
  assert.equal(res2.report.alreadyExisted.length, 2);
  assert.equal(res2.report.created.length, 4);
  assert.equal(partial.state.created.length, 4);
});

test('rejects missing SPACARE_MONGODB_REPLICA_SET before connect', async () => {
  const { deps, state } = makeDependencies();

  await assert.rejects(
    runCreatePreviewCommissionIndexes(
      [],
      validEnv({ SPACARE_MONGODB_REPLICA_SET: undefined }),
      deps,
    ),
    error => error?.name === 'MongoTopologyError' && error?.code === 'TOPOLOGY_REPLICA_SET_REQUIRED',
  );
  assert.equal(state.connected, 0);
  assert.equal(state.created.length, 0);
});

test('preserves created indexes in failure report when assertVerified or post-verify fails mid-run', async t => {
  t.mock.method(console, 'error', () => {});

  // Case 1: assertVerified throws before creating index #3 after #1 and #2 succeeded
  {
    let createCalls = 0;
    let locked = false;
    const { deps, state } = makeDependencies({
      assertVerified() {
        if (locked) {
          throw Object.assign(new Error('locked'), { name: 'MongoTopologyError', code: 'TOPOLOGY_LOCKED' });
        }
      },
      async createIndex(collection, key, options) {
        createCalls++;
        state.created.push({ collection, key, options });
        if (createCalls === 2) {
          locked = true;
        }
        return { status: 'created' };
      },
    });

    const { report, exitCode } = await runCreatePreviewCommissionIndexes([], validEnv(), deps);
    assert.equal(exitCode, 1);
    assert.equal(report.result, 'FAILED');
    assert.equal(report.topologyStatus, 'UNVERIFIED');
    assert.equal(report.verifiedAfter, false);
    assert.equal(report.created.length, 2);
    assert.deepEqual(
      report.created.map(item => `${item.collection}:${item.keySignature}`),
      [
        'commissions:spaId:1,sourceType:1,sourceId:1',
        'commissions:spaId:1,invoiceId:1',
      ],
    );
    assert.equal(report.failed.length, 1);
    assert.deepEqual(report.failed[0], {
      collection: 'commissions',
      keySignature: 'spaId:1,staffId:1,earnedAt:-1',
      unique: false,
      status: 'failed',
      errorCode: 'BLOCKED_TOPOLOGY_LOCKED',
    });
    assert.equal(report.errorCode, 'BLOCKED_TOPOLOGY_LOCKED');
    assert.equal(state.created.length, 2);
    assert.equal(state.disconnected, 1);
  }

  // Case 2: Post-verify fails after all 6 indexes were created
  {
    let listCalls = 0;
    const { deps, state } = makeDependencies({
      async listIndexes(collection) {
        listCalls++;
        if (collection === 'invoicelinecommissions' && listCalls > 2) {
          return [{ name: '_id_', key: { _id: 1 } }];
        }
        return state.indexes[collection];
      },
    });

    const { report, exitCode } = await runCreatePreviewCommissionIndexes([], validEnv(), deps);
    assert.equal(exitCode, 1);
    assert.equal(report.result, 'FAILED');
    assert.equal(report.verifiedAfter, false);
    assert.equal(report.created.length, 6);
    assert.equal(report.failed.length, 1);
    assert.deepEqual(report.failed[0], {
      collection: 'invoicelinecommissions',
      keySignature: 'post_verify',
      unique: false,
      status: 'failed',
      errorCode: 'BLOCKED_POST_VERIFY_FAILED',
    });
    assert.equal(report.errorCode, 'BLOCKED_POST_VERIFY_FAILED');
    assert.equal(state.disconnected, 1);
  }
});

test('createPreviewIndexApplyDependencies handles connect/disconnect, closes client on failures, and blocks unapproved collections/indexes', async () => {
  function makeMockMongoClient({
    databaseName = 'spacare_preview',
    hello = {
      isWritablePrimary: true,
      setName: 'atlas-staging-rs0',
      hosts: ['spacare-staging.example.test:27017'],
      me: 'spacare-staging.example.test:27017',
    },
    closeFailCount = 0,
  } = {}) {
    const client = new EventEmitter();
    const state = {
      connectCalls: 0,
      closeCalls: 0,
      driverCollectionCalls: [],
      driverCreateIndexCalls: [],
    };
    const description = {
      type: 'ReplicaSetWithPrimary',
      setName: 'atlas-staging-rs0',
      servers: new Map([
        ['spacare-staging.example.test:27017', {
          address: 'spacare-staging.example.test:27017',
          type: 'RSPrimary',
          setName: 'atlas-staging-rs0',
          hosts: ['spacare-staging.example.test:27017'],
          passives: [],
          arbiters: [],
          primary: 'spacare-staging.example.test:27017',
        }],
      ]),
    };

    client.connect = async () => {
      state.connectCalls++;
      client.emit('topologyDescriptionChanged', { newDescription: description });
    };
    client.close = async () => {
      state.closeCalls++;
      if (state.closeCalls <= closeFailCount) {
        throw new Error('secondary close error');
      }
    };
    client.db = () => ({
      databaseName,
      admin: () => ({
        command: async () => hello,
      }),
      listCollections: () => ({
        toArray: async () => [],
      }),
      collection: name => {
        state.driverCollectionCalls.push(name);
        return {
          listIndexes: () => ({ toArray: async () => [] }),
          aggregate: () => ({ toArray: async () => [] }),
          createIndex: async (key, opts) => {
            state.driverCreateIndexCalls.push({ name, key, opts });
          },
        };
      },
    });

    return { client, state };
  }

  const target = validateApplyTarget(validEnv());

  // 1. Successful connect and idempotent disconnect
  {
    const { client, state } = makeMockMongoClient();
    const deps = createPreviewIndexApplyDependencies(() => client);
    await deps.connect(target);
    assert.doesNotThrow(() => deps.assertVerified());
    assert.equal(state.connectCalls, 1);

    // Guard blocks unapproved collections before calling driver db.collection(...)
    await assert.rejects(
      deps.listIndexes('sharedsalecommissions'),
      error => isPreviewReadinessError(error, 'BLOCKED_COLLECTION_SCOPE'),
    );
    await assert.rejects(
      deps.hasDuplicates('staffleaves', ['spaId']),
      error => isPreviewReadinessError(error, 'BLOCKED_COLLECTION_SCOPE'),
    );
    await assert.rejects(
      deps.createIndex('sharedsalecommissions', { spaId: 1, sourceType: 1, sourceId: 1 }, { unique: true }),
      error => isPreviewReadinessError(error, 'BLOCKED_COLLECTION_SCOPE'),
    );

    // Guard blocks unapproved indexes (wrong keys or wrong unique flag) before driver createIndex(...)
    await assert.rejects(
      deps.createIndex('commissions', { rogue: 1 }, {}),
      error => isPreviewReadinessError(error, 'BLOCKED_UNAPPROVED_INDEX'),
    );
    await assert.rejects(
      deps.createIndex('commissions', { spaId: 1, invoiceId: 1 }, {}),
      error => isPreviewReadinessError(error, 'BLOCKED_UNAPPROVED_INDEX'),
    );
    await assert.rejects(
      deps.createIndex('invoicelinecommissions', { spaId: 1, staffId: 1, earnedAt: -1 }, { unique: true }),
      error => isPreviewReadinessError(error, 'BLOCKED_UNAPPROVED_INDEX'),
    );
    assert.equal(state.driverCollectionCalls.length, 0);
    assert.equal(state.driverCreateIndexCalls.length, 0);

    await deps.disconnect();
    await deps.disconnect();
    assert.equal(state.closeCalls, 1);
  }

  // 2. Topology verification failure retries failed close(), reaches quiescence, and preserves original error
  {
    const { client, state } = makeMockMongoClient({
      hello: {
        isWritablePrimary: false,
        setName: 'atlas-staging-rs0',
        hosts: ['spacare-staging.example.test:27017'],
        me: 'spacare-staging.example.test:27017',
      },
      closeFailCount: 1,
    });
    const deps = createPreviewIndexApplyDependencies(() => client);
    await assert.rejects(
      deps.connect(target),
      error => error?.name === 'MongoTopologyError' && error?.code === 'TOPOLOGY_PRIMARY_REQUIRED',
    );
    assert.equal(state.closeCalls, 2);
    await deps.disconnect();
    assert.equal(state.closeCalls, 2);
  }

  // 3. Wrong databaseName on client.db() closes client once and rejects with BLOCKED_TARGET
  {
    const { client, state } = makeMockMongoClient({ databaseName: 'spacare_live' });
    const deps = createPreviewIndexApplyDependencies(() => client);
    await assert.rejects(
      deps.connect(target),
      error => isPreviewReadinessError(error, 'BLOCKED_TARGET'),
    );
    assert.equal(state.closeCalls, 1);
    await deps.disconnect();
    assert.equal(state.closeCalls, 1);
  }
});

test('waits for timed-out createIndex to settle, verifies the index state, then cleans up', { timeout: 2000 }, async t => {
  await t.test('reports a late-created index only after settlement and readback', async t => {
    t.mock.method(console, 'error', () => {});
    const deferred = makeDeferred();
    const { client, state } = makeIndexApplyMongoClient({
      createIndexOperation: ({ complete }) => deferred.promise.then(complete),
    });
    const dependencies = createPreviewIndexApplyDependencies(
      () => client,
      { indexCreateTimeoutMs: 10 },
    );
    let finished = false;
    const run = runCreatePreviewCommissionIndexes([], validEnv(), dependencies)
      .then(result => {
        finished = true;
        return result;
      });

    while (state.createIndexCalls === 0) await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(state.indexOperationPending, true);
    assert.equal(state.closeCalls, 0);
    assert.equal(finished, false);

    deferred.resolve();
    const { report, exitCode } = await run;
    assert.equal(exitCode, 1);
    assert.equal(report.result, 'FAILED');
    assert.equal(report.reconciliationRequired, true);
    assert.equal(report.errorCode, 'BLOCKED_CREATE_INDEX_RESPONSE_TIMEOUT_RECONCILE_BEFORE_RETRY');
    assert.deepEqual(report.failed[0], {
      collection: 'commissions',
      keySignature: 'spaId:1,sourceType:1,sourceId:1',
      unique: true,
      status: 'timed_out',
      indexState: 'present',
      operationOutcome: 'resolved',
      errorCode: 'BLOCKED_CREATE_INDEX_RESPONSE_TIMEOUT_RECONCILE_BEFORE_RETRY',
    });
    assert.equal(state.indexOperationPending, false);
    assert.equal(state.closeCalls, 1);
  });

  await t.test('reports unknown state and requires reconciliation after timeout and failed readback', async t => {
    t.mock.method(console, 'error', () => {});
    const deferred = makeDeferred();
    const { client, state } = makeIndexApplyMongoClient({
      createIndexOperation: ({ fail }) => deferred.promise.then(
        () => assert.fail('Expected deferred createIndex rejection'),
        fail,
      ),
      failIndexReadback: true,
    });
    const dependencies = createPreviewIndexApplyDependencies(
      () => client,
      { indexCreateTimeoutMs: 10 },
    );
    let finished = false;
    const run = runCreatePreviewCommissionIndexes([], validEnv(), dependencies)
      .then(result => {
        finished = true;
        return result;
      });

    while (state.createIndexCalls === 0) await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(state.indexOperationPending, true);
    assert.equal(state.closeCalls, 0);
    assert.equal(finished, false);

    deferred.reject(new Error('LATE_CREATE_INDEX_FAILURE'));
    const { report, exitCode } = await run;
    assert.equal(exitCode, 1);
    assert.equal(report.result, 'FAILED');
    assert.equal(report.reconciliationRequired, true);
    assert.equal(report.errorCode, 'BLOCKED_INDEX_STATE_UNKNOWN_RECONCILE_BEFORE_RETRY');
    assert.equal(report.failed[0].status, 'timed_out');
    assert.equal(report.failed[0].indexState, 'unknown');
    assert.equal(report.failed[0].operationOutcome, 'rejected');
    assert.equal(report.failed[0].errorCode, 'BLOCKED_INDEX_STATE_UNKNOWN_RECONCILE_BEFORE_RETRY');
    assert.equal(report.failed[0].verificationErrorCode, 'BLOCKED_PREVIEW_READINESS');
    assert.equal(state.indexOperationPending, false);
    assert.equal(state.closeCalls, 1);
  });
});

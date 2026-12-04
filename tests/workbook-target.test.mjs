import test from 'node:test';
import assert from 'node:assert/strict';
import { tsImport } from 'tsx/esm/api';

const { connectWorkbookDatabase, resolveWorkbookTarget } = await tsImport('./workbook-target.ts', import.meta.url);

function workbookEnv(overrides = {}) {
  return {
    SPACARE_ENV: 'test',
    SPACARE_TARGET_DATABASE: 'spacare_test',
    SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({
      test: { database: 'spacare_test', hosts: ['127.0.0.1:27019'] },
    }),
    MONGODB_URI: 'mongodb://127.0.0.1:27019/spacare_test',
    VERCEL: '',
    VERCEL_ENV: '',
    ...overrides,
  };
}

function mockDependencies({ verified = true } = {}) {
  const state = { connects: 0, disconnects: 0, writes: 0, uri: undefined };
  const dependencies = {
    async connect(uri) {
      state.connects++;
      state.uri = uri;
      return {
        connection: {
          host: verified ? '127.0.0.1' : '127.0.0.2',
          port: 27019,
          db: { databaseName: 'spacare_test' },
        },
      };
    },
    async disconnect() { state.disconnects++; },
    verify(connection, target) {
      assert.equal(connection.db.databaseName, target.database);
      assert.equal(connection.host, target.hostname);
      assert.equal(String(connection.port), target.port);
    },
  };
  return { dependencies, state };
}

test('workbook fixtures reject unsafe targets before connect or fixture writes', async () => {
  const invalidEnvironments = [
    workbookEnv({ SPACARE_ENV: 'preview' }),
    workbookEnv({ SPACARE_TARGET_DATABASE: 'spacare_live' }),
    workbookEnv({ MONGODB_URI: 'mongodb://127.0.0.2:27019/spacare_test' }),
    workbookEnv({ MONGODB_URI: 'mongodb://127.0.0.1:27018/spacare_test' }),
    workbookEnv({ MONGODB_URI: 'mongodb://127.0.0.1:27019/spacare_live' }),
    workbookEnv({ MONGODB_URI: 'mongodb+srv://127.0.0.1/spacare_test' }),
    workbookEnv({
      SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({
        test: { database: 'spacare_test', hosts: ['127.0.0.2:27019'] },
      }),
    }),
  ];

  for (const env of invalidEnvironments) {
    const { dependencies, state } = mockDependencies();
    await assert.rejects(async () => {
      await connectWorkbookDatabase(env, dependencies);
      state.writes++;
    });
    assert.deepEqual(state, { connects: 0, disconnects: 0, writes: 0, uri: undefined });
  }
});

test('workbook fixtures continue only after the exact direct test target is verified', async () => {
  const env = workbookEnv();
  const target = resolveWorkbookTarget(env);
  assert.equal(target.environment, 'test');
  assert.equal(target.database, 'spacare_test');
  assert.equal(target.hostname, '127.0.0.1');
  assert.equal(target.port, '27019');

  const { dependencies, state } = mockDependencies();
  const client = await connectWorkbookDatabase(env, dependencies);
  assert.ok(client);
  state.writes++;
  assert.equal(state.connects, 1);
  assert.equal(state.uri, env.MONGODB_URI);
  assert.equal(state.writes, 1);
});

test('workbook fixtures disconnect and refuse writes if connected identity mismatches', async () => {
  const { dependencies, state } = mockDependencies({ verified: false });
  await assert.rejects(async () => {
    await connectWorkbookDatabase(workbookEnv(), dependencies);
    state.writes++;
  }, /did not match the authorized test target/);
  assert.equal(state.connects, 1);
  assert.equal(state.disconnects, 1);
  assert.equal(state.writes, 0);
});

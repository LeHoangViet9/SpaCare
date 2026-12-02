import test from 'node:test';
import assert from 'node:assert/strict';
import { tsImport } from 'tsx/esm/api';
const { LoginAttempt } = await tsImport('../src/lib/models.ts', import.meta.url);
const { assertLoginAttemptIndexes } = await tsImport('../src/lib/login-attempt-indexes.ts', import.meta.url);
const { assertSchemaIndexes, ensureSchemaIndexes, SchemaIndexError } = await tsImport('../src/lib/schema-indexes.ts', import.meta.url);

function indexesFromSchema() {
  return LoginAttempt.schema.indexes().map(([key, options = {}]) => ({ key, ...options }));
}

function mockCollection(t, existingIndexes) {
  const listIndexes = t.mock.method(LoginAttempt.collection, 'listIndexes', () => ({
    toArray: async () => existingIndexes,
  }));
  const createIndex = t.mock.method(LoginAttempt.collection, 'createIndex', async () => 'created');
  return { listIndexes, createIndex };
}

test('LoginAttempt declares unique key and expiring TTL indexes, and setup creates missing indexes additively', async t => {
  const { createIndex } = mockCollection(t, []);
  const [unique, ttl] = LoginAttempt.schema.indexes();
  assert.deepEqual(unique[0], { key: 1 });
  assert.equal(unique[1].unique, true);
  assert.deepEqual(ttl[0], { expiresAt: 1 });
  assert.equal(ttl[1].expireAfterSeconds, 0);

  await ensureSchemaIndexes(LoginAttempt);
  assert.equal(createIndex.mock.callCount(), 2);
  assert.deepEqual(createIndex.mock.calls.map(call => call.arguments[0]), [unique[0], ttl[0]]);
});

test('index setup skips matching existing definitions without creating duplicates', async t => {
  const { createIndex } = mockCollection(t, indexesFromSchema());
  await ensureSchemaIndexes(LoginAttempt);
  assert.equal(createIndex.mock.callCount(), 0);
});

test('index setup refuses mismatched existing index options without replacing the index', async t => {
  const { createIndex } = mockCollection(t, [{ key: { key: 1 }, name: 'key_1' }]);
  await assert.rejects(ensureSchemaIndexes(LoginAttempt), SchemaIndexError);
  assert.equal(createIndex.mock.callCount(), 0);
});

test('index setup refuses duplicate existing definitions', async t => {
  const { createIndex } = mockCollection(t, [
    { key: { key: 1 }, name: 'key_1', unique: true },
    { key: { key: 1 }, name: 'duplicate_key_1', unique: true },
  ]);
  await assert.rejects(ensureSchemaIndexes(LoginAttempt), SchemaIndexError);
  assert.equal(createIndex.mock.callCount(), 0);
});

test('index creation and verification failures are explicit; login gate fails closed', async t => {
  const brokenCreate = t.mock.method(LoginAttempt.collection, 'createIndex', async () => { throw new Error('driver detail'); });
  t.mock.method(LoginAttempt.collection, 'listIndexes', () => ({ toArray: async () => [] }));
  await assert.rejects(ensureSchemaIndexes(LoginAttempt), SchemaIndexError);
  assert.equal(brokenCreate.mock.callCount(), 1);
  await assert.rejects(assertSchemaIndexes(LoginAttempt), SchemaIndexError);
  await assert.rejects(assertLoginAttemptIndexes(), error => error.status === 503);
});

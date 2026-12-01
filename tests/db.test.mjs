import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { tsImport } from 'tsx/esm/api';

const { connect, databaseErrorCode, DatabaseUnavailableError, failure } = await tsImport('./db-fixture.ts', import.meta.url);

test('database failures are classified without exposing driver credentials', async t => {
  const secret = 'mongodb://private-user:private-password@private-host/spacare';
  assert.equal(databaseErrorCode({ code: 18, message: secret }), 'DB_AUTH_FAILED');
  assert.equal(databaseErrorCode({ code: 'ETIMEOUT', message: `querySrv ${secret}` }), 'DB_DNS_FAILED');
  assert.equal(databaseErrorCode({ name: 'MongoParseError', message: secret }), 'DB_CONFIG_INVALID');
  assert.equal(databaseErrorCode(new Error(secret)), 'DB_CONNECTION_FAILED');
  const log = t.mock.method(console, 'error', () => {});
  const response = failure(new DatabaseUnavailableError('DB_DNS_FAILED'));
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await response.json()).code, 'DB_DNS_FAILED');
  const record = JSON.parse(log.mock.calls[0].arguments[0]);
  assert.equal(record.code, 'DB_DNS_FAILED');
  assert.equal(record.level, 'error');
  assert.equal(record.requestId, response.headers.get('x-request-id'));
  assert.ok(!JSON.stringify(record).includes(secret));
});

test('connection shares in-flight work, retries failures and reconnects after a settled promise', async t => {
  const originalUri = process.env.MONGODB_URI;
  const originalState = mongoose.connection.readyState;
  mongoose.connection.readyState = 0;
  let release;
  const driver = t.mock.method(mongoose, 'connect', () => new Promise(resolve => { release = resolve; }));
  try {
    delete process.env.MONGODB_URI;
    await assert.rejects(connect(), e => e.code === 'DB_CONFIG_MISSING');
    assert.equal(driver.mock.callCount(), 0);
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/spacare_test';
    const first = connect(), concurrent = connect();
    assert.equal(driver.mock.callCount(), 1);
    release(mongoose);
    await Promise.all([first, concurrent]);
    // A lost connection must not reuse the previous successful attempt.
    driver.mock.mockImplementation(() => Promise.reject({ code: 18, message: 'secret-driver-message' }));
    await assert.rejects(connect(), e => e.code === 'DB_AUTH_FAILED' && !e.message.includes('secret-driver-message'));
    assert.equal(driver.mock.callCount(), 2);
    driver.mock.mockImplementation(() => Promise.resolve(mongoose));
    await connect();
    assert.equal(driver.mock.callCount(), 3);
    mongoose.connection.readyState = 1;
    await connect();
    assert.equal(driver.mock.callCount(), 3);
  } finally {
    mongoose.connection.readyState = originalState;
    if (originalUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = originalUri;
  }
});

test('temporary DB target log is Preview-only, after successful connection, with exactly two safe fields', async t => {
  const saved = { uri: process.env.MONGODB_URI, env: process.env.VERCEL_ENV, state: mongoose.connection.readyState };
  const logs = t.mock.method(console, 'info', () => {});
  let resolveConnection;
  const connected = { connection: { host: 'actual-node.example.test', db: { databaseName: 'spacare_preview' } } };
  const driver = t.mock.method(mongoose, 'connect', () => new Promise(resolve => { resolveConnection = resolve; }));
  try {
    mongoose.connection.readyState = 0;
    process.env.MONGODB_URI = 'mongodb://secret-user:secret-password@configured.example.test/configured_db';
    process.env.VERCEL_ENV = 'preview';
    const first = connect(), concurrent = connect();
    assert.equal(logs.mock.callCount(), 0);
    resolveConnection(connected);
    await Promise.all([first, concurrent]);
    assert.equal(logs.mock.callCount(), 1);
    assert.deepEqual(logs.mock.calls[0].arguments, [JSON.stringify({ hostname: 'actual-node.example.test', database: 'spacare_preview' })]);
    driver.mock.mockImplementation(() => Promise.reject(new Error('secret-driver-message')));
    await assert.rejects(connect(), e => e.code === 'DB_CONNECTION_FAILED');
    assert.equal(logs.mock.callCount(), 1);
    driver.mock.mockImplementation(() => Promise.resolve(connected));
    for (const env of ['production', 'development', undefined]) {
      if (env === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = env;
      await connect();
    }
    assert.equal(logs.mock.callCount(), 1);
    process.env.VERCEL_ENV = 'preview';
    logs.mock.mockImplementation(() => { throw new Error('unavailable log sink'); });
    assert.equal(await connect(), connected);
  } finally {
    mongoose.connection.readyState = saved.state;
    if (saved.uri === undefined) delete process.env.MONGODB_URI; else process.env.MONGODB_URI = saved.uri;
    if (saved.env === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = saved.env;
  }
});

test('HTTP errors never log raw secrets and classify expected rejections', async t => {
  const errors = t.mock.method(console, 'error', () => {});
  const warnings = t.mock.method(console, 'warn', () => {});
  const secret = 'mongodb://private-user:private-password@private-host/spacare';
  const response = failure(new Error(secret));
  assert.equal(response.status, 500);
  assert.equal(JSON.parse(errors.mock.calls[0].arguments[0]).code, 'UNEXPECTED_ERROR');
  assert.ok(!JSON.stringify(errors.mock.calls).includes(secret));
  assert.ok(!(await response.text()).includes(secret));
  const duplicate = failure({ code: 11000, message: secret, keyValue: { email: secret } });
  assert.equal(duplicate.status, 409);
  assert.equal(JSON.parse(warnings.mock.calls[0].arguments[0]).code, 'DUPLICATE_KEY');
  assert.ok(!JSON.stringify(warnings.mock.calls).includes(secret));
});

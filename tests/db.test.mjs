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
  const saved = Object.fromEntries(['MONGODB_URI', 'SPACARE_ENV', 'SPACARE_TARGET_DATABASE', 'SPACARE_MONGODB_ALLOWED_HOSTS', 'SPACARE_MONGODB_PRODUCTION_HOSTS', 'SPACARE_MONGODB_REPLICA_SET', 'VERCEL', 'VERCEL_ENV']
    .map(key => [key, process.env[key]]));
  const originalState = mongoose.connection.readyState;
  mongoose.connection.readyState = 0;
  let release;
  const driver = t.mock.method(mongoose, 'connect', () => new Promise(resolve => { release = resolve; }));
  try {
    delete process.env.MONGODB_URI;
    await assert.rejects(connect(), e => e.code === 'DB_CONFIG_MISSING');
    assert.equal(driver.mock.callCount(), 0);
    Object.assign(process.env, {
      SPACARE_ENV: 'test',
      SPACARE_TARGET_DATABASE: 'spacare_test',
      SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({ test: { database: 'spacare_test', hosts: ['127.0.0.1:1'] } }),
      SPACARE_MONGODB_REPLICA_SET: 'rs0',
    });
    process.env.VERCEL = '';
    process.env.VERCEL_ENV = '';
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/spacare_test';
    const first = connect(), concurrent = connect();
    assert.equal(driver.mock.callCount(), 1);
    const connected = {
      connection: {
        host: '127.0.0.1',
        port: 1,
        db: {
          databaseName: 'spacare_test',
          admin: () => ({ command: async () => ({ isWritablePrimary: true, setName: 'rs0', hosts: ['127.0.0.1:1'] }) }),
        },
      },
    };
    release(connected);
    await Promise.all([first, concurrent]);
    // A lost connection must not reuse the previous successful attempt.
    driver.mock.mockImplementation(() => Promise.reject({ code: 18, message: 'secret-driver-message' }));
    await assert.rejects(connect(), e => e.code === 'DB_AUTH_FAILED' && !e.message.includes('secret-driver-message'));
    assert.equal(driver.mock.callCount(), 2);
    driver.mock.mockImplementation(() => Promise.resolve(connected));
    await connect();
    assert.equal(driver.mock.callCount(), 3);
  } finally {
    mongoose.connection.readyState = originalState;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('temporary DB target log is Preview-only, after successful connection, with exactly two safe fields', async t => {
  const saved = Object.fromEntries(['MONGODB_URI', 'SPACARE_ENV', 'SPACARE_TARGET_DATABASE', 'SPACARE_MONGODB_ALLOWED_HOSTS', 'SPACARE_MONGODB_PRODUCTION_HOSTS', 'SPACARE_MONGODB_REPLICA_SET', 'VERCEL', 'VERCEL_ENV']
    .map(key => [key, process.env[key]]));
  const originalState = mongoose.connection.readyState;
  const logs = t.mock.method(console, 'info', () => {});
  let resolveConnection;
  const connected = {
    connection: {
      host: 'actual-node.example.test',
      db: {
        databaseName: 'spacare_preview',
        admin: () => ({ command: async () => ({ isWritablePrimary: true, setName: 'rs0', hosts: ['actual-node.example.test:27017'] }) }),
      },
    },
  };
  const driver = t.mock.method(mongoose, 'connect', () => new Promise(resolve => { resolveConnection = resolve; }));
  try {
    mongoose.connection.readyState = 0;
    process.env.MONGODB_URI = 'mongodb+srv://secret-user:secret-password@configured.example.test/spacare_preview';
    process.env.SPACARE_ENV = 'preview';
    process.env.SPACARE_TARGET_DATABASE = 'spacare_preview';
    process.env.SPACARE_MONGODB_ALLOWED_HOSTS = JSON.stringify({
      preview: { database: 'spacare_preview', hosts: ['configured.example.test', 'actual-node.example.test'] },
      production: { database: 'spacare_live', hosts: ['production.example.test'] },
    });
    process.env.SPACARE_MONGODB_PRODUCTION_HOSTS = JSON.stringify(['production.example.test']);
    process.env.SPACARE_MONGODB_REPLICA_SET = 'rs0';
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'preview';
    const first = connect(), concurrent = connect();
    assert.equal(logs.mock.callCount(), 0);
    resolveConnection(connected);
    await Promise.all([first, concurrent]);
    assert.equal(logs.mock.callCount(), 1);
    assert.deepEqual(logs.mock.calls[0].arguments, [JSON.stringify({ hostname: 'actual-node.example.test', database: 'spacare_preview' })]);
  } finally {
    mongoose.connection.readyState = originalState;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('a pending pool cannot be reused for a different configured database target', async t => {
  const keys = ['MONGODB_URI', 'SPACARE_ENV', 'SPACARE_TARGET_DATABASE', 'SPACARE_MONGODB_ALLOWED_HOSTS', 'SPACARE_MONGODB_PRODUCTION_HOSTS', 'SPACARE_MONGODB_REPLICA_SET', 'VERCEL', 'VERCEL_ENV'];
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const originalState = mongoose.connection.readyState;
  mongoose.connection.readyState = 0;
  let release;
  const driver = t.mock.method(mongoose, 'connect', () => new Promise(resolve => { release = resolve; }));
  try {
    Object.assign(process.env, {
      SPACARE_ENV: 'test',
      SPACARE_TARGET_DATABASE: 'spacare_test',
      SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({
        test: { database: 'spacare_test', hosts: ['127.0.0.1:27019'] },
        preview: { database: 'spacare_preview', hosts: ['preview.example.test'] },
        production: { database: 'spacare_live', hosts: ['production.example.test'] },
      }),
      SPACARE_MONGODB_REPLICA_SET: 'rs0',
      MONGODB_URI: 'mongodb://127.0.0.1:27019/spacare_test',
      VERCEL: '',
      VERCEL_ENV: '',
    });
    const pending = connect();
    process.env.SPACARE_ENV = 'production';
    process.env.SPACARE_TARGET_DATABASE = 'spacare_live';
    process.env.MONGODB_URI = 'mongodb+srv://production.example.test/spacare_live';
    await assert.rejects(connect(), error => error.code === 'DB_CONFIG_INVALID');
    assert.equal(driver.mock.callCount(), 1);
    release({
      connection: {
        host: '127.0.0.1',
        port: 27019,
        db: {
          databaseName: 'spacare_test',
          admin: () => ({ command: async () => ({ isWritablePrimary: true, setName: 'rs0', hosts: ['127.0.0.1:27019'] }) }),
        },
      },
    });
    await pending;
  } finally {
    mongoose.connection.readyState = originalState;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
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

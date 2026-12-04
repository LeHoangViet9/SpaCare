import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mock } from 'node:test';
import mongoose from 'mongoose';

mock.module('next/headers', {
  namedExports: { cookies: async () => ({ set: () => {}, get: () => undefined }) },
});

const { POST } = await import('../src/app/api/auth/login/route');
const { connect, DatabaseUnavailableError } = await import('../src/lib/db');
const { resolveMongoTarget, MongoTargetConfigError, MongoTopologyError } = await import('../src/lib/mongo-target.js');
const { getDatabaseConfigDiagnostic } = await import('../src/lib/logger');

const ENV_KEYS = [
  'MONGODB_URI',
  'SPACARE_ENV',
  'SPACARE_TARGET_DATABASE',
  'SPACARE_MONGODB_ALLOWED_HOSTS',
  'SPACARE_MONGODB_PRODUCTION_HOSTS',
  'SPACARE_MONGODB_REPLICA_SET',
  'VERCEL',
  'VERCEL_ENV',
  'VERCEL_URL',
  'APP_ORIGIN',
  'SPACARE_WRITE_FREEZE',
] as const;

const savedEnv = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]));
type MutableConnection = {
  readyState: number;
  host: string;
  port: number;
  db: typeof mongoose.connection.db;
  getClient: typeof mongoose.connection.getClient;
  emit: (event: string) => void;
};
const conn = mongoose.connection as unknown as MutableConnection;
const originalReadyState = conn.readyState;
const originalHost = conn.host;
const originalPort = conn.port;
const originalDb = conn.db;
const originalGetClient = conn.getClient;

const secretUser = 'diag-secret-user';
const secretPass = 'diag-secret-password-999';
const previewHost = 'preview-cluster.example.test';
const previewShard0 = 'preview-shard-00-00.example.test';
const previewShard1 = 'preview-shard-00-01.example.test';
const prodHost = 'prod-cluster.example.test';
const previewDb = 'spacare_preview_diag';
const prodDb = 'spacare_live_diag';
const replicaSetName = 'atlas-diag-rs0';
const previewUri = `mongodb+srv://${secretUser}:${secretPass}@${previewHost}/${previewDb}`;

const validAllowlist = JSON.stringify({
  preview: {
    database: previewDb,
    hosts: [previewHost, previewShard0, previewShard1],
  },
  production: {
    database: prodDb,
    hosts: [prodHost],
  },
});

function setPreviewEnv(overrides: Record<string, string | undefined> = {}) {
  const next: Record<string, string | undefined> = {
    SPACARE_WRITE_FREEZE: 'OFF',
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    VERCEL_URL: 'spacare-diag-preview.vercel.app',
    APP_ORIGIN: 'https://spacare-diag-preview.vercel.app',
    SPACARE_ENV: 'preview',
    SPACARE_TARGET_DATABASE: previewDb,
    SPACARE_MONGODB_ALLOWED_HOSTS: validAllowlist,
    SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify([prodHost]),
    SPACARE_MONGODB_REPLICA_SET: replicaSetName,
    MONGODB_URI: previewUri,
    ...overrides,
  };
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

const logs: string[] = [];
const consoleErrorMock = mock.method(console, 'error', (...args: unknown[]) => {
  logs.push(args.map(a => String(a)).join(' '));
});
const consoleWarnMock = mock.method(console, 'warn', (...args: unknown[]) => {
  logs.push(args.map(a => String(a)).join(' '));
});
const consoleInfoMock = mock.method(console, 'info', (...args: unknown[]) => {
  logs.push(args.map(a => String(a)).join(' '));
});

const connectMock = mock.method(mongoose, 'connect', async () => mongoose);
const disconnectMock = mock.method(mongoose, 'disconnect', async () => {
  conn.readyState = 0;
  conn.emit('disconnected');
});

function loginRequest() {
  return POST(new Request('https://spacare-diag-preview.vercel.app/api/auth/login', {
    method: 'POST',
    headers: {
      origin: 'https://spacare-diag-preview.vercel.app',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ identifier: 'owner.diag@example.test', password: 'synthetic-password-123' }),
  }));
}

function assertNoSensitiveData(rawLogs: string[], responseText: string) {
  const sensitiveValues = [
    secretUser,
    secretPass,
    previewUri,
    previewHost,
    previewShard0,
    previewShard1,
    prodHost,
    previewDb,
    prodDb,
    replicaSetName,
    'owner.diag@example.test',
    'synthetic-password-123',
    validAllowlist,
  ];
  const combined = `${rawLogs.join('\n')}\n${responseText}`;
  for (const secret of sensitiveValues) {
    assert.ok(!combined.includes(secret), `Sensitive value leaked: ${secret}`);
  }
}

function assertLoginDiagnostic({
  response,
  body,
  expectedDiagnosticCode,
  expectedStage,
  expectedExceptionName,
}: {
  response: Response;
  body: Record<string, unknown>;
  expectedDiagnosticCode: string;
  expectedStage: string;
  expectedExceptionName: string;
}) {
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const headerRequestId = response.headers.get('X-Request-Id');
  assert.ok(headerRequestId);
  assert.deepEqual(body, {
    error: 'Không thể kết nối cơ sở dữ liệu. Vui lòng báo chủ spa kiểm tra cấu hình máy chủ.',
    code: 'DB_CONFIG_INVALID',
  });
  assert.equal('diagnosticCode' in body, false);

  const parsed = logs.map(line => JSON.parse(line) as Record<string, unknown>);
  const failedRecords = parsed.filter(r => r.event === 'request.failed');
  const diagnosticRecords = parsed.filter(r => r.event === 'db.config.diagnostic');
  assert.equal(failedRecords.length, 1);
  assert.equal(diagnosticRecords.length, 1);

  const failed = failedRecords[0];
  const diag = diagnosticRecords[0];
  assert.equal(failed.requestId, headerRequestId);
  assert.equal(diag.requestId, failed.requestId);
  assert.equal(diag.action, 'loginConnect');
  assert.equal(diag.code, 'DB_CONFIG_INVALID');
  assert.equal(diag.diagnosticCode, expectedDiagnosticCode);
  assert.equal(diag.stage, expectedStage);
  assert.equal(diag.exceptionName, expectedExceptionName);
  assert.equal(typeof diag.durationMs, 'number');
  if (diag.readyState !== undefined) {
    assert.equal(typeof diag.readyState, 'number');
  }
  assertNoSensitiveData(logs, JSON.stringify(body));
}

try {
  // 1. resolveMongoTarget branches produce specific MongoTargetConfigError codes & login diagnostics.
  const preConnectCases: Array<{
    name: string;
    env: Record<string, string | undefined>;
    diagnosticCode: string;
  }> = [
    { name: 'invalid SPACARE_ENV', env: { SPACARE_ENV: 'staging' }, diagnosticCode: 'PRE_CONNECT_SPACARE_ENV_INVALID' },
    { name: 'VERCEL_ENV mismatch', env: { VERCEL_ENV: 'production' }, diagnosticCode: 'PRE_CONNECT_VERCEL_ENV_INVALID' },
    { name: 'PRODUCTION_HOSTS missing/invalid', env: { SPACARE_MONGODB_PRODUCTION_HOSTS: '[]' }, diagnosticCode: 'PRE_CONNECT_PRODUCTION_HOSTS_INVALID' },
    { name: 'ALLOWLIST invalid JSON', env: { SPACARE_MONGODB_ALLOWED_HOSTS: '{invalid' }, diagnosticCode: 'PRE_CONNECT_ALLOWLIST_INVALID' },
    {
      name: 'ALLOWLIST missing preview target',
      env: { SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({ production: { database: prodDb, hosts: [prodHost] } }) },
      diagnosticCode: 'PRE_CONNECT_ALLOWLIST_TARGET_MISSING',
    },
    { name: 'DATABASE_MISMATCH', env: { SPACARE_TARGET_DATABASE: 'other_db' }, diagnosticCode: 'PRE_CONNECT_DATABASE_MISMATCH' },
    {
      name: 'PRODUCTION_ALLOWLIST_INVALID',
      env: { SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({ preview: { database: previewDb, hosts: [previewHost] } }) },
      diagnosticCode: 'PRE_CONNECT_PRODUCTION_ALLOWLIST_INVALID',
    },
    { name: 'URI_INVALID', env: { MONGODB_URI: `https://${secretUser}:${secretPass}@${previewHost}/${previewDb}` }, diagnosticCode: 'PRE_CONNECT_URI_INVALID' },
    { name: 'URI_DATABASE_MISMATCH', env: { MONGODB_URI: `mongodb+srv://${secretUser}:${secretPass}@${previewHost}/${prodDb}` }, diagnosticCode: 'PRE_CONNECT_URI_DATABASE_MISMATCH' },
    {
      name: 'REPLICA_SET_CONFIG_MISMATCH',
      env: { MONGODB_URI: `${previewUri}?replicaSet=other-rs0` },
      diagnosticCode: 'PRE_CONNECT_REPLICA_SET_CONFIG_MISMATCH',
    },
    {
      name: 'URI_HOST_PRODUCTION_REJECTED',
      env: { MONGODB_URI: `mongodb+srv://${secretUser}:${secretPass}@${prodHost}/${previewDb}` },
      diagnosticCode: 'PRE_CONNECT_URI_HOST_PRODUCTION_REJECTED',
    },
    {
      name: 'URI_HOST_NOT_ALLOWED',
      env: { MONGODB_URI: `mongodb+srv://${secretUser}:${secretPass}@unlisted.example.test/${previewDb}` },
      diagnosticCode: 'PRE_CONNECT_URI_HOST_NOT_ALLOWED',
    },
  ];

  for (const testCase of preConnectCases) {
    logs.length = 0;
    conn.readyState = 0;
    setPreviewEnv(testCase.env);

    assert.throws(
      () => resolveMongoTarget(process.env),
      err => err instanceof MongoTargetConfigError && (err as { code?: string }).code === testCase.diagnosticCode,
      `resolveMongoTarget code check failed for ${testCase.name}`,
    );

    const response = await loginRequest();
    const body = (await response.json()) as Record<string, unknown>;
    assertLoginDiagnostic({
      response,
      body,
      expectedDiagnosticCode: testCase.diagnosticCode,
      expectedStage: 'pre_connect',
      expectedExceptionName: 'MongoTargetConfigError',
    });
  }
  assert.equal(connectMock.mock.callCount(), 0, 'Pre-connect failures must never invoke mongoose.connect');

  // 2. MongoParseError from driver -> MONGO_PARSE_ERROR
  logs.length = 0;
  conn.readyState = 0;
  setPreviewEnv();
  connectMock.mock.mockImplementation(async () => {
    throw Object.assign(new Error(`Invalid scheme in ${previewUri}`), { name: 'MongoParseError' });
  });
  {
    const response = await loginRequest();
    const body = (await response.json()) as Record<string, unknown>;
    assertLoginDiagnostic({
      response,
      body,
      expectedDiagnosticCode: 'MONGO_PARSE_ERROR',
      expectedStage: 'connecting',
      expectedExceptionName: 'MongoParseError',
    });
  }

  // 3. MongoTopologyError keeps its exact original code across topology branches
  const topologyCases: Array<{ hello: Record<string, unknown>; expectedCode: string }> = [
    {
      hello: { isWritablePrimary: true, setName: 'wrong-rs0', hosts: [`${previewShard0}:27017`], me: `${previewShard0}:27017` },
      expectedCode: 'TOPOLOGY_REPLICA_SET_MISMATCH',
    },
    {
      hello: { isWritablePrimary: false, setName: replicaSetName, hosts: [`${previewShard0}:27017`], me: `${previewShard0}:27017` },
      expectedCode: 'TOPOLOGY_PRIMARY_REQUIRED',
    },
    {
      hello: { isWritablePrimary: true, setName: replicaSetName, hosts: [`${previewShard0}:27017`, 'rogue-shard.example.test:27017'], me: `${previewShard0}:27017` },
      expectedCode: 'TOPOLOGY_MEMBER_REJECTED',
    },
    {
      hello: { isWritablePrimary: true, setName: replicaSetName, hosts: [`${previewShard0}:27017`, `${prodHost}:27017`], me: `${previewShard0}:27017` },
      expectedCode: 'TOPOLOGY_PRODUCTION_MEMBER_REJECTED',
    },
  ];

  for (const tc of topologyCases) {
    logs.length = 0;
    conn.readyState = 0;
    setPreviewEnv();
    connectMock.mock.mockImplementation(async () => {
      conn.readyState = 1;
      conn.host = previewShard0;
      conn.port = 27017;
      conn.db = {
        databaseName: previewDb,
        admin: () => ({ command: async () => tc.hello }),
      } as unknown as typeof mongoose.connection.db;
      conn.getClient = () => new EventEmitter() as unknown as ReturnType<typeof mongoose.connection.getClient>;
      return mongoose;
    });

    const response = await loginRequest();
    const body = (await response.json()) as Record<string, unknown>;
    assertLoginDiagnostic({
      response,
      body,
      expectedDiagnosticCode: tc.expectedCode,
      expectedStage: 'topology',
      expectedExceptionName: 'MongoTopologyError',
    });
  }

  // 3b. Missing replicaSet -> TOPOLOGY_REPLICA_SET_REQUIRED (post-connect topology)
  logs.length = 0;
  conn.readyState = 0;
  setPreviewEnv({ SPACARE_MONGODB_REPLICA_SET: undefined });
  connectMock.mock.mockImplementation(async () => {
    conn.readyState = 1;
    conn.host = previewShard0;
    conn.db = {
      databaseName: previewDb,
      admin: () => ({ command: async () => ({ isWritablePrimary: true, setName: replicaSetName, hosts: [`${previewShard0}:27017`] }) }),
    } as unknown as typeof mongoose.connection.db;
    return mongoose;
  });
  {
    const response = await loginRequest();
    const body = (await response.json()) as Record<string, unknown>;
    assertLoginDiagnostic({
      response,
      body,
      expectedDiagnosticCode: 'TOPOLOGY_REPLICA_SET_REQUIRED',
      expectedStage: 'topology',
      expectedExceptionName: 'MongoTopologyError',
    });
  }

  // 3c. Post-connect database mismatch -> CONNECTED_TARGET_MISMATCH
  logs.length = 0;
  conn.readyState = 0;
  setPreviewEnv();
  connectMock.mock.mockImplementation(async () => {
    conn.readyState = 1;
    conn.host = previewShard0;
    conn.db = {
      databaseName: prodDb,
      admin: () => ({ command: async () => ({ isWritablePrimary: true, setName: replicaSetName, hosts: [`${previewShard0}:27017`] }) }),
    } as unknown as typeof mongoose.connection.db;
    return mongoose;
  });
  {
    const response = await loginRequest();
    const body = (await response.json()) as Record<string, unknown>;
    assertLoginDiagnostic({
      response,
      body,
      expectedDiagnosticCode: 'CONNECTED_TARGET_MISMATCH',
      expectedStage: 'post_connect',
      expectedExceptionName: 'MongoTargetConfigError',
    });
  }

  // 4a. CONNECTION_STATE_INVALID when readyState !== 0 without pending
  logs.length = 0;
  setPreviewEnv();
  conn.readyState = 2;
  {
    const response = await loginRequest();
    const body = (await response.json()) as Record<string, unknown>;
    assertLoginDiagnostic({
      response,
      body,
      expectedDiagnosticCode: 'CONNECTION_STATE_INVALID',
      expectedStage: 'pre_connect',
      expectedExceptionName: 'DatabaseUnavailableError',
    });
  }

  // 4b. CONNECTION_TARGET_CHANGED when readyState === 1 for a different target fingerprint
  logs.length = 0;
  conn.readyState = 0;
  setPreviewEnv();
  const mongoClient = new EventEmitter();
  connectMock.mock.mockImplementation(async () => {
    conn.readyState = 1;
    conn.host = previewShard0;
    conn.db = {
      databaseName: previewDb,
      admin: () => ({ command: async () => ({ isWritablePrimary: true, setName: replicaSetName, hosts: [`${previewShard0}:27017`] }) }),
    } as unknown as typeof mongoose.connection.db;
    conn.getClient = () => mongoClient as unknown as ReturnType<typeof mongoose.connection.getClient>;
    return mongoose;
  });
  await connect();
  logs.length = 0;
  setPreviewEnv({ MONGODB_URI: `mongodb+srv://${secretUser}:${secretPass}@${previewShard0}/${previewDb}` });
  {
    const response = await loginRequest();
    const body = (await response.json()) as Record<string, unknown>;
    assertLoginDiagnostic({
      response,
      body,
      expectedDiagnosticCode: 'CONNECTION_TARGET_CHANGED',
      expectedStage: 'pre_connect',
      expectedExceptionName: 'MongoTargetConfigError',
    });
  }

  // 4c. CONNECTION_PENDING_MISMATCH when another target connect is already pending
  logs.length = 0;
  conn.readyState = 0;
  setPreviewEnv();
  let releasePending!: (value: typeof mongoose) => void;
  connectMock.mock.mockImplementation(() => new Promise<typeof mongoose>(resolve => { releasePending = resolve; }));
  const inFlight = connect();
  setPreviewEnv({ MONGODB_URI: `mongodb+srv://${secretUser}:${secretPass}@${previewShard0}/${previewDb}` });
  {
    const response = await loginRequest();
    const body = (await response.json()) as Record<string, unknown>;
    assertLoginDiagnostic({
      response,
      body,
      expectedDiagnosticCode: 'CONNECTION_PENDING_MISMATCH',
      expectedStage: 'connecting',
      expectedExceptionName: 'DatabaseUnavailableError',
    });
  }
  conn.readyState = 1;
  conn.host = previewShard0;
  conn.db = {
    databaseName: previewDb,
    admin: () => ({ command: async () => ({ isWritablePrimary: true, setName: replicaSetName, hosts: [`${previewShard0}:27017`] }) }),
  } as unknown as typeof mongoose.connection.db;
  releasePending(mongoose);
  await inFlight;
  await mongoose.disconnect();

  // 5. WeakMap preserves metadata across rethrows and throws inside logger do not alter 503 response
  conn.readyState = 0;
  setPreviewEnv({ SPACARE_ENV: 'invalid-env' });
  let capturedError: unknown;
  try {
    await connect();
    assert.fail('Expected connect() to reject');
  } catch (err) {
    capturedError = err;
  }
  assert.ok(capturedError instanceof DatabaseUnavailableError);
  assert.equal(capturedError.code, 'DB_CONFIG_INVALID');
  assert.deepEqual(getDatabaseConfigDiagnostic(capturedError), {
    diagnosticCode: 'PRE_CONNECT_SPACARE_ENV_INVALID',
    stage: 'pre_connect',
    exceptionName: 'MongoTargetConfigError',
    readyState: 0,
  });

  consoleErrorMock.mock.mockImplementation(() => {
    throw new Error('console sink failure');
  });
  const responseOnLoggerCrash = await loginRequest();
  assert.equal(responseOnLoggerCrash.status, 503);
  assert.equal(responseOnLoggerCrash.headers.get('Cache-Control'), 'no-store');
  assert.ok(responseOnLoggerCrash.headers.get('X-Request-Id'));
  assert.deepEqual(await responseOnLoggerCrash.json(), {
    error: 'Không thể kết nối cơ sở dữ liệu. Vui lòng báo chủ spa kiểm tra cấu hình máy chủ.',
    code: 'DB_CONFIG_INVALID',
  });
  assert.equal(MongoTopologyError.name, 'MongoTopologyError');
} finally {
  consoleErrorMock.mock.restore();
  consoleWarnMock.mock.restore();
  consoleInfoMock.mock.restore();
  connectMock.mock.restore();
  disconnectMock.mock.restore();
  conn.readyState = originalReadyState;
  conn.host = originalHost;
  conn.port = originalPort;
  conn.db = originalDb;
  conn.getClient = originalGetClient;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

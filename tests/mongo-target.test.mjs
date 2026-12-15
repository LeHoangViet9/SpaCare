import test from 'node:test';
import assert from 'node:assert/strict';
import { tsImport } from 'tsx/esm/api';
import { MongoTargetConfigError, resolveMongoTarget, assertConnectedMongoTarget } from '../src/lib/mongo-target.js';
const { runPlatformAdminSetup } = await tsImport('../scripts/setup-platform-admin.ts', import.meta.url);

const allowlist = JSON.stringify({
  preview: { database: 'spacare_preview', hosts: ['preview.example.test'] },
  production: { database: 'spacare_live', hosts: ['production.example.test'] },
});

function previewEnv(overrides = {}) {
  return {
    SPACARE_ENV: 'preview',
    SPACARE_TARGET_DATABASE: 'spacare_preview',
    SPACARE_MONGODB_ALLOWED_HOSTS: allowlist,
    SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify(['production.example.test']),
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    MONGODB_URI: 'mongodb+srv://preview.example.test/spacare_preview?retryWrites=true',
    ...overrides,
  };
}

test('Mongo target requires exact Preview host and database plus an independent Production mapping', () => {
  const target = resolveMongoTarget(previewEnv());
  assert.equal(target.environment, 'preview');
  assert.equal(target.database, 'spacare_preview');
  assert.equal(target.hostname, 'preview.example.test');

  for (const env of [
    previewEnv({ MONGODB_URI: 'mongodb+srv://other.mongodb.net/spacare_preview' }),
    previewEnv({ MONGODB_URI: 'mongodb+srv://spacare-staging.vufhaa2.mongodb.net/spacare_live' }),
    previewEnv({ SPACARE_TARGET_DATABASE: 'spacare_live' }),
    previewEnv({ SPACARE_MONGODB_ALLOWED_HOSTS: '' }),
    previewEnv({ MONGODB_URI: 'not-a-mongodb-uri' }),
    previewEnv({ MONGODB_URI: '' }),
    previewEnv({ SPACARE_ENV: '' }),
    previewEnv({ SPACARE_MONGODB_PRODUCTION_HOSTS: undefined }),
    previewEnv({ SPACARE_MONGODB_PRODUCTION_HOSTS: '' }),
    previewEnv({ SPACARE_MONGODB_PRODUCTION_HOSTS: 'not-json' }),
    previewEnv({ SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify(['*.example.test']) }),
    previewEnv({ SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify(['production.example.test:27017']) }),
    previewEnv({ VERCEL_ENV: 'production' }),
    previewEnv({
      SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({
        preview: { database: 'spacare_preview', hosts: ['preview.example.test'] },
        production: { database: 'spacare_preview', hosts: ['preview.example.test'] },
      }),
    }),
  ]) assert.throws(() => resolveMongoTarget(env));
});

test('database mismatch diagnostic only logs safe comparison metadata and preserves the error code', () => {
  const records = [];
  const originalError = console.error;
  console.error = message => records.push(String(message));
  try {
    assert.throws(
      () => resolveMongoTarget(previewEnv({
        SPACARE_TARGET_DATABASE: 'sensitive_expected_database',
        MONGODB_URI: 'mongodb+srv://diagnostic-host-marker.example.test/spacare_preview',
      })),
      error => error instanceof MongoTargetConfigError && error.code === 'PRE_CONNECT_DATABASE_MISMATCH',
    );
  } finally {
    console.error = originalError;
  }

  assert.equal(records.length, 1);
  assert.deepEqual(JSON.parse(records[0]), {
    event: 'mongo.database_mismatch',
    environment: 'preview',
    targetDatabaseExists: true,
    expectedDatabaseExists: true,
    databaseMatch: false,
  });
});

test('canonical Preview database path accepts query strings', () => {
  const target = resolveMongoTarget(previewEnv({
    MONGODB_URI: 'mongodb+srv://preview.example.test/spacare_preview?retryWrites=true&appName=preview-marker',
  }));
  assert.equal(target.database, 'spacare_preview');
});

test('URI database mismatch diagnostic reports exact path checks without exposing URI data', () => {
  const cases = [
    {
      uri: 'mongodb+srv://preview.example.test/spacare%5Fpreview?query-marker=hidden',
      expected: {
        pathExists: true, pathCanonical: false, uriDatabaseMatchesTarget: true,
        uriDatabaseLength: 15, targetDatabaseLength: 15,
        uriDatabaseMatchesTargetIgnoringCase: true, uriDatabaseMatchesTargetAfterTrim: true,
        uriDatabaseHasLeadingOrTrailingSlash: false,
      },
    },
    {
      uri: 'mongodb+srv://preview.example.test/spacare_preview/?query-marker=hidden',
      expected: {
        pathExists: true, pathCanonical: true, uriDatabaseMatchesTarget: false,
        uriDatabaseLength: 16, targetDatabaseLength: 15,
        uriDatabaseMatchesTargetIgnoringCase: false, uriDatabaseMatchesTargetAfterTrim: false,
        uriDatabaseHasLeadingOrTrailingSlash: true,
      },
    },
    {
      uri: 'mongodb+srv://preview.example.test//spacare_preview?query-marker=hidden',
      expected: {
        pathExists: true, pathCanonical: true, uriDatabaseMatchesTarget: false,
        uriDatabaseLength: 16, targetDatabaseLength: 15,
        uriDatabaseMatchesTargetIgnoringCase: false, uriDatabaseMatchesTargetAfterTrim: false,
        uriDatabaseHasLeadingOrTrailingSlash: true,
      },
    },
    {
      uri: 'mongodb+srv://preview.example.test?query-marker=hidden',
      expected: {
        pathExists: false, pathCanonical: false, uriDatabaseMatchesTarget: false,
        uriDatabaseLength: 0, targetDatabaseLength: 15,
        uriDatabaseMatchesTargetIgnoringCase: false, uriDatabaseMatchesTargetAfterTrim: false,
        uriDatabaseHasLeadingOrTrailingSlash: false,
      },
    },
    {
      uri: 'mongodb+srv://preview.example.test/spacare%ZZ?query-marker=hidden',
      expected: {
        pathExists: false, pathCanonical: false, uriDatabaseMatchesTarget: false,
        uriDatabaseLength: null, targetDatabaseLength: 15,
        uriDatabaseMatchesTargetIgnoringCase: false, uriDatabaseMatchesTargetAfterTrim: false,
        uriDatabaseHasLeadingOrTrailingSlash: false,
      },
    },
    {
      uri: 'mongodb+srv://preview.example.test/SPACARE_PREVIEW?query-marker=hidden',
      expected: {
        pathExists: true, pathCanonical: true, uriDatabaseMatchesTarget: false,
        uriDatabaseLength: 15, targetDatabaseLength: 15,
        uriDatabaseMatchesTargetIgnoringCase: true, uriDatabaseMatchesTargetAfterTrim: false,
        uriDatabaseHasLeadingOrTrailingSlash: false,
      },
    },
  ];

  for (const { uri, expected } of cases) {
    const records = [];
    const originalError = console.error;
    console.error = message => records.push(String(message));
    try {
      assert.throws(
        () => resolveMongoTarget(previewEnv({ MONGODB_URI: uri })),
        error => error instanceof MongoTargetConfigError && error.code === 'PRE_CONNECT_URI_DATABASE_MISMATCH',
      );
    } finally {
      console.error = originalError;
    }

    assert.equal(records.length, 1);
    const record = JSON.parse(records[0]);
    assert.deepEqual(record, {
      event: 'mongo.uri_database_mismatch',
      environment: 'preview',
      ...expected,
    });
    for (const marker of [
      'preview.example.test',
      'spacare_preview',
      'SPACARE_PREVIEW',
      'query-marker',
      'hidden',
    ]) assert.equal(records[0].includes(marker), false);
  }
});

test('Preview rejects every exact Production hostname even when the database differs', () => {
  const env = previewEnv({
    SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({
      preview: { database: 'spacare_preview', hosts: ['production.example.test'] },
      production: { database: 'spacare_live', hosts: ['another-production.example.test'] },
    }),
    SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify(['production.example.test']),
    MONGODB_URI: 'mongodb+srv://production.example.test/spacare_preview',
  });
  assert.throws(() => resolveMongoTarget(env));
});

test('Preview rejects a hostname listed as Production independently of database name', () => {
  const env = previewEnv({
    SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify(['preview.example.test']),
  });
  assert.throws(() => resolveMongoTarget(env));
});

test('Preview accepts a non-Production host only when its exact Preview allowlist matches', () => {
  const target = resolveMongoTarget(previewEnv({
    SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify(['production.example.test']),
  }));
  assert.equal(target.hostname, 'preview.example.test');
  assert.throws(() => resolveMongoTarget(previewEnv({
    MONGODB_URI: 'mongodb+srv://unlisted.example.test/spacare_preview',
  })));
});

test('Mongo target accepts an explicitly mapped Production target and exact local host/port', () => {
  const production = resolveMongoTarget({
    SPACARE_ENV: 'production',
    SPACARE_TARGET_DATABASE: 'spacare_live',
    SPACARE_MONGODB_ALLOWED_HOSTS: allowlist,
    MONGODB_URI: 'mongodb+srv://production.example.test/spacare_live',
  });
  assert.equal(production.database, 'spacare_live');
  assert.equal(production.hostname, 'production.example.test');

  const local = resolveMongoTarget({
    SPACARE_ENV: 'test',
    SPACARE_TARGET_DATABASE: 'spacare_test',
    SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({
      test: { database: 'spacare_test', hosts: ['127.0.0.1:27019'] },
    }),
    MONGODB_URI: 'mongodb://127.0.0.1:27019/spacare_test',
  });
  assert.equal(local.port, '27019');
  assert.throws(() => resolveMongoTarget({
    SPACARE_ENV: 'test',
    SPACARE_TARGET_DATABASE: 'spacare_test',
    SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({
      test: { database: 'spacare_test', hosts: ['127.0.0.1:27018'] },
    }),
    MONGODB_URI: 'mongodb://127.0.0.1:27019/spacare_test',
  }));
});

test('connected identity is checked and invalid CLI apply is rejected before connect or writes', async () => {
  const validEnv = previewEnv();
  const target = resolveMongoTarget(validEnv);
  assert.throws(() => assertConnectedMongoTarget({
    host: 'preview.example.test',
    db: { databaseName: 'spacare_live' },
  }, target));

  let connects = 0, writes = 0;
  const dependencies = {
    async connect() { connects++; },
    async disconnect() {},
    async assertIndexes() {},
    async ensureIndexes() { writes++; },
    async checkDuplicateSlugs() {},
    async bootstrap() { writes++; },
  };
  await assert.rejects(runPlatformAdminSetup([
    '--mode=indexes', '--database=spacare_preview',
    '--confirm=preview:spacare_preview', '--apply',
  ], previewEnv({ MONGODB_URI: 'mongodb+srv://unlisted.example.test/spacare_preview' }), dependencies));
  assert.equal(connects, 0);
  assert.equal(writes, 0);

  const wrongConnectedTarget = {
    ...dependencies,
    async connect(expected) {
      connects++;
      assertConnectedMongoTarget({
        host: expected.hostname,
        db: { databaseName: 'spacare_live' },
      }, expected);
    },
  };
  await assert.rejects(runPlatformAdminSetup([
    '--mode=indexes', '--database=spacare_preview',
    '--confirm=preview:spacare_preview', '--apply',
  ], validEnv, wrongConnectedTarget));
  assert.equal(connects, 1);
  assert.equal(writes, 0);
});

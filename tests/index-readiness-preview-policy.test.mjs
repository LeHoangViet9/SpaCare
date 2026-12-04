import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoOperationTimeoutError, MongoServerError } from 'mongodb';
import {
  assertPreviewEnvironment,
  duplicatePipeline,
  EXPECTED_PREVIEW_INDEXES,
  inspectIndexes,
  keySignature,
  PREVIEW_COLLECTIONS,
  PreviewReadinessError,
  safeError,
} from '../scripts/index-readiness-preview-policy.mjs';

function validPreviewEnv(overrides = {}) {
  return {
    SPACARE_ENV: 'preview',
    SPACARE_TARGET_DATABASE: 'spacare_preview',
    SPACARE_WRITE_FREEZE: 'ON',
    VERCEL_ENV: 'preview',
    ...overrides,
  };
}

test('accepts only preview environment with spacare_preview and write freeze ON', () => {
  const checked = assertPreviewEnvironment(validPreviewEnv());
  assert.deepEqual(checked, {
    environment: 'preview',
    database: 'spacare_preview',
    writeFreeze: 'ON',
    vercelEnv: 'preview',
  });

  // VERCEL_ENV omitted locally is allowed when SPACARE_ENV/target/freeze match.
  assert.doesNotThrow(() => assertPreviewEnvironment(validPreviewEnv({ VERCEL_ENV: undefined })));
});

test('rejects production, local, integration, wrong database, non-ON write freeze, and Vercel production', () => {
  const invalidEnvs = [
    validPreviewEnv({ SPACARE_ENV: 'production' }),
    validPreviewEnv({ SPACARE_ENV: 'local' }),
    validPreviewEnv({ SPACARE_ENV: 'integration' }),
    validPreviewEnv({ SPACARE_ENV: 'test' }),
    validPreviewEnv({ SPACARE_ENV: '' }),
    validPreviewEnv({ SPACARE_TARGET_DATABASE: 'spacare_live' }),
    validPreviewEnv({ SPACARE_TARGET_DATABASE: 'spacare_test' }),
    validPreviewEnv({ SPACARE_TARGET_DATABASE: '' }),
    validPreviewEnv({ SPACARE_WRITE_FREEZE: 'OFF' }),
    validPreviewEnv({ SPACARE_WRITE_FREEZE: '' }),
    validPreviewEnv({ SPACARE_WRITE_FREEZE: undefined }),
    validPreviewEnv({ VERCEL_ENV: 'production' }),
    validPreviewEnv({ VERCEL_ENV: 'development' }),
    validPreviewEnv({ VERCEL_ENV: '' }),
    validPreviewEnv({ VERCEL: '1', VERCEL_ENV: undefined }),
  ];

  for (const env of invalidEnvs) {
    assert.throws(
      () => assertPreviewEnvironment(env),
      error => error instanceof PreviewReadinessError && /^BLOCKED_[A-Z_]+$/.test(error.code),
    );
  }
});

test('defines exact 6 indexes across commissions and invoicelinecommissions without SharedSaleCommission', () => {
  assert.deepEqual(PREVIEW_COLLECTIONS, ['commissions', 'invoicelinecommissions']);
  assert.deepEqual(Object.keys(EXPECTED_PREVIEW_INDEXES), ['commissions', 'invoicelinecommissions']);
  assert.equal('sharedsalecommissions' in EXPECTED_PREVIEW_INDEXES, false);
  assert.equal('SharedSaleCommission' in EXPECTED_PREVIEW_INDEXES, false);

  const commissions = EXPECTED_PREVIEW_INDEXES.commissions;
  assert.equal(commissions.length, 3);
  assert.deepEqual(commissions.map(item => [keySignature(item.key), item.unique]), [
    ['spaId:1,sourceType:1,sourceId:1', true],
    ['spaId:1,invoiceId:1', true],
    ['spaId:1,staffId:1,earnedAt:-1', false],
  ]);

  const invoiceLineCommissions = EXPECTED_PREVIEW_INDEXES.invoicelinecommissions;
  assert.equal(invoiceLineCommissions.length, 3);
  assert.deepEqual(invoiceLineCommissions.map(item => [keySignature(item.key), item.unique]), [
    ['spaId:1,invoiceId:1,lineId:1,category:1', true],
    ['spaId:1,sourceType:1,sourceId:1', true],
    ['spaId:1,staffId:1,earnedAt:-1', false],
  ]);
});

test('keySignature preserves compound key order and direction', () => {
  assert.equal(keySignature({ spaId: 1, invoiceId: 1 }), 'spaId:1,invoiceId:1');
  assert.notEqual(
    keySignature({ spaId: 1, invoiceId: 1 }),
    keySignature({ invoiceId: 1, spaId: 1 }),
  );
  assert.notEqual(
    keySignature({ spaId: 1, staffId: 1, earnedAt: -1 }),
    keySignature({ spaId: 1, staffId: 1, earnedAt: 1 }),
  );
});

test('inspectIndexes accepts exact valid indexes and detects missing, key-order, unique, and option mismatches', () => {
  const validCommissionIndexes = [
    { name: '_id_', key: { _id: 1 } },
    { name: 'spaId_1_sourceType_1_sourceId_1', key: { spaId: 1, sourceType: 1, sourceId: 1 }, unique: true },
    { name: 'spaId_1_invoiceId_1', key: { spaId: 1, invoiceId: 1 }, unique: true },
    { name: 'spaId_1_staffId_1_earnedAt_-1', key: { spaId: 1, staffId: 1, earnedAt: -1 } },
  ];
  const validResult = inspectIndexes(validCommissionIndexes, EXPECTED_PREVIEW_INDEXES.commissions);
  assert.equal(validResult.ok, true);
  assert.equal(validResult.missing.length, 0);
  assert.equal(validResult.mismatched.length, 0);
  assert.equal(validResult.matched.length, 3);

  // Missing index
  const missingOne = validCommissionIndexes.slice(0, 3);
  const missingResult = inspectIndexes(missingOne, EXPECTED_PREVIEW_INDEXES.commissions);
  assert.equal(missingResult.ok, false);
  assert.deepEqual(missingResult.missing, [
    { keySignature: 'spaId:1,staffId:1,earnedAt:-1', unique: false },
  ]);

  // Wrong compound key order is treated as missing
  const wrongOrder = [
    validCommissionIndexes[0],
    { name: 'swapped', key: { sourceType: 1, spaId: 1, sourceId: 1 }, unique: true },
    validCommissionIndexes[2],
    validCommissionIndexes[3],
  ];
  const wrongOrderResult = inspectIndexes(wrongOrder, EXPECTED_PREVIEW_INDEXES.commissions);
  assert.equal(wrongOrderResult.ok, false);
  assert.equal(wrongOrderResult.missing.length, 1);

  // Unique mismatch (both missing unique on unique index, and unexpected unique on non-unique index)
  const wrongUnique = [
    { name: 'not_unique', key: { spaId: 1, sourceType: 1, sourceId: 1 }, unique: false },
    validCommissionIndexes[2],
    { name: 'unexpected_unique', key: { spaId: 1, staffId: 1, earnedAt: -1 }, unique: true },
  ];
  const wrongUniqueResult = inspectIndexes(wrongUnique, EXPECTED_PREVIEW_INDEXES.commissions);
  assert.equal(wrongUniqueResult.ok, false);
  assert.deepEqual(wrongUniqueResult.mismatched, [
    { keySignature: 'spaId:1,sourceType:1,sourceId:1', reasons: ['unique'] },
    { keySignature: 'spaId:1,staffId:1,earnedAt:-1', reasons: ['unique'] },
  ]);

  // Unexpected options (sparse, hidden, TTL, partialFilterExpression, collation)
  const optionCases = [
    { extra: { sparse: true }, reason: 'sparse' },
    { extra: { hidden: true }, reason: 'hidden' },
    { extra: { expireAfterSeconds: 3600 }, reason: 'expireAfterSeconds' },
    { extra: { partialFilterExpression: { cancelledAt: { $exists: false } } }, reason: 'partialFilterExpression' },
    { extra: { collation: { locale: 'en', strength: 2 } }, reason: 'collation' },
  ];
  for (const { extra, reason } of optionCases) {
    const mutated = [
      { ...validCommissionIndexes[1], ...extra },
      validCommissionIndexes[2],
      validCommissionIndexes[3],
    ];
    const res = inspectIndexes(mutated, EXPECTED_PREVIEW_INDEXES.commissions);
    assert.equal(res.ok, false);
    assert.deepEqual(res.mismatched, [
      { keySignature: 'spaId:1,sourceType:1,sourceId:1', reasons: [reason] },
    ]);
  }
});

test('duplicatePipeline groups on all compound key fields, matches count > 1, limits to 1, and projects out _id', () => {
  const pipeline = duplicatePipeline(['spaId', 'invoiceId', 'lineId', 'category']);
  assert.deepEqual(pipeline[0], {
    $group: {
      _id: {
        spaId: '$spaId',
        invoiceId: '$invoiceId',
        lineId: '$lineId',
        category: '$category',
      },
      count: { $sum: 1 },
    },
  });
  assert.deepEqual(pipeline[1], { $match: { count: { $gt: 1 } } });
  assert.deepEqual(pipeline[2], { $limit: 1 });
  assert.deepEqual(pipeline[3], { $project: { _id: 0, duplicate: { $literal: true } } });

  assert.throws(() => duplicatePipeline([]), PreviewReadinessError);
  assert.throws(() => duplicatePipeline(['spaId', '$bad']), PreviewReadinessError);
});

test('safeError maps errors to fixed codes without leaking URI, credentials, driver message, or customer data', () => {
  const secretLeak = 'mongodb+srv://admin:super-secret@cluster.mongodb.net/spacare_preview customerName=NguyenVanA dupKey=123';
  const inputs = [
    new PreviewReadinessError('BLOCKED_WRITE_FREEZE'),
    Object.assign(new Error(secretLeak), { name: 'MongoTargetConfigError', code: 'PRE_CONNECT_URI_HOST_NOT_ALLOWED' }),
    Object.assign(new Error(secretLeak), { name: 'MongoTopologyError', code: 'TOPOLOGY_PRODUCTION_MEMBER_REJECTED' }),
    Object.assign(new Error(secretLeak), { name: 'MongoOperationTimeoutError' }),
    Object.assign(new Error(secretLeak), { code: 50 }),
    Object.assign(new Error(secretLeak), { code: 11000 }),
    Object.assign(new Error(secretLeak), { code: 13 }),
    Object.assign(new Error(secretLeak), { code: 18 }),
    new Error(secretLeak),
  ];

  for (const err of inputs) {
    const code = safeError(err);
    assert.match(code, /^BLOCKED_[A-Z0-9_]+$/);
    assert.doesNotMatch(code, /mongodb|super-secret|NguyenVanA|dupKey|cluster|spacare_preview/);
  }
});

test('safeError classifies only known MongoServerError codes', () => {
  const secretLeak = 'mongodb+srv://admin:super-secret@cluster.mongodb.net/spacare_preview customerName=NguyenVanA dupKey=123';
  const serverError13 = new MongoServerError({
    message: secretLeak,
    code: 13,
    codeName: 'Unauthorized',
  });
  const serverError18 = new MongoServerError({
    message: secretLeak,
    code: 18,
    codeName: 'AuthenticationFailed',
  });
  const unknownServerError = new MongoServerError({
    message: secretLeak,
    code: 987654321,
    codeName: 'UnknownCodeName',
  });
  const ordinaryError13 = Object.assign(new Error(secretLeak), { code: 13, codeName: 'Unauthorized' });
  const ordinaryError18 = Object.assign(new Error(secretLeak), { code: 18, codeName: 'AuthenticationFailed' });

  assert.equal(safeError(serverError13), 'BLOCKED_AUTHORIZATION');
  assert.equal(safeError(serverError18), 'BLOCKED_AUTHENTICATION');
  assert.equal(safeError(unknownServerError), 'BLOCKED_PREVIEW_READINESS');
  assert.equal(safeError(ordinaryError13), 'BLOCKED_PREVIEW_READINESS');
  assert.equal(safeError(ordinaryError18), 'BLOCKED_PREVIEW_READINESS');

  for (const error of [serverError13, serverError18, unknownServerError, ordinaryError13, ordinaryError18]) {
    const result = safeError(error);
    assert.doesNotMatch(result, /mongodb|super-secret|NguyenVanA|dupKey|cluster|spacare_preview|Unauthorized|AuthenticationFailed|UnknownCodeName/);
  }
});

test('safeError uses allowlisted codeName only when MongoServerError has no numeric code', () => {
  const secretLeak = 'mongodb+srv://user:password@private-host.example.test customer=PrivateRecord';
  const missingCodeKnownName = new MongoServerError({
    message: secretLeak,
    codeName: 'Unauthorized',
  });
  const missingCodeUnknownName = new MongoServerError({
    message: secretLeak,
    codeName: 'PrivateServerCodeName',
  });
  const unknownNumericWithKnownName = new MongoServerError({
    message: secretLeak,
    code: 987654321,
    codeName: 'Unauthorized',
  });

  assert.equal(safeError(missingCodeKnownName), 'BLOCKED_AUTHORIZATION');
  assert.equal(safeError(missingCodeUnknownName), 'BLOCKED_PREVIEW_READINESS');
  assert.equal(safeError(unknownNumericWithKnownName), 'BLOCKED_PREVIEW_READINESS');
});

test('safeError preserves outer timeout classification and safely bounds cause traversal', () => {
  const secretLeak = 'mongodb+srv://user:password@private-host.example.test customer=PrivateRecord';
  const nestedMongoError = new MongoServerError({
    message: secretLeak,
    code: 18,
    codeName: 'AuthenticationFailed',
  });
  const timeoutWrapper = new MongoOperationTimeoutError(secretLeak, { cause: nestedMongoError });

  assert.equal(safeError(timeoutWrapper), 'BLOCKED_QUERY_TIMEOUT');

  const nestedWrapper = new Error(secretLeak);
  nestedWrapper.cause = new Error(secretLeak);
  nestedWrapper.cause.cause = new Error(secretLeak);
  nestedWrapper.cause.cause.cause = nestedMongoError;
  assert.equal(safeError(nestedWrapper), 'BLOCKED_AUTHENTICATION');

  const tooDeepWrapper = new Error(secretLeak);
  tooDeepWrapper.cause = new Error(secretLeak);
  tooDeepWrapper.cause.cause = new Error(secretLeak);
  tooDeepWrapper.cause.cause.cause = new Error(secretLeak);
  tooDeepWrapper.cause.cause.cause.cause = nestedMongoError;
  assert.equal(safeError(tooDeepWrapper), 'BLOCKED_PREVIEW_READINESS');

  const cyclicWrapper = new Error(secretLeak);
  const cycleMember = new Error(secretLeak);
  cyclicWrapper.cause = cycleMember;
  cycleMember.cause = cyclicWrapper;
  assert.equal(safeError(cyclicWrapper), 'BLOCKED_PREVIEW_READINESS');

  for (const result of [
    safeError(timeoutWrapper),
    safeError(nestedWrapper),
    safeError(tooDeepWrapper),
    safeError(cyclicWrapper),
  ]) {
    assert.match(result, /^BLOCKED_[A-Z0-9_]+$/);
    assert.doesNotMatch(result, /mongodb|user|password|private-host|PrivateRecord|AuthenticationFailed/);
  }
});

test('safeError falls back safely when name, code, codeName, or cause getters throw', () => {
  const sensitiveMessage = 'mongodb+srv://user:password@private-host.example.test SensitiveCustomerRecord';
  const getterFailureMessage = 'SENSITIVE_GETTER_EXCEPTION';

  const throwingName = new Error(sensitiveMessage);
  Object.defineProperty(throwingName, 'name', {
    get() {
      throw new Error(getterFailureMessage);
    },
  });

  const throwingCode = new MongoServerError({
    message: sensitiveMessage,
    code: 13,
    codeName: 'Unauthorized',
  });
  Object.defineProperty(throwingCode, 'code', {
    get() {
      throw new Error(getterFailureMessage);
    },
  });

  const throwingCodeName = new MongoServerError({
    message: sensitiveMessage,
    codeName: 'Unauthorized',
  });
  Object.defineProperty(throwingCodeName, 'codeName', {
    get() {
      throw new Error(getterFailureMessage);
    },
  });

  const throwingCause = new Error(sensitiveMessage);
  Object.defineProperty(throwingCause, 'cause', {
    get() {
      throw new Error(getterFailureMessage);
    },
  });

  for (const error of [throwingName, throwingCode, throwingCodeName, throwingCause]) {
    let result;
    assert.doesNotThrow(() => {
      result = safeError(error);
    });
    assert.equal(result, 'BLOCKED_PREVIEW_READINESS');
    assert.doesNotMatch(
      result,
      /mongodb|user|password|private-host|SensitiveCustomerRecord|SENSITIVE_GETTER_EXCEPTION|Unauthorized/,
    );
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { MongoOperationTimeoutError, MongoServerError } from 'mongodb';
import { tsImport } from 'tsx/esm/api';
import {
  EXPECTED_PREVIEW_INDEXES,
  PREVIEW_COLLECTIONS,
} from '../scripts/index-readiness-preview-policy.mjs';

const {
  createReadinessFailureReport,
  runPreviewIndexReadiness,
} = await tsImport('../scripts/index-readiness-preview.ts', import.meta.url);

const previewHosts = [
  'preview-shard-00-00.example.test:27017',
  'preview-shard-00-01.example.test:27017',
  'preview-shard-00-02.example.test:27017',
];
const sensitiveText = 'mongodb+srv://preview-user:preview-password@production-secret.example.test/spacare_preview customer=SensitiveCustomerRow';
const stackMarker = 'STACK_ONLY_DIAGNOSTIC_SECRET_MARKER';
const causeMarker = 'CAUSE_ONLY_DIAGNOSTIC_SECRET_MARKER';

function validEnv() {
  return {
    SPACARE_ENV: 'preview',
    SPACARE_TARGET_DATABASE: 'spacare_preview',
    SPACARE_WRITE_FREEZE: 'ON',
    SPACARE_MONGODB_REPLICA_SET: 'atlas-preview-rs0',
    SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({
      preview: {
        database: 'spacare_preview',
        hosts: ['preview.example.test', ...previewHosts.map(host => host.split(':')[0])],
      },
      production: {
        database: 'spacare_live',
        hosts: ['production.example.test'],
      },
    }),
    SPACARE_MONGODB_PRODUCTION_HOSTS: JSON.stringify(['production.example.test']),
    MONGODB_URI: 'mongodb+srv://preview-user:preview-password@preview.example.test/spacare_preview',
    VERCEL_ENV: 'preview',
  };
}

function makeError(name, code = 'EHOSTUNREACH') {
  const error = new Error(sensitiveText);
  error.name = name;
  error.code = code;
  error.stack = `${error.stack}\n${stackMarker}`;
  error.cause = new Error(causeMarker);
  return error;
}

function makeTopologyDescription(setName = 'atlas-preview-rs0') {
  const servers = new Map();
  for (const address of previewHosts) {
    const isPrimary = address === previewHosts[0];
    servers.set(address, {
      address,
      type: isPrimary ? 'RSPrimary' : 'RSSecondary',
      setName,
      hosts: previewHosts,
      passives: [],
      arbiters: [],
      primary: previewHosts[0],
    });
  }
  return { type: 'ReplicaSetWithPrimary', setName, servers };
}

function makeMongoServerError(code, codeName) {
  const error = new MongoServerError({ message: sensitiveText, code, codeName });
  error.stack = `${error.stack}\n${stackMarker}`;
  error.cause = new Error(causeMarker);
  return error;
}

function makeClient({
  failureStage,
  topologyDescription = makeTopologyDescription(),
  listCollectionsError,
  failDispose = false,
  failClose = false,
} = {}) {
  const client = new EventEmitter();
  let removeListenerCalls = 0;
  const originalOff = client.off.bind(client);
  client.off = (event, listener) => {
    removeListenerCalls++;
    if (failDispose && removeListenerCalls === 4) {
      throw makeError('Error');
    }
    return originalOff(event, listener);
  };
  client.closeCalls = 0;
  client.connect = async () => {
    if (failureStage === 'connect') {
      throw makeError('MongoNetworkError');
    }
    client.emit('topologyDescriptionChanged', { newDescription: topologyDescription });
    return client;
  };
  client.close = async () => {
    client.closeCalls++;
    if (failClose) throw makeError('Error');
  };
  client.db = databaseName => ({
    databaseName,
    admin: () => ({
      command: async () => ({
        isWritablePrimary: true,
        setName: 'atlas-preview-rs0',
        hosts: previewHosts,
        me: previewHosts[0],
      }),
    }),
    listCollections: () => ({
      toArray: async () => {
        if (failureStage === 'list_collections') {
          throw listCollectionsError ?? makeError('MongoNetworkError');
        }
        return PREVIEW_COLLECTIONS.map(name => ({ name }));
      },
    }),
    collection: collectionName => ({
      listIndexes: () => ({
        toArray: async () => {
          if (failureStage === 'list_indexes') {
            throw makeError('MongoNetworkError');
          }
          return EXPECTED_PREVIEW_INDEXES[collectionName];
        },
      }),
      aggregate: () => ({
        toArray: async () => {
          if (failureStage === 'duplicate_scan') {
            throw makeError('MongoNetworkError');
          }
          return [];
        },
      }),
    }),
  });
  return client;
}

async function assertFailure({
  stage,
  errorClass,
  internalCode,
  topologyVerified,
  createClient,
  sensitiveValues = [],
}) {
  let report;
  await assert.rejects(
    runPreviewIndexReadiness([], validEnv(), createClient),
    error => {
      assert.equal(error.name, 'PreviewReadinessDiagnosticError');
      report = createReadinessFailureReport(error);
      return true;
    },
  );

  assert.deepEqual(report.diagnostic, {
    stage,
    errorClass,
    internalCode,
    topologyVerified,
  });
  assert.equal(report.topologyStatus, topologyVerified ? 'VERIFIED' : 'UNVERIFIED');
  assert.equal(report.errorCode, internalCode);
  const serialized = JSON.stringify(report);
  for (const sensitive of [
    'mongodb+srv://',
    'preview-user',
    'preview-password',
    'preview.example.test',
    'production-secret.example.test',
    'SensitiveCustomerRow',
    'EHOSTUNREACH',
    stackMarker,
    causeMarker,
    ...sensitiveValues,
  ]) {
    assert.ok(!serialized.includes(sensitive), `diagnostic exposed ${sensitive}`);
  }
}

test('reports sanitized client-constructor failures', async () => {
  await assertFailure({
    stage: 'client_construct',
    errorClass: 'MongoParseError',
    internalCode: 'BLOCKED_PREVIEW_READINESS',
    topologyVerified: false,
    createClient: () => {
      throw makeError('MongoParseError', 'MALFORMED_URI');
    },
  });
});

test('reports connect failures as topology-unverified without exposing driver details', async () => {
  const client = makeClient({ failureStage: 'connect' });
  await assertFailure({
    stage: 'topology_verification',
    errorClass: 'MongoNetworkError',
    internalCode: 'BLOCKED_TOPOLOGY_UNVERIFIED',
    topologyVerified: false,
    createClient: () => client,
  });
});

test('reports topology watcher failures without exposing topology members', async () => {
  const client = makeClient({ topologyDescription: makeTopologyDescription('unexpected-rs') });
  await assertFailure({
    stage: 'topology_verification',
    errorClass: 'MongoTopologyError',
    internalCode: 'BLOCKED_TOPOLOGY_REPLICA_SET_MISMATCH',
    topologyVerified: false,
    createClient: () => client,
  });
});

test('keeps topology verified when listCollections fails', async () => {
  const client = makeClient({ failureStage: 'list_collections' });
  await assertFailure({
    stage: 'list_collections',
    errorClass: 'MongoNetworkError',
    internalCode: 'BLOCKED_PREVIEW_READINESS',
    topologyVerified: true,
    createClient: () => client,
  });
});

test('maps MongoServerError code 13 to authorization without exposing server details', async () => {
  const serverError = makeMongoServerError(13, 'Unauthorized');
  const client = makeClient({
    failureStage: 'list_collections',
    listCollectionsError: serverError,
  });
  await assertFailure({
    stage: 'list_collections',
    errorClass: 'MongoServerError',
    internalCode: 'BLOCKED_AUTHORIZATION',
    topologyVerified: true,
    createClient: () => client,
    sensitiveValues: ['13', 'Unauthorized'],
  });
});

test('maps MongoServerError code 18 to authentication without exposing server details', async () => {
  const serverError = makeMongoServerError(18, 'AuthenticationFailed');
  const client = makeClient({
    failureStage: 'list_collections',
    listCollectionsError: serverError,
  });
  await assertFailure({
    stage: 'list_collections',
    errorClass: 'MongoServerError',
    internalCode: 'BLOCKED_AUTHENTICATION',
    topologyVerified: true,
    createClient: () => client,
    sensitiveValues: ['18', 'AuthenticationFailed'],
  });
});

test('uses allowlisted codeName when MongoServerError has no numeric code', async () => {
  const serverError = new MongoServerError({
    message: sensitiveText,
    codeName: 'Unauthorized',
  });
  serverError.stack = `${serverError.stack}\n${stackMarker}`;
  serverError.cause = new Error(causeMarker);
  const client = makeClient({
    failureStage: 'list_collections',
    listCollectionsError: serverError,
  });
  await assertFailure({
    stage: 'list_collections',
    errorClass: 'MongoServerError',
    internalCode: 'BLOCKED_AUTHORIZATION',
    topologyVerified: true,
    createClient: () => client,
    sensitiveValues: ['Unauthorized'],
  });
});

test('keeps unknown MongoServerError codes generic without exposing code or codeName', async () => {
  const serverError = makeMongoServerError(987654321, 'UnknownCodeName');
  const client = makeClient({
    failureStage: 'list_collections',
    listCollectionsError: serverError,
  });
  await assertFailure({
    stage: 'list_collections',
    errorClass: 'MongoServerError',
    internalCode: 'BLOCKED_PREVIEW_READINESS',
    topologyVerified: true,
    createClient: () => client,
    sensitiveValues: ['987654321', 'UnknownCodeName'],
  });
});

test('does not use codeName when a MongoServerError has an unknown numeric code', async () => {
  const serverError = makeMongoServerError(987654321, 'Unauthorized');
  const client = makeClient({
    failureStage: 'list_collections',
    listCollectionsError: serverError,
  });
  await assertFailure({
    stage: 'list_collections',
    errorClass: 'MongoServerError',
    internalCode: 'BLOCKED_PREVIEW_READINESS',
    topologyVerified: true,
    createClient: () => client,
    sensitiveValues: ['987654321', 'Unauthorized'],
  });
});

test('does not classify ordinary errors as MongoDB authorization failures', async () => {
  const ordinaryError = Object.assign(makeError('Error', 13), { codeName: 'Unauthorized' });
  const client = makeClient({
    failureStage: 'list_collections',
    listCollectionsError: ordinaryError,
  });
  await assertFailure({
    stage: 'list_collections',
    errorClass: 'Error',
    internalCode: 'BLOCKED_PREVIEW_READINESS',
    topologyVerified: true,
    createClient: () => client,
    sensitiveValues: ['13', 'Unauthorized'],
  });
});

test('preserves outer timeout classification when its cause is MongoServerError', async () => {
  const serverError = makeMongoServerError(13, 'Unauthorized');
  const timeoutError = new MongoOperationTimeoutError(sensitiveText, { cause: serverError });
  timeoutError.stack = `${timeoutError.stack}\n${stackMarker}`;
  const client = makeClient({
    failureStage: 'list_collections',
    listCollectionsError: timeoutError,
  });
  await assertFailure({
    stage: 'list_collections',
    errorClass: 'MongoOperationTimeoutError',
    internalCode: 'BLOCKED_QUERY_TIMEOUT',
    topologyVerified: true,
    createClient: () => client,
    sensitiveValues: ['13', 'Unauthorized'],
  });
});

test('classifies a MongoServerError within the bounded cause chain without leaking it', async () => {
  const serverError = makeMongoServerError(18, 'AuthenticationFailed');
  const outerError = makeError('Error');
  outerError.cause.cause = new Error(causeMarker);
  outerError.cause.cause.cause = serverError;
  const client = makeClient({
    failureStage: 'list_collections',
    listCollectionsError: outerError,
  });
  await assertFailure({
    stage: 'list_collections',
    errorClass: 'Error',
    internalCode: 'BLOCKED_AUTHENTICATION',
    topologyVerified: true,
    createClient: () => client,
    sensitiveValues: ['18', 'AuthenticationFailed'],
  });
});

test('stops cause traversal on cycles and keeps the generic internal code', async () => {
  const outerError = makeError('Error');
  outerError.cause.cause = outerError;
  const client = makeClient({
    failureStage: 'list_collections',
    listCollectionsError: outerError,
  });
  await assertFailure({
    stage: 'list_collections',
    errorClass: 'Error',
    internalCode: 'BLOCKED_PREVIEW_READINESS',
    topologyVerified: true,
    createClient: () => client,
  });
});

test('preserves the listCollections diagnostic if guard.dispose fails and still closes the client', async () => {
  const client = makeClient({ failureStage: 'list_collections', failDispose: true });
  await assertFailure({
    stage: 'list_collections',
    errorClass: 'MongoNetworkError',
    internalCode: 'BLOCKED_PREVIEW_READINESS',
    topologyVerified: true,
    createClient: () => client,
  });
  assert.equal(client.closeCalls, 1);
});

test('reports cleanup-only failures with a sanitized cleanup diagnostic', async () => {
  const client = makeClient({ failClose: true });
  await assertFailure({
    stage: 'cleanup',
    errorClass: 'Error',
    internalCode: 'BLOCKED_PREVIEW_READINESS',
    topologyVerified: false,
    createClient: () => client,
  });
  assert.equal(client.closeCalls, 1);
});

test('keeps topology verified when listIndexes fails', async () => {
  const client = makeClient({ failureStage: 'list_indexes' });
  await assertFailure({
    stage: 'list_indexes',
    errorClass: 'MongoNetworkError',
    internalCode: 'BLOCKED_PREVIEW_READINESS',
    topologyVerified: true,
    createClient: () => client,
  });
});

test('keeps topology verified when duplicate aggregation fails', async () => {
  const client = makeClient({ failureStage: 'duplicate_scan' });
  await assertFailure({
    stage: 'duplicate_scan',
    errorClass: 'MongoNetworkError',
    internalCode: 'BLOCKED_PREVIEW_READINESS',
    topologyVerified: true,
    createClient: () => client,
  });
});

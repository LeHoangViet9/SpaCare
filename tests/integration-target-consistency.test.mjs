import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { tsImport } from 'tsx/esm/api';

const { INTEGRATION_ENV, assertIntegrationEnvironment } = await tsImport('./integration-safety.ts', import.meta.url);
const runnerFiles = [
  new URL('../scripts/run-cash-flow-integration.mjs', import.meta.url),
  new URL('../scripts/run-invoice-replacement-http-e2e.mjs', import.meta.url),
];

function validEnvironment() {
  return { ...INTEGRATION_ENV };
}

async function runMockRunner(env, effects) {
  const target = assertIntegrationEnvironment(env);
  effects.dockerSpawn++;
  effects.mongoConnect++;
  effects.fixtureWrite++;
  return target;
}

test('both integration runners derive their target from integration-safety before side effects', async () => {
  const [cashFlow, invoiceE2e] = await Promise.all(runnerFiles.map(file => readFile(file, 'utf8')));

  for (const [source, preflight, spawn] of [
    [cashFlow, 'const target=assertIntegrationEnvironment(process.env);', 'mongod=spawn('],
    [invoiceE2e, 'const target = assertEnvironment();', 'mongod = spawn('],
  ]) {
    assert.match(source, /INTEGRATION_ENV/);
    assert.match(source, /\.\.\.INTEGRATION_ENV/);
    assert.match(source, /target\.host/);
    assert.match(source, /target\.port/);
    assert.match(source, /target\.replicaSet/);
    assert.doesNotMatch(source, /27018|local-rs0|platform-spa-admin-local-rs0/);
    const preflightIndex = source.indexOf(preflight);
    const spawnIndex = source.indexOf(spawn);
    const connectIndex = source.indexOf('mongoose.createConnection(');
    const appConnectIndex = source.indexOf(source === cashFlow ? 'mongoose.connect(target.uri' : 'await connect();');
    const writeIndex = source.indexOf('await model.createCollection()');
    assert.ok(preflightIndex >= 0);
    assert.ok(spawnIndex > preflightIndex);
    assert.ok(connectIndex > preflightIndex);
    assert.ok(appConnectIndex > preflightIndex);
    assert.ok(writeIndex > preflightIndex);
  }
});

test('the shared runner target matches the integration safety guard', () => {
  const target = assertIntegrationEnvironment(validEnvironment());
  assert.equal(target.host, '127.0.0.1');
  assert.equal(target.port, 27019);
  assert.equal(target.database, 'spacare_test');
  assert.equal(target.replicaSet, 'rs0');
  assert.equal(INTEGRATION_ENV.SPACARE_INTEGRATION_ISOLATED, 'platform-spa-admin-local-rs0');
  assert.equal(new URL(target.uri).port, String(target.port));
  assert.equal(new URL(target.uri).searchParams.get('replicaSet'), target.replicaSet);
});

test('invalid port, replica set, or isolation is rejected before mocked spawn, connect, or writes', async () => {
  const wrongPort = validEnvironment();
  const wrongPortUri = new URL(wrongPort.MONGODB_URI);
  wrongPortUri.port = '27018';
  wrongPort.MONGODB_URI = wrongPortUri.toString();

  const wrongReplicaSet = validEnvironment();
  const wrongReplicaUri = new URL(wrongReplicaSet.MONGODB_URI);
  wrongReplicaUri.searchParams.set('replicaSet', 'wrong-rs');
  wrongReplicaSet.MONGODB_URI = wrongReplicaUri.toString();

  const wrongIsolation = validEnvironment();
  wrongIsolation.SPACARE_INTEGRATION_ISOLATED = 'local-rs0';

  for (const env of [wrongPort, wrongReplicaSet, wrongIsolation]) {
    const effects = { dockerSpawn: 0, mongoConnect: 0, fixtureWrite: 0 };
    await assert.rejects(runMockRunner(env, effects));
    assert.deepEqual(effects, { dockerSpawn: 0, mongoConnect: 0, fixtureWrite: 0 });
  }
});

test('mocked runner proceeds only after successful shared preflight', async () => {
  const effects = { dockerSpawn: 0, mongoConnect: 0, fixtureWrite: 0 };
  const target = await runMockRunner(validEnvironment(), effects);
  assert.equal(target.port, 27019);
  assert.equal(target.replicaSet, 'rs0');
  assert.deepEqual(effects, { dockerSpawn: 1, mongoConnect: 1, fixtureWrite: 1 });
});

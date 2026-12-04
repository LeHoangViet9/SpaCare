import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';
import mongoose from 'mongoose';

const require = createRequire(import.meta.url);
const connectionString = require('mongodb/lib/connection_string.js');
const driverConnect = require('mongodb/lib/cmap/connect.js');
const { HostAddress } = require('mongodb/lib/utils.js');
const { MongoClient } = mongoose.mongo;

function makeDeferred() {
  let resolvePromise;
  let rejectPromise;
  let state = 'pending';
  const promise = new Promise((resolve, reject) => {
    resolvePromise = value => {
      state = 'fulfilled';
      resolve(value);
    };
    rejectPromise = error => {
      state = 'rejected';
      reject(error);
    };
  });
  return {
    promise,
    resolve: resolvePromise,
    reject: rejectPromise,
    get state() {
      return state;
    },
  };
}

function blockSocketCreation(t) {
  const attempts = [];
  const rejectSocket = name => (..._args) => {
    attempts.push(name);
    throw new Error(`Network disabled by test: ${name}`);
  };
  let driverSocketFactoryCalls = 0;
  t.mock.method(driverConnect, 'makeSocket', async () => {
    driverSocketFactoryCalls += 1;
    throw new Error('Network disabled by test: MongoDB socket factory');
  });
  t.mock.method(net, 'createConnection', rejectSocket('net.createConnection'));
  t.mock.method(net, 'connect', rejectSocket('net.connect'));
  t.mock.method(tls, 'connect', rejectSocket('tls.connect'));
  return {
    attempts,
    get driverSocketFactoryCalls() {
      return driverSocketFactoryCalls;
    },
  };
}

async function waitFor(predicate, description, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      assert.fail(`Timed out waiting for ${description}`);
    }
    await new Promise(resolve => setImmediate(resolve));
  }
}

async function waitForCompletion(promise, timeoutMs = 1000) {
  let timeout;
  try {
    await Promise.race([
      promise,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Timed out waiting for connect cleanup')), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function observeClientEvents(client, firstCloseCompleted) {
  const names = [
    'topologyOpening',
    'serverOpening',
    'serverHeartbeatStarted',
    'serverHeartbeatFailed',
    'serverHeartbeatSucceeded',
    'open',
    'connect',
  ];
  const events = [];
  for (const name of names) {
    client.on(name, () => events.push({ name, afterClose: firstCloseCompleted() }));
  }
  return events;
}

async function assertLateTopologyIsClosed(client, topology, server, connectCompletion, getConnectState) {
  await client.close();
  assert.equal(client.topology, undefined);
  assert.equal(topology.s.state, 'closed');
  assert.equal(topology.s.servers.size, 0);
  assert.equal(server.s.state, 'closed');
  assert.equal(server.monitor.s.state, 'closed');
  assert.equal(server.monitor.monitorId, undefined);
  assert.equal(server.pool.poolState, 'closed');
  await connectCompletion;
  assert.equal(getConnectState(), 'rejected');
}

test('MongoDB 7.8.0 creates topology resources after close when SRV resolution completes late', { timeout: 4000 }, async t => {
  assert.equal(require('mongodb/package.json').version, '7.8.0');
  assert.equal(MongoClient, require('mongodb').MongoClient);

  const socketGuard = blockSocketCreation(t);
  const srvResolution = makeDeferred();
  let srvResolverCalls = 0;
  t.mock.method(connectionString, 'resolveSRVRecord', () => {
    srvResolverCalls += 1;
    return srvResolution.promise;
  });

  const client = new MongoClient('mongodb+srv://cluster.example.test/spacare_test', {
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 100,
  });
  let firstCloseCompleted = false;
  const events = observeClientEvents(client, () => firstCloseCompleted);
  let connectState = 'pending';
  let connectError;
  const connectPromise = client.connect();
  const connectCompletion = connectPromise.then(
    () => { connectState = 'fulfilled'; },
    error => {
      connectState = 'rejected';
      connectError = error;
    },
  );

  t.after(async () => {
    if (srvResolution.state === 'pending') {
      srvResolution.resolve([HostAddress.fromString('127.0.0.1:27017')]);
    }
    await new Promise(resolve => setImmediate(resolve));
    await client.close().catch(() => {});
    await waitForCompletion(connectCompletion);
  });

  await waitFor(() => srvResolverCalls === 1, 'stubbed SRV resolver');
  assert.equal(client.topology, undefined);
  await client.close();
  firstCloseCompleted = true;
  assert.equal(client.topology, undefined);
  assert.equal(connectState, 'pending');

  srvResolution.resolve([HostAddress.fromString('127.0.0.1:27017')]);
  await waitFor(() => client.topology?.s.servers.size === 1, 'late topology and server creation');
  const topology = client.topology;
  const [server] = topology.s.servers.values();
  assert.ok(server);
  assert.ok(server.monitor);
  assert.ok(server.pool);
  assert.notEqual(server.s.state, 'closed');
  assert.notEqual(server.monitor.s.state, 'closed');
  assert.equal(connectState, 'pending');
  assert.ok(socketGuard.driverSocketFactoryCalls > 0);
  assert.deepEqual(socketGuard.attempts, []);
  assert.ok(events.some(event => event.name === 'topologyOpening' && event.afterClose));
  assert.ok(events.some(event => event.name === 'serverOpening' && event.afterClose));
  assert.ok(events.some(event => event.name === 'serverHeartbeatStarted' && event.afterClose));
  assert.equal(events.filter(event =>
    ['open', 'connect', 'serverHeartbeatSucceeded'].includes(event.name)).length, 0);

  await assertLateTopologyIsClosed(
    client,
    topology,
    server,
    connectCompletion,
    () => connectState,
  );
  assert.ok(connectError);
  assert.deepEqual(socketGuard.attempts, []);
});

test('MongoDB 7.8.0 creates topology resources after close when TLS file loading completes late', { timeout: 4000 }, async t => {
  assert.equal(require('mongodb/package.json').version, '7.8.0');

  const socketGuard = blockSocketCreation(t);
  const fileRead = makeDeferred();
  const caFile = 'C:\\test-only\\mongo-ca.pem';
  let fileReadCalls = 0;
  t.mock.method(fs.promises, 'readFile', path => {
    assert.equal(path, caFile);
    fileReadCalls += 1;
    return fileRead.promise;
  });

  const client = new MongoClient('mongodb://127.0.0.1:27017/spacare_test?tls=true', {
    tlsCAFile: caFile,
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 100,
  });
  let firstCloseCompleted = false;
  const events = observeClientEvents(client, () => firstCloseCompleted);
  let connectState = 'pending';
  let connectError;
  const connectPromise = client.connect();
  const connectCompletion = connectPromise.then(
    () => { connectState = 'fulfilled'; },
    error => {
      connectState = 'rejected';
      connectError = error;
    },
  );

  t.after(async () => {
    if (fileRead.state === 'pending') fileRead.resolve(Buffer.from('test-only-ca-bytes'));
    await new Promise(resolve => setImmediate(resolve));
    await client.close().catch(() => {});
    await waitForCompletion(connectCompletion);
  });

  await waitFor(() => fileReadCalls === 1, 'stubbed TLS file read');
  assert.equal(client.topology, undefined);
  await client.close();
  firstCloseCompleted = true;
  assert.equal(client.topology, undefined);
  assert.equal(connectState, 'pending');

  fileRead.resolve(Buffer.from('test-only-ca-bytes'));
  await waitFor(() => client.topology?.s.servers.size === 1, 'late topology and server creation');
  const topology = client.topology;
  const [server] = topology.s.servers.values();
  assert.ok(server);
  assert.ok(server.monitor);
  assert.ok(server.pool);
  assert.notEqual(server.s.state, 'closed');
  assert.notEqual(server.monitor.s.state, 'closed');
  assert.equal(connectState, 'pending');
  assert.ok(socketGuard.driverSocketFactoryCalls > 0);
  assert.deepEqual(socketGuard.attempts, []);
  assert.ok(events.some(event => event.name === 'topologyOpening' && event.afterClose));
  assert.ok(events.some(event => event.name === 'serverOpening' && event.afterClose));
  assert.ok(events.some(event => event.name === 'serverHeartbeatStarted' && event.afterClose));
  assert.equal(events.filter(event =>
    ['open', 'connect', 'serverHeartbeatSucceeded'].includes(event.name)).length, 0);

  await assertLateTopologyIsClosed(
    client,
    topology,
    server,
    connectCompletion,
    () => connectState,
  );
  assert.ok(connectError);
  assert.deepEqual(socketGuard.attempts, []);
});

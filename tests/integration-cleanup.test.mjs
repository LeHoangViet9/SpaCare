import test from 'node:test';
import assert from 'node:assert/strict';
import { tsImport } from 'tsx/esm/api';

const { cleanupIntegrationFixtures, finalizeIntegrationRun } = await tsImport('./integration-cleanup.ts', import.meta.url);

function fixture({ failImageLookup = false, failFirstModel = false } = {}) {
  const calls = [];
  const model = (name, hasSpaId = true, fail = false) => ({
    schema: { path: field => field === 'spaId' && hasSpaId ? {} : undefined },
    async deleteMany(filter) { calls.push([name, filter]); if (fail) throw new Error(`${name} cleanup failed`); },
  });
  const args = {
    spaIds: ['recorded-extra-spa'],
    models: [model('first', true, failFirstModel), model('second'), model('platform', false)],
    Spa: { async deleteMany(filter) { calls.push(['Spa', filter]); } },
    imageBucket: {
      find(filter) {
        calls.push(['images-find', filter]);
        if (failImageLookup) throw new Error('image lookup failed');
        return { async toArray() { return [{ _id: 'recorded-image' }]; } };
      },
      async delete(id) { calls.push(['image-delete', id]); },
    },
  };
  return { args, calls };
}

test('cleanup processes recorded extra spa IDs even when the main spaId was never assigned', async () => {
  const f = fixture();
  await cleanupIntegrationFixtures(f.args);
  assert.ok(f.calls.some(([name, filter]) => name === 'first' && filter.spaId.$in[0] === 'recorded-extra-spa'));
  assert.ok(f.calls.some(([name, filter]) => name === 'Spa' && filter._id.$in[0] === 'recorded-extra-spa'));
});

test('one cleanup failure does not block remaining fixture cleanup steps', async () => {
  const f = fixture({ failImageLookup: true, failFirstModel: true });
  await assert.rejects(cleanupIntegrationFixtures(f.args), AggregateError);
  assert.ok(f.calls.some(([name]) => name === 'second'));
  assert.ok(f.calls.some(([name]) => name === 'Spa'));
});

test('cleanup filters only IDs recorded for this run and never removes unrecorded fixtures', async () => {
  const f = fixture();
  await cleanupIntegrationFixtures(f.args);
  const cleanupFilters = f.calls.filter(([name]) => ['first', 'second', 'Spa', 'images-find'].includes(name)).map(([, filter]) => JSON.stringify(filter));
  assert.ok(cleanupFilters.every(filter => filter.includes('recorded-extra-spa')));
  assert.ok(cleanupFilters.every(filter => !filter.includes('unrecorded-spa')));
  assert.equal(f.calls.some(([name, value]) => name === 'image-delete' && value === 'unrecorded-image'), false);
});

test('setup failure before spaId still cleans recorded extras and disconnects', async () => {
  const f = fixture();
  let spaId;
  const extraSpaIds = ['recorded-extra-spa'];
  const primary = new Error('setup failed before main spa creation');
  await assert.rejects(finalizeIntegrationRun({
    hasPrimaryError: true,
    primaryError: primary,
    cleanup: () => cleanupIntegrationFixtures({ ...f.args, spaIds: [...(spaId ? [spaId] : []), ...extraSpaIds] }),
    async disconnect() { f.calls.push(['disconnect']); },
  }), error => error === primary);
  assert.ok(f.calls.some(([name, filter]) => name === 'Spa' && filter._id.$in[0] === 'recorded-extra-spa'));
  assert.ok(f.calls.some(([name]) => name === 'disconnect'));
});

test('GridFSBucket construction failure still runs other cleanup steps and disconnects', async () => {
  const f = fixture();
  await assert.rejects(finalizeIntegrationRun({
    hasPrimaryError: false,
    cleanup: () => cleanupIntegrationFixtures({ ...f.args, imageBucket: () => { throw new Error('GridFSBucket constructor failed'); } }),
    async disconnect() { f.calls.push(['disconnect']); },
  }), AggregateError);
  assert.ok(f.calls.some(([name]) => name === 'first'));
  assert.ok(f.calls.some(([name]) => name === 'second'));
  assert.ok(f.calls.some(([name]) => name === 'Spa'));
  assert.ok(f.calls.some(([name]) => name === 'disconnect'));
});

test('original test error remains primary when cleanup and disconnect also fail', async () => {
  const primary = new Error('original integration assertion failed');
  const cleanupError = new Error('cleanup failed');
  const disconnectError = new Error('disconnect failed');
  await assert.rejects(finalizeIntegrationRun({
    hasPrimaryError: true,
    primaryError: primary,
    async cleanup() { throw cleanupError; },
    async disconnect() { throw disconnectError; },
  }), error => error instanceof AggregateError
    && error.cause === primary
    && error.errors[0] === primary
    && error.errors.includes(cleanupError)
    && error.errors.includes(disconnectError));
});

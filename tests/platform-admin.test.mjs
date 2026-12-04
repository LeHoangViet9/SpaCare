import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { assertPlatformRole, parsePlatformAction, spaSlug, platformListQuery } from '../src/lib/platform-rules.ts';
import { platformSetupTarget } from '../src/lib/platform-setup-target.ts';
import { fileURLToPath } from 'node:url';

test('platform roles default deny and cannot be inherited from a tenant role', () => {
  for (const value of [null, {}, { role: 'OWNER', active: true }, { role: 'STAFF', active: true }, { role: 'PLATFORM_ADMIN', active: false }]) {
    assert.throws(() => assertPlatformRole(value), error => error.status === 403);
  }
  assert.doesNotThrow(() => assertPlatformRole({ role: 'PLATFORM_ADMIN', active: true }));
});
test('platform schemas normalize unique identities and reject role injection, unsafe slug, missing identities and hard deletion', () => {
  const data = { name: 'Synthetic spa', slug: ' SYNTHETIC-SPA ', publicEnabled: false,
    owner: { name: 'Synthetic owner', email: 'OWNER@EXAMPLE.TEST', phone: '+84 900 000 001', password: randomUUID() } };
  const parsed = parsePlatformAction('createSpa', data);
  assert.equal(parsed.slug, 'synthetic-spa'); assert.equal(parsed.owner.email, 'owner@example.test'); assert.equal(parsed.owner.phone, '0900000001');
  for (const slug of ['../workspace', 'api', 'a b', 'a--b', 'a'.repeat(64)]) assert.equal(spaSlug.safeParse(slug).success, false);
  assert.throws(() => parsePlatformAction('createSpa', { ...data, role: 'PLATFORM_ADMIN' }));
  assert.throws(() => parsePlatformAction('createSpa', { ...data, owner: { name: data.owner.name, password: randomUUID() } }));
  assert.throws(() => parsePlatformAction('deleteSpa', { spaId: 'a'.repeat(24) }));
  assert.throws(() => platformListQuery.parse({ search: 'x', spaId: 'b'.repeat(24) }));
});
test('platform server page and API enforce their own session and role before reading tenant data', () => {
  execFileSync(process.execPath, ['--import', 'tsx', '--experimental-test-module-mocks', fileURLToPath(new URL('./platform-auth-fixture.ts', import.meta.url))], {
    env: { ...process.env, MONGODB_URI: '', APP_ORIGIN: 'http://localhost:3100' }, stdio: 'pipe', timeout: 20000,
  });
});
test('platform setup defaults deny and requires matching environment and database confirmations', () => {
  const env = {
    SPACARE_ENV: 'local',
    SPACARE_TARGET_DATABASE: 'spacare_test',
    SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({ local: { database: 'spacare_test', hosts: ['127.0.0.1:27019'] } }),
    MONGODB_URI: 'mongodb://127.0.0.1:27019/spacare_test?replicaSet=rs0',
  };
  assert.equal(platformSetupTarget(env, 'spacare_test', 'local:spacare_test').production, false);
  for (const patch of [{ SPACARE_ENV: '' }, { VERCEL_ENV: 'production' }, { MONGODB_URI: 'mongodb://127.0.0.1/spacare_live' }]) assert.throws(() => platformSetupTarget({ ...env, ...patch }, 'spacare_test', 'local:spacare_test'));
  assert.throws(() => platformSetupTarget({ ...env, MONGODB_URI: 'mongodb://other.example.test:27019/spacare_test' }, 'spacare_test', 'local:spacare_test'));
  assert.throws(() => platformSetupTarget(env, 'spacare_test', ''));
  assert.throws(() => platformSetupTarget({
    SPACARE_ENV: 'preview',
    SPACARE_TARGET_DATABASE: 'spacare_live',
    SPACARE_MONGODB_ALLOWED_HOSTS: JSON.stringify({ preview: { database: 'spacare_live', hosts: ['127.0.0.1:27017'] } }),
    MONGODB_URI: 'mongodb://127.0.0.1:27017/spacare_live',
  }, 'spacare_live', 'preview:spacare_live'));
});
test('tenant requests and login reject suspended spas and disabled owners, and login shares the Control lock', () => {
  execFileSync(process.execPath, ['--import', 'tsx', '--experimental-test-module-mocks', fileURLToPath(new URL('./tenant-auth-fixture.ts', import.meta.url))], {
    env: { ...process.env, MONGODB_URI: '' }, stdio: 'pipe', timeout: 20000,
  });
});

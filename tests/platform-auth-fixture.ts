import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { randomBytes } from 'node:crypto';
import { PlatformAdmin, PlatformSession, Spa, User, Control, PlatformRequest } from '../src/lib/models';
import { hash } from '../src/lib/password';
let token: string | undefined, role = 'OWNER', active = true, reads = 0;
const adminId = 'a'.repeat(24);
mock.module('next/headers', { namedExports: { cookies: async () => ({ get: (name: string) => name === 'spacare_platform_session' && token ? { value: token } : name === 'spacare_session' ? { value: 'tenant-session-must-not-authorize-platform' } : undefined }) } });
mock.module('next/navigation', { namedExports: { redirect: () => { throw new Error('REDIRECT_LOGIN'); }, notFound: () => { throw new Error('NOT_FOUND'); } } });
mock.module('../src/lib/db.ts', { namedExports: { connect: async () => {}, DatabaseUnavailableError: class extends Error {} } });
const query = (value: any): any => ({ select: () => query(value), lean: async () => value, then: (resolve: any) => Promise.resolve(value).then(resolve) });
(PlatformSession as any).findOne = (filter: any) => { assert.equal(filter.tokenHash, hash(token!)); return query({ adminId }); };
(PlatformAdmin as any).findOne = (filter: any) => { assert.equal(String(filter._id), adminId); return query({ _id: adminId, name: 'Synthetic platform admin', role, active }); };
(Spa as any).countDocuments = async () => { reads++; return 0; };
(Spa as any).find = () => { const chain: any = { select: () => chain, sort: () => chain, skip: () => chain, limit: () => chain, lean: async () => [] }; return chain; };
(User as any).find = () => query([]);
const { GET, POST } = await import('../src/app/api/platform/spas/route');
const { default: PlatformPage } = await import('../src/app/platform/page');
const get = () => GET(new Request('http://localhost:3100/api/platform/spas'));
const post = (origin = 'http://localhost:3100') => POST(new Request('http://localhost:3100/api/platform/spas', { method: 'POST', headers: { origin, 'Idempotency-Key': randomBytes(16).toString('hex') }, body: JSON.stringify({ action: 'setSpaStatus', data: { spaId: 'b'.repeat(24), active: false, role: 'PLATFORM_ADMIN' } }) }));
assert.equal((await get()).status, 401); await assert.rejects(PlatformPage(), /REDIRECT_LOGIN/);
token = randomBytes(32).toString('hex');
for (role of ['OWNER', 'STAFF', 'CUSTOMER']) {
  assert.equal((await get()).status, 403); assert.equal((await post()).status, 403); await assert.rejects(PlatformPage(), /NOT_FOUND/);
}
assert.equal(reads, 0);
role = 'PLATFORM_ADMIN'; active = false; assert.equal((await get()).status, 403);
active = true; const response = await get(); assert.equal(response.status, 200); assert.equal(response.headers.get('Cache-Control'), 'no-store, private');
assert.ok(await PlatformPage()); assert.equal(reads, 1);
assert.equal((await post('https://foreign.example.test')).status, 403);
assert.equal((await post()).status, 400, 'Client role is never accepted');
const { assertPlatformIndexes } = await import('../src/lib/platform-spas');
for (const model of [Spa, User, Control, PlatformRequest]) {
  (model.collection as any).listIndexes = () => ({ toArray: async () => model.schema.indexes().map(([key, options]) => ({ key, ...options })) });
}
await assertPlatformIndexes();
const original = Spa.collection.listIndexes;
(Spa.collection as any).listIndexes = () => ({ toArray: async () => [{ key: { slug: 1 }, unique: true }] });
await assert.rejects(assertPlatformIndexes(), (error:any) => error.status === 503, 'A non-partial slug index is not the audited index');
(Spa.collection as any).listIndexes = () => ({ toArray: async () => { throw { code: 26 }; } });
await assert.rejects(assertPlatformIndexes(), (error:any) => error.status === 503);
Spa.collection.listIndexes = original;

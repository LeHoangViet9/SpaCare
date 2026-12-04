import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { hashPassword } from '../src/lib/password';
import { User, LoginAttempt, Session } from '../src/lib/models';

let cookieCount = 0, connectCount = 0, throttleWrites = 0, indexesReady = true;
mock.module('next/headers', { namedExports: { cookies: async () => ({ set: () => { cookieCount++; } }) } });
mock.module('../src/lib/db.ts', { namedExports: { connect: async () => { connectCount++; }, DatabaseUnavailableError: class extends Error {} } });
mock.module('../src/lib/schema-indexes.ts', { namedExports: {
  assertSchemaIndexes: async () => { if (!indexesReady) throw new Error('missing test index'); },
} });
mock.module('../src/lib/tenant-login.ts', { namedExports: { issueTenantSession: async(user:any, tokenHash:string, expiresAt:Date) => Session.create({spaId:user.spaId,userId:user._id,tokenHash,expiresAt}) } });
const { POST } = await import('../src/app/api/auth/login/route');
let filter: any, throttle: any, found = true, active = true, sessionCount = 0;
(User as any).findOne = (query: any) => { filter = query; return { select: async () => found && (query.active !== true || active) ? {
  _id: 'staff', spaId: 'spa', role: 'STAFF', name: 'Staff', passwordHash: hashPassword('valid-password'),
} : null }; };
(LoginAttempt as any).findOneAndUpdate = async (query: any) => { throttleWrites++; throttle = query.key; return { count: 1 }; };
(Session as any).create = async (session: any) => { sessionCount++; assert.equal(session.userId, 'staff'); assert.equal(session.spaId, 'spa'); assert.equal(session.tokenHash.length, 64); };
const login = (identifier: string, password = 'valid-password', origin = 'http://localhost:3100') => POST(new Request('http://localhost:3100/api/auth/login', {
  method: 'POST', headers: { origin, host: process.env.VERCEL_URL || 'localhost:3100', referer: 'https://' + (process.env.VERCEL_URL || 'localhost:3100') + '/login', 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password }),
}));
assert.equal((await login('+84 329 357 116')).status, 200);
assert.deepEqual(filter, { phone: '0329357116', active: true });
const normalizedThrottle = throttle;
assert.equal((await login('0329357116')).status, 200);
assert.equal(throttle, normalizedThrottle, 'Formatting variants share the same throttle bucket');
assert.equal((await login('OWNER@EXAMPLE.TEST')).status, 200);
assert.deepEqual(filter, { email: 'owner@example.test', active: true });
assert.equal((await login('0329357116', 'wrong-password')).status, 401);
found = false;
assert.equal((await login('0329357116')).status, 401);
assert.equal(sessionCount, 3); assert.equal(cookieCount, 3);
const beforeIndexFailure = throttleWrites;
indexesReady = false;
assert.equal((await login('0329357116')).status, 503);
assert.equal(throttleWrites, beforeIndexFailure, 'Login must not write throttle counters without the required indexes');
indexesReady = true;

// DOMAIN_REJECTED classifies ensure() failures, not Internet/email domains.
// All DB/session methods here are doubles; no real database is contacted.
const warnings = mock.method(console, 'warn', () => {});
mock.method(console, 'info', () => {});
process.env.VERCEL = '1'; process.env.VERCEL_ENV = 'preview';
process.env.VERCEL_URL = 'spacare-1775z9ds8-hviet15.vercel.app';
const previewOrigin = 'https://' + process.env.VERCEL_URL;
found = true;
assert.equal((await login('owner.preview@example.com', 'valid-password', previewOrigin)).status, 200);
assert.deepEqual(filter, { email: 'owner.preview@example.com', active: true });
for (const mode of ['wrong-password', 'missing-user', 'inactive-user']) {
  found = mode !== 'missing-user'; active = mode !== 'inactive-user';
  const beforeSessions: number = sessionCount, beforeCookies: number = cookieCount;
  const response = await login('owner.preview@example.com', mode === 'wrong-password' ? 'wrong-password' : 'valid-password', previewOrigin);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'Số điện thoại/email hoặc mật khẩu không đúng.' });
  const record = JSON.parse(warnings.mock.calls.at(-1)!.arguments[0] as string);
  assert.equal(record.action, 'loginPassword'); assert.equal(record.code, 'DOMAIN_REJECTED'); assert.equal(record.status, 401);
  assert.equal(sessionCount, beforeSessions); assert.equal(cookieCount, beforeCookies);
}
found = true; active = true;
const beforeSessions: number = sessionCount;
const beforeConnect = connectCount;
for (const origin of ['https://foreign.example.test', 'https://other-project.vercel.app']) {
  assert.equal((await login('owner.preview@example.com', 'valid-password', origin)).status, 403);
  const record = JSON.parse(warnings.mock.calls.at(-1)!.arguments[0] as string);
  assert.equal(record.action, 'loginValidation'); assert.equal(record.code, 'DOMAIN_REJECTED'); assert.equal(record.status, 403);
}
process.env.VERCEL_ENV = 'production';
assert.equal((await login('owner.preview@example.com', 'valid-password', previewOrigin)).status, 403);
assert.equal(sessionCount, beforeSessions);
assert.equal(connectCount, beforeConnect, 'Rejected origins stop before DB access, regardless of matching Host/Referer');
assert.equal((await login('owner.preview@example.com')).status, 200, 'Production still accepts only configured APP_ORIGIN');
assert.equal(sessionCount, beforeSessions + 1);
assert.equal(cookieCount, sessionCount);
for (const call of warnings.mock.calls) {
  const serialized = JSON.stringify(call.arguments);
  for (const value of ['owner.preview@example.com', 'valid-password', 'wrong-password', 'passwordHash']) assert.ok(!serialized.includes(value));
}

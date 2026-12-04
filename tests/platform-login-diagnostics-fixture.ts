import assert from 'node:assert/strict';
import { mock } from 'node:test';
import mongoose from 'mongoose';
import { LoginAttempt, PlatformAdmin, PlatformSession } from '../src/lib/models';
import { hash, hashPassword, verifyPassword } from '../src/lib/password';
import { DomainError } from '../src/lib/rules';

const email = 'sensitive-admin@example.test', password = 'sensitive-password-123';
const passwordHash = hashPassword(password), token = 'sensitive-cookie-token';
const uri = 'mongodb://sensitive-user:sensitive-password@private-host/private-db';
const secret = `${email} ${password} ${passwordHash} ${uri} ${token}`;
const injected = Object.assign(new Error(secret), { code: secret, name: secret, email, password, passwordHash, cookie: token, token, cause: new Error(secret) });
let failAt = '', thrown: unknown = injected, count = 1, active = true, found = true, wrongPassword = false;
const calls: string[] = [], logs: string[] = [], cookieWrites: any[][] = [];
const step = (name: string) => { calls.push(name); if (failAt === name) throw thrown; };
mock.method(console, 'error', (line: string) => { logs.push(line); });
mock.method(console, 'warn', (line: string) => { logs.push(line); });
mock.method(console, 'info', (line: string) => { logs.push(line); });
mock.module('next/headers', { namedExports: { cookies: async () => ({ set: (...args: any[]) => { cookieWrites.push(args); } }) } });
class DatabaseUnavailableError extends Error { constructor(public code: string) { super('safe database response'); } }
mock.module('../src/lib/db.ts', { namedExports: { connect: async () => { step('connect_db'); }, DatabaseUnavailableError } });
mock.module('../src/lib/schema-indexes.ts', { namedExports: {
  assertSchemaIndexes: async (model: unknown) => { assert.equal(model, LoginAttempt); step('verify_login_attempt_indexes'); },
} });
mock.module('../src/lib/password.ts', { namedExports: { hash, hashPassword, verifyPassword: (plain: string, encoded: string) => {
  step('verify_password'); return verifyPassword(plain, encoded);
} } });
(LoginAttempt as any).findOneAndUpdate = async () => { step('write_login_attempt'); return { count }; };
(PlatformAdmin as any).findOne = () => ({ select: async (selection: string) => {
  assert.equal(selection, '+passwordHash'); step('find_platform_admin');
  return found ? { _id: 'a'.repeat(24), role: 'PLATFORM_ADMIN', active, passwordHash } : null;
} });
(PlatformAdmin as any).findOneAndUpdate = async (_filter: unknown, _update: unknown, options: any) => {
  assert.ok(options.session); step('session_admin_guard'); return { active: true, role: 'PLATFORM_ADMIN' };
};
(PlatformSession as any).create = async (rows: any[], options: any) => {
  assert.ok(options.session); assert.match(rows[0].tokenHash, /^[a-f\d]{64}$/); step('session_insert');
};
(mongoose.connection as any).transaction = async (fn: any) => { step('create_platform_session'); return fn({ synthetic: true }); };
const { POST } = await import('../src/app/api/platform/login/route');
const { platformLogin } = await import('../src/lib/platform-auth');
const { logPlatformLoginFailure } = await import('../src/lib/platform-login-diagnostics');

function reset() { failAt = ''; thrown = injected; count = 1; active = true; found = true; wrongPassword = false; calls.length = logs.length = cookieWrites.length = 0; }
const request = (origin = 'http://localhost:3100', body = JSON.stringify({ email, password: wrongPassword ? 'incorrect-password' : password })) =>
  POST(new Request('http://localhost:3100/api/platform/login', { method: 'POST', headers: { origin, cookie: token }, body }));
async function checkFailure(stage: string, status: number, code = 'UNEXPECTED_ERROR', origin?: string) {
  const response = await request(origin);
  assert.equal(response.status, status);
  assert.equal(response.headers.get('Cache-Control'), 'no-store, private');
  assert.ok(response.headers.get('X-Request-Id'));
  assert.equal(cookieWrites.length, 0);
  const records = logs.map(line => JSON.parse(line));
  assert.equal(records.length, 2);
  assert.deepEqual(records[0], { event: 'platform.login.stage_failed', stage, code });
  assert.equal(records[1].event, 'request.failed');
  for (const sensitive of [email, password, passwordHash, uri, token, secret, injected.stack!]) {
    assert.ok(!logs.join('\n').includes(sensitive), 'Log must not contain a sensitive value');
  }
  if (status === 500) assert.deepEqual(await response.json(), { error: 'Không thể xử lý yêu cầu. Kiểm tra kết nối MongoDB và nhật ký máy chủ.' });
}

for (const stage of ['connect_db', 'write_login_attempt', 'find_platform_admin', 'verify_password', 'create_platform_session', 'session_admin_guard', 'session_insert']) {
  reset(); failAt = stage;
  await checkFailure(stage.startsWith('session_') ? 'create_platform_session' : stage, 500);
  assert.equal(calls.at(-1), stage, 'No later stage executes after failure');
  await assert.rejects(platformLogin({ email, password }), error => error === injected, 'Rethrow the exact original error');
}
reset(); failAt = 'verify_login_attempt_indexes';
await checkFailure('verify_login_attempt_indexes', 503, 'DOMAIN_REJECTED');
assert.deepEqual(calls, ['connect_db', 'verify_login_attempt_indexes']);
await assert.rejects(platformLogin({ email, password }), error => error instanceof DomainError && error.status === 503);
reset(); await checkFailure('check_origin', 403, 'DOMAIN_REJECTED', 'https://foreign.example.test'); assert.deepEqual(calls, []);
reset(); process.env.APP_ORIGIN = `invalid ${secret}`; await checkFailure('check_origin', 403, 'DOMAIN_REJECTED'); process.env.APP_ORIGIN = 'http://localhost:3100';
reset(); failAt = 'connect_db'; thrown = new DatabaseUnavailableError('DB_AUTH_FAILED'); await checkFailure('connect_db', 503, 'DB_AUTH_FAILED');
reset(); failAt = 'write_login_attempt'; thrown = Object.assign(new Error(secret), { code: 13 }); await checkFailure('write_login_attempt', 500, 'DB_UNAUTHORIZED');
reset(); failAt = 'write_login_attempt'; thrown = Object.assign(new Error(secret), { code: 11000 }); await checkFailure('write_login_attempt', 409, 'DUPLICATE_KEY');
reset(); count = 11; await checkFailure('write_login_attempt', 429, 'DOMAIN_REJECTED'); assert.deepEqual(calls, ['connect_db', 'verify_login_attempt_indexes', 'write_login_attempt']);
for (const mode of ['wrong_password', 'inactive', 'missing']) {
  reset(); wrongPassword = mode === 'wrong_password'; active = mode !== 'inactive'; found = mode !== 'missing';
  await checkFailure('verify_password', 401, 'DOMAIN_REJECTED'); assert.equal(calls.at(-1), 'verify_password');
}
reset(); assert.equal((await request(undefined, '{}')).status, 400); assert.deepEqual(calls, []);
process.env.VERCEL = '1'; process.env.VERCEL_ENV = 'preview';
process.env.VERCEL_URL = 'spacare-1oy9m6nkh-hviet15.vercel.app';
reset(); assert.equal((await request('https://' + process.env.VERCEL_URL, '{}')).status, 400); assert.deepEqual(calls, []);
reset(); await checkFailure('check_origin', 403, 'DOMAIN_REJECTED', 'https://other-project.vercel.app'); assert.deepEqual(calls, []);
process.env.VERCEL_ENV = 'production';
reset(); await checkFailure('check_origin', 403, 'DOMAIN_REJECTED', 'https://' + process.env.VERCEL_URL); assert.deepEqual(calls, []);
reset(); const response = await request(); assert.equal(response.status, 200); assert.deepEqual(await response.json(), { ok: true });
assert.equal(response.headers.get('Cache-Control'), 'no-store, private');
assert.equal(cookieWrites.length, 1); assert.equal(cookieWrites[0][0], 'spacare_platform_session');
assert.match(cookieWrites[0][1], /^[a-f\d]{64}$/);
assert.deepEqual(cookieWrites[0][2], { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', expires: cookieWrites[0][2].expires, path: '/' });
assert.ok(cookieWrites[0][2].expires instanceof Date); assert.deepEqual(logs, []);

reset();
logPlatformLoginFailure('connect_db', new Proxy({}, { get: () => { throw injected; } }));
assert.deepEqual(JSON.parse(logs[0]), { event: 'platform.login.stage_failed', stage: 'connect_db', code: 'UNEXPECTED_ERROR' });
logPlatformLoginFailure(secret as any, injected); assert.equal(logs.length, 1);
mock.method(console, 'error', (line: string) => { if (line.includes('platform.login.stage_failed')) throw injected; });
reset(); failAt = 'connect_db'; await assert.rejects(platformLogin({ email, password }), error => error === injected);

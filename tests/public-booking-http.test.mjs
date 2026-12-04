import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('POST /api/booking validates origin, malformed JSON, write freeze, idempotency, tenant isolation, actor/session expiry and deferred notification failures', () => {
  execFileSync(process.execPath, ['--import', 'tsx', '--experimental-test-module-mocks', fileURLToPath(new URL('./public-booking-http-fixture.ts', import.meta.url))], {
    env: { ...process.env, NODE_ENV: 'test', MONGODB_URI: '', APP_ORIGIN: 'http://localhost:3100', VERCEL: '', VERCEL_ENV: '' }, stdio: 'pipe', timeout: 15000,
  });
});

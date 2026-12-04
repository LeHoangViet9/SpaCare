import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('POST /api/auth/login emits safe, requestId-linked DB_CONFIG_INVALID diagnostics without changing HTTP 503 responses', () => {
  execFileSync(
    process.execPath,
    ['--import', 'tsx', '--experimental-test-module-mocks', fileURLToPath(new URL('./db-diagnostics-fixture.ts', import.meta.url))],
    {
      env: { ...process.env, MONGODB_URI: '', APP_ORIGIN: 'http://localhost:3100', VERCEL: '', VERCEL_ENV: '', SPACARE_WRITE_FREEZE: 'OFF' },
      stdio: 'pipe',
      timeout: 30000,
    },
  );
});

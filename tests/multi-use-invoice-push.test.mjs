import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('package-owner use, optional confirmation, legacy recipient history, invoice dueDate visibility, multi-package sales and push validation', () => {
  execFileSync(
    process.execPath,
    ['--import', 'tsx', '--experimental-test-module-mocks', fileURLToPath(new URL('./multi-use-invoice-push-fixture.ts', import.meta.url))],
    {
      env: { ...process.env, MONGODB_URI: '', SPACARE_ENV: '', VERCEL: '', VERCEL_ENV: '' },
      stdio: 'pipe',
      timeout: 20000,
    }
  );
});

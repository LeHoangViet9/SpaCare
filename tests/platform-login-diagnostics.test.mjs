import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('platform login stages preserve HTTP behavior and never log sensitive request or error data', () => {
  execFileSync(process.execPath, ['--import', 'tsx', '--experimental-test-module-mocks', fileURLToPath(new URL('./platform-login-diagnostics-fixture.ts', import.meta.url))], {
    env: { ...process.env, MONGODB_URI: '', APP_ORIGIN: 'http://localhost:3100', SPACARE_WRITE_FREEZE: 'OFF' }, stdio: 'pipe', timeout: 30000,
  });
});

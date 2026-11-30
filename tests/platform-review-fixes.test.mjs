import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
for (const [name, file] of [
  ['platform credentials have no fast password verifier and stale owner forms cannot reactivate accounts', 'platform-review-fixes-fixture.ts'],
  ['suspension blocks event creation and old queued push without affecting another spa', 'suspension-push-fixture.ts'],
  ['v2 and legacy image handlers enforce tenant, suspension and no-store guards', 'product-image-guard-fixture.ts'],
]) test(name, () => {
  execFileSync(process.execPath, ['--import', 'tsx', '--experimental-test-module-mocks', fileURLToPath(new URL('./' + file, import.meta.url))], {
    env: { ...process.env, MONGODB_URI: '', APP_ORIGIN: 'http://localhost:3100' }, stdio: 'pipe', timeout: 20000,
  });
});

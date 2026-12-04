import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('late invoice business months, draft refresh, date transfer, retry/rollback and settled protections (model doubles)',()=>{
  execFileSync(process.execPath,['--import','tsx','--experimental-test-module-mocks',fileURLToPath(new URL('./invoice-business-date-fixture.ts',import.meta.url))],
    {env:{...process.env,MONGODB_URI:'',SPACARE_ENV:'',VERCEL:'',VERCEL_ENV:'',SPACARE_WRITE_FREEZE:'OFF'},stdio:'pipe',timeout:20000});
});

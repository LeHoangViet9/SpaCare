import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
test('cash card operations preserve receipt accounting, gift atomicity, retry and rollback (model doubles)',()=>{
 execFileSync(process.execPath,['--import','tsx','--experimental-test-module-mocks',fileURLToPath(new URL('./cash-card-operation-fixture.ts',import.meta.url))],{env:{...process.env,MONGODB_URI:'',SPACARE_ENV:'',VERCEL:'',VERCEL_ENV:''},stdio:'pipe',timeout:15000});
});

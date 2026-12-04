import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
test('retired programs never apply; manual discounts and historical snapshots survive (model doubles)',()=>{
 execFileSync(process.execPath,['--import','tsx','--experimental-test-module-mocks',fileURLToPath(new URL('./discount-program-fixture.ts',import.meta.url))],{env:{...process.env,MONGODB_URI:'',SPACARE_ENV:'',VERCEL:'',VERCEL_ENV:''},stdio:'pipe',timeout:20000});
});

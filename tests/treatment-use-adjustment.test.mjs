import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('TreatmentUse adjustment counter proofs fail closed and preserve effective use count',()=>{
  execFileSync(process.execPath,['--import','tsx',fileURLToPath(new URL('./treatment-use-adjustment-rules-fixture.ts',import.meta.url))],{stdio:'pipe',timeout:15000});
});

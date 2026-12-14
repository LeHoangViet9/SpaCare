import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('TreatmentUse adjustment counter proofs fail closed and preserve effective use count',()=>{
  execFileSync(process.execPath,['--import','tsx',fileURLToPath(new URL('./treatment-use-adjustment-rules-fixture.ts',import.meta.url))],{stdio:'pipe',timeout:15000});
});

test('TreatmentUse unique-index readiness and scoped migration fail closed',()=>{
  execFileSync(process.execPath,['--import','tsx',fileURLToPath(new URL('./treatment-use-adjustment-index-fixture.ts',import.meta.url))],{stdio:'pipe',timeout:15000});
});

test('TreatmentUse restoration is rejected before opening a transaction if the unique index is unavailable',()=>{
  execFileSync(process.execPath,['--import','tsx','--experimental-test-module-mocks',fileURLToPath(new URL('./treatment-use-adjustment-operation-fixture.ts',import.meta.url))],{stdio:'pipe',timeout:15000});
});

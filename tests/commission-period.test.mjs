import test from 'node:test';
import assert from 'node:assert/strict';
import {tsImport} from 'tsx/esm/api';
const {openCommissionEarnedAt,Payroll}=await tsImport('./commission-period-fixture.ts',import.meta.url);

test('unsettled commissions remain on their Vietnam invoice business month regardless of Payroll status',async t=>{
  const session={synthetic:true};
  let queries=0;
  t.mock.method(Payroll,'exists',()=>{queries++;return {session:()=>Promise.resolve(true)};});
  const now=new Date('2026-12-31T16:59:59Z');
  assert.equal((await openCommissionEarnedAt('spa-a','locked',session,now)).toISOString(),now.toISOString());
  assert.equal(await openCommissionEarnedAt('spa-b','open',session,now),now);
  assert.equal(queries,0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {tsImport} from 'tsx/esm/api';
const {openCommissionEarnedAt,Payroll}=await tsImport('./commission-period-fixture.ts',import.meta.url);

test('sales deltas skip consecutive approved/paid Vietnam months for each spa and recipient',async t=>{
  const session={synthetic:true},seen=[];
  t.mock.method(Payroll,'exists',filter=>({session(value){
    assert.equal(value,session);seen.push(filter);
    return Promise.resolve(filter.staffId==='locked'&&['2026-12','2027-01'].includes(filter.month));
  }}));
  const now=new Date('2026-12-31T16:59:59Z');
  assert.equal((await openCommissionEarnedAt('spa-a','locked',session,now)).toISOString(),'2027-01-31T17:00:00.000Z');
  assert.deepEqual(seen.map(row=>row.month),['2026-12','2027-01','2027-02']);
  assert.ok(seen.every(row=>row.spaId==='spa-a'&&row.staffId==='locked'&&row.status.$in.join(',')==='APPROVED,PAID'));
  assert.equal(await openCommissionEarnedAt('spa-b','open',session,now),now);
});

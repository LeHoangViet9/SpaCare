import assert from 'node:assert/strict';
import {randomInt,randomUUID} from 'node:crypto';
import {User} from '../src/lib/models';
import {operate} from '../src/lib/operations';
import type {Actor} from '../src/lib/auth';

// Staff phone uniqueness is global, even when the fixture spa is new. Never
// reuse a fixed login identity or delete an existing account to free one.
export async function availableFixtureStaffPhone(){
  for(let attempt=0;attempt<100;attempt++){
    const phone='098'+String(randomInt(10_000_000)).padStart(7,'0');
    if(!await User.exists({phone}))return phone;
  }
  throw new Error('Cannot allocate an unused fixture staff phone');
}

export async function staffPhoneIntegration(actor:Actor){
  const phone=await availableFixtureStaffPhone();
  const call=(data:unknown)=>operate(actor,'user',data,randomUUID());
  const account=await call({name:'Phone staff',phone,password:randomUUID()});
  const saved=(await User.findOne({_id:account.id,spaId:actor.spaId}))!;
  assert.equal(saved.email,undefined);
  assert.equal(saved.phone,phone);
  const international='+84 '+phone.slice(1,4)+' '+phone.slice(4,7)+' '+phone.slice(7);
  await assert.rejects(call({name:'Duplicate',phone:international,password:randomUUID()}),(error:any)=>error.status===409&&/Số điện thoại đã tồn tại/.test(error.message));
  await assert.rejects(call({name:'Missing phone',password:randomUUID()}));
  assert.equal(await User.countDocuments({phone}),1);
}

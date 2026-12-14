import assert from 'node:assert/strict';
import { mock } from 'node:test';

let actorCalls=0,operationCalls=0;
mock.module('@/lib/auth',{namedExports:{actor:async()=>{actorCalls++;throw new Error('actor must not run while frozen');},checkOrigin:()=>{}}});
mock.module('@/lib/operations',{namedExports:{operate:async()=>{operationCalls++;throw new Error('operate must not run while frozen');}}});
process.env.SPACARE_WRITE_FREEZE='ON';
const {POST}=await import('../src/app/api/operations/route');
for(const role of ['OWNER','STAFF']){
  const response=await POST(new Request('http://localhost/api/operations',{
    method:'POST',headers:{origin:'http://localhost',cookie:`spacare_session=synthetic-${role.toLowerCase()}`,'content-type':'application/json'},
    body:JSON.stringify({action:'payment',data:{}}),
  }));
  assert.equal(response.status,503,`${role} is blocked before actor resolution`);
  assert.equal((await response.json()).code,'WRITE_FREEZE');
}
assert.equal(actorCalls,0);
assert.equal(operationCalls,0);

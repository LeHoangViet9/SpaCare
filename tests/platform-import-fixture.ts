import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {platformMemory} from './platform-admin-memory';
import {allModels,Customer,PlatformAudit} from '../src/lib/models';
import {hash} from '../src/lib/password';
import {xlsxTemplate} from '../src/lib/platform-xlsx';
let token=true;const admin='a'.repeat(24),spa='b'.repeat(24),otherSpa='c'.repeat(24),sessionToken='d'.repeat(64);
mock.module('next/headers',{namedExports:{cookies:async()=>({get:(name:string)=>token&&name==='spacare_platform_session'?{value:sessionToken}:undefined})}});
mock.module('../src/lib/db.ts',{namedExports:{connect:async()=>{},DatabaseUnavailableError:class extends Error{}}});
const mem=platformMemory();
for(const model of allModels)(model as any).countDocuments=async(filter:any)=>(await (model as any).find(filter)).length;
mem.seed('PlatformAdmin',[{_id:admin,name:'Platform admin',active:true,role:'PLATFORM_ADMIN'}]);
mem.seed('PlatformSession',[{_id:'e'.repeat(24),adminId:admin,tokenHash:hash(sessionToken),expiresAt:new Date(Date.now()+3600000)}]);
mem.seed('Spa',[{_id:spa,name:'Spa đích',active:true,slug:'spa-dich',createdAt:new Date()},{_id:otherSpa,name:'Spa khác',active:true,slug:'spa-khac',createdAt:new Date()}]);
mem.seed('Control',[{_id:'f'.repeat(24),spaId:spa,revision:0}]);
mem.seed('Customer',[{_id:'1'.repeat(24),spaId:spa,name:'Đã có',phone:'0900000011'},{_id:'2'.repeat(24),spaId:otherSpa,name:'Spa khác',phone:'0900000022'}]);
const {POST,GET}=await import('../src/app/api/platform/spas/[spaId]/imports/route');
const {POST:commit}=await import('../src/app/api/platform/imports/[batchId]/commit/route');
const {GET:detail}=await import('../src/app/api/platform/spas/[spaId]/route');
const {GET:overview}=await import('../src/app/api/platform/overview/route');
const actor={id:admin,name:'Platform admin',role:'PLATFORM_ADMIN' as const};
const {commitPlatformImport,previewPlatformImport}=await import('../src/lib/platform-import');
const options={kind:'CUSTOMERS',sheet:'Nhập dữ liệu',mapping:{name:'A',phone:'B'},policy:'SKIP'};
const bytes=xlsxTemplate(['Họ và tên','Số điện thoại','Mật khẩu không nhập'],[['Đã có','0900000011','private-never-store'],['Khách mới','0900000022','private-never-store']]);
const context={params:Promise.resolve({spaId:spa})};
function upload(mode='inspect',origin='http://localhost:3100'){
 const form=new FormData();form.set('mode',mode);form.set('file',new File([bytes],'real-spa-data.xlsx'));form.set('options',JSON.stringify(options));
 return POST(new Request(`http://localhost:3100/api/platform/spas/${spa}/imports`,{method:'POST',headers:{origin},body:form}),context);
}
token=false;assert.equal((await upload()).status,401);assert.equal(mem.rows('PlatformImportBatch').length,0);token=true;
assert.equal((await upload('inspect','https://foreign.example')).status,403);
mem.rows('PlatformAdmin')[0].role='OWNER';assert.equal((await upload()).status,403);mem.rows('PlatformAdmin')[0].role='PLATFORM_ADMIN';
assert.equal((await upload()).status,200);assert.equal(mem.rows('PlatformImportBatch').length,0);assert.equal(mem.rows('Customer').length,2);
const response=await upload('preview');assert.equal(response.status,200);const preview=await response.json();
assert.deepEqual(preview.counts,{total:2,created:1,skipped:1,errors:0,updated:0});assert.equal(preview.spa.name,'Spa đích');
assert.ok(!JSON.stringify(mem.rows('PlatformImportBatch')).includes('private-never-store'));assert.equal(mem.rows('Customer').length,2);
const input={previewToken:preview.previewToken,confirmedSpaName:'Spa đích'};
await assert.rejects(commitPlatformImport(actor,preview.id,{...input,spaId:otherSpa}));
await assert.rejects(commitPlatformImport(actor,preview.id,{...input,confirmedSpaName:'Spa khác'}),(e:any)=>e.status===409);
const createAudit=PlatformAudit.create;
(PlatformAudit as any).create=async()=>{throw new Error('INJECTED_IMPORT_AUDIT');};
await assert.rejects(commitPlatformImport(actor,preview.id,input),/INJECTED_IMPORT_AUDIT/);PlatformAudit.create=createAudit;
assert.equal(mem.rows('Customer').length,2);assert.equal(mem.rows('PlatformImportBatch')[0].state,'PREVIEWED');assert.equal(mem.rows('Control')[0].revision,0);
// Driver errors may contain imported values: neither HTTP nor logs may expose them.
const logged:string[]=[],consoleError=console.error;
console.error=(...values:unknown[])=>{logged.push(values.map(String).join(' '));};
(PlatformAudit as any).create=async()=>{throw new Error('private-never-store 0900000022 passwordHash mongodb://secret cookie=token');};
try{
 const failed=await commit(new Request('http://localhost:3100',{method:'POST',headers:{origin:'http://localhost:3100'},body:JSON.stringify(input)}),{params:Promise.resolve({batchId:preview.id})});
 assert.equal(failed.status,500);const body=JSON.stringify(await failed.json());
 assert.ok(logged.join('').includes('UNEXPECTED_ERROR'));
 for(const value of ['private-never-store','0900000022','passwordHash','mongodb://secret','cookie=token','Error:']){
  assert.ok(!logged.join('').includes(value));assert.ok(!body.includes(value));
 }
}finally{console.error=consoleError;PlatformAudit.create=createAudit;}
assert.equal(mem.rows('Customer').length,2);assert.equal(mem.rows('PlatformImportBatch')[0].state,'PREVIEWED');
const committed=await commitPlatformImport(actor,preview.id,input);assert.equal(committed.counts.created,1);
const replay=await commitPlatformImport(actor,preview.id,input);assert.equal(replay.replayed,true);assert.equal(mem.rows('Customer').length,3);
assert.equal(mem.rows('Customer').filter(row=>row.spaId===otherSpa).length,1);
assert.equal(mem.rows('PlatformAudit').filter(row=>row.action==='importData').length,1);
assert.deepEqual(Object.keys(mem.rows('PlatformAudit')[0].details).sort(),['batchId','counts','kind']);
const second=xlsxTemplate(['Họ và tên','Số điện thoại'],[['Khách tiếp theo','0900000033']]);
const stale=await previewPlatformImport(actor,spa,second,options);
mem.seed('Customer',[{_id:'3'.repeat(24),spaId:spa,name:'Concurrent customer',phone:'0900000033'}]);
await assert.rejects(commitPlatformImport(actor,stale.id,{previewToken:stale.previewToken,confirmedSpaName:'Spa đích'}),(e:any)=>e.status===409);
mem.rows('Spa')[0].active=false;
assert.equal((await upload()).status,409);mem.rows('Spa')[0].active=true;
assert.equal((await GET(new Request('http://localhost:3100/api/platform/spas/x/imports?kind=CUSTOMERS'),context)).status,200);
const details=await detail(new Request('http://localhost:3100'),context);assert.equal(details.status,200);const detailBody=await details.json();assert.equal(detailBody.counts.customers,3);assert.equal(detailBody.batches.length,1);
const summary=await overview();assert.equal(summary.status,200);const global=await summary.json();assert.equal(global.stats.total,2);assert.equal(global.activity.length,1);
const badCommit=await commit(new Request('http://localhost:3100',{method:'POST',headers:{origin:'http://localhost:3100'},body:JSON.stringify({...input,targetSpaId:otherSpa})}),{params:Promise.resolve({batchId:preview.id})});assert.equal(badCommit.status,400);
// A second platform admin cannot consume another admin's staged values.
const secondAdmin='4'.repeat(24);mem.seed('PlatformAdmin',[{_id:secondAdmin,name:'Other admin',active:true,role:'PLATFORM_ADMIN'}]);
await assert.rejects(commitPlatformImport({...actor,id:secondAdmin},preview.id,input),(e:any)=>e.status===404);
assert.ok(!JSON.stringify(await global).includes('passwordHash'));

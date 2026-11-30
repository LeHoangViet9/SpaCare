import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { Readable } from 'node:stream';
import mongoose from 'mongoose';
import { Spa, Product } from '../src/lib/models';
import { productImageUrl } from '../src/lib/product-image-url';
const spaA='1'.repeat(24),spaB='2'.repeat(24),image='a'.repeat(24),bytes=Buffer.from([255,216,255,1]);
let suspended=false,publicEnabled=true,actor:any=null,fileSpa=spaA,linked=true;
mock.module('../src/lib/db.ts',{namedExports:{connect:async()=>{},DatabaseUnavailableError:class extends Error{}}});
mock.module('../src/lib/auth.ts',{namedExports:{maybeActor:async()=>suspended?null:actor}});
class Bucket {
  find(){return {next:async()=>({_id:new mongoose.Types.ObjectId(image),length:bytes.length,metadata:{kind:'PRODUCT_IMAGE',spaId:fileSpa,contentType:'image/jpeg'}})};}
  openDownloadStream(){return Readable.from([bytes]);}
}
mock.module('mongoose',{defaultExport:{...mongoose,connection:{db:{}},mongo:{...mongoose.mongo,GridFSBucket:Bucket}}});
(Spa as any).findOne=(filter:any)=>({select:()=>({lean:async()=>filter._id===spaA&&!suspended&&publicEnabled?{_id:spaA}:null})});
(Product as any).exists=async(filter:any)=>{assert.equal(String(filter.spaId),spaA);assert.ok(filter.imageUrl.$in.includes('/api/product-images/'+image));assert.ok(filter.imageUrl.$in.includes(productImageUrl('/api/product-images/'+image)));return linked;};
process.env.PUBLIC_SPA_ID=spaA;
const {GET}=await import('../src/app/api/product-images/v2/[id]/route');
const {GET:legacy}=await import('../src/app/api/product-images/[id]/route');
const request=()=>new Request('http://localhost/api/product-images/v2/'+image),params={params:Promise.resolve({id:image})};
for(const handler of [GET,legacy]){
  const response=await handler(request(),params);assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store, private');assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
  suspended=true;assert.equal((await handler(request(),params)).status,404);suspended=false;
}
publicEnabled=false;assert.equal((await GET(request(),params)).status,404);
actor={spaId:spaA,role:'OWNER'};assert.equal((await GET(request(),params)).status,200);
fileSpa=spaB;assert.equal((await GET(request(),params)).status,404,'An authenticated spa A user must not see private spa B images');
fileSpa=spaA;actor=null;publicEnabled=true;linked=false;assert.equal((await GET(request(),params)).status,404,'An unlinked upload is not public');

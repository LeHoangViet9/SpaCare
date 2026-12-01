import {platformActor} from '@/lib/platform-auth';
import {checkOrigin} from '@/lib/auth';
import {commitPlatformImport} from '@/lib/platform-import';
import {limitedBody,parseImportJson} from '@/lib/platform-upload';
import {failure} from '@/lib/http';
export const runtime='nodejs';
export async function POST(request:Request,context:{params:Promise<{batchId:string}>}){
 try{checkOrigin(request);const actor=await platformActor();
  const input=parseImportJson((await limitedBody(request,2048)).toString('utf8'));
  return Response.json(await commitPlatformImport(actor,(await context.params).batchId,input),{headers:{'Cache-Control':'no-store, private'}});
 }catch(error){const response=failure(error);response.headers.set('Cache-Control','no-store, private');return response;}
}

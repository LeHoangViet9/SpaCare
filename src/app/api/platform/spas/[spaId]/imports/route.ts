import {platformActor} from '@/lib/platform-auth';
import {checkOrigin} from '@/lib/auth';
import {resolvePlatformSpa} from '@/lib/platform-dashboard';
import {inspectPlatformWorkbook,previewPlatformImport,platformImportTemplate} from '@/lib/platform-import';
import {importUpload,parseImportJson} from '@/lib/platform-upload';
import {failure} from '@/lib/http';
import {ensure} from '@/lib/rules';
export const runtime='nodejs';
export const dynamic='force-dynamic';
type Context={params:Promise<{spaId:string}>};
const privateResponse=(response:Response)=>{response.headers.set('Cache-Control','no-store, private');return response;};
export async function GET(request:Request,context:Context){
 try{
  const actor=await platformActor(),{spaId}=await context.params;await resolvePlatformSpa(actor,spaId);
  const bytes=platformImportTemplate(new URL(request.url).searchParams.get('kind'));
  return privateResponse(new Response(bytes,{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="spacare-import.xlsx"','X-Content-Type-Options':'nosniff'}}));
 }catch(error){return privateResponse(failure(error));}
}
export async function POST(request:Request,context:Context){
 try{
  checkOrigin(request);const actor=await platformActor(),{spaId}=await context.params;
  await resolvePlatformSpa(actor,spaId); // Deny unauthorized tenants before reading any upload bytes.
  const {form,bytes}=await importUpload(request),mode=form.get('mode');
  ensure(mode==='inspect'||mode==='preview','Bước nhập dữ liệu không hợp lệ.');
  return privateResponse(Response.json(mode==='inspect'?await inspectPlatformWorkbook(actor,spaId,bytes):
    await previewPlatformImport(actor,spaId,bytes,parseImportJson(form.get('options')))));
 }catch(error){return privateResponse(failure(error));}
}

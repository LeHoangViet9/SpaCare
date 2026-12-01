import {platformActor} from '@/lib/platform-auth';
import {platformSpaDetail} from '@/lib/platform-dashboard';
import {failure} from '@/lib/http';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(_request:Request,context:{params:Promise<{spaId:string}>}){
 try{return Response.json(await platformSpaDetail(await platformActor(),(await context.params).spaId),{headers:{'Cache-Control':'no-store, private'}});}
 catch(error){const response=failure(error);response.headers.set('Cache-Control','no-store, private');return response;}
}

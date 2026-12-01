import {platformActor} from '@/lib/platform-auth';
import {platformOverview} from '@/lib/platform-dashboard';
import {failure} from '@/lib/http';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(){try{return Response.json(await platformOverview(await platformActor()),{headers:{'Cache-Control':'no-store, private'}});}
catch(error){const response=failure(error);response.headers.set('Cache-Control','no-store, private');return response;}}

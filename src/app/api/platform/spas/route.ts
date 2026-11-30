import { checkOrigin } from '@/lib/auth';
import { platformActor } from '@/lib/platform-auth';
import { listPlatformSpas, platformSpaOperation } from '@/lib/platform-spas';
import { failure } from '@/lib/http';
import { z } from 'zod';
const command = z.object({ action: z.string().max(40), data: z.unknown() }).strict();
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const privateResponse = (response: Response) => { response.headers.set('Cache-Control', 'no-store, private'); return response; };
export async function GET(request: Request) {
  try {
    const admin = await platformActor();
    return privateResponse(Response.json(await listPlatformSpas(admin, Object.fromEntries(new URL(request.url).searchParams))));
  } catch (error) { return privateResponse(failure(error)); }
}
export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const admin = await platformActor();
    const body = command.parse(await request.json());
    return privateResponse(Response.json(await platformSpaOperation(admin, body.action, body.data, request.headers.get('Idempotency-Key') || '')));
  } catch (error) { return privateResponse(failure(error)); }
}

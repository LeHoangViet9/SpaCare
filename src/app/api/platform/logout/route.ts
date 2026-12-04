import { cookies } from 'next/headers';
import { checkOrigin } from '@/lib/auth';
import { platformActor, PLATFORM_COOKIE } from '@/lib/platform-auth';
import { PlatformSession } from '@/lib/models';
import { hash } from '@/lib/password';
import { failure } from '@/lib/http';
export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const admin = await platformActor(), jar = await cookies();
    const token = jar.get(PLATFORM_COOKIE)!.value;
    await PlatformSession.deleteOne({ adminId: admin.id, tokenHash: hash(token) });
    jar.delete(PLATFORM_COOKIE);
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store, private' } });
  } catch (error) { return failure(error); }
}

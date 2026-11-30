import { cookies } from 'next/headers';
import { checkOrigin } from '@/lib/auth';
import { platformLogin, PLATFORM_COOKIE } from '@/lib/platform-auth';
import { failure } from '@/lib/http';
import { logPlatformLoginFailure } from '@/lib/platform-login-diagnostics';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    try { checkOrigin(request); }
    catch (error) { logPlatformLoginFailure('check_origin', error); throw error; }
    const { token, expiresAt } = await platformLogin(await request.json());
    (await cookies()).set(PLATFORM_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', expires: expiresAt, path: '/' });
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store, private' } });
  } catch (error) { const response = failure(error); response.headers.set('Cache-Control', 'no-store, private'); return response; }
}

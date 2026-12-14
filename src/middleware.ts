import { NextResponse } from 'next/server.js';
import type { NextRequest } from 'next/server.js';
import { isWriteFrozen, maintenanceResponse } from './lib/write-freeze.ts';

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const sessionToken = request.cookies.get('spacare_session')?.value;
  const writeFrozen = isWriteFrozen();

  const isTenantLogin = pathname === '/api/auth/login' && request.method === 'POST';
  if (writeFrozen && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) && !isTenantLogin) {
    return maintenanceResponse(request.headers.get('x-request-id') || undefined);
  }

  // Protect workspace and customer routes if unauthenticated
  const isWorkspace = pathname === '/workspace' || pathname.startsWith('/workspace/');
  const isCustomer = pathname === '/customer' || pathname.startsWith('/customer/');

  const canLoadWorkspacePage = isWorkspace && request.method === 'GET';
  // Server Actions are POSTs to the page URL. Reject these requests at the
  // middleware boundary instead of rewriting them to another route.
  if (writeFrozen && isWorkspace && !canLoadWorkspacePage) {
    return maintenanceResponse(request.headers.get('x-request-id') || undefined);
  }

  if (writeFrozen && pathname !== '/maintenance' && (isCustomer || pathname === '/booking')) {
    return NextResponse.rewrite(new URL('/maintenance', request.url));
  }

  if ((isWorkspace || isCustomer) && !sessionToken) {
    const returnTo = encodeURIComponent(pathname + search);
    const loginUrl = new URL(`/login?returnTo=${returnTo}`, request.url);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/api/:path*',
    '/workspace',
    '/workspace/:path*',
    '/customer',
    '/customer/:path*',
    '/booking',
    '/booking/:path*',
  ],
};

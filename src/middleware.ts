import { NextResponse, type NextRequest } from 'next/server';
import { requestOrigin } from '@/lib/request-origin';
import { buildContentSecurityPolicy, createNonce } from '@/lib/csp';

const CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Two jobs.
 * 1. Data requests (/api): another website cannot make a signed-in browser change data here. A browser always
 *    names the page a changing request came from (the Origin header); if it is not this site, the request is
 *    refused. Requests with no Origin at all (phone tracking apps, scheduled jobs) are not browsers and never
 *    reach this check; they still need their own key or session, which every route verifies itself.
 * 2. Pages: each page load gets its own one-time code, and the page's scripts must carry it to run.
 */
export function middleware(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith('/api/')) {
    if (!CHANGING_METHODS.has(request.method)) return NextResponse.next();
    const origin = request.headers.get('origin');
    const expected = requestOrigin(request);
    if (origin === null || expected === null || origin === expected) return NextResponse.next();
    return NextResponse.json({ success: false, error: 'Requests from other websites are not allowed.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }

  const nonce = createNonce();
  const policy = buildContentSecurityPolicy(nonce, process.env.NODE_ENV !== 'production');
  // Next reads the code from the request's policy and stamps it on its own scripts; the layout stamps its two.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

export const config = {
  matcher: [
    // Data requests are only checked when the request names an origin, which keeps phone-tracking pings and cron calls off this path entirely.
    { source: '/api/:path*', has: [{ type: 'header', key: 'origin' }] },
    // Pages (not files, which have a dot in the name, and not link prefetches, which render no scripts).
    {
      source: '/((?!api/|_next/|.*\\..*).*)',
      missing: [{ type: 'header', key: 'next-router-prefetch' }, { type: 'header', key: 'purpose', value: 'prefetch' }],
    },
  ],
};

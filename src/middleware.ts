import { NextResponse, type NextRequest } from 'next/server';
import { requestOrigin } from '@/lib/request-origin';

const CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Another website cannot make a signed-in browser change data here. A browser always names the page a
 * changing request came from (the Origin header); if it is not this site, the request is refused.
 * Requests with no Origin at all (phone tracking apps, scheduled jobs) are not browsers and never reach
 * this check; they still need their own key or session, which every route verifies itself.
 */
export function middleware(request: NextRequest) {
  if (!CHANGING_METHODS.has(request.method)) return NextResponse.next();
  const origin = request.headers.get('origin');
  const expected = requestOrigin(request);
  if (origin === null || expected === null || origin === expected) return NextResponse.next();
  return NextResponse.json({ success: false, error: 'Requests from other websites are not allowed.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
}

export const config = {
  // Only runs when the request names an origin, which keeps phone-tracking pings and cron calls off this path entirely.
  matcher: [{ source: '/api/:path*', has: [{ type: 'header', key: 'origin' }] }],
};

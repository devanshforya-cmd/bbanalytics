import { NextResponse } from 'next/server';
import { requireFeatureAccess } from '@/lib/auth-guard';
import { isSameOriginRequest } from '@/lib/request-origin';
import { openServerWorkspace } from '@/lib/db/server-workspace';
import { previewWebsiteOrders, saveWebsiteOrders, WebsiteImportError } from '@/lib/db/website-order-service';
import { apiFailure, readBody, ApiInputError } from '../_workspace';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await requireFeatureAccess(request, 'orderflow', 'CREATE'); if (auth.response) return auth.response;
  if (request.headers.get('x-workspace-user') !== auth.user.id) return NextResponse.json({ success: false, error: 'The signed-in account changed. Refresh and sign in again.' }, { status: 409 });
  if (!isSameOriginRequest(request, true)) return NextResponse.json({ success: false, error: 'Invalid request origin.' }, { status: 403 });
  try {
    if (Number(request.headers.get('content-length') || 0) > 900000) throw new ApiInputError('The file is too large.', 413);
    const body = await readBody(request);
    if (!['preview', 'commit'].includes(body?.action)) throw new ApiInputError('Choose preview or commit.');
    const workspace = await openServerWorkspace(auth.user);
    try {
      if (body.action === 'preview') return NextResponse.json({ success: true, ...previewWebsiteOrders(body, workspace) }, { headers: { 'Cache-Control': 'no-store' } });
      return NextResponse.json({ success: true, ...await saveWebsiteOrders(body, workspace) }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      if (error instanceof WebsiteImportError) throw new ApiInputError(error.message, error.status);
      throw error;
    }
  } catch (error) { return apiFailure(error, 'The website orders were not saved.'); }
}

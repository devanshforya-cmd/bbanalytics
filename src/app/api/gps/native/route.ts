import { readWorkspaceResetState } from '@/lib/db/workspace-reset-server';
import { NextResponse } from 'next/server';
import { authenticateDevice } from '@/lib/gps-device';
import { parseNativeFix } from '@/lib/gps-validation';
import { inServerWorkHours, saveTrustedGps } from '@/lib/gps-server';
import { isFieldOfficer } from '@/lib/staff-roles';

export const dynamic = 'force-dynamic';
const response = (status: number, message: string) => new NextResponse(message, { status, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' } });

/** OsmAnd-compatible receiver for an explicitly paired Traccar Client. Never log its identifier. */
async function receive(request: Request) {
  if (Number(request.headers.get('content-length') || 0) > 8192 || request.url.length > 8192) return response(413, 'Request too large');
  try {
    if ((await readWorkspaceResetState()).resetting) return response(503, 'Workspace reset in progress');
    const params = new URL(request.url).searchParams;
    if (request.method === 'POST') {
      const reader = request.body?.getReader();
      let body = '';
      let size = 0;
      const decoder = new TextDecoder();
      if (reader) {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > 8192) { await reader.cancel(); return response(413, 'Request too large'); }
          body += decoder.decode(chunk.value, { stream: true });
        }
        body += decoder.decode();
      }
      for (const [key, value] of new URLSearchParams(body)) params.set(key, value);
    }
    const device = await authenticateDevice(params.get('id') || params.get('deviceid') || '');
    if (!device.ok) return response(device.status, device.message);
    const user = device.user;
    const working = await inServerWorkHours(user, isFieldOfficer(user));
    if (!working && (user.dutyStatus === 'OFFLINE' || user.dutyStatus === 'ON_LEAVE')) return response(200, 'Duty ended; position not stored');
    let fix;
    try { fix = parseNativeFix(params); } catch { return response(400, 'Invalid position or timestamp'); }
    await saveTrustedGps(user, fix, user.dutyStatus === 'ON_BREAK' && !working ? 'IDLE' : 'IN_TRANSIT', undefined, fix.batteryLevel, { source: 'traccar' });
    return response(200, 'OK');
  } catch { return response(503, 'GPS receiver temporarily unavailable'); }
}

export const GET = receive;
export const POST = receive;

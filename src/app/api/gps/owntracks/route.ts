import { NextResponse } from 'next/server';
import { readWorkspaceResetState } from '@/lib/db/workspace-reset-server';
import { authenticateDevice } from '@/lib/gps-device';
import { inServerWorkHours, saveTrustedGps } from '@/lib/gps-server';
import { identifierFromBasicAuth, parseOwnTracksMessage } from '@/lib/owntracks';
import { isFieldOfficer } from '@/lib/staff-roles';

export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;
const MAX_MESSAGES = 100;
/** Fixes this inaccurate are kept out of the trail altogether; the app is told "received" so it does not retry them. */
const STORE_MAX_ACCURACY_M = 1000;

/** The Brand Bucket Field Android app names itself in its User-Agent; anything else is the OwnTracks app. */
const APP_USER_AGENT = /^BrandBucketField\//;

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store', ...extra } });

/**
 * OwnTracks HTTP-mode receiver. The Brand Bucket Field Android app and the OwnTracks app (free, Android and iPhone) keep reporting in the
 * background with the screen off, and queues fixes while there is no signal. It POSTs one JSON
 * message per fix with Basic auth: the username is the person's id and the password is the private
 * token created on the GPS panel. Any 2xx counts as "delivered"; an empty array is the normal reply.
 */
export async function POST(request: Request) {
  try {
    if (Number(request.headers.get('content-length') || 0) > MAX_BODY_BYTES) return json({ error: 'Request too large' }, 413);
    if ((await readWorkspaceResetState()).resetting) return json({ error: 'Workspace reset in progress' }, 503);

    const device = await authenticateDevice(identifierFromBasicAuth(request.headers.get('authorization')));
    if (!device.ok) return json({ error: device.message }, device.status, device.status === 401 ? { 'WWW-Authenticate': 'Basic realm="Brand Bucket GPS", charset="UTF-8"' } : {});
    const user = device.user;

    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return json({ error: 'Request too large' }, 413);
    let body: unknown;
    try { body = JSON.parse(text); } catch { return json({ error: 'Invalid JSON' }, 400); }
    const messages = (Array.isArray(body) ? body : [body]).slice(0, MAX_MESSAGES);

    // Off duty or on leave: acknowledge (so the app does not queue and retry) but keep nothing.
    const working = await inServerWorkHours(user, isFieldOfficer(user));
    if (!working && (user.dutyStatus === 'OFFLINE' || user.dutyStatus === 'ON_LEAVE')) return json([]);

    const results = messages.map((message) => parseOwnTracksMessage(message));
    // Oldest first, so the live position ends on the newest fix even if the phone sent a batch.
    const fixes = results.flatMap((result) => result.kind === 'fix' ? [result.fix] : []).sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
    const invalid = results.filter((result) => result.kind === 'invalid').length;
    // A batch made only of bad messages is a client error; anything else is acknowledged.
    if (!fixes.length && invalid && invalid === results.length) return json({ error: 'Invalid position or timestamp' }, 400);

    const status = user.dutyStatus === 'ON_BREAK' && !working ? 'IDLE' : 'IN_TRANSIT';
    const source = APP_USER_AGENT.test(request.headers.get('user-agent') || '') ? 'app' : 'owntracks';
    for (const fix of fixes) {
      if (fix.accuracy !== undefined && fix.accuracy > STORE_MAX_ACCURACY_M) continue;
      await saveTrustedGps(user, fix, status, undefined, fix.batteryLevel, { source, speedKmh: fix.speedKmh, trigger: fix.trigger, conn: fix.conn });
    }
    return json([]);
  } catch { return json({ error: 'GPS receiver temporarily unavailable' }, 503); }
}

/** A browser opening this address sees that it is alive; position reports are POST only. */
export async function GET() {
  return json({ ok: true, protocol: 'OwnTracks HTTP', note: 'POST location messages here with Basic auth.' });
}

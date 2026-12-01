import { NextResponse } from 'next/server';
import { requireFeatureAccess } from '@/lib/auth-guard';
import { supabaseAdmin } from '@/lib/db/supabase-server';
import { openServerWorkspace } from '@/lib/db/server-workspace';
import { nepalDay } from '@/lib/field-activity';
import { summariseDay, type DaySummary } from '@/lib/gps-analysis';
import { analyseOfficerDay, nowState, placesFor } from '@/lib/gps-track-server';
import type { LiveStaff, NowState } from '@/lib/gps-types';
import { isFieldOfficer } from '@/lib/staff-roles';
import { apiFailure, scopeOfficerIds } from '../../_workspace';

export const dynamic = 'force-dynamic';

/**
 * Everyone this account may see, with their last position and what they have done today: where they
 * are right now (at a store, moving, or out of signal), kilometres, stops and time in stores.
 */
export async function GET(request: Request) {
  const auth = await requireFeatureAccess(request, 'gps_tracking', 'VIEW');
  if (auth.response) return auth.response;
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return NextResponse.json({ success: false, error: 'GPS storage is not configured.' }, { status: 503 });
  try {
    const { db } = await openServerWorkspace(auth.user);
    const visible = scopeOfficerIds(db, auth.user, 'gps_tracking');
    const staff = db.getUsers().filter((user) => user.active !== false && user.is_active !== false && isFieldOfficer(user) && (visible === null || visible.has(user.id)));
    const ids = staff.map((user) => user.id);
    const pings = new Map<string, Record<string, any>>();
    for (let offset = 0; offset < ids.length; offset += 200) {
      const { data, error } = await supabaseAdmin.from('gps_pings').select('officer_id,lat,lng,created_at,accuracy_m,speed_kmh,battery_level,source').in('officer_id', ids.slice(offset, offset + 200));
      if (error) return NextResponse.json({ success: false, error: 'GPS data could not be loaded.' }, { status: 503 });
      for (const row of data || []) pings.set(row.officer_id, row);
    }
    const now = Date.now();
    const today = nepalDay(new Date(now).toISOString());
    const places = placesFor(db);
    const result: LiveStaff[] = new Array(staff.length);
    // Only people who reported today need their day worked out.
    let next = 0;
    const worker = async () => {
      for (;;) {
        const index = next++;
        if (index >= staff.length) return;
        const user = staff[index];
        const ping = pings.get(user.id);
        let summary: DaySummary | null = null;
        let state: NowState = { kind: 'NONE' };
        if (ping && nepalDay(ping.created_at) === today) {
          const analysis = await analyseOfficerDay(user.id, today, places, now);
          summary = summariseDay(analysis);
          state = nowState(analysis, now);
        }
        result[index] = {
          officerId: user.id, officerName: user.fullName, dutyStatus: user.dutyStatus || 'OFFLINE',
          position: ping ? { lat: Number(ping.lat), lng: Number(ping.lng), at: ping.created_at, accuracyM: ping.accuracy_m ?? null, speedKmh: ping.speed_kmh ?? null, battery: ping.battery_level ?? null, source: ping.source ?? null } : null,
          today: summary, now: state,
        };
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, staff.length) }, worker));
    result.sort((a, b) => Number(!!b.position) - Number(!!a.position) || (b.position?.at || '').localeCompare(a.position?.at || '') || a.officerName.localeCompare(b.officerName));
    return NextResponse.json({ success: true, data: result, serverTime: new Date(now).toISOString() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return apiFailure(error, 'GPS data could not be loaded.'); }
}

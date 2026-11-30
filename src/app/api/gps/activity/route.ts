import { NextResponse } from 'next/server';
import { requireFeatureAccess } from '@/lib/auth-guard';
import { supabaseAdmin } from '@/lib/db/supabase-server';
import { openServerWorkspace } from '@/lib/db/server-workspace';
import { nepalDayStart, travelByDay } from '@/lib/field-activity';
import { ApiInputError, apiFailure, scopeOfficerIds } from '../../_workspace';

export const dynamic = 'force-dynamic';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 93;

/**
 * Kilometres travelled and first/last GPS position per person per day, for the people this
 * account can see on staff scorecards. ?from=YYYY-MM-DD&to=YYYY-MM-DD (Nepal days, at most 93).
 */
export async function GET(request: Request) {
  const auth = await requireFeatureAccess(request, 'staff_scorecards', 'VIEW');
  if (auth.response) return auth.response;
  try {
    const params = new URL(request.url).searchParams;
    const from = params.get('from') || '';
    const to = params.get('to') || '';
    if (!DAY.test(from) || !DAY.test(to) || from > to) throw new ApiInputError('Choose a valid date range.');
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > MAX_DAYS) throw new ApiInputError(`Choose ${MAX_DAYS} days or fewer.`);
    const { db } = await openServerWorkspace(auth.user);
    const visible = scopeOfficerIds(db, auth.user, 'staff_scorecards');
    const ids = db.getUsers().filter((user) => !visible || visible.has(user.id)).map((user) => user.id);
    const start = nepalDayStart(from);
    const end = nepalDayStart(new Date(Date.parse(`${to}T00:00:00Z`) + 86400000).toISOString().slice(0, 10));
    const rows: { officer_id: string; lat: number; lng: number; captured_at: string; accuracy_m: number | null }[] = [];
    for (let i = 0; i < ids.length; i += 200) {
      const batch = ids.slice(i, i + 200);
      // The database returns at most 1,000 rows per request: page through every point.
      for (let offset = 0; offset < 500000; offset += 1000) {
        const { data, error } = await supabaseAdmin.from('gps_track').select('officer_id,lat,lng,captured_at,accuracy_m')
          .in('officer_id', batch).gte('captured_at', start).lt('captured_at', end)
          .order('captured_at', { ascending: true }).order('id', { ascending: true }).range(offset, offset + 999);
        if (error) return NextResponse.json({ success: false, error: 'Travel data could not be loaded.' }, { status: 503 });
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
    }
    return NextResponse.json({ success: true, data: travelByDay(rows) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return apiFailure(error, 'Travel data could not be loaded.'); }
}

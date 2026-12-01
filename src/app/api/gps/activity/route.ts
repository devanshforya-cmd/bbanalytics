import { NextResponse } from 'next/server';
import { requireFeatureAccess } from '@/lib/auth-guard';
import { openServerWorkspace } from '@/lib/db/server-workspace';
import type { DayTravel } from '@/lib/field-activity';
import { placesFor, summariesFor } from '@/lib/gps-track-server';
import { ApiInputError, apiFailure, scopeOfficerIds } from '../../_workspace';

export const dynamic = 'force-dynamic';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 93;

/**
 * Kilometres travelled (from the cleaned trail) and first/last GPS position per person per day, for the people this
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
    // The same cleaned trail the live map uses: jitter-free kilometres, not a raw sum of GPS steps.
    const places = placesFor(db);
    const deadline = Date.now() + 20000;
    let result = await summariesFor(ids, from, to, places);
    while (result.incomplete && Date.now() < deadline) result = await summariesFor(ids, from, to, places);
    const data: DayTravel[] = result.rows.map((row) => ({ officerId: row.officerId, day: row.day, km: row.km, firstAt: row.firstAt || '', lastAt: row.lastAt || '', points: row.fixesUsed }));
    return NextResponse.json({ success: true, data, incomplete: result.incomplete }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return apiFailure(error, 'Travel data could not be loaded.'); }
}

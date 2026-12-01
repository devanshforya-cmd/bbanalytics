import { NextResponse } from 'next/server';
import { requireFeatureAccess } from '@/lib/auth-guard';
import { openServerWorkspace } from '@/lib/db/server-workspace';
import { placesFor, summariesFor } from '@/lib/gps-track-server';
import { isFieldOfficer } from '@/lib/staff-roles';
import { ApiInputError, apiFailure, scopeOfficerIds } from '../../_workspace';

export const dynamic = 'force-dynamic';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 93;
const TIME_BUDGET_MS = 20000;

/**
 * Per person per day: kilometres, stops, time in stores / at the office / elsewhere / travelling, and
 * how good the signal was. ?from=…&to=… (Nepal days, at most 93) and optionally &officerId=…
 * Finished days come from the saved summaries, so a month loads quickly.
 */
export async function GET(request: Request) {
  const auth = await requireFeatureAccess(request, 'gps_tracking', 'VIEW');
  if (auth.response) return auth.response;
  try {
    const params = new URL(request.url).searchParams;
    const from = params.get('from') || '';
    const to = params.get('to') || '';
    if (!DAY.test(from) || !DAY.test(to) || from > to) throw new ApiInputError('Choose a valid date range.');
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > MAX_DAYS) throw new ApiInputError(`Choose ${MAX_DAYS} days or fewer.`);
    const { db } = await openServerWorkspace(auth.user);
    const visible = scopeOfficerIds(db, auth.user, 'gps_tracking');
    const only = params.get('officerId');
    const ids = db.getUsers().filter((user) => isFieldOfficer(user) && user.active !== false && (visible === null || visible.has(user.id)) && (!only || user.id === only)).map((user) => user.id);
    if (only && !ids.length) throw new ApiInputError('Not found.', 404);
    const places = placesFor(db);
    const deadline = Date.now() + TIME_BUDGET_MS;
    let result = await summariesFor(ids, from, to, places);
    while (result.incomplete && Date.now() < deadline) result = await summariesFor(ids, from, to, places);
    return NextResponse.json({ success: true, data: result.rows, incomplete: result.incomplete }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return apiFailure(error, 'Travel data could not be loaded.'); }
}

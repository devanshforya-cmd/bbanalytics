import { NextResponse } from 'next/server';
import { requireFeatureAccess } from '@/lib/auth-guard';
import { openServerWorkspace } from '@/lib/db/server-workspace';
import { analyseOfficerDay, nowState, placesFor } from '@/lib/gps-track-server';
import { snapTrips } from '@/lib/osrm';
import { ApiInputError, apiFailure, scopeOfficerIds } from '../../_workspace';

export const dynamic = 'force-dynamic';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * One person's day in full: the cleaned trace, every stop (with the store or office it was at and how
 * long), every trip with its kilometres, signal gaps, and the beat visits they logged that day so the
 * office can compare "checked in" with "was actually there". ?officerId=…&day=YYYY-MM-DD
 */
export async function GET(request: Request) {
  const auth = await requireFeatureAccess(request, 'gps_tracking', 'VIEW');
  if (auth.response) return auth.response;
  try {
    const params = new URL(request.url).searchParams;
    const officerId = params.get('officerId') || '';
    const day = params.get('day') || '';
    if (!officerId || !DAY.test(day)) throw new ApiInputError('Choose a person and a valid day.');
    const { db } = await openServerWorkspace(auth.user);
    const visible = scopeOfficerIds(db, auth.user, 'gps_tracking');
    const officer = db.getUsers().find((user) => user.id === officerId);
    if (!officer || (visible !== null && !visible.has(officerId))) throw new ApiInputError('Not found.', 404);
    const places = placesFor(db);
    const now = Date.now();
    const analysis = await analyseOfficerDay(officerId, day, places, now);
    await snapTrips(analysis);
    const beats = db.getBeatItemsFor(officerId).filter((beat) => beat.dateAd === day).map((beat) => ({
      id: beat.id, storeName: beat.storeName, entityId: beat.entityId, status: beat.status, checkedInAt: beat.checkedInAt || null, checkedOutAt: beat.checkedOutAt || null,
      lat: beat.lat ?? null, lng: beat.lng ?? null, checkInDistanceM: beat.checkInDistanceM ?? null,
    }));
    const office = db.getOfficeLocation();
    return NextResponse.json({ success: true, data: { officerId, officerName: officer.fullName, day, analysis, now: nowState(analysis, now), beats, office } }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return apiFailure(error, 'Travel data could not be loaded.'); }
}

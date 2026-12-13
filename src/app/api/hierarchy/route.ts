import { NextResponse } from 'next/server';
import { forgetTeamLeads } from '@/lib/db/team-lead';
import { requireAuth } from '@/lib/auth-guard';
import { isSuperAdmin } from '@/lib/permissions';
import { isSameOriginRequest } from '@/lib/request-origin';
import { supabaseAdmin } from '@/lib/db/supabase-server';
import { readStoredUsers, recordAccessChange } from '@/lib/db/server-workspace';
import { planHierarchyChange } from '@/lib/hierarchy';

export const dynamic = 'force-dynamic';
const failure = (message: string, status = 400) => NextResponse.json({ success: false, error: message }, { status, headers: { 'Cache-Control': 'private, no-store' } });
const PERSON_ID = /^[A-Za-z0-9_:-]{1,180}$/;

/** Settings > Staff > Hierarchy: save a batch of "who reports to whom" changes, checked together so none can make a circle. */
export async function PATCH(request: Request) {
  const auth = await requireAuth(request);
  if (auth.response) return auth.response;
  if (!isSuperAdmin(auth.user)) return failure('Only a Super Admin can change who reports to whom.', 403);
  if (!isSameOriginRequest(request, true)) return failure('Invalid request origin.', 403);
  let body: any;
  try { body = await request.json(); } catch { return failure('Invalid JSON request.'); }
  const asked: unknown = body?.changes;
  const entries = asked && typeof asked === 'object' && !Array.isArray(asked) ? Object.entries(asked as Record<string, unknown>) : null;
  if (!entries || entries.length < 1 || entries.length > 500) return failure('Choose who should report to whom.');
  for (const [person, managers] of entries) {
    if (!PERSON_ID.test(person) || !Array.isArray(managers) || managers.length > 1 || managers.some((id) => typeof id !== 'string' || !PERSON_ID.test(id))) return failure('Choose one valid person to report to.');
  }

  let people;
  try { people = await readStoredUsers(); } catch { return failure('Staff are temporarily unavailable.', 503); }
  let changes;
  try { changes = planHierarchyChange(people, Object.fromEntries(entries) as Record<string, string[]>); }
  catch (error) { return failure(error instanceof Error ? error.message : 'These changes are not allowed.'); }

  const saved: { id: string; reportsToIds: string[] }[] = [];
  for (const change of changes) {
    const { error } = await supabaseAdmin.rpc('update_staff_user', { p_actor: auth.user.id, p_id: change.id, p_patch: { reports_to_ids: change.reportsToIds, reports_to_id: change.reportsToIds[0] ?? null } });
    if (error) { console.error('[Hierarchy] Change failed:', error.code); continue; }
    saved.push(change);
  }
  if (saved.length) forgetTeamLeads();
  if (saved.length) await recordAccessChange(auth.user, 'UPDATE', 'users', 'hierarchy', { reportingChanges: saved.length, people: saved.slice(0, 20).map((change) => people.find((person) => person.id === change.id)?.fullName) });
  if (saved.length < changes.length) return failure(`${saved.length} of ${changes.length} changes were saved. Refresh and set the rest again.`, 503);
  return NextResponse.json({ success: true, data: saved }, { headers: { 'Cache-Control': 'private, no-store' } });
}

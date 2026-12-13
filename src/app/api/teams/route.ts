import { randomUUID } from 'node:crypto';
import { forgetTeamLeads } from '@/lib/db/team-lead';
import { NextResponse } from 'next/server';
import { requireAuth, requireFeatureAccess } from '@/lib/auth-guard';
import { isSuperAdmin } from '@/lib/permissions';
import { isSameOriginRequest } from '@/lib/request-origin';
import { supabaseAdmin } from '@/lib/db/supabase-server';
import { mapStoredTeam, readStoredTeams, readStoredUsers, recordAccessChange } from '@/lib/db/server-workspace';
import { TEAM_ID_PATTERN, withAdmins } from '@/lib/team';
import { planReportingChange, type ReportingChange } from '@/lib/hierarchy';

export const dynamic = 'force-dynamic';
const failure = (message: string, status = 400) => NextResponse.json({ success: false, error: message }, { status, headers: { 'Cache-Control': 'private, no-store' } });
const PERSON_ID = /^[A-Za-z0-9_:-]{1,180}$/;
const STORE_ID = /^[A-Za-z0-9_:.-]{1,180}$/;
const DIVISIONS = new Set(['ALL', 'D2C', 'B2B']);

async function superAdmin(request: Request) {
  const auth = await requireAuth(request);
  if (auth.response) return auth;
  if (!isSuperAdmin(auth.user)) return { response: failure('Only a Super Admin can manage teams.', 403) };
  if (!isSameOriginRequest(request, true)) return { response: failure('Invalid request origin.', 403) };
  return auth;
}

export async function GET(request: Request) {
  const auth = await requireFeatureAccess(request, 'settings', 'VIEW');
  if (auth.response) return auth.response;
  try { return NextResponse.json({ success: true, data: await readStoredTeams() }, { headers: { 'Cache-Control': 'private, no-store' } }); }
  catch { return failure('Teams are temporarily unavailable.', 503); }
}

async function save(request: Request, creating: boolean) {
  const auth = await superAdmin(request);
  if (auth.response) return auth.response;
  let body: any;
  try { body = await request.json(); } catch { return failure('Invalid JSON request.'); }
  const name = String(body?.name || '').trim();
  if (!name || name.length > 60) return failure('Give the team a name of 1–60 characters.');
  const description = String(body?.description || '').trim().slice(0, 240);
  const color = /^#[0-9a-f]{6}$/i.test(body?.color || '') ? body.color : '#1470b0';
  const id = creating ? `team_${randomUUID().replace(/-/g, '').slice(0, 20)}` : String(body?.id || '');
  if (!TEAM_ID_PATTERN.test(id)) return failure('A valid team is required.');
  const memberIds: unknown = body?.memberIds ?? [];
  if (!Array.isArray(memberIds) || memberIds.length > 500 || memberIds.some((member) => typeof member !== 'string' || !PERSON_ID.test(member))) return failure('Choose valid team members.');

  let current: Awaited<ReturnType<typeof readStoredTeams>>[number] | undefined;
  try { current = (await readStoredTeams()).find((team) => team.id === id); } catch { return failure('Teams are temporarily unavailable.', 503); }
  // An update that leaves a setting out keeps what the team already has.
  const division = body?.division === undefined ? (current?.division || 'ALL') : String(body.division);
  if (!DIVISIONS.has(division)) return failure('Choose All, D2C or B2B for what this team works on.');
  const removedAdminIds: unknown = body?.removedAdminIds ?? current?.removedAdminIds ?? [];
  if (!Array.isArray(removedAdminIds) || removedAdminIds.length > 200 || removedAdminIds.some((member) => typeof member !== 'string' || !PERSON_ID.test(member))) return failure('Choose valid Super Admins to take out of this team.');
  const access = body?.storeAccess ?? current?.storeAccess ?? { mode: 'ALL' };
  let storeAccess: { mode: 'ALL' } | { mode: 'SELECTED'; ids: string[] };
  if (access?.mode === 'SELECTED') {
    const ids: unknown = access.ids;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 3000 || ids.some((value) => typeof value !== 'string' || !STORE_ID.test(value))) return failure('Pick at least one store or branch, or choose All stores.');
    storeAccess = { mode: 'SELECTED', ids: [...new Set(ids as string[])] };
  } else if (access?.mode === 'ALL') storeAccess = { mode: 'ALL' };
  else return failure('Choose All stores or pick the stores this team can see.');

  let existing;
  try { existing = await readStoredTeams(); } catch { return failure('Teams are temporarily unavailable.', 503); }
  if (!creating && !existing.some((team) => team.id === id)) return failure('Team not found.', 404);
  if (existing.some((team) => team.id !== id && team.name.toLowerCase() === name.toLowerCase())) return failure('Another team already has this name.', 409);

  // Who reports to whom inside this team. Everything is checked against the final picture before anything is written.
  let reportingChanges: ReportingChange[] = [];
  if (body?.reporting !== undefined && body.reporting !== null) {
    const asked: unknown = body.reporting;
    const entries = asked && typeof asked === 'object' && !Array.isArray(asked) ? Object.entries(asked as Record<string, unknown>) : null;
    if (!entries || entries.length > 500 || entries.some(([person, parent]) => !PERSON_ID.test(person) || (parent !== null && (typeof parent !== 'string' || !PERSON_ID.test(parent))))) return failure('Choose valid people to report to.');
    if (entries.length) {
      try {
        const people = await readStoredUsers();
        const [effective] = withAdmins([{ id, memberIds: [...new Set(memberIds as string[])], division: division as 'ALL' | 'D2C' | 'B2B', removedAdminIds: [...new Set(removedAdminIds as string[])] }], people);
        reportingChanges = planReportingChange(people, effective.memberIds, Object.fromEntries(entries) as Record<string, string | null>);
      } catch (error) {
        if (error instanceof Error && !/could not be loaded/i.test(error.message)) return failure(error.message);
        return failure('Staff are temporarily unavailable.', 503);
      }
    }
  }

  const { data, error } = await supabaseAdmin.rpc('save_staff_team', { p_actor: auth.user.id, p_team: { id, name, description, color, memberIds: [...new Set(memberIds as string[])], division, removedAdminIds: [...new Set(removedAdminIds as string[])], storeAccess } });
  if (error) {
    if (error.code === '23505') return failure('Another team already has this name.', 409);
    if (error.code === '22023') return failure(error.message, 403);
    console.error('[Teams] Save failed:', error.code);
    return failure('The team was not saved. Please retry.', 503);
  }
  const team = mapStoredTeam(data);
  let reportingFailed = 0;
  for (const change of reportingChanges) {
    const { error: reportingError } = await supabaseAdmin.rpc('update_staff_user', { p_actor: auth.user.id, p_id: change.id, p_patch: { reports_to_ids: change.reportsToIds, reports_to_id: change.reportsToIds[0] ?? null } });
    if (reportingError) { reportingFailed += 1; console.error('[Teams] Reporting change failed:', reportingError.code); }
  }
  if (reportingChanges.length) forgetTeamLeads();
  await recordAccessChange(auth.user, creating ? 'CREATE' : 'UPDATE', 'staffTeams', id, { name, people: team.memberIds.length, division, stores: storeAccess.mode === 'ALL' ? 'all' : storeAccess.ids.length, reportingChanges: reportingChanges.length - reportingFailed });
  if (reportingFailed) return failure(`The team was saved, but ${reportingFailed} reporting ${reportingFailed === 1 ? 'change was' : 'changes were'} not. Open the team and set ${reportingFailed === 1 ? 'it' : 'them'} again.`, 503);
  return NextResponse.json({ success: true, data: team }, { status: creating ? 201 : 200, headers: { 'Cache-Control': 'private, no-store' } });
}

export const POST = (request: Request) => save(request, true);
export const PATCH = (request: Request) => save(request, false);

export async function DELETE(request: Request) {
  const auth = await superAdmin(request);
  if (auth.response) return auth.response;
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!TEAM_ID_PATTERN.test(id)) return failure('A valid team is required.');
  const { error } = await supabaseAdmin.rpc('delete_staff_team', { p_actor: auth.user.id, p_id: id });
  if (error) return failure(error.code === '22023' ? error.message : 'The team was not deleted. Please retry.', error.code === '22023' ? 403 : 503);
  await recordAccessChange(auth.user, 'DELETE', 'staffTeams', id, {});
  return NextResponse.json({ success: true });
}

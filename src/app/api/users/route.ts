import { makesLoop } from '@/lib/team';
import { forgetTeamLeads } from '@/lib/db/team-lead';
import { isSameOriginRequest } from '@/lib/request-origin';
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { requireFeatureAccess } from '@/lib/auth-guard';
import { isSuperAdmin } from '@/lib/permissions';
import { hashPassword } from '@/lib/password-utils';
import { passwordPolicyError } from '@/lib/password-policy';
import { AUTH_SESSION_COOKIE, AUTH_SESSION_MAX_AGE_SECONDS, createSessionToken, getAuthSessionSecret, secureSessionCookie } from '@/lib/auth-session';
import { supabaseAdmin } from '@/lib/db/supabase-server';
import { mapStoredUser, readStoredUsers, recordAccessChange } from '@/lib/db/server-workspace';
import { normalizeAccessMap, resolveAccess } from '@/lib/roles';
import { staffPatch } from '@/lib/staff-validation';
import { divisionRole, isReservedRoleId } from '@/lib/division-roles';

export const dynamic = 'force-dynamic';
const failure = (message: string, status = 400) => NextResponse.json({ success: false, error: message }, { status });

export async function GET(request: Request) {
  const auth = await requireFeatureAccess(request, 'settings', 'VIEW');
  if (auth.response) return auth.response;
  try { const data = await readStoredUsers(); return NextResponse.json({ success: true, count: data.length, data }, { headers: { 'Cache-Control': 'private, no-store' } }); }
  catch { return failure('Staff records are temporarily unavailable.', 503); }
}

async function save(request: Request, creating: boolean) {
  const auth = await requireFeatureAccess(request, 'settings', creating ? 'CREATE' : 'EDIT');
  if (auth.response) return auth.response;
  if (!isSuperAdmin(auth.user)) return failure('Only the Super Admin can manage staff accounts.', 403);
  if (!isSameOriginRequest(request, true)) return failure('Invalid request origin.', 403);
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return failure('Invalid staff request.');
    const id = creating ? (body.id || `user_${randomUUID()}`) : body.id;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_:-]{1,180}$/.test(id)) return failure('A valid staff ID is required.');
    // The admin level is the only way to become a D2C or B2B Super Admin; their role is built in.
    const level = body.adminLevel;
    delete body.adminLevel;
    if (level !== undefined && !['NONE', 'ALL', 'D2C', 'B2B'].includes(level)) return failure('Choose a valid admin level.');
    // Administrators see every store: a personal store list does not apply to them.
    if (level === 'ALL' || level === 'D2C' || level === 'B2B') body.storeAccess = { mode: 'ALL' };
    if (level === 'ALL') body.isSuperAdmin = true;
    else if (level === 'D2C' || level === 'B2B') {
      body.isSuperAdmin = false; body.roleId = divisionRole(level).id; body.accessOverrides = {}; body.assignedBrands = ['ALL'];
      const built = divisionRole(level);
      let current: { id: string; customPermissions: Record<string, unknown> }[] = [];
      try { current = (await readStoredUsers()).filter((user) => !isSuperAdmin(user) && (user.customPermissions as any)?._role?.id === built.id).map((user) => ({ id: user.id, customPermissions: resolveAccess(built.permissions, {}, { id: built.id, name: built.name }) as Record<string, unknown> })); }
      catch { return failure('Staff records are temporarily unavailable.', 503); }
      // Everyone already at this level gets the catalog's current pages along with it.
      const { error: roleError } = await supabaseAdmin.rpc('save_staff_role', { p_actor: auth.user.id, p_role: { id: built.id, name: built.name, description: built.description, color: built.color, permissions: built.permissions }, p_users: current.filter((user) => user.id !== id) });
      if (roleError) return failure(roleError.code === '23505' ? `A role named “${built.name}” already exists. Rename it under Roles, then try again.` : 'The admin level was not saved. Please retry.', roleError.code === '23505' ? 409 : 503);
    } else if (isReservedRoleId(body.roleId)) return failure('Choose “D2C Super Admin” or “B2B Super Admin” under Admin level instead of as a role.');
    // Access comes from a role plus one-off changes, worked out here, never taken from the browser as-is.
    const access = body.roleId !== undefined || body.accessOverrides !== undefined || body.isSuperAdmin !== undefined;
    if (access) delete body.customPermissions;
    if (body.isSuperAdmin !== undefined) body.role = body.isSuperAdmin === true ? 'SUPER_ADMIN' : (body.role && body.role !== 'SUPER_ADMIN' ? body.role : 'STAFF');
    let patch: Record<string, any>;
    try { patch = staffPatch(body, creating); } catch (error) { return failure(error instanceof Error ? error.message : 'Invalid staff details.'); }
    const users = await readStoredUsers();
    const before = users.find((user) => user.id === id);
    if (access) {
      const superAdmin = body.isSuperAdmin !== undefined ? body.isSuperAdmin === true : !!before && isSuperAdmin(before);
      if (superAdmin) patch.custom_permissions = {};
      else {
        const roleId = body.roleId === undefined ? (before?.customPermissions?._role?.id ?? null) : body.roleId;
        let role: { id: string; name: string; permissions: Record<string, any> } | null = null;
        if (roleId) {
          if (typeof roleId !== 'string' || !/^role_[A-Za-z0-9_-]{6,80}$/.test(roleId)) return failure('Choose a valid role.');
          const { data, error } = await supabaseAdmin.from('staff_roles').select('id,name,permissions').eq('id', roleId).maybeSingle();
          if (error) return failure('Roles are temporarily unavailable.', 503);
          if (!data) return failure('That role no longer exists. Choose another.');
          role = data;
        }
        const overrides = normalizeAccessMap(body.accessOverrides ?? before?.customPermissions?._overrides ?? {});
        patch.custom_permissions = resolveAccess(normalizeAccessMap(role?.permissions), overrides, role ? { id: role.id, name: role.name } : null);
      }
    }
    if (!creating && !users.some((user) => user.id === id)) return failure('Staff account not found.', 404);
    if (patch.email && users.some((user) => user.id !== id && user.email.toLowerCase() === patch.email)) return failure('This email is already assigned to another account.', 409);
    if (patch.phone && users.some((user) => user.id !== id && user.phone === patch.phone)) return failure('This mobile number is already assigned to another account.', 409);
    const managers: string[] = patch.reports_to_ids || (patch.reports_to_id ? [patch.reports_to_id] : []);
    if (managers.some((managerId) => managerId === id || !users.some((user) => user.id === managerId && user.active !== false))) return failure('Choose active managers (not the person themselves).');
    if (managers.length && makesLoop(id, managers, users)) return failure('That would make someone their own manager further up the line. Choose different managers.');
    if (body.password) {
      const problem = passwordPolicyError(body.password, { email: patch.email ?? before?.email, phone: patch.phone ?? before?.phone, fullName: patch.full_name ?? before?.fullName });
      if (problem) return failure(problem);
      patch.password_hash = await hashPassword(body.password);
    }
    const result = creating
      ? await supabaseAdmin.from('users').insert({ ...patch, id }).select('*').single()
      : await supabaseAdmin.rpc('update_staff_user', { p_actor: auth.user.id, p_id: id, p_patch: patch });
    if (result.error) {
      if (result.error.code === '23505') return failure('This email or mobile number is already in use.', 409);
      if (result.error.code === '22023') return failure(result.error.message);
      console.error('[Staff] Save failed:', result.error.code);
      return failure('The staff account was not saved. Please retry.', 503);
    }
    if (access || creating) await recordAccessChange(auth.user, creating ? 'CREATE' : 'UPDATE', 'users', id, {
      name: patch.full_name || before?.fullName, role: patch.custom_permissions?._role?.name || (patch.is_super_admin ? 'Super Admin' : null),
      oneOffChanges: Object.keys(patch.custom_permissions?._overrides || {}).length,
    });
    forgetTeamLeads();
    const response = NextResponse.json({ success: true, data: mapStoredUser(result.data) }, { status: creating ? 201 : 200 });
    // A new password ends every session opened with the old one, including this admin's own when they change theirs; keep this one going.
    const secret = getAuthSessionSecret();
    if (!creating && id === auth.user.id && patch.password_hash && secret) {
      response.cookies.set(AUTH_SESSION_COOKIE, createSessionToken(id, secret, Date.now(), patch.password_hash), {
        httpOnly: true, secure: secureSessionCookie(request), sameSite: 'lax', path: '/', maxAge: AUTH_SESSION_MAX_AGE_SECONDS,
      });
    }
    return response;
  } catch (error) {
    return failure(error instanceof SyntaxError ? 'Invalid JSON request.' : 'The staff account was not saved. Please retry.', error instanceof SyntaxError ? 400 : 503);
  }
}
export const POST = (request: Request) => save(request, true);
export const PATCH = (request: Request) => save(request, false);

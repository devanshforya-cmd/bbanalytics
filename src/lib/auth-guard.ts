import { readWorkspaceResetState } from '@/lib/db/workspace-reset-server';
import { workspaceEpochMatches } from '@/lib/workspace-reset';
import { NextResponse } from 'next/server';
import { User, UserRole } from '@/lib/types';
import { supabaseAdmin } from '@/lib/db/supabase-server';
import { leadsPeopleInDb } from '@/lib/db/team-lead';
import { AUTH_SESSION_COOKIE, getAuthSessionSecret, sessionMatchesPassword, verifySessionToken } from '@/lib/auth-session';
import { canPerform, hasAccess, isSuperAdmin, type FeatureKey } from '@/lib/permissions';
import type { PageKey } from '@/lib/access-catalog';
import { isLocalPreviewAuthEnabled, LOCAL_PREVIEW_USER } from '@/lib/local-preview-auth';

export interface AuthContext {
  user: User;
  error?: never;
  response?: never;
}

export interface AuthError {
  user?: never;
  error: string;
  response: NextResponse;
}

export type AuthResult = AuthContext | AuthError;

function unauthorized(error = 'Unauthorized. Please sign in again.'): AuthError {
  return {
    error,
    response: NextResponse.json({ success: false, error }, { status: 401 }),
  };
}

function mapUser(row: any): User {
  return {
    id: row.id,
    email: row.email,
    phone: row.phone,
    fullName: row.full_name || row.name || 'Staff User',
    role: (row.role || (row.is_super_admin ? 'SUPER_ADMIN' : 'SALES_OFFICER')) as UserRole,
    isSuperAdmin: !!row.is_super_admin || row.role === 'SUPER_ADMIN',
    dutyStatus: row.duty_status || 'ONLINE',
    assignedBrands: row.assigned_brands || ['ALL'],
    territory: row.territory || row.assigned_territory,
    reportsToId: row.reports_to_id,
    reportsToIds: Array.isArray(row.reports_to_ids) ? row.reports_to_ids : row.reports_to_id ? [row.reports_to_id] : [],
    jobTitle: row.job_title || undefined,
    permissions: row.permissions || {},
    customPermissions: row.custom_permissions || {},
    active: row.is_active !== false && row.active !== false,
    calendarPreference: row.calendar_preference || 'BS',
  };
}

function readCookie(request: Request, name: string): string | null {
  const rawCookies = request.headers.get('cookie') || '';
  for (const cookie of rawCookies.split(';')) {
    const separator = cookie.indexOf('=');
    if (separator < 0 || cookie.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(cookie.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

export async function requireAuth(request: Request, allowedRoles?: UserRole[]): Promise<AuthResult> {
  const secret = getAuthSessionSecret();
  const localPreviewEnabled = isLocalPreviewAuthEnabled();
  if (!secret || (!localPreviewEnabled && (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY))) {
    return {
      error: 'Authentication is not configured for this deployment.',
      response: NextResponse.json(
        { success: false, error: 'Authentication is not configured for this deployment.' },
        { status: 503 }
      ),
    };
  }

  const token = readCookie(request, AUTH_SESSION_COOKIE);
  const claims = token ? verifySessionToken(token, secret) : null;
  if (!claims) return unauthorized();

  if (localPreviewEnabled && claims.sub === LOCAL_PREVIEW_USER.id) {
    return { user: LOCAL_PREVIEW_USER };
  }

  let row: any;
  try {
    const { data, error } = await supabaseAdmin.from('users').select('*').eq('id', claims.sub).maybeSingle();
    if (error) throw error;
    row = data;
  } catch {
    return {
      error: 'Authentication service is temporarily unavailable.',
      response: NextResponse.json(
        { success: false, error: 'Authentication service is temporarily unavailable.' },
        { status: 503 }
      ),
    };
  }

  if (!row) return unauthorized();
  // A new password signs the person out everywhere: sessions opened with the old one stop working.
  if (!sessionMatchesPassword(claims, row.password_hash, secret)) return unauthorized();
  if (row.is_active === false || row.active === false) {
    return {
      error: 'Account is deactivated. Contact your administrator.',
      response: NextResponse.json(
        { success: false, error: 'Account is deactivated. Contact your administrator.' },
        { status: 403 }
      ),
    };
  }

  const user = mapUser(row);
  // People reporting to them decide how much of the team they see (getScope). Administrators already see everything.
  if (!isSuperAdmin(user)) user.leadsTeam = await leadsPeopleInDb(user.id);
  const hasAllowedRole = typeof user.role === 'string' && allowedRoles?.includes(user.role as UserRole);
  if (allowedRoles?.length && !isSuperAdmin(user) && !hasAllowedRole) {
    return {
      error: `Forbidden: Role ${user.role} does not have access to this resource.`,
      response: NextResponse.json(
        { success: false, error: `Access denied. Requires one of: ${allowedRoles.join(', ')}.` },
        { status: 403 }
      ),
    };
  }

  // Every client binds requests to the dataset it loaded, including old open tabs.
  // Google redirects cannot carry this header; their signed OAuth state is checked separately.
  if (new URL(request.url).pathname !== '/api/integrations/google/callback') {
    try {
      const state = await readWorkspaceResetState();
      const navigation = request.method === 'GET' && request.headers.get('sec-fetch-mode') === 'navigate';
      // Photos are shown with <img> tags, which cannot send the dataset header. Reading a file changes
      // nothing, and the file route still checks the person's access, so these GETs skip the dataset check.
      const fileRead = request.method === 'GET' && /^\/api\/drive\/files\/[A-Za-z0-9_-]+$/.test(new URL(request.url).pathname);
      if (state.resetting || !navigation && !fileRead && !workspaceEpochMatches(request.headers.get('x-workspace-epoch'), state)) {
        const error = state.resetting ? 'Workspace reset is in progress.' : 'Workspace was reset. Reload and sign in again.';
        return { error, response: NextResponse.json({ success: false, error, code: 'WORKSPACE_RESET' }, { status: state.resetting ? 503 : 409 }) };
      }
    } catch {
      return { error: 'Workspace status is unavailable.', response: NextResponse.json({ success: false, error: 'Workspace status is unavailable.' }, { status: 503 }) };
    }
  }
  return { user };
}

/** Enforce the same per-feature access configured by Super Admin on server routes. */
export async function requireFeatureAccess(
  request: Request,
  feature: FeatureKey | PageKey,
  action: 'VIEW' | 'CREATE' | 'EDIT' | 'DELETE' = 'VIEW'
): Promise<AuthResult> {
  const auth = await requireAuth(request);
  if (auth.response) return auth;

  if (!hasAccess(auth.user, feature)) {
    const error = 'Not found.';
    return { error, response: NextResponse.json({ success: false, error }, { status: 404 }) };
  }
  if (!canPerform(auth.user, feature, action)) {
    const error = 'You do not have permission to perform this action.';
    return { error, response: NextResponse.json({ success: false, error }, { status: 403 }) };
  }

  return auth;
}

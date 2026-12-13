import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/db/supabase-server';
import { normalizePhoneNumber } from '@/lib/auth-utils';
import { verifyPassword } from '@/lib/password-utils';
import { createSessionToken, AUTH_SESSION_COOKIE, AUTH_SESSION_MAX_AGE_SECONDS, getAuthSessionSecret, secureSessionCookie } from '@/lib/auth-session';
import { leadsPeopleInDb } from '@/lib/db/team-lead';
import { rateLimitCheck, rateLimitRecordFailure, rateLimitReset } from '@/lib/rate-limit';
import { isLocalPreviewAuthEnabled, LOCAL_PREVIEW_USER, matchesLocalPreviewCredentials } from '@/lib/local-preview-auth';
import { loginThrottleKey, takeLoginAttempt, clearLoginAttempts, accountFailureKey, ipFailureKey, failureLimitStatus, recordFailure, ACCOUNT_FAILURE_LIMIT, IP_FAILURE_LIMIT } from '@/lib/login-throttle';

export const dynamic = 'force-dynamic';

function mapUser(row: any) {
  return {
    id: row.id,
    email: row.email,
    phone: row.phone,
    fullName: row.full_name || row.name || 'Staff User',
    role: row.role || (row.is_super_admin ? 'SUPER_ADMIN' : 'SALES_OFFICER'),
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

// Same answer for every kind of lockout, so the page can show one clear countdown.
function tooManyAttempts(retryAfterSeconds: number) {
  const seconds = Math.max(1, Math.ceil(retryAfterSeconds) || 900);
  return NextResponse.json(
    { success: false, locked: true, retryAfterSeconds: seconds, error: 'Too many sign-in attempts. Sign-in is paused for a few minutes to protect the account.' },
    { status: 429, headers: { 'Retry-After': String(seconds) } }
  );
}

export async function POST(request: NextRequest) {
  const secret = getAuthSessionSecret();
  const localPreviewEnabled = isLocalPreviewAuthEnabled();
  if (!secret || (!localPreviewEnabled && (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY))) {
    return NextResponse.json({ success: false, error: 'Sign-in is not configured for this deployment.' }, { status: 503 });
  }

  let body: { identifier?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid sign-in request.' }, { status: 400 });
  }

  const rawIdentifier = typeof body.identifier === 'string' ? body.identifier.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const email = rawIdentifier.toLowerCase();
  const isEmail = email.includes('@');
  const phone = normalizePhoneNumber(rawIdentifier);
  const validEmail = isEmail && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const validPhone = !isEmail && /^9[78]\d{8}$/.test(phone);

  if ((!validEmail && !validPhone) || !password || password.length > 1024) {
    return NextResponse.json({ success: false, error: 'Invalid email/mobile number or password.' }, { status: 401 });
  }

  const ip = request.headers.get('x-real-ip') || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateKey = `login:${ip}`;
  const limit = rateLimitCheck(rateKey);
  if (!limit.allowed) {
    return tooManyAttempts(limit.retryAfterSeconds || 900);
  }


  if (localPreviewEnabled) {
    if (!matchesLocalPreviewCredentials(rawIdentifier, password)) {
      rateLimitRecordFailure(rateKey);
      return NextResponse.json({ success: false, error: 'Invalid email/mobile number or password.' }, { status: 401 });
    }

    rateLimitReset(rateKey);
    const response = NextResponse.json({ success: true, user: LOCAL_PREVIEW_USER });
    response.cookies.set(AUTH_SESSION_COOKIE, createSessionToken(LOCAL_PREVIEW_USER.id, secret), {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
      maxAge: AUTH_SESSION_MAX_AGE_SECONDS,
    });
    return response;
  }

  try {
    const normalizedIdentifier = validEmail ? email : phone;
    const throttleKey = loginThrottleKey(normalizedIdentifier, ip, secret);
    const durableLimit = await takeLoginAttempt(throttleKey);
    if (!durableLimit.allowed) return tooManyAttempts(durableLimit.retryAfterSeconds);
    // Two wider nets than the per-address-and-account counter above: one account guessed from many addresses,
    // and one address trying many accounts. Both count failures only, and apply to unknown identifiers too.
    const accountKey = accountFailureKey(normalizedIdentifier, secret);
    const addressKey = ipFailureKey(ip, secret);
    const [accountStatus, addressStatus] = await Promise.all([
      failureLimitStatus(accountKey, ACCOUNT_FAILURE_LIMIT),
      failureLimitStatus(addressKey, IP_FAILURE_LIMIT),
    ]);
    if (!accountStatus.allowed || !addressStatus.allowed) {
      return tooManyAttempts(Math.max(accountStatus.retryAfterSeconds, addressStatus.retryAfterSeconds));
    }
    const query = supabaseAdmin.from('users').select('*');
    const { data, error } = validEmail
      ? await query.eq('email', email).limit(2)
      : await query.ilike('phone', `%${phone}`).limit(20);
    if (error) throw error;

    const row = (data || []).find((candidate: any) => {
      const active = candidate.is_active !== false && candidate.active !== false;
      const identifierMatches = validEmail
        ? String(candidate.email || '').toLowerCase() === email
        : normalizePhoneNumber(String(candidate.phone || '')) === phone;
      return active && identifierMatches;
    });

    // Always run the password check, even without a matching account, so timing does not reveal who is registered.
    const passwordMatches = await verifyPassword(password, row?.password_hash);
    if (!row || !passwordMatches) {
      rateLimitRecordFailure(rateKey);
      await Promise.all([recordFailure(accountKey), recordFailure(addressKey)]);
      return NextResponse.json({ success: false, error: 'Invalid email/mobile number or password.' }, { status: 401 });
    }

    const user = { ...mapUser(row), leadsTeam: row.is_super_admin ? false : await leadsPeopleInDb(String(row.id)) };
    await clearLoginAttempts(throttleKey);
    const token = createSessionToken(String(row.id), secret, Date.now(), row.password_hash ?? '');
    rateLimitReset(rateKey);
    const response = NextResponse.json({ success: true, user });
    response.cookies.set(AUTH_SESSION_COOKIE, token, {
      httpOnly: true,
      secure: secureSessionCookie(request),
      sameSite: 'lax',
      path: '/',
      maxAge: AUTH_SESSION_MAX_AGE_SECONDS,
    });
    return response;
  } catch (error) {
    console.error('[Auth] Sign-in lookup failed:', error instanceof Error ? error.message : 'unknown error');
    return NextResponse.json({ success: false, error: 'Sign-in is temporarily unavailable. Please try again.' }, { status: 503 });
  }
}

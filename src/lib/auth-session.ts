import { createHmac, timingSafeEqual } from 'node:crypto';

export const AUTH_SESSION_COOKIE = 'bb_session';
export const AUTH_SESSION_MAX_AGE_SECONDS = 24 * 60 * 60;

export function secureSessionCookie(request: Request): boolean {
  const url = new URL(request.url);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return url.protocol === 'https:' || process.env.NODE_ENV === 'production' && !loopback;
}

interface SessionClaims {
  sub: string;
  exp: number;
  /** Fingerprint of the password the session was opened with; changing the password ends the session. */
  pwd?: string;
}

// Sessions opened before passwords were bound to them (24 hours long) stop being accepted after this moment.
const UNBOUND_SESSIONS_LAST_EXPIRY = Math.floor(Date.UTC(2026, 11, 9, 17, 30) / 1000);

/** A short keyed fingerprint of the stored password hash. It reveals nothing about the password and changes whenever the password does. */
export function passwordFingerprint(passwordHash: string | null | undefined, secret: string): string {
  return createHmac('sha256', secret).update(`session-password:${passwordHash ?? ''}`).digest('base64url').slice(0, 22);
}

export function sessionMatchesPassword(claims: SessionClaims, passwordHash: string | null | undefined, secret: string): boolean {
  if (claims.pwd === undefined) return claims.exp <= UNBOUND_SESSIONS_LAST_EXPIRY;
  const expected = Buffer.from(passwordFingerprint(passwordHash, secret));
  const received = Buffer.from(claims.pwd);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function getAuthSessionSecret(): string | null {
  const secret = process.env.AUTH_SESSION_SECRET;
  return secret && Buffer.byteLength(secret) >= 32 && !/^(generate|replace|your[_-])/i.test(secret) ? secret : null;
}

/** Pass the user's stored password hash so the session ends when the password changes. Leave it out only for the local preview user. */
export function createSessionToken(userId: string, secret: string, now = Date.now(), passwordHash?: string | null): string {
  const claims: SessionClaims = { sub: userId, exp: Math.floor(now / 1000) + AUTH_SESSION_MAX_AGE_SECONDS };
  if (passwordHash !== undefined) claims.pwd = passwordFingerprint(passwordHash, secret);
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

export function verifySessionToken(token: string, secret: string, now = Date.now()): SessionClaims | null {
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra) return null;

  const expected = createHmac('sha256', secret).update(payload).digest();
  let received: Buffer;
  try {
    received = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;

  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as SessionClaims;
    if (
      typeof claims.sub !== 'string' ||
      !claims.sub ||
      !Number.isSafeInteger(claims.exp) ||
      claims.exp <= Math.floor(now / 1000) ||
      (claims.pwd !== undefined && (typeof claims.pwd !== 'string' || claims.pwd.length > 64))
    ) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}

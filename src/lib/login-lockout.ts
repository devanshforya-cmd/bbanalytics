// What the sign-in page remembers about recent wrong attempts, so it can warn before the server
// pauses sign-in and show a countdown afterwards. Advisory only: the server enforces the real limits.
export const LOGIN_WARN_AFTER_FAILURES = 3;
export const LOGIN_LOCK_WINDOW_MS = 15 * 60 * 1000;
const GUARD_KEY = 'bb_login_guard_v1';

type GuardStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export interface LoginGuard { failures: number; firstFailureAt: number; lockedUntil: number }

const EMPTY: LoginGuard = { failures: 0, firstFailureAt: 0, lockedUntil: 0 };

export function readLoginGuard(storage: GuardStorage | undefined, now = Date.now()): LoginGuard {
  try {
    const parsed = JSON.parse(storage?.getItem(GUARD_KEY) || 'null');
    const failures = Number(parsed?.failures), firstFailureAt = Number(parsed?.firstFailureAt), lockedUntil = Number(parsed?.lockedUntil);
    if (![failures, firstFailureAt, lockedUntil].every(Number.isFinite)) return { ...EMPTY };
    const lockActive = lockedUntil > now;
    const windowActive = firstFailureAt > 0 && now - firstFailureAt < LOGIN_LOCK_WINDOW_MS;
    if (!lockActive && !windowActive) return { ...EMPTY };
    return { failures: Math.max(0, Math.floor(failures)), firstFailureAt, lockedUntil: lockActive ? lockedUntil : 0 };
  } catch {
    return { ...EMPTY };
  }
}

function save(storage: GuardStorage | undefined, guard: LoginGuard): LoginGuard {
  try { storage?.setItem(GUARD_KEY, JSON.stringify(guard)); } catch { /* private mode: the page still works, it just forgets on reload */ }
  return guard;
}

export function recordLoginFailure(storage: GuardStorage | undefined, now = Date.now()): LoginGuard {
  const current = readLoginGuard(storage, now);
  return save(storage, { failures: current.failures + 1, firstFailureAt: current.firstFailureAt || now, lockedUntil: current.lockedUntil });
}

export function recordLoginLock(storage: GuardStorage | undefined, retryAfterSeconds: number, now = Date.now()): LoginGuard {
  const current = readLoginGuard(storage, now);
  const seconds = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? Math.min(Math.ceil(retryAfterSeconds), 24 * 60 * 60) : LOGIN_LOCK_WINDOW_MS / 1000;
  return save(storage, { failures: Math.max(current.failures, 1), firstFailureAt: current.firstFailureAt || now, lockedUntil: now + seconds * 1000 });
}

export function clearLoginGuard(storage: GuardStorage | undefined): void {
  try { storage?.removeItem(GUARD_KEY); } catch { /* nothing to clear */ }
}

export function secondsUntil(lockedUntil: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((lockedUntil - now) / 1000));
}

export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  const hours = Math.floor(seconds / 3600), minutes = Math.floor((seconds % 3600) / 60), rest = seconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
}

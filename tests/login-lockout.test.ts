import test from 'node:test';
import assert from 'node:assert/strict';
import { LOGIN_LOCK_WINDOW_MS, LOGIN_WARN_AFTER_FAILURES, clearLoginGuard, formatCountdown, readLoginGuard, recordLoginFailure, recordLoginLock, secondsUntil } from '../src/lib/login-lockout.ts';

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); }, removeItem: (k: string) => { values.delete(k); } };
}

test('Wrong attempts are counted, warn from the third, and are forgotten after the window', () => {
  const storage = memoryStorage();
  const start = 1_800_000_000_000;
  for (let i = 1; i <= LOGIN_WARN_AFTER_FAILURES; i++) assert.equal(recordLoginFailure(storage, start + i * 1000).failures, i);
  assert.equal(readLoginGuard(storage, start + 60_000).failures, LOGIN_WARN_AFTER_FAILURES);
  assert.equal(readLoginGuard(storage, start + 1000 + LOGIN_LOCK_WINDOW_MS + 1).failures, 0);
});

test('A lockout stores its end time, counts down and ends by itself', () => {
  const storage = memoryStorage();
  const now = 1_800_000_000_000;
  const guard = recordLoginLock(storage, 600, now);
  assert.equal(guard.lockedUntil, now + 600_000);
  assert.equal(secondsUntil(readLoginGuard(storage, now + 1000).lockedUntil, now + 1000), 599);
  assert.equal(readLoginGuard(storage, now + 600_001).lockedUntil, 0);
});

test('A missing or silly wait time falls back to 15 minutes and is capped at a day', () => {
  const now = 1_800_000_000_000;
  assert.equal(recordLoginLock(memoryStorage(), Number.NaN, now).lockedUntil, now + LOGIN_LOCK_WINDOW_MS);
  assert.equal(recordLoginLock(memoryStorage(), 0, now).lockedUntil, now + LOGIN_LOCK_WINDOW_MS);
  assert.equal(recordLoginLock(memoryStorage(), 10 ** 9, now).lockedUntil, now + 24 * 3600 * 1000);
});

test('A good sign-in clears the memory, and damaged or unavailable storage never breaks the page', () => {
  const storage = memoryStorage();
  recordLoginFailure(storage); clearLoginGuard(storage);
  assert.equal(readLoginGuard(storage).failures, 0);
  assert.deepEqual(readLoginGuard(memoryStorage({ bb_login_guard_v1: '{not json' })), { failures: 0, firstFailureAt: 0, lockedUntil: 0 });
  assert.deepEqual(readLoginGuard(memoryStorage({ bb_login_guard_v1: JSON.stringify({ failures: 'x', firstFailureAt: 1, lockedUntil: 2 }) })), { failures: 0, firstFailureAt: 0, lockedUntil: 0 });
  assert.equal(readLoginGuard(undefined).failures, 0);
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
  assert.doesNotThrow(() => { recordLoginFailure(broken); recordLoginLock(broken, 60); clearLoginGuard(broken); readLoginGuard(broken); });
});

test('Countdown reads as minutes and seconds, with hours only when needed', () => {
  assert.equal(formatCountdown(872), '14:32');
  assert.equal(formatCountdown(59), '0:59');
  assert.equal(formatCountdown(0), '0:00');
  assert.equal(formatCountdown(3725), '1:02:05');
});

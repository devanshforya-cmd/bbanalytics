import test from 'node:test';
import assert from 'node:assert/strict';
import { clampSessionEnd, nextSessionEnd } from '../src/lib/session-window.ts';
import { AUTH_SESSION_MAX_AGE_SECONDS, createSessionToken, sessionEndsAt, sessionMaxAgeSeconds, verifySessionToken } from '../src/lib/auth-session.ts';

const SECRET = 'test-session-secret-with-at-least-32-bytes';
// Nepal is UTC+5:45 all year, so 12:00 am in Nepal is 18:15 UTC the day before.
const nepal = (iso: string) => Date.parse(`${iso}+05:45`);

test('a sign-in ends at the next 12:00 am Nepal time', () => {
  assert.equal(nextSessionEnd(nepal('2027-03-10T08:30:00')), nepal('2027-03-11T00:00:00'));
  assert.equal(nextSessionEnd(nepal('2027-03-10T23:59:59.900')), nepal('2027-03-11T00:00:00'));
  assert.equal(nextSessionEnd(nepal('2027-03-10T00:00:00.001')), nepal('2027-03-11T00:00:00'));
});

test('a sign-in at exactly 12:00 am lasts that whole day, not zero seconds', () => {
  assert.equal(nextSessionEnd(nepal('2027-03-10T00:00:00')), nepal('2027-03-11T00:00:00'));
});

test('month, year and leap-day boundaries still land on 12:00 am Nepal time', () => {
  assert.equal(nextSessionEnd(nepal('2027-12-31T15:00:00')), nepal('2028-01-01T00:00:00'));
  assert.equal(nextSessionEnd(nepal('2028-02-28T22:00:00')), nepal('2028-02-29T00:00:00'));
  assert.equal(nextSessionEnd(nepal('2028-02-29T22:00:00')), nepal('2028-03-01T00:00:00'));
});

test('the end never depends on the server clock zone, and is never more than 24 hours away', () => {
  for (let hour = 0; hour < 24; hour += 1) {
    const at = nepal(`2027-06-20T${String(hour).padStart(2, '0')}:07:00`);
    const end = nextSessionEnd(at);
    assert.ok(end > at && end - at <= 24 * 3600 * 1000);
    assert.equal(end, nepal('2027-06-21T00:00:00'));
  }
});

test('a token is valid until midnight and refused from midnight on', () => {
  const opened = nepal('2027-03-10T09:00:00');
  const midnight = nepal('2027-03-11T00:00:00');
  const token = createSessionToken('user-1', SECRET, opened);
  assert.equal(verifySessionToken(token, SECRET, midnight - 1)?.sub, 'user-1');
  assert.equal(verifySessionToken(token, SECRET, midnight), null);
  assert.equal(verifySessionToken(token, SECRET, midnight + 3600_000), null);
});

test('signing in again after midnight gives a new window to the next midnight', () => {
  const token = createSessionToken('user-1', SECRET, nepal('2027-03-11T07:00:00'));
  assert.equal(verifySessionToken(token, SECRET, nepal('2027-03-11T20:00:00'))?.sub, 'user-1');
  assert.equal(verifySessionToken(token, SECRET, nepal('2027-03-12T00:00:00')), null);
});

test('the cookie lives exactly until midnight', () => {
  const opened = nepal('2027-03-10T09:00:00');
  assert.equal(sessionMaxAgeSeconds(opened), 15 * 3600);
  assert.equal(sessionMaxAgeSeconds(nepal('2027-03-10T23:59:30')), 30);
  assert.ok(sessionMaxAgeSeconds(nepal('2027-03-10T23:59:59.999')) >= 1);
  assert.ok(sessionMaxAgeSeconds(opened) <= AUTH_SESSION_MAX_AGE_SECONDS);
});

test('sessions issued before this change also end at the first midnight after they were opened', () => {
  const opened = nepal('2027-03-10T09:00:00');
  const claims = { sub: 'user-1', exp: Math.floor(opened / 1000) + AUTH_SESSION_MAX_AGE_SECONDS };
  assert.equal(sessionEndsAt(claims) * 1000, nepal('2027-03-11T00:00:00'));
});

test('a token cannot be given a later end by editing its claims', () => {
  const opened = nepal('2027-03-10T09:00:00');
  const token = createSessionToken('user-1', SECRET, opened);
  const [payload, signature] = token.split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  claims.exp += 7 * 24 * 3600;
  const forged = `${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${signature}`;
  assert.equal(verifySessionToken(forged, SECRET, opened + 1000), null);
});

test('a sign-in stored on a device is cut at the first midnight after it was opened', () => {
  const opened = nepal('2027-03-10T09:00:00');
  const midnight = nepal('2027-03-11T00:00:00');
  // Made by the previous release: a plain 24 hours.
  assert.equal(clampSessionEnd(opened + 24 * 3600 * 1000, opened), midnight);
  // Already ending at midnight: unchanged.
  assert.equal(clampSessionEnd(midnight, opened), midnight);
  // An end that is earlier than midnight is kept.
  assert.equal(clampSessionEnd(opened + 3600_000, opened), opened + 3600_000);
  // Without a recorded start the stored end stands (the server still decides).
  assert.equal(clampSessionEnd(opened + 60_000), opened + 60_000);
});

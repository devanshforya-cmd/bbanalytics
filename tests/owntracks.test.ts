import test from 'node:test';
import assert from 'node:assert/strict';
import { identifierFromBasicAuth, ownTracksConfiguration, ownTracksLink, parseOwnTracksMessage, trackerId } from '../src/lib/owntracks';
import { DEVICE_IDENTIFIER } from '../src/lib/gps-device';

const NOW = Date.parse('2026-12-01T05:30:00Z');
const tst = (offsetSeconds = 0) => Math.floor(NOW / 1000) + offsetSeconds;

test('a normal OwnTracks location becomes a fix with every field it carries', () => {
  const result = parseOwnTracksMessage({ _type: 'location', lat: 27.7061, lon: 85.3364, tst: tst(-5), acc: 18, vel: 32, batt: 71, t: 'u', conn: 'm', tid: 'RK', alt: 1300 }, NOW);
  assert.equal(result.kind, 'fix');
  if (result.kind !== 'fix') return;
  assert.deepEqual(result.fix, { lat: 27.7061, lng: 85.3364, capturedAt: new Date((tst(-5)) * 1000).toISOString(), accuracy: 18, speedKmh: 32, batteryLevel: 71, trigger: 'u', conn: 'm' });
});

test('optional fields can be missing and nonsense values are left out, not stored', () => {
  const result = parseOwnTracksMessage({ _type: 'location', lat: 27.7, lon: 85.3, tst: tst(), acc: -1, vel: -1, batt: 250, t: 'zz', conn: 7 }, NOW);
  assert.equal(result.kind, 'fix');
  if (result.kind !== 'fix') return;
  assert.deepEqual(Object.keys(result.fix).sort(), ['capturedAt', 'lat', 'lng']);
});

test('messages that are not locations are ignored, not rejected', () => {
  for (const type of ['transition', 'waypoint', 'lwt', 'status', 'card']) assert.equal(parseOwnTracksMessage({ _type: type }, NOW).kind, 'ignored');
});

test('bad coordinates and timestamps are rejected', () => {
  const bad = [
    { _type: 'location', lat: 91, lon: 85, tst: tst() },
    { _type: 'location', lat: 27, lon: '85', tst: tst() },
    { _type: 'location', lat: 27, lon: 85 },
    { _type: 'location', lat: 27, lon: 85, tst: tst(600) },                 // in the future
    { _type: 'location', lat: 27, lon: 85, tst: tst(-4 * 86400) },          // older than 3 days
    null, 'text', [1, 2],
  ];
  for (const message of bad) assert.equal(parseOwnTracksMessage(message, NOW).kind, 'invalid');
});

test('a fix queued for hours while the phone had no signal is still accepted', () => {
  assert.equal(parseOwnTracksMessage({ _type: 'location', lat: 27.7, lon: 85.3, tst: tst(-6 * 3600) }, NOW).kind, 'fix');
});

test('Basic auth becomes the pairing identifier', () => {
  const token = 'A'.repeat(43);
  const header = `Basic ${Buffer.from(`user_123_abc:${token}`).toString('base64')}`;
  const identifier = identifierFromBasicAuth(header);
  assert.equal(identifier, `user_123_abc.${token}`);
  assert.match(identifier, DEVICE_IDENTIFIER);
  assert.equal(identifierFromBasicAuth(null), '');
  assert.equal(identifierFromBasicAuth('Bearer abc'), '');
  assert.equal(identifierFromBasicAuth(`Basic ${Buffer.from('nocolon').toString('base64')}`), '');
  assert.equal(identifierFromBasicAuth(`Basic ${Buffer.from(':onlypassword').toString('base64')}`), '');
});

test('the one-tap link carries a complete OwnTracks configuration', () => {
  const configuration = ownTracksConfiguration({ url: 'https://example.com/api/gps/owntracks', username: 'user_1', password: 'p'.repeat(43), trackerId: 'RK' });
  const link = ownTracksLink(configuration);
  assert.ok(link.startsWith('owntracks:///config?inline='));
  const decoded = JSON.parse(Buffer.from(decodeURIComponent(link.slice('owntracks:///config?inline='.length)), 'base64').toString('utf8'));
  assert.equal(decoded._type, 'configuration');
  assert.equal(decoded.mode, 3, 'HTTP mode');
  assert.equal(decoded.monitoring, 2, 'Move mode: keeps tracking in a pocket');
  assert.equal(decoded.auth, true);
  assert.equal(decoded.username, 'user_1');
  assert.equal(decoded.tid, 'RK');
  assert.equal(decoded.url, 'https://example.com/api/gps/owntracks');
  assert.ok(decoded.ignoreInaccurateLocations <= 100);
});

test('tracker ids are two characters', () => {
  assert.equal(trackerId('Ramesh Kumar'), 'RK');
  assert.equal(trackerId('Sita'), 'SX');
  assert.equal(trackerId('  '), 'XX');
  assert.equal(trackerId('Anil Kumar Sharma').length, 2);
});

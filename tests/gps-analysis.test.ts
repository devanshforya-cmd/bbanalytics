import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseDay, cleanFixes, formatDuration, simplifyPath, summariseDay, type Place, type RawFix } from '../src/lib/gps-analysis';
import { metresBetween } from '../src/lib/field-activity';

// 09:00 in Nepal on 1 Dec 2026.
const BASE = Date.parse('2026-12-01T03:15:00Z');
const at = (minutes: number) => new Date(BASE + minutes * 60000).toISOString();

/** Deterministic jitter so the tests do not flake. */
let seed = 7;
const noise = (metres: number) => { seed = (seed * 1664525 + 1013904223) % 4294967296; return ((seed / 4294967296) - 0.5) * 2 * metres / 111000; };

const OFFICE = { lat: 27.700, lng: 85.330 };
const STORE_A = { lat: 27.730, lng: 85.330 };
const STORE_B = { lat: 27.730, lng: 85.360 };
const places: Place[] = [
  { id: 'office', name: 'Office', ...OFFICE, lat: 27.7001, kind: 'OFFICE' },
  { id: 'a', name: 'A Mart', lat: 27.7302, lng: 85.3301, kind: 'RETAILER' },
  { id: 'b', name: 'B Store', lat: 27.7299, lng: 85.3601, kind: 'RETAILER' },
];

/** Fixes standing still at `p` from `from` to `to` minutes, one every `step` seconds, with jitter. */
function stand(p: { lat: number; lng: number }, from: number, to: number, jitterM = 12, step = 30, accuracy = 15): RawFix[] {
  const out: RawFix[] = [];
  for (let s = from * 60; s <= to * 60; s += step) out.push({ lat: p.lat + noise(jitterM), lng: p.lng + noise(jitterM), at: at(s / 60), accuracy });
  return out;
}
/** Fixes moving in a straight line between two points. */
function drive(a: { lat: number; lng: number }, b: { lat: number; lng: number }, from: number, to: number, step = 30): RawFix[] {
  const out: RawFix[] = [];
  const steps = Math.round(((to - from) * 60) / step);
  for (let i = 1; i < steps; i++) out.push({ lat: a.lat + (b.lat - a.lat) * (i / steps), lng: a.lng + (b.lng - a.lng) * (i / steps), at: at(from + (i * step) / 60), accuracy: 10 });
  return out;
}

const ABOUT = (value: number, expected: number, tolerance: number) => assert.ok(Math.abs(value - expected) <= tolerance, `${value} not within ${tolerance} of ${expected}`);

test('cleanFixes drops imprecise, duplicate, invalid and impossible fixes', () => {
  const { fixes, dropped } = cleanFixes([
    { lat: 27.7, lng: 85.33, at: at(0), accuracy: 10 },
    { lat: 27.7, lng: 85.33, at: at(0), accuracy: 30 },        // same time as the first
    { lat: 27.7001, lng: 85.33, at: at(1), accuracy: 400 },    // too imprecise
    { lat: 27.7002, lng: 85.33, at: at(2), accuracy: 12 },
    { lat: 28.2, lng: 85.9, at: at(3), accuracy: 10 },         // 80 km in a minute
    { lat: 27.7003, lng: 85.33, at: at(4), accuracy: 12 },
    { lat: 0, lng: 0, at: at(5) },                              // "no fix"
    { lat: 91, lng: 0, at: at(6) },
  ]);
  assert.equal(fixes.length, 3);
  assert.deepEqual(dropped, { invalid: 2, duplicate: 1, accuracy: 1, jump: 1 });
});

test('a bad first fix does not wipe out the day', () => {
  const day = [{ lat: 28.5, lng: 86, at: at(0), accuracy: 10 }, ...stand(OFFICE, 1, 10)];
  const { fixes } = cleanFixes(day);
  assert.ok(fixes.length >= day.length - 3, 'the real fixes survive');
});

test('a phone standing still adds no kilometres and is one stop at the office', () => {
  const result = analyseDay({ officerId: 'u1', day: '2026-12-01', fixes: stand(OFFICE, 0, 90, 20), places });
  assert.equal(result.stops.length, 1);
  assert.equal(result.stops[0].place?.name, 'Office');
  assert.equal(result.stops[0].place?.kind, 'OFFICE');
  ABOUT(result.stops[0].seconds, 90 * 60, 60);
  assert.equal(result.km, 0);
  assert.equal(result.trips.length, 0);
  assert.equal(result.officeSeconds, result.stopSeconds);
  assert.equal(result.storesVisited, 0);
});

test('office → store A → store B gives three stops, two trips and the right kilometres', () => {
  const fixes = [
    ...stand(OFFICE, 0, 30),
    ...drive(OFFICE, STORE_A, 30, 40),
    ...stand(STORE_A, 40, 60),
    ...drive(STORE_A, STORE_B, 60, 70),
    ...stand(STORE_B, 70, 85),
  ];
  const result = analyseDay({ officerId: 'u1', day: '2026-12-01', fixes, places });
  assert.deepEqual(result.stops.map((s) => s.place?.name), ['Office', 'A Mart', 'B Store']);
  assert.deepEqual(result.trips.map((t) => t.kind), ['TO_STORE', 'STORE_TO_STORE']);
  const expected = (metresBetween(OFFICE, STORE_A) + metresBetween(STORE_A, STORE_B)) / 1000;
  ABOUT(result.km, expected, expected * 0.08);
  assert.equal(result.workKm, result.km);
  assert.equal(result.storesVisited, 2);
  ABOUT(result.stops[1].seconds, 20 * 60, 90);
  assert.equal(result.stops[1].place?.id, 'a');
  assert.ok(result.stops[1].place!.distanceM < 60);
  assert.equal(result.trips[1].from, 'A Mart');
  assert.equal(result.trips[1].to, 'B Store');
  ABOUT(result.storeSeconds, (20 + 15) * 60, 180);
  assert.ok(result.movingSeconds > 15 * 60);
  assert.equal(result.quality, 'GOOD');
  assert.equal(result.gaps.length, 0);
});

test('time-in-store counts only stops at stores; other stops are listed separately', () => {
  const tea = { lat: 27.715, lng: 85.331 };
  const fixes = [
    ...stand(STORE_A, 0, 15),
    ...drive(STORE_A, tea, 15, 20),
    ...stand(tea, 20, 32),            // 12 minutes at a tea stall: not a store
    ...drive(tea, STORE_B, 32, 38),
    ...stand(STORE_B, 38, 50),
  ];
  const result = analyseDay({ officerId: 'u1', day: '2026-12-01', fixes, places });
  const unknown = result.stops.filter((s) => !s.place);
  assert.equal(unknown.length, 1);
  ABOUT(unknown[0].seconds, 12 * 60, 90);
  ABOUT(result.otherStopSeconds, 12 * 60, 90);
  assert.equal(result.storesVisited, 2);
});

test('a short pause that is not at a known place is not a stop; one at a store is', () => {
  const lights = { lat: 27.715, lng: 85.331 };
  const fixes = [...stand(STORE_A, 0, 10), ...drive(STORE_A, lights, 10, 14), ...stand(lights, 14, 17.5), ...drive(lights, STORE_B, 17.5, 22), ...stand(STORE_B, 22, 25)];
  const result = analyseDay({ officerId: 'u1', day: '2026-12-01', fixes, places });
  assert.deepEqual(result.stops.map((s) => s.place?.name), ['A Mart', 'B Store']);
  // The 3-minute wait at the lights is still part of the trip's travel time.
  assert.equal(result.trips.length, 1);
});

test('one stray fix inside a stay does not split it', () => {
  const fixes = stand(STORE_A, 0, 20);
  fixes.splice(20, 0, { lat: STORE_A.lat + 0.0012, lng: STORE_A.lng + 0.0012, at: new Date(Date.parse(fixes[19].at) + 15000).toISOString(), accuracy: 40 });
  const result = analyseDay({ officerId: 'u1', day: '2026-12-01', fixes, places });
  assert.equal(result.stops.length, 1);
  ABOUT(result.stops[0].seconds, 20 * 60, 60);
});

test('silence while travelling is a gap: it is reported but never counted as kilometres', () => {
  const fixes = [...stand(OFFICE, 0, 15), ...drive(OFFICE, STORE_A, 15, 20), { lat: STORE_B.lat, lng: STORE_B.lng, at: at(50), accuracy: 10 }, ...stand(STORE_B, 50.5, 65)];
  const result = analyseDay({ officerId: 'u1', day: '2026-12-01', fixes, places });
  assert.equal(result.gaps.length, 1);
  assert.ok(result.gaps[0].seconds > 25 * 60);
  assert.ok(result.gapKm > 2);
  assert.ok(result.km < 5, `tracked km should exclude the gap, got ${result.km}`);
  assert.ok(result.gapSeconds > 25 * 60);
});

test('a phone that went quiet at a store and came back is one stay', () => {
  const fixes = [...stand(STORE_A, 0, 10), ...stand(STORE_A, 50, 60)];
  const result = analyseDay({ officerId: 'u1', day: '2026-12-01', fixes, places });
  assert.equal(result.stops.length, 1);
  ABOUT(result.stops[0].seconds, 60 * 60, 60);
  ABOUT(result.stops[0].bridgedSeconds, 40 * 60, 90);
  assert.equal(result.gaps.length, 1, 'the silence is still listed');
});

test('quiet for hours at the same place is not bridged', () => {
  const fixes = [...stand(STORE_A, 0, 10), ...stand(STORE_A, 200, 210)];
  const result = analyseDay({ officerId: 'u1', day: '2026-12-01', fixes, places });
  assert.equal(result.stops.length, 2);
});

test('an ongoing stop runs to "now" and is marked ongoing', () => {
  const fixes = stand(STORE_A, 0, 12);
  const live = analyseDay({ officerId: 'u1', day: '2026-12-01', fixes, places, options: { asOf: BASE + 14 * 60000 } });
  assert.equal(live.stops[0].ongoing, true);
  ABOUT(live.stops[0].seconds, 14 * 60, 5);
  const stale = analyseDay({ officerId: 'u1', day: '2026-12-01', fixes, places, options: { asOf: BASE + 5 * 3600000 } });
  assert.equal(stale.stops[0].ongoing, false);
});

test('accuracy is summarised and poor accuracy lowers the quality', () => {
  const poor = stand(OFFICE, 0, 30, 25, 30, 70);
  const result = analyseDay({ officerId: 'u1', day: '2026-12-01', fixes: poor, places });
  assert.equal(result.accuracy.medianM, 70);
  assert.equal(result.quality, 'POOR');
});

test('no usable fixes gives an empty, safe result', () => {
  const result = analyseDay({ officerId: 'u1', day: '2026-12-01', fixes: [{ lat: 27.7, lng: 85.3, at: at(0), accuracy: 900 }], places });
  assert.equal(result.quality, 'NONE');
  assert.equal(result.km, 0);
  assert.deepEqual(result.stops, []);
});

test('simplifyPath keeps the ends and removes points on a straight line', () => {
  const line: [number, number][] = Array.from({ length: 50 }, (_, i) => [27.7 + i * 0.0001, 85.33]);
  const out = simplifyPath(line);
  assert.deepEqual(out, [line[0], line[49]]);
  const corner = simplifyPath([[27.7, 85.33], [27.71, 85.33], [27.71, 85.34]]);
  assert.equal(corner.length, 3);
});

test('summariseDay and formatDuration', () => {
  const result = analyseDay({ officerId: 'u1', day: '2026-12-01', fixes: [...stand(OFFICE, 0, 30), ...drive(OFFICE, STORE_A, 30, 40), ...stand(STORE_A, 40, 60)], places });
  const summary = summariseDay(result);
  assert.equal(summary.officerId, 'u1');
  assert.equal(summary.stops, 2);
  assert.equal(summary.storesVisited, 1);
  assert.equal(summary.km, result.km);
  assert.equal(formatDuration(45), '45 s');
  assert.equal(formatDuration(7 * 60), '7 min');
  assert.equal(formatDuration(85 * 60), '1 h 25 min');
  assert.equal(formatDuration(2 * 3600), '2 h');
});

import { downsample, matchTrip, parseMatch, snapTrips } from '../src/lib/osrm';

test('OSRM answers are read safely and weak matches are ignored', () => {
  const good = { code: 'Ok', matchings: [{ distance: 3350, confidence: 0.82, geometry: { coordinates: [[85.33, 27.7], [85.331, 27.71], [85.33, 27.73]] } }] };
  assert.deepEqual(parseMatch(good), { km: 3.4, path: [[27.7, 85.33], [27.71, 85.331], [27.73, 85.33]], confidence: 0.82 });
  assert.equal(parseMatch({ ...good, matchings: [{ ...good.matchings[0], confidence: 0.1 }] }), null);
  assert.equal(parseMatch({ code: 'NoMatch' }), null);
  assert.equal(parseMatch(null), null);
  assert.equal(parseMatch({ code: 'Ok', matchings: [{ distance: 'far' }] }), null);
});

test('long traces are thinned to the OSRM limit and keep both ends', () => {
  const points = Array.from({ length: 450 }, (_, i) => i);
  const thin = downsample(points);
  assert.equal(thin.length, 100);
  assert.equal(thin[0], 0);
  assert.equal(thin[99], 449);
  assert.equal(downsample([1, 2, 3]).length, 3);
});

test('road matching asks OSRM once per trip and falls back quietly when it cannot', async () => {
  const day = analyseDay({ officerId: 'u1', day: '2026-12-01', places, fixes: [...stand(OFFICE, 0, 20), ...drive(OFFICE, STORE_A, 20, 30), ...stand(STORE_A, 30, 50)] });
  assert.equal(day.trips.length, 1);
  const calls: string[] = [];
  const ok = (async (url: string) => { calls.push(String(url)); return { ok: true, json: async () => ({ code: 'Ok', matchings: [{ distance: 3500, confidence: 0.9, geometry: { coordinates: [[85.33, 27.7], [85.33, 27.73]] } }] }) }; }) as unknown as typeof fetch;
  const match = await matchTrip(day.trips[0], 'https://osrm.example', 'driving', ok);
  assert.equal(match?.km, 3.5);
  assert.match(calls[0], /^https:\/\/osrm\.example\/match\/v1\/driving\/85\.\d+,27\.\d+;/);
  assert.match(calls[0], /geometries=geojson/);
  const broken = (async () => { throw new Error('down'); }) as unknown as typeof fetch;
  assert.equal(await matchTrip({ ...day.trips[0], path: [...day.trips[0].path, [27.7301, 85.3301]] }, 'https://osrm.example', 'driving', broken), null);
  await snapTrips(day, {});                    // not configured: nothing happens
  assert.equal(day.trips[0].road, undefined);
  await snapTrips(day, { OSRM_URL: 'not a url' });
  assert.equal(day.trips[0].road, undefined);
});

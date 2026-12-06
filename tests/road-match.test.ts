import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseDay, applyRoadDistance, summariseDay, type DayAnalysis, type Place, type RawFix } from '../src/lib/gps-analysis';
import {
  clearRoadMemo, decodePolyline, encodePolyline, matchSegment, plausibleRoad, resetRoadBreaker, roadConfig, roadServiceDown, snapDay, thinPoints, tripSegments,
  type RoadStore, type StoredRoad, type TracePoint,
} from '../src/lib/road-match';
import { summaryNeedsRoads } from '../src/lib/gps-track-server';

const BASE = Date.parse('2026-12-01T03:15:00Z');
const at = (minutes: number) => new Date(BASE + minutes * 60000).toISOString();
const OFFICE = { lat: 27.700, lng: 85.330 };
const STORE_A = { lat: 27.730, lng: 85.330 };
const places: Place[] = [
  { id: 'office', name: 'Office', lat: 27.7001, lng: 85.330, kind: 'OFFICE' },
  { id: 'a', name: 'A Mart', lat: 27.7302, lng: 85.3301, kind: 'RETAILER' },
];
const stand = (p: { lat: number; lng: number }, from: number, to: number): RawFix[] => {
  const out: RawFix[] = [];
  for (let s = from * 60; s <= to * 60; s += 30) out.push({ lat: p.lat, lng: p.lng, at: at(s / 60), accuracy: 12 });
  return out;
};
/** A straight drive, one position every `step` seconds (the trace of a phone cutting corners the road does not). */
const drive = (a: { lat: number; lng: number }, b: { lat: number; lng: number }, from: number, to: number, step = 30): RawFix[] => {
  const out: RawFix[] = [];
  const steps = Math.round(((to - from) * 60) / step);
  for (let i = 1; i < steps; i++) out.push({ lat: a.lat + (b.lat - a.lat) * (i / steps), lng: a.lng + (b.lng - a.lng) * (i / steps), at: at(from + (i * step) / 60), accuracy: 10 });
  return out;
};
const oneTrip = (): DayAnalysis => analyseDay({ officerId: 'u1', day: '2026-12-01', places, fixes: [...stand(OFFICE, 0, 20), ...drive(OFFICE, STORE_A, 20, 30), ...stand(STORE_A, 30, 50)] });

/** What the routing service would answer: a road a bit longer than the line, bending east in the middle. */
const ROAD_LINE: [number, number][] = [[27.7001, 85.3300], [27.7100, 85.3340], [27.7200, 85.3340], [27.7302, 85.3301]];
const okReply = (km = 4.1, line = ROAD_LINE) => ({ status: 200, ok: true, json: async () => ({ trip: { summary: { length: km }, legs: [{ shape: encodePolyline(line) }] } }) });
interface Call { url: string; init: { method?: string; body?: string } }
const fetcherOf = (reply: () => unknown) => {
  const calls: Call[] = [];
  const fn = (async (url: string, init: Call['init']) => { calls.push({ url: String(url), init }); return reply(); }) as unknown as typeof fetch;
  return { fn, calls };
};
const memoryStore = () => {
  const rows = new Map<string, StoredRoad>();
  const store: RoadStore = {
    async load() { return [...rows.values()]; },
    async save(_o, _d, fresh, keep) { for (const row of fresh) rows.set(row.key, row); for (const key of [...rows.keys()]) if (!keep.includes(key)) rows.delete(key); },
  };
  return { store, rows };
};
const reset = () => { clearRoadMemo(); resetRoadBreaker(); };

test('encoded polylines round-trip and read Valhalla-style (precision 6) lines', () => {
  const line: [number, number][] = [[27.700123, 85.330456], [27.7101, 85.3341], [27.69, 85.31], [-27.5, -85.25]];
  assert.deepEqual(decodePolyline(encodePolyline(line)), line);
  assert.deepEqual(decodePolyline(''), []);
});

test('a trip is cut into stretches at signal gaps, and stray single positions are dropped', () => {
  const trace: TracePoint[] = [[1, 1, 100, null], [1, 2, 130, null], [1, 3, 160, null], [2, 3, 5000, null], [2, 4, 5030, null], [9, 9, 5060, null]];
  const gaps = new Set([160]);
  const whole = tripSegments({ startAt: new Date(100000).toISOString(), endAt: new Date(5030000).toISOString() }, trace, gaps);
  assert.equal(whole.length, 2);
  assert.deepEqual(whole.map((s) => s.length), [3, 2]);
  const noGap = tripSegments({ startAt: new Date(100000).toISOString(), endAt: new Date(160000).toISOString() }, trace, new Set());
  assert.equal(noGap.length, 1);
  assert.equal(noGap[0].length, 3);
  const lone = tripSegments({ startAt: new Date(5030000).toISOString(), endAt: new Date(5060000).toISOString() }, trace, gaps);
  assert.equal(lone.length, 1);
});

test('thinning drops near-duplicates, keeps both ends and respects the limit', () => {
  const still: TracePoint[] = Array.from({ length: 50 }, (_, i) => [27.7, 85.33 + i * 1e-7, i, null]);
  assert.equal(thinPoints(still).length, 2);
  assert.equal(thinPoints(still)[0], still[0]);
  assert.equal(thinPoints(still)[1], still[49]);
  const long: TracePoint[] = Array.from({ length: 4000 }, (_, i) => [27.7 + i * 1e-4, 85.33, i, null]);
  const thin = thinPoints(long);
  assert.equal(thin.length, 1500);
  assert.equal(thin[0], long[0]);
  assert.equal(thin[1499], long[3999]);
});

test('a matched road is believed only if it is a sensible length and ends where the phone did', () => {
  const first: TracePoint = [27.7, 85.33, 0, null], last: TracePoint = [27.73, 85.33, 1, null];
  const path: [number, number][] = [[27.7001, 85.3301], [27.73, 85.33]];
  assert.equal(plausibleRoad(3300, 4.1, path, first, last), true);
  assert.equal(plausibleRoad(3300, 1.0, path, first, last), false, 'far shorter than the line between the fixes');
  assert.equal(plausibleRoad(3300, 20, path, first, last), false, 'a wild detour');
  assert.equal(plausibleRoad(3300, 4.1, [[27.8, 85.4], [27.9, 85.4]], first, last), false, 'ends nowhere near the phone');
  assert.equal(plausibleRoad(3300, 4.1, [[27.7, 85.33]], first, last), false);
  assert.equal(plausibleRoad(3300, NaN, path, first, last), false);
});

test('configuration: works with no setup, can be switched off or pointed at your own server', () => {
  assert.equal(roadConfig({}).enabled, true);
  assert.equal(roadConfig({}).baseUrl, 'https://valhalla1.openstreetmap.de');
  assert.equal(roadConfig({}).costing, 'auto');
  assert.equal(roadConfig({ ROAD_ROUTING: 'off' }).enabled, false);
  assert.equal(roadConfig({ ROAD_ROUTING: 'False' }).enabled, false);
  assert.equal(roadConfig({ ROAD_ROUTING_URL: 'http://valhalla.internal:8002/', ROAD_ROUTING_COSTING: 'motor_scooter' }).baseUrl, 'http://valhalla.internal:8002');
  assert.equal(roadConfig({ ROAD_ROUTING_URL: 'not a url' }).enabled, false);
});

test('a matched trip is measured along the road: km, map line and day totals all follow it', async () => {
  reset();
  const day = oneTrip();
  assert.equal(day.trips.length, 1);
  const straight = day.trips[0].km;
  assert.ok(straight > 2.5 && straight < 3.6, `straight-line ${straight}`);
  assert.equal(day.kmBasis, 'GPS');
  const { fn, calls } = fetcherOf(() => okReply(4.1));
  await snapDay(day, { fetcher: fn, env: {} });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /^https:\/\/valhalla1\.openstreetmap\.de\/trace_route$/);
  assert.equal(calls[0].init.method, 'POST');
  const body = JSON.parse(calls[0].init.body!);
  assert.equal(body.shape_match, 'map_snap');
  assert.equal(body.costing, 'auto');
  assert.ok(body.shape.length >= 2);
  assert.deepEqual(Object.keys(body.shape[0]).sort(), ['lat', 'lon'], 'only coordinates leave the system');
  const trip = day.trips[0];
  assert.equal(trip.km, 4.1);
  assert.equal(trip.gpsKm, straight, 'the straight-line figure is kept for comparison');
  assert.equal(trip.road?.paths.length, 1);
  assert.deepEqual(trip.road?.paths[0][1], [27.71, 85.334]);
  assert.equal(day.km, 4.1);
  assert.equal(day.gpsKm, straight);
  assert.equal(day.workKm, 4.1);
  assert.equal(day.kmBasis, 'ROAD');
  assert.equal(day.roadPending, undefined);
  const summary = summariseDay(day);
  assert.equal(summary.km, 4.1);
  assert.equal(summary.kmBasis, 'ROAD');
  assert.equal(summary.gpsKm, straight);
});

test('each trip is asked about once: the answer is kept and reused', async () => {
  reset();
  const { store, rows } = memoryStore();
  const first = fetcherOf(() => okReply(4.1));
  await snapDay(oneTrip(), { fetcher: first.fn, store, env: {} });
  assert.equal(first.calls.length, 1);
  assert.equal(rows.size, 1);
  clearRoadMemo();                                  // a different server instance: only the saved copy is left
  const second = fetcherOf(() => okReply(9.9));
  const day = oneTrip();
  await snapDay(day, { fetcher: second.fn, store, env: {} });
  assert.equal(second.calls.length, 0);
  assert.equal(day.trips[0].km, 4.1);
  assert.equal(day.kmBasis, 'ROAD');
});

test('a trip whose positions changed is matched again and the old answer is dropped', async () => {
  reset();
  const { store, rows } = memoryStore();
  await snapDay(oneTrip(), { fetcher: fetcherOf(() => okReply(4.1)).fn, store, env: {} });
  const [oldKey] = [...rows.keys()];
  const later = analyseDay({ officerId: 'u1', day: '2026-12-01', places, fixes: [...stand(OFFICE, 0, 20), ...drive(OFFICE, { lat: 27.7302, lng: 85.3305 }, 20, 31), ...stand({ lat: 27.7302, lng: 85.3305 }, 31, 50)] });
  const { fn, calls } = fetcherOf(() => okReply(4.3));
  await snapDay(later, { fetcher: fn, store, env: {} });
  assert.equal(calls.length, 1);
  assert.equal(rows.size, 1);
  assert.ok(!rows.has(oldKey));
});

test('when the service cannot be reached the trip keeps its straight-line distance and is retried later', async () => {
  reset();
  const day = oneTrip();
  const straight = day.trips[0].km;
  const { store, rows } = memoryStore();
  await snapDay(day, { fetcher: (async () => { throw new Error('offline'); }) as unknown as typeof fetch, store, env: {} });
  assert.equal(day.trips[0].km, straight);
  assert.equal(day.trips[0].road, undefined);
  assert.equal(day.kmBasis, 'GPS');
  assert.equal(day.roadPending, true);
  assert.equal(summariseDay(day).roadPending, true);
  assert.equal(rows.size, 0, 'a failed call is never saved as an answer');
  reset();
  const down = oneTrip();
  await snapDay(down, { fetcher: fetcherOf(() => ({ status: 503, ok: false, json: async () => ({}) })).fn, env: {} });
  assert.equal(down.roadPending, true);
  assert.equal(down.trips[0].km, straight);
});

test('a trace the service cannot match, or a match that looks wrong, keeps the straight-line figure and is not retried', async () => {
  reset();
  const { store, rows } = memoryStore();
  const refused = oneTrip();
  const straight = refused.trips[0].km;
  await snapDay(refused, { fetcher: fetcherOf(() => ({ status: 400, ok: false, json: async () => ({ error: 'No path could be found for input', error_code: 442 }) })).fn, store, env: {} });
  assert.equal(refused.trips[0].km, straight);
  assert.equal(refused.roadPending, undefined);
  assert.equal([...rows.values()][0].ok, false);
  const again = fetcherOf(() => okReply(4.1));
  await snapDay(oneTrip(), { fetcher: again.fn, store, env: {} });
  assert.equal(again.calls.length, 0, 'remembered as unmatchable');

  reset();
  const wild = oneTrip();
  await snapDay(wild, { fetcher: fetcherOf(() => okReply(48.0)).fn, env: {} });
  assert.equal(wild.trips[0].km, straight, 'a 48 km "road" for a 3 km trip is not believed');
  assert.equal(wild.kmBasis, 'GPS');
});

test('silence in the middle of a trip is never bridged: each side is matched and the gap stays uncounted', async () => {
  reset();
  const fixes = [...stand(OFFICE, 0, 20), ...drive(OFFICE, { lat: 27.71, lng: 85.33 }, 20, 24), { lat: 27.7105, lng: 85.33, at: at(24.5), accuracy: 10 },
    ...drive({ lat: 27.7200, lng: 85.33 }, STORE_A, 55, 60).map((f) => f), ...stand(STORE_A, 60, 80)];
  const day = analyseDay({ officerId: 'u1', day: '2026-12-01', places, fixes });
  assert.equal(day.gaps.length, 1);
  assert.equal(day.trips.length, 1);
  const calls: string[] = [];
  const replies = [okReply(1.4, [[27.7001, 85.33], [27.7105, 85.3301]]), okReply(1.3, [[27.7201, 85.33], [27.7302, 85.3301]])];
  const fn = (async (_url: string, init: Call['init']) => { calls.push(init.body!); return replies[calls.length - 1]; }) as unknown as typeof fetch;
  await snapDay(day, { fetcher: fn, env: {} });
  assert.equal(calls.length, 2, 'one request per stretch of signal');
  assert.equal(day.trips[0].road?.paths.length, 2);
  assert.equal(day.trips[0].km, 2.7);
  assert.ok(day.gapKm > 0, 'the gap is still reported');
  assert.equal(day.gaps.length, 1);
});

test('trips still in progress or too short to matter are left alone', async () => {
  reset();
  const live = analyseDay({ officerId: 'u1', day: '2026-12-01', places, fixes: [...stand(OFFICE, 0, 20), ...drive(OFFICE, STORE_A, 20, 30)], options: { asOf: BASE + 30 * 60000 } });
  assert.equal(live.trips[0]?.ongoing, true);
  const { fn, calls } = fetcherOf(() => okReply());
  await snapDay(live, { fetcher: fn, env: {} });
  assert.equal(calls.length, 0);
  assert.equal(live.kmBasis, 'GPS');
});

test('switching road matching off sends nothing and changes nothing', async () => {
  reset();
  const day = oneTrip();
  const straight = day.km;
  const { fn, calls } = fetcherOf(() => okReply());
  await snapDay(day, { fetcher: fn, env: { ROAD_ROUTING: 'off' } });
  assert.equal(calls.length, 0);
  assert.equal(day.km, straight);
  assert.equal(day.kmBasis, 'GPS');
});

test('a failing service is given a rest instead of being hammered, and reports stop waiting on it', async () => {
  reset();
  const config = roadConfig({});
  const { fn, calls } = fetcherOf(() => ({ status: 502, ok: false, json: async () => ({}) }));
  const points: TracePoint[] = [[27.7, 85.33, 0, null], [27.71, 85.33, 60, null]];
  for (let i = 0; i < 5; i++) assert.equal((await matchSegment(points, config, fn)).kind, 'error');
  assert.equal(calls.length, 5);
  assert.equal(roadServiceDown(), true);
  assert.equal((await matchSegment(points, config, fn)).kind, 'error');
  assert.equal(calls.length, 5, 'no further calls while resting');
  reset();
  assert.equal(roadServiceDown(), false);
});

test('a saved summary is reused unless it predates road matching or is still waiting for the service', () => {
  const base = summariseDay(oneTrip());
  const { kmBasis, gpsKm, ...old } = base;           // a summary saved before road matching existed
  void kmBasis; void gpsKm;
  assert.equal(summaryNeedsRoads(old, true, false), true);
  assert.equal(summaryNeedsRoads({ ...base, kmBasis: 'ROAD' }, true, false), false);
  assert.equal(summaryNeedsRoads({ ...base, roadPending: true }, true, false), true);
  assert.equal(summaryNeedsRoads({ ...base, roadPending: true }, true, true), false, 'service is down: do not recompute every request');
  assert.equal(summaryNeedsRoads(old, false, false), false, 'road matching off');
});

test('the day total is mixed when only some trips could be matched', () => {
  const day = oneTrip();
  const copy = { ...day.trips[0], index: 1, gpsKm: 3.0, km: 3.0 };
  day.trips.push(copy);
  day.km = day.trips.reduce((sum, t) => sum + t.km, 0);
  applyRoadDistance(day, new Map([[0, { km: 4.0, paths: [[[27.7, 85.33], [27.73, 85.33]]] }]]));
  assert.equal(day.trips[0].km, 4);
  assert.equal(day.trips[1].km, 3);
  assert.equal(day.kmBasis, 'MIXED');
  assert.equal(day.km, Math.round((4 + 3) * 10) / 10);
});

import { routeLayers } from '../src/components/gps/route-layers';

test('the map draws a matched trip along the road, one line per stretch of signal, and an unmatched trip along its GPS positions', async () => {
  reset();
  const matched = oneTrip();
  await snapDay(matched, { fetcher: fetcherOf(() => okReply(4.1)).fn, env: {} });
  const lines = routeLayers(matched).lines.filter((line) => line.id.startsWith('trip-'));
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0].points, ROAD_LINE.map(([lat, lng]) => [Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6]));
  const plain = oneTrip();
  const plainLines = routeLayers(plain).lines.filter((line) => line.id.startsWith('trip-'));
  assert.deepEqual(plainLines[0].points, plain.trips[0].path);
});

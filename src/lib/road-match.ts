/**
 * Road distances for GPS trips.
 *
 * A phone reports a position every so often, and the straight line between two reports cuts every
 * corner in between, so summing those lines runs short (8–25% in testing on Kathmandu roads, more the
 * further apart the reports are). Here each finished trip is matched to the road network with
 * Valhalla's map-matching ("trace_route"): the answer is the route actually driven, its length, and
 * its line for the map.
 *
 * - Works with no set-up against the public OpenStreetMap-hosted Valhalla. Point ROAD_ROUTING_URL at your
 *   own Valhalla (or a hosted one) for heavier use; ROAD_ROUTING=off turns the whole thing off.
 * - Each trip is matched once: the answer is kept (see RoadStore) under a key made from the trip's own
 *   positions, so it is reused for as long as those positions are unchanged.
 * - A trip whose match looks wrong, or whose service call fails, keeps its straight-line distance and
 *   is labelled as such. Nothing here can make a report fail.
 */
import { createHash } from 'node:crypto';
import { metresBetween } from './field-activity';
import { applyRoadDistance, type DayAnalysis, type Trip } from './gps-analysis';

export const DEFAULT_ROUTING_URL = 'https://valhalla1.openstreetmap.de';
const ALGORITHM = 'valhalla-trace-v1';
const MIN_SNAP_KM = 0.1;          // shorter trips are walking around a car park, not worth a request
const MAX_POINTS = 1500;
const MIN_POINT_GAP_M = 12;       // drop positions closer than this to the last one sent
const TIMEOUT_MS = 10000;
const MAX_PARALLEL = 4;
const BREAKER_FAILS = 5;
const BREAKER_MS = 60000;
const MEMO_LIMIT = 4000;

export interface RoadConfig { enabled: boolean; baseUrl: string; costing: string }

export function roadConfig(env: Record<string, string | undefined> = process.env): RoadConfig {
  const off = /^(off|false|0|no|none|disabled)$/i.test((env.ROAD_ROUTING || '').trim());
  const url = (env.ROAD_ROUTING_URL || '').trim() || DEFAULT_ROUTING_URL;
  return { enabled: !off && /^https?:\/\//i.test(url), baseUrl: url.replace(/\/+$/, ''), costing: (env.ROAD_ROUTING_COSTING || '').trim() || 'auto' };
}

/** [lat, lng, epoch seconds, accuracy m] — the shape of DayAnalysis.trace. */
export type TracePoint = [number, number, number, number | null];

// ---- Google-style encoded polylines (precision 6), used by Valhalla and for compact storage ----

export function decodePolyline(text: string, precision = 6): [number, number][] {
  const factor = 10 ** precision;
  const out: [number, number][] = [];
  let index = 0, lat = 0, lng = 0;
  const next = () => {
    let shift = 0, result = 0, byte: number;
    do { byte = text.charCodeAt(index++) - 63; result |= (byte & 31) << shift; shift += 5; } while (byte >= 32 && index < text.length + 1);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < text.length) { lat += next(); lng += next(); out.push([lat / factor, lng / factor]); }
  return out;
}

export function encodePolyline(points: [number, number][], precision = 6): string {
  const factor = 10 ** precision;
  let out = '', prevLat = 0, prevLng = 0;
  const put = (delta: number) => {
    let value = delta < 0 ? ~(delta << 1) : delta << 1;
    while (value >= 32) { out += String.fromCharCode((32 | (value & 31)) + 63); value >>= 5; }
    out += String.fromCharCode(value + 63);
  };
  for (const [lat, lng] of points) {
    const a = Math.round(lat * factor), b = Math.round(lng * factor);
    put(a - prevLat); put(b - prevLng);
    prevLat = a; prevLng = b;
  }
  return out;
}

// ---- Which positions belong to a trip ----

/** The trip's positions, in order, cut wherever the phone went silent (a signal gap is not a road we know). */
export function tripSegments(trip: Pick<Trip, 'startAt' | 'endAt'>, trace: TracePoint[], gapStarts: Set<number>): TracePoint[][] {
  const from = Math.round(Date.parse(trip.startAt) / 1000), to = Math.round(Date.parse(trip.endAt) / 1000);
  const segments: TracePoint[][] = [];
  let current: TracePoint[] = [];
  for (const point of trace) {
    if (point[2] < from) continue;
    if (point[2] > to) break;
    current.push(point);
    if (gapStarts.has(point[2])) { segments.push(current); current = []; }
  }
  segments.push(current);
  return segments.filter((segment) => segment.length >= 2);
}

const straightMetres = (points: TracePoint[]) => points.reduce((sum, p, i) => i ? sum + metresBetween({ lat: points[i - 1][0], lng: points[i - 1][1] }, { lat: p[0], lng: p[1] }) : 0, 0);

/** Fewer points, same shape: drop near-duplicates, then thin evenly if still too many. Keeps both ends. */
export function thinPoints(points: TracePoint[]): TracePoint[] {
  const kept: TracePoint[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const last = kept[kept.length - 1];
    if (metresBetween({ lat: last[0], lng: last[1] }, { lat: points[i][0], lng: points[i][1] }) >= MIN_POINT_GAP_M) kept.push(points[i]);
  }
  kept.push(points[points.length - 1]);
  if (kept.length <= MAX_POINTS) return kept;
  const step = (kept.length - 1) / (MAX_POINTS - 1);
  return Array.from({ length: MAX_POINTS }, (_, i) => kept[Math.round(i * step)]);
}

// ---- Calling the service ----

type Fetcher = typeof fetch;
export type SegmentResult = { kind: 'ok'; km: number; path: [number, number][] } | { kind: 'rejected' } | { kind: 'error' };

/** A road cannot be much shorter than the line between the fixes, nor several times longer; the ends must land near the first and last fix. */
export function plausibleRoad(straightM: number, roadKm: number, path: [number, number][], first: TracePoint, last: TracePoint): boolean {
  if (path.length < 2 || !Number.isFinite(roadKm) || roadKm <= 0) return false;
  const roadM = roadKm * 1000;
  if (roadM < straightM * 0.5 || roadM > straightM * 2.5 + 300) return false;
  const start = path[0], end = path[path.length - 1];
  return metresBetween({ lat: start[0], lng: start[1] }, { lat: first[0], lng: first[1] }) <= 150
    && metresBetween({ lat: end[0], lng: end[1] }, { lat: last[0], lng: last[1] }) <= 150;
}

let running = 0;
const waiting: (() => void)[] = [];
const acquire = (): Promise<void> => (running < MAX_PARALLEL ? (running++, Promise.resolve()) : new Promise<void>((resolve) => waiting.push(resolve)));
const release = () => { const next = waiting.shift(); if (next) next(); else running--; };

let failures = 0, openUntil = 0;
/** True while the service has been failing, so reports stop waiting for it. */
export const roadServiceDown = (now = Date.now()) => now < openUntil;
export function resetRoadBreaker() { failures = 0; openUntil = 0; running = 0; waiting.length = 0; }
const noteFailure = () => { if (++failures >= BREAKER_FAILS) { openUntil = Date.now() + BREAKER_MS; failures = 0; } };
const noteSuccess = () => { failures = 0; };

export async function matchSegment(points: TracePoint[], config: RoadConfig, fetcher: Fetcher = fetch): Promise<SegmentResult> {
  if (roadServiceDown()) return { kind: 'error' };
  const sent = thinPoints(points);
  const accuracies = points.flatMap((p) => (p[3] != null ? [p[3]] : [])).sort((a, b) => a - b);
  const typical = accuracies.length ? accuracies[accuracies.length >> 1] : 15;
  const body = {
    shape: sent.map(([lat, lon]) => ({ lat, lon })),
    costing: config.costing, shape_match: 'map_snap', directions_type: 'none',
    trace_options: { search_radius: 50, gps_accuracy: Math.min(35, Math.max(10, typical)), turn_penalty_factor: 0 },
  };
  await acquire();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetcher(`${config.baseUrl}/trace_route`, { method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
    if (response.status === 429 || response.status >= 500) { noteFailure(); return { kind: 'error' }; }
    noteSuccess();
    const json = await response.json().catch(() => null) as { trip?: { summary?: { length?: number }; legs?: { shape?: string }[] }; error?: string } | null;
    if (!response.ok) {
      // The service answered, and says this trace cannot be matched: remember that rather than asking again.
      console.warn(`[road-match] ${response.status} ${json?.error || ''}`.trim());
      return { kind: 'rejected' };
    }
    const km = json?.trip?.summary?.length;
    const path = (json?.trip?.legs || []).flatMap((leg) => (typeof leg.shape === 'string' ? decodePolyline(leg.shape) : []));
    if (typeof km !== 'number' || !plausibleRoad(straightMetres(points), km, path, points[0], points[points.length - 1])) return { kind: 'rejected' };
    return { kind: 'ok', km, path };
  } catch { noteFailure(); return { kind: 'error' }; }
  finally { clearTimeout(timer); release(); }
}

// ---- Keeping answers ----

/** One matched (or unmatchable) trip as it is kept: the road as encoded lines, one per stretch of signal. */
export interface StoredRoad { key: string; ok: boolean; km: number | null; paths: string[] }
export interface RoadStore {
  load(officerId: string, day: string): Promise<StoredRoad[]>;
  /** Save new answers for the day and forget any older ones for the day whose key is not in `keepKeys`. */
  save(officerId: string, day: string, rows: StoredRoad[], keepKeys: string[]): Promise<void>;
}

const memo = new Map<string, StoredRoad>();
const remember = (id: string, row: StoredRoad) => { memo.set(id, row); if (memo.size > MEMO_LIMIT) memo.delete(memo.keys().next().value!); };
export const clearRoadMemo = () => memo.clear();

const keyFor = (segments: TracePoint[][], config: RoadConfig) => createHash('sha1')
  .update(`${ALGORITHM}|${config.costing}|${segments.map((s) => s.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(';')).join('|')}`).digest('hex').slice(0, 24);

export interface SnapOptions { env?: Record<string, string | undefined>; fetcher?: Fetcher; store?: RoadStore }

/**
 * Give each finished trip of the day its road distance and route. Mutates `analysis` (trip.km, trip.road
 * and the day's totals); a trip that cannot be matched is left exactly as it was.
 */
export async function snapDay(analysis: DayAnalysis, options: SnapOptions = {}): Promise<void> {
  const config = roadConfig(options.env);
  if (!config.enabled || analysis.trace.length < 2) return;
  const gapStarts = new Set(analysis.gaps.map((gap) => Math.round(Date.parse(gap.startAt) / 1000)));
  const jobs: { trip: Trip; key: string; segments: TracePoint[][] }[] = [];
  for (const trip of analysis.trips) {
    if (trip.ongoing || trip.road || trip.gpsKm < MIN_SNAP_KM) continue;
    const segments = tripSegments(trip, analysis.trace, gapStarts);
    if (segments.length) jobs.push({ trip, key: keyFor(segments, config), segments });
  }
  if (!jobs.length) return;
  const id = (key: string) => `${analysis.officerId}|${analysis.day}|${key}`;

  if (options.store && jobs.some((job) => !memo.has(id(job.key)))) {
    try { for (const row of await options.store.load(analysis.officerId, analysis.day)) remember(id(row.key), row); }
    catch (error) { console.warn('[road-match] could not read saved routes', error); }
  }

  const fresh: StoredRoad[] = [];
  let pending = false;
  await Promise.all(jobs.filter((job) => !memo.has(id(job.key))).map(async (job) => {
    const results: SegmentResult[] = [];
    for (const segment of job.segments) { results.push(await matchSegment(segment, config, options.fetcher)); if (results[results.length - 1].kind === 'error') break; }
    if (results.some((r) => r.kind === 'error')) { pending = true; return; }
    const good = results.every((r) => r.kind === 'ok') ? results as Extract<SegmentResult, { kind: 'ok' }>[] : null;
    const row: StoredRoad = good
      ? { key: job.key, ok: true, km: Math.round(good.reduce((sum, r) => sum + r.km, 0) * 10) / 10, paths: good.map((r) => encodePolyline(r.path)) }
      : { key: job.key, ok: false, km: null, paths: [] };
    remember(id(job.key), row);
    fresh.push(row);
  }));

  const roads = new Map<number, NonNullable<Trip['road']>>();
  for (const job of jobs) {
    const row = memo.get(id(job.key));
    if (row?.ok && row.km != null) roads.set(job.trip.index, { km: row.km, paths: row.paths.map((line) => decodePolyline(line)) });
  }
  analysis.roadPending = pending || undefined;
  applyRoadDistance(analysis, roads);

  if (options.store && fresh.length) {
    try { await options.store.save(analysis.officerId, analysis.day, fresh, jobs.map((job) => job.key)); }
    catch (error) { console.warn('[road-match] could not save routes', error); }
  }
}

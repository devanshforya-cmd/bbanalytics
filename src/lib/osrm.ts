/**
 * Optional road snapping with OSRM (project-osrm.org). Set OSRM_URL to a self-hosted or hosted OSRM
 * server loaded with Nepal's map data (the public demo server is not meant for production use) and
 * each completed trip is matched to the road network: the day report then draws the route on the
 * actual roads and shows the road distance beside the GPS distance. With no OSRM_URL — or if the
 * server is slow or down — nothing changes: the GPS trace is drawn as is.
 */
import type { DayAnalysis, Trip } from './gps-analysis';

const MAX_COORDINATES = 100;   // OSRM's default limit for one match request
const TIMEOUT_MS = 4000;
const MIN_CONFIDENCE = 0.3;

export interface RoadMatch { km: number; path: [number, number][]; confidence: number }

/** Pick at most `max` points, always keeping the first and last. */
export function downsample<T>(points: T[], max = MAX_COORDINATES): T[] {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]);
}

/** Turn OSRM's /match answer into a distance and a [lat, lng] path; null if it is unusable. */
export function parseMatch(body: unknown): RoadMatch | null {
  const matchings = (body as { code?: string; matchings?: { distance?: number; confidence?: number; geometry?: { coordinates?: [number, number][] } }[] })?.matchings;
  if ((body as { code?: string })?.code !== 'Ok' || !Array.isArray(matchings) || !matchings.length) return null;
  let metres = 0, confidence = 1;
  const path: [number, number][] = [];
  for (const matching of matchings) {
    const coordinates = matching.geometry?.coordinates;
    if (typeof matching.distance !== 'number' || !Array.isArray(coordinates) || coordinates.length < 2) return null;
    metres += matching.distance;
    confidence = Math.min(confidence, typeof matching.confidence === 'number' ? matching.confidence : 0);
    for (const [lng, lat] of coordinates) path.push([lat, lng]);
  }
  return confidence < MIN_CONFIDENCE ? null : { km: Math.round(metres / 100) / 10, path, confidence: Math.round(confidence * 100) / 100 };
}

const cache = new Map<string, RoadMatch | null>();

export async function matchTrip(trip: Trip, baseUrl: string, profile = 'driving', fetcher: typeof fetch = fetch): Promise<RoadMatch | null> {
  const points = downsample(trip.path);
  if (points.length < 2) return null;
  const key = `${baseUrl}|${profile}|${points.map(([lat, lng]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join(';')}`;
  if (cache.has(key)) return cache.get(key)!;
  const coordinates = points.map(([lat, lng]) => `${lng.toFixed(6)},${lat.toFixed(6)}`).join(';');
  const radiuses = points.map(() => 25).join(';');
  const url = `${baseUrl.replace(/\/+$/, '')}/match/v1/${encodeURIComponent(profile)}/${coordinates}?geometries=geojson&overview=full&tidy=true&gaps=ignore&radiuses=${radiuses}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetcher(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    const match = response.ok ? parseMatch(await response.json()) : null;
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
    cache.set(key, match);
    return match;
  } catch { return null; }
  finally { clearTimeout(timer); }
}

/** Add `road` to each finished trip. A no-op unless OSRM_URL is set. */
export async function snapTrips(analysis: DayAnalysis, env: Record<string, string | undefined> = process.env): Promise<void> {
  const base = env.OSRM_URL?.trim();
  if (!base || !/^https?:\/\//i.test(base)) return;
  const todo = analysis.trips.filter((trip) => !trip.ongoing && trip.km >= 0.2 && trip.path.length >= 2);
  for (let i = 0; i < todo.length; i += 4) {
    await Promise.all(todo.slice(i, i + 4).map(async (trip) => { const match = await matchTrip(trip, base, env.OSRM_PROFILE || 'driving'); if (match) trip.road = match; }));
  }
}

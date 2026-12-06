/**
 * Server side of the GPS trail: reads fixes, runs the analysis, and remembers finished days.
 * Everything here uses the service role; callers must already have checked who may see whom.
 */
import { supabaseAdmin } from './db/supabase-server';
import type { DatabaseService } from './db/db-service';
import { analyseDay, summariseDay, type DayAnalysis, type DaySummary, type Place, type RawFix } from './gps-analysis';
import { roadConfig, roadServiceDown, snapDay, type RoadStore, type StoredRoad } from './road-match';
import { nepalDay, nepalDayStart } from './field-activity';
import { pinnedStores } from './store-presence';
import type { NowState } from './gps-types';

const PAGE = 1000;
const MAX_FIXES_PER_DAY = 20000;

export const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

interface TrackRow { id: number; lat: number; lng: number; accuracy_m: number | null; captured_at: string; speed_kmh: number | null; battery: number | null }
const COLUMNS = 'id,lat,lng,accuracy_m,captured_at,speed_kmh,battery';
const toFix = (row: TrackRow): RawFix => ({ lat: row.lat, lng: row.lng, at: row.captured_at, accuracy: row.accuracy_m, speedKmh: row.speed_kmh, battery: row.battery });

/** Every fix for one person on one Nepal day. Pages through the database's 1,000-row limit. */
export async function loadDayRows(officerId: string, day: string, afterId = 0): Promise<TrackRow[]> {
  const rows: TrackRow[] = [];
  const from = nepalDayStart(day);
  const to = nepalDayStart(nextDay(day));
  for (let offset = 0; offset < MAX_FIXES_PER_DAY; offset += PAGE) {
    const { data, error } = await supabaseAdmin.from('gps_track').select(COLUMNS).eq('officer_id', officerId)
      .gte('captured_at', from).lt('captured_at', to).gt('id', afterId)
      .order('id', { ascending: true }).range(offset, offset + PAGE - 1);
    if (error) throw Object.assign(new Error('Travel data could not be loaded.'), { status: 503 });
    rows.push(...(data as TrackRow[] || []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

/** Stores with a pin, plus the office, as places a stop can be matched to. */
export function placesFor(db: DatabaseService): Place[] {
  const places: Place[] = pinnedStores(db.getRetailers(), db.getBranches(), db.getDistributors()).map((store) => ({ id: store.id, name: store.name, lat: store.lat, lng: store.lng, kind: store.kind }));
  const office = db.getOfficeLocation();
  if (office) places.push({ id: 'office', name: office.label?.trim() || 'Office', lat: office.lat, lng: office.lng, kind: 'OFFICE' });
  return places;
}

/**
 * Today's fixes per person are kept in memory between requests and topped up with only the new
 * ones, so a live page refreshing every 30 seconds does not re-read the whole day each time.
 */
const live = new Map<string, { day: string; fixes: RawFix[]; lastId: number; loadedAt: number }>();
const FULL_RELOAD_MS = 10 * 60000;
const MAX_CACHED = 120;

async function todaysFixes(officerId: string, day: string): Promise<RawFix[]> {
  const key = officerId;
  const cached = live.get(key);
  if (cached && cached.day === day && Date.now() - cached.loadedAt < FULL_RELOAD_MS) {
    const added = await loadDayRows(officerId, day, cached.lastId);
    if (added.length) { cached.fixes.push(...added.map(toFix)); cached.lastId = added[added.length - 1].id; }
    return cached.fixes;
  }
  const rows = await loadDayRows(officerId, day);
  live.set(key, { day, fixes: rows.map(toFix), lastId: rows.length ? rows[rows.length - 1].id : 0, loadedAt: Date.now() });
  if (live.size > MAX_CACHED) live.delete(live.keys().next().value!);
  return live.get(key)!.fixes;
}

/** Where matched road routes are kept (table gps_trip_roads). Failures here only cost a repeat request, never a report. */
export const roadStore: RoadStore = {
  async load(officerId, day) {
    const { data, error } = await supabaseAdmin.from('gps_trip_roads').select('key,ok,km,paths').eq('officer_id', officerId).eq('day', day).limit(500);
    if (error) throw new Error(error.message);
    return (data || []).map((row): StoredRoad => ({ key: row.key, ok: !!row.ok, km: row.km == null ? null : Number(row.km), paths: Array.isArray(row.paths) ? row.paths : [] }));
  },
  async save(officerId, day, rows, keepKeys) {
    const { error } = await supabaseAdmin.from('gps_trip_roads').upsert(rows.map((row) => ({ officer_id: officerId, day, key: row.key, ok: row.ok, km: row.km, paths: row.paths, computed_at: new Date().toISOString() })));
    if (error) throw new Error(error.message);
    // Routes of trips whose positions have since changed are no longer wanted.
    if (keepKeys.length) await supabaseAdmin.from('gps_trip_roads').delete().eq('officer_id', officerId).eq('day', day).not('key', 'in', `(${keepKeys.join(',')})`);
  },
};

/**
 * One person's analysed day. Unless `snap` is false, each finished trip is measured along the road
 * (kept for next time) instead of straight between GPS fixes.
 */
export async function analyseOfficerDay(officerId: string, day: string, places: Place[], now = Date.now(), snap = true): Promise<DayAnalysis> {
  const isToday = day === nepalDay(new Date(now).toISOString());
  const fixes = isToday ? await todaysFixes(officerId, day) : (await loadDayRows(officerId, day)).map(toFix);
  const analysis = analyseDay({ officerId, day, fixes, places, options: isToday ? { asOf: now } : undefined });
  if (snap) await snapDay(analysis, { store: roadStore });
  return analysis;
}

/** A saved summary is reused unless road matching is on and the summary predates it or is still waiting for the service. */
export function summaryNeedsRoads(summary: DaySummary, roadsOn = roadConfig().enabled, serviceDown = roadServiceDown()): boolean {
  return roadsOn && !serviceDown && (summary.kmBasis === undefined || summary.roadPending === true);
}

/** What each person is doing right now, read off today's analysis. */
export function nowState(analysis: DayAnalysis, now = Date.now()): NowState {
  if (!analysis.lastAt) return { kind: 'NONE' };
  const lastStop = analysis.stops[analysis.stops.length - 1];
  if (lastStop?.ongoing) return { kind: 'AT_STOP', placeName: lastStop.place?.name, placeKind: lastStop.place?.kind ?? null, sinceAt: lastStop.startAt, seconds: Math.max(0, Math.round((now - Date.parse(lastStop.startAt)) / 1000)) };
  if (now - Date.parse(analysis.lastAt) > 20 * 60000) return { kind: 'NO_SIGNAL', sinceAt: analysis.lastAt, seconds: Math.round((now - Date.parse(analysis.lastAt)) / 1000) };
  const since = lastStop ? lastStop.endAt : analysis.firstAt!;
  return { kind: 'MOVING', sinceAt: since, seconds: Math.max(0, Math.round((now - Date.parse(since)) / 1000)) };
}

export interface SummaryResult { rows: DaySummary[]; incomplete: boolean }

/**
 * Per-person, per-day numbers for a date range. Finished days are read from gps_day_summary and
 * recomputed only if the trail changed since (new count or newer fix id). At most `budget` days
 * are computed per request; if more remain the result says so and the next request carries on.
 */
export async function summariesFor(officerIds: string[], from: string, to: string, places: Place[], options: { refresh?: boolean; budget?: number } = {}): Promise<SummaryResult> {
  if (!officerIds.length) return { rows: [], incomplete: false };
  const roadsOn = roadConfig().enabled;
  // Matching a day's trips to the roads takes a few requests, so fewer days are worked out per pass.
  const budget = options.budget ?? (roadsOn ? 20 : 60);
  const start = nepalDayStart(from);
  const end = nepalDayStart(nextDay(to));
  const available: { officer_id: string; local_day: string; fix_count: number; last_id: number }[] = [];
  for (let i = 0; i < officerIds.length; i += 200) {
    const { data, error } = await supabaseAdmin.rpc('gps_track_days', { p_from: start, p_to: end, p_ids: officerIds.slice(i, i + 200) });
    if (error) throw Object.assign(new Error('Travel data could not be loaded.'), { status: 503 });
    available.push(...(data || []));
  }
  const cached = new Map<string, { fix_count: number; last_fix_id: number; summary: DaySummary }>();
  for (let i = 0; i < officerIds.length; i += 200) {
    const { data, error } = await supabaseAdmin.from('gps_day_summary').select('officer_id,day,fix_count,last_fix_id,summary').in('officer_id', officerIds.slice(i, i + 200)).gte('day', from).lte('day', to).limit(20000);
    if (error) throw Object.assign(new Error('Travel data could not be loaded.'), { status: 503 });
    for (const row of data || []) cached.set(`${row.officer_id}|${row.day}`, row);
  }
  const rows: DaySummary[] = [];
  const todo: typeof available = [];
  for (const entry of available) {
    const hit = cached.get(`${entry.officer_id}|${entry.local_day}`);
    if (hit && !options.refresh && hit.fix_count === Number(entry.fix_count) && Number(hit.last_fix_id) === Number(entry.last_id) && !summaryNeedsRoads(hit.summary, roadsOn)) rows.push(hit.summary);
    else todo.push(entry);
  }
  // Newest days first: they are the ones people look at.
  todo.sort((a, b) => b.local_day.localeCompare(a.local_day));
  const batch = todo.slice(0, budget);
  for (let i = 0; i < batch.length; i += 5) {
    await Promise.all(batch.slice(i, i + 5).map(async (entry) => {
      const analysis = analyseDay({ officerId: entry.officer_id, day: entry.local_day, fixes: (await loadDayRows(entry.officer_id, entry.local_day)).map(toFix), places });
      await snapDay(analysis, { store: roadStore });
      const summary = summariseDay(analysis);
      rows.push(summary);
      await supabaseAdmin.from('gps_day_summary').upsert({ officer_id: entry.officer_id, day: entry.local_day, fix_count: Number(entry.fix_count), last_fix_id: Number(entry.last_id), summary, computed_at: new Date().toISOString() });
    }));
  }
  return { rows: rows.sort((a, b) => b.day.localeCompare(a.day) || a.officerId.localeCompare(b.officerId)), incomplete: todo.length > batch.length };
}

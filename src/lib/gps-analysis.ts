/**
 * GPS analysis: turns a day of raw phone fixes into something a manager can read — where the person
 * stopped and for how long, which store or the office that was, the trips in between, and the
 * kilometres actually travelled. Pure (no database, no network) so the server, the reports and the
 * tests all agree.
 *
 * Phones are noisy: a person standing still "moves" tens of metres, a bad fix can land a kilometre
 * away, and a locked phone may go quiet for a while. So the steps are, in order:
 *   1. clean   – drop bad-accuracy fixes, duplicates and impossible jumps
 *   2. stays   – a stop is a run of fixes that stay within a small radius for a few minutes
 *   3. places  – a stop is matched to the nearest pinned store (or the office) within reach
 *   4. trips   – what lies between two stops, with its own kilometres
 *   5. totals  – tracked km, store-related km, time stopped / in stores / moving, accuracy, gaps
 * Silence longer than `maxGapSeconds` is never counted as travel or as a stop: it is reported as a
 * gap (the phone was not reporting), so a quiet phone cannot inflate or hide anything.
 */
import { metresBetween } from './field-activity';

export interface RawFix {
  lat: number; lng: number;
  /** ISO timestamp of the fix itself (not of when it reached the server). */
  at: string;
  accuracy?: number | null;
  speedKmh?: number | null;
  battery?: number | null;
}

export type PlaceKind = 'RETAILER' | 'BRANCH' | 'DISTRIBUTOR' | 'OFFICE';
export interface Place { id: string; name: string; lat: number; lng: number; kind: PlaceKind }

export interface AnalysisOptions {
  /** Fixes less precise than this (metres) are ignored. */
  maxAccuracyM?: number;
  /** A jump that implies a speed above this is a GPS error. */
  maxSpeedKmh?: number;
  /** Fixes within this many metres of a stay's centre belong to the stay. */
  stopRadiusM?: number;
  /** Shortest stay that can be a stop at a known place. */
  minStopSeconds?: number;
  /** Shortest stay that counts when it is not at a known place (traffic, a tea stall, …). */
  minOtherStopSeconds?: number;
  /** A stop is attached to a store/office this close (metres) to its centre. */
  placeReachM?: number;
  /** Silence longer than this is a gap: not travel, not a stop. */
  maxGapSeconds?: number;
  /** A gap up to this long, with the same place on both sides, is treated as one stay. */
  bridgeGapSeconds?: number;
  /** Faster than this (reported by the phone) is moving, not stopped. */
  movingSpeedKmh?: number;
  /** "Now", for a stop or trip that is still going on. Defaults to the last fix. */
  asOf?: number;
}

export const ANALYSIS_DEFAULTS: Required<Omit<AnalysisOptions, 'asOf'>> = {
  maxAccuracyM: 100,
  maxSpeedKmh: 130,
  stopRadiusM: 50,
  minStopSeconds: 120,
  minOtherStopSeconds: 300,
  placeReachM: 150,
  maxGapSeconds: 20 * 60,
  bridgeGapSeconds: 90 * 60,
  movingSpeedKmh: 10,
};

interface Fix extends RawFix { t: number }

export interface DroppedCounts { invalid: number; duplicate: number; accuracy: number; jump: number }

export interface Stop {
  index: number;
  startAt: string; endAt: string; seconds: number;
  lat: number; lng: number;
  fixes: number;
  /** Median accuracy of the fixes that make up the stop. */
  accuracyM: number | null;
  /** How far the stop's fixes spread from its centre (metres). */
  spreadM: number;
  place: { id: string; name: string; kind: PlaceKind; distanceM: number } | null;
  /** Seconds inside this stop where the phone sent nothing (same place on both sides). */
  bridgedSeconds: number;
  ongoing: boolean;
}

export type TripKind = 'STORE_TO_STORE' | 'TO_STORE' | 'FROM_STORE' | 'OTHER';
export interface Trip {
  index: number;
  startAt: string; endAt: string; seconds: number;
  /**
   * Kilometres travelled, excluding any signal gap. This is the distance by road once the trip has been
   * matched to the road network (see `road`); until then, or if it cannot be matched, it is the same
   * as `gpsKm`.
   */
  km: number;
  /** Straight-line kilometres between consecutive GPS fixes. Corners between two fixes are cut off, so this runs short. */
  gpsKm: number;
  /** Straight-line distance across signal gaps inside this trip (not counted in km). */
  gapKm: number;
  from: string | null; to: string | null;
  kind: TripKind;
  /** Simplified path [lat, lng] for drawing. */
  path: [number, number][];
  avgSpeedKmh: number | null;
  maxSpeedKmh: number | null;
  ongoing: boolean;
  /**
   * Set by the server when the trip was matched to the road network: the distance along the road and
   * the route as one [lat, lng] line per stretch of signal (a signal gap splits it in two).
   */
  road?: { km: number; paths: [number, number][][] };
}

/** Where a distance figure comes from: roads, straight lines between fixes, or a bit of each. */
export type KmBasis = 'ROAD' | 'MIXED' | 'GPS';

export interface Gap { startAt: string; endAt: string; seconds: number; distanceM: number }

export interface DayAnalysis {
  officerId: string;
  day: string;
  fixes: { received: number; used: number; dropped: DroppedCounts };
  firstAt: string | null; lastAt: string | null;
  stops: Stop[]; trips: Trip[]; gaps: Gap[];
  /** Tracked kilometres (all trips): by road where a trip could be matched, otherwise straight between fixes. */
  km: number;
  /** The same trips measured straight between fixes, for comparison. */
  gpsKm: number;
  kmBasis: KmBasis;
  /** True when the road service could not be reached for some trip, so its distance may improve on a later look. */
  roadPending?: boolean;
  /** Kilometres of trips that start or end at a store. */
  workKm: number;
  /** Straight-line distance across signal gaps, shown separately and never added to km. */
  gapKm: number;
  stopSeconds: number; storeSeconds: number; officeSeconds: number; otherStopSeconds: number;
  movingSeconds: number; gapSeconds: number;
  storesVisited: number;
  accuracy: { medianM: number | null; p90M: number | null; goodPct: number | null };
  quality: 'GOOD' | 'FAIR' | 'POOR' | 'NONE';
  /** The cleaned fixes in order, for drawing the full trace. [lat, lng, epoch seconds, accuracy m] */
  trace: [number, number, number, number | null][];
}

/** What is stored for a finished day: the numbers, without the geometry. */
export interface DaySummary {
  officerId: string; day: string;
  km: number; workKm: number; gapKm: number;
  /** Straight-line distance for the same day, and what `km` is based on. Absent on summaries saved before road matching. */
  gpsKm?: number; kmBasis?: KmBasis; roadPending?: boolean;
  stops: number; storesVisited: number;
  storeSeconds: number; officeSeconds: number; otherStopSeconds: number; movingSeconds: number; gapSeconds: number;
  firstAt: string | null; lastAt: string | null;
  fixesUsed: number; medianAccuracyM: number | null; quality: DayAnalysis['quality'];
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}

/** Step 1 — validate, order, de-duplicate and remove fixes that cannot be right. */
export function cleanFixes(raw: RawFix[], options: AnalysisOptions = {}): { fixes: Fix[]; dropped: DroppedCounts } {
  const o = { ...ANALYSIS_DEFAULTS, ...options };
  const dropped: DroppedCounts = { invalid: 0, duplicate: 0, accuracy: 0, jump: 0 };
  const valid: Fix[] = [];
  for (const fix of raw) {
    const t = Date.parse(fix.at);
    if (!isNum(fix.lat) || !isNum(fix.lng) || Math.abs(fix.lat) > 90 || Math.abs(fix.lng) > 180 || !Number.isFinite(t) || (fix.lat === 0 && fix.lng === 0)) { dropped.invalid++; continue; }
    valid.push({ ...fix, t });
  }
  valid.sort((a, b) => a.t - b.t);

  // Two fixes with the same timestamp: keep the more precise one.
  const unique: Fix[] = [];
  for (const fix of valid) {
    const last = unique[unique.length - 1];
    if (last && last.t === fix.t) {
      dropped.duplicate++;
      if ((fix.accuracy ?? Infinity) < (last.accuracy ?? Infinity)) unique[unique.length - 1] = fix;
    } else unique.push(fix);
  }

  const precise = unique.filter((fix) => {
    if (isNum(fix.accuracy) && fix.accuracy > o.maxAccuracyM) { dropped.accuracy++; return false; }
    return true;
  });

  // Jump filter. A fix is wrong if reaching it from the last good one needs an impossible speed,
  // after allowing for both fixes' own uncertainty. After three rejections in a row the last good
  // fix is the odd one out (e.g. the first fix of the day was bad), so start again from here.
  const fixes: Fix[] = [];
  let rejected = 0;
  for (const fix of precise) {
    const last = fixes[fixes.length - 1];
    if (!last) { fixes.push(fix); continue; }
    const seconds = Math.max(1, (fix.t - last.t) / 1000);
    const slack = (last.accuracy ?? 0) + (fix.accuracy ?? 0);
    const effective = Math.max(0, metresBetween(last, fix) - slack);
    if ((effective / seconds) * 3.6 > o.maxSpeedKmh && effective > 100) {
      if (++rejected < 3) { dropped.jump++; continue; }
      fixes.length = 0;
    }
    rejected = 0;
    fixes.push(fix);
  }
  return { fixes, dropped };
}

interface Stay { from: number; to: number; lat: number; lng: number; bridged: number }

/** Grow a stay from `start`: fixes keep joining while they stay near the stay's centre. */
function growStay(fixes: Fix[], start: number, o: typeof ANALYSIS_DEFAULTS): { end: number; lat: number; lng: number; bridged: number } {
  let sumLat = fixes[start].lat, sumLng = fixes[start].lng, count = 1, end = start, strays = 0, bridged = 0;
  for (let k = start + 1; k < fixes.length; k++) {
    const fix = fixes[k];
    const centre = { lat: sumLat / count, lng: sumLng / count };
    const distance = metresBetween(centre, fix);
    const reach = o.stopRadiusM + Math.min(fix.accuracy ?? 0, 50) / 2;
    const slow = !isNum(fix.speedKmh) || fix.speedKmh <= o.movingSpeedKmh;
    const gap = (fix.t - fixes[end].t) / 1000;
    if (gap > o.maxGapSeconds) {
      // Silence. Only bridge it when the person is back at the same spot and the silence is not huge.
      if (!(distance <= reach && slow && gap <= o.bridgeGapSeconds)) break;
      bridged += gap;
    }
    if (distance <= reach && slow) { sumLat += fix.lat; sumLng += fix.lng; count++; end = k; strays = 0; continue; }
    // One stray fix (a GPS wobble) does not end a stay if the next fix is back inside.
    const next = fixes[k + 1];
    if (strays < 1 && next && metresBetween(centre, next) <= reach) { strays++; continue; }
    break;
  }
  return { end, lat: sumLat / count, lng: sumLng / count, bridged };
}

function nearestPlace(lat: number, lng: number, places: Place[], reach: number): Stop['place'] {
  let best: Stop['place'] = null;
  for (const place of places) {
    const distance = metresBetween({ lat, lng }, place);
    if (distance <= reach && (!best || distance < best.distanceM)) best = { id: place.id, name: place.name, kind: place.kind, distanceM: Math.round(distance) };
  }
  return best;
}

/** Douglas–Peucker, tolerance in metres, on a local flat projection (fine at city scale). */
export function simplifyPath(points: [number, number][], toleranceM = 6): [number, number][] {
  if (points.length <= 2) return points;
  const lat0 = (points[0][0] * Math.PI) / 180;
  const project = ([lat, lng]: [number, number]) => [lng * 111320 * Math.cos(lat0), lat * 110540] as const;
  const xy = points.map(project);
  const keep = new Array(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1, index = -1;
    const [ax, ay] = xy[a], [bx, by] = xy[b];
    const dx = bx - ax, dy = by - ay, length = Math.hypot(dx, dy);
    for (let i = a + 1; i < b; i++) {
      const [px, py] = xy[i];
      const d = length === 0 ? Math.hypot(px - ax, py - ay) : Math.abs(dy * px - dx * py + bx * ay - by * ax) / length;
      if (d > worst) { worst = d; index = i; }
    }
    if (worst > toleranceM && index > 0) { keep[index] = true; stack.push([a, index], [index, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

const iso = (t: number) => new Date(t).toISOString();

/** The whole pipeline for one person and one day. */
export function analyseDay(input: { officerId: string; day: string; fixes: RawFix[]; places?: Place[]; options?: AnalysisOptions }): DayAnalysis {
  const o = { ...ANALYSIS_DEFAULTS, ...input.options };
  const places = input.places || [];
  const { fixes, dropped } = cleanFixes(input.fixes, o);
  const empty: DayAnalysis = {
    officerId: input.officerId, day: input.day, fixes: { received: input.fixes.length, used: fixes.length, dropped },
    firstAt: null, lastAt: null, stops: [], trips: [], gaps: [], km: 0, gpsKm: 0, kmBasis: 'GPS', workKm: 0, gapKm: 0,
    stopSeconds: 0, storeSeconds: 0, officeSeconds: 0, otherStopSeconds: 0, movingSeconds: 0, gapSeconds: 0, storesVisited: 0,
    accuracy: { medianM: null, p90M: null, goodPct: null }, quality: 'NONE', trace: [],
  };
  if (!fixes.length) return empty;
  const asOf = input.options?.asOf ?? fixes[fixes.length - 1].t;

  // 2. stays
  const stays: Stay[] = [];
  for (let i = 0; i < fixes.length;) {
    const grown = growStay(fixes, i, o);
    if (grown.end > i && (fixes[grown.end].t - fixes[i].t) / 1000 >= o.minStopSeconds) {
      stays.push({ from: i, to: grown.end, lat: grown.lat, lng: grown.lng, bridged: grown.bridged });
      i = grown.end + 1;
    } else i++;
  }

  // 3. places; a stay that is not at a known place must last longer to count.
  const sameSpot = (a: Stop['place'], b: Stop['place'], ax: Stay, bx: Stay) => a && b ? a.id === b.id : !a && !b && metresBetween(ax, bx) <= o.stopRadiusM;
  let candidates = stays.map((stay) => ({ stay, place: nearestPlace(stay.lat, stay.lng, places, o.placeReachM) }))
    .filter(({ stay, place }) => place || (fixes[stay.to].t - fixes[stay.from].t) / 1000 >= o.minOtherStopSeconds);
  // A wobble can split one visit in two; rejoin stays at the same spot separated by a short stretch.
  const merged: typeof candidates = [];
  for (const candidate of candidates) {
    const last = merged[merged.length - 1];
    if (last && sameSpot(last.place, candidate.place, last.stay, candidate.stay) && (fixes[candidate.stay.from].t - fixes[last.stay.to].t) / 1000 <= 300) {
      const a = last.stay, b = candidate.stay;
      const weightA = a.to - a.from + 1, weightB = b.to - b.from + 1;
      last.stay = { from: a.from, to: b.to, lat: (a.lat * weightA + b.lat * weightB) / (weightA + weightB), lng: (a.lng * weightA + b.lng * weightB) / (weightA + weightB), bridged: a.bridged + b.bridged + (fixes[b.from].t - fixes[a.to].t) / 1000 };
      last.place = nearestPlace(last.stay.lat, last.stay.lng, places, o.placeReachM) || last.place;
    } else merged.push({ ...candidate });
  }
  candidates = merged;

  const lastFix = fixes[fixes.length - 1];
  const live = asOf - lastFix.t <= o.maxGapSeconds * 1000;
  const stops: Stop[] = candidates.map(({ stay, place }, index) => {
    const members = fixes.slice(stay.from, stay.to + 1);
    const ongoing = stay.to === fixes.length - 1 && live;
    const endT = ongoing ? Math.max(asOf, fixes[stay.to].t) : fixes[stay.to].t;
    return {
      index, startAt: iso(fixes[stay.from].t), endAt: iso(endT), seconds: Math.round((endT - fixes[stay.from].t) / 1000),
      lat: stay.lat, lng: stay.lng, fixes: members.length,
      accuracyM: median(members.filter((m) => isNum(m.accuracy)).map((m) => m.accuracy as number)),
      spreadM: Math.round(Math.max(0, ...members.map((m) => metresBetween(stay, m)))),
      place, bridgedSeconds: Math.round(stay.bridged), ongoing,
    };
  });

  // 4. trips: the fixes between one stop and the next (sharing the stop's edge fixes).
  const gaps: Gap[] = [];
  const trips: Trip[] = [];
  const seen = new Set<string>();
  const addTrip = (from: number, to: number, fromStop: Stop | null, toStop: Stop | null) => {
    if (to <= from) return;
    let metres = 0, gapMetres = 0, maxSpeed = 0, moving = 0;
    const path: [number, number][] = [[fixes[from].lat, fixes[from].lng]];
    for (let i = from + 1; i <= to; i++) {
      const a = fixes[i - 1], b = fixes[i];
      const step = metresBetween(a, b);
      const seconds = (b.t - a.t) / 1000;
      path.push([b.lat, b.lng]);
      if (seconds > o.maxGapSeconds) {
        gapMetres += step;
        const key = `${a.t}`;
        if (!seen.has(key)) { seen.add(key); gaps.push({ startAt: iso(a.t), endAt: iso(b.t), seconds: Math.round(seconds), distanceM: Math.round(step) }); }
        continue;
      }
      metres += step;
      moving += seconds;
      if (seconds > 0) maxSpeed = Math.max(maxSpeed, Math.min((step / seconds) * 3.6, o.maxSpeedKmh));
    }
    const seconds = Math.round((fixes[to].t - fixes[from].t) / 1000);
    // Two stops with no real travel between them are one stay that the stop merging missed.
    if (metres < 60 && gapMetres === 0 && seconds < 180) return;
    const store = (stop: Stop | null) => !!stop?.place && stop.place.kind !== 'OFFICE';
    const kind: TripKind = store(fromStop) && store(toStop) ? 'STORE_TO_STORE' : store(toStop) ? 'TO_STORE' : store(fromStop) ? 'FROM_STORE' : 'OTHER';
    trips.push({
      index: trips.length, startAt: iso(fixes[from].t), endAt: iso(fixes[to].t), seconds, km: round1(metres / 1000), gpsKm: round1(metres / 1000), gapKm: round1(gapMetres / 1000),
      from: fromStop ? fromStop.place?.name || 'Stop' : null, to: toStop ? toStop.place?.name || 'Stop' : null, kind,
      path: simplifyPath(path), avgSpeedKmh: moving > 0 ? round1((metres / moving) * 3.6) : null, maxSpeedKmh: maxSpeed > 0 ? round1(maxSpeed) : null,
      ongoing: !toStop && to === fixes.length - 1 && live,
    });
  };
  const indexOf = (stop: Stop, edge: 'start' | 'end') => {
    const stay = candidates[stop.index].stay;
    return edge === 'start' ? stay.from : stay.to;
  };
  if (!stops.length) addTrip(0, fixes.length - 1, null, null);
  else {
    addTrip(0, indexOf(stops[0], 'start'), null, stops[0]);
    for (let i = 0; i < stops.length - 1; i++) addTrip(indexOf(stops[i], 'end'), indexOf(stops[i + 1], 'start'), stops[i], stops[i + 1]);
    addTrip(indexOf(stops[stops.length - 1], 'end'), fixes.length - 1, stops[stops.length - 1], null);
  }
  // Gaps inside stops (and before the first / after the last fix of a stay) are also silence.
  for (const stop of stops) if (stop.bridgedSeconds > 0) {
    const stay = candidates[stop.index].stay;
    for (let i = stay.from + 1; i <= stay.to; i++) {
      const seconds = (fixes[i].t - fixes[i - 1].t) / 1000;
      if (seconds > o.maxGapSeconds && !seen.has(`${fixes[i - 1].t}`)) { seen.add(`${fixes[i - 1].t}`); gaps.push({ startAt: iso(fixes[i - 1].t), endAt: iso(fixes[i].t), seconds: Math.round(seconds), distanceM: Math.round(metresBetween(fixes[i - 1], fixes[i])) }); }
    }
  }
  gaps.sort((a, b) => a.startAt.localeCompare(b.startAt));

  // 5. totals
  const sum = (items: number[]) => items.reduce((a, b) => a + b, 0);
  const km = round1(sum(trips.map((t) => t.km)));
  const workKm = round1(sum(trips.filter((t) => t.kind !== 'OTHER').map((t) => t.km)));
  const accuracies = fixes.filter((f) => isNum(f.accuracy)).map((f) => f.accuracy as number);
  const medianM = median(accuracies);
  const gapSeconds = sum(gaps.map((g) => g.seconds));
  const spanSeconds = Math.max(1, (lastFix.t - fixes[0].t) / 1000);
  const quality: DayAnalysis['quality'] = fixes.length < 2 ? 'POOR'
    : (medianM ?? 0) > 50 || gapSeconds / spanSeconds > 0.4 ? 'POOR'
    : (medianM ?? 0) > 25 || gapSeconds / spanSeconds > 0.15 ? 'FAIR' : 'GOOD';
  const stopSeconds = sum(stops.map((s) => s.seconds));
  return {
    ...empty,
    firstAt: iso(fixes[0].t), lastAt: iso(lastFix.t), stops, trips, gaps, km, gpsKm: km, kmBasis: 'GPS', workKm,
    gapKm: round1(sum(trips.map((t) => t.gapKm)) ),
    stopSeconds,
    storeSeconds: sum(stops.filter((s) => s.place && s.place.kind !== 'OFFICE').map((s) => s.seconds)),
    officeSeconds: sum(stops.filter((s) => s.place?.kind === 'OFFICE').map((s) => s.seconds)),
    otherStopSeconds: sum(stops.filter((s) => !s.place).map((s) => s.seconds)),
    movingSeconds: sum(trips.map((t) => Math.max(0, t.seconds - gaps.filter((g) => g.startAt >= t.startAt && g.endAt <= t.endAt).reduce((n, g) => n + g.seconds, 0)))),
    gapSeconds,
    storesVisited: new Set(stops.filter((s) => s.place && s.place.kind !== 'OFFICE').map((s) => s.place!.id)).size,
    accuracy: { medianM: medianM === null ? null : Math.round(medianM), p90M: percentile(accuracies, 0.9) === null ? null : Math.round(percentile(accuracies, 0.9)!), goodPct: accuracies.length ? Math.round((accuracies.filter((a) => a <= 30).length / accuracies.length) * 100) : null },
    quality,
    trace: fixes.map((f) => [Math.round(f.lat * 1e6) / 1e6, Math.round(f.lng * 1e6) / 1e6, Math.round(f.t / 1000), isNum(f.accuracy) ? Math.round(f.accuracy) : null]),
  };
}

/**
 * Swap the straight-line distance of each matched trip for its distance by road, then redo the day's
 * totals. `roads` is keyed by trip index; trips that are missing keep their straight-line distance.
 */
export function applyRoadDistance(day: DayAnalysis, roads: Map<number, NonNullable<Trip['road']>>): void {
  for (const trip of day.trips) {
    const road = roads.get(trip.index);
    if (!road || trip.ongoing) continue;
    trip.km = road.km;
    trip.road = road;
  }
  const sum = (items: number[]) => items.reduce((a, b) => a + b, 0);
  day.km = round1(sum(day.trips.map((t) => t.km)));
  day.gpsKm = round1(sum(day.trips.map((t) => t.gpsKm)));
  day.workKm = round1(sum(day.trips.filter((t) => t.kind !== 'OTHER').map((t) => t.km)));
  const byRoad = sum(day.trips.filter((t) => t.road).map((t) => t.km));
  const total = sum(day.trips.map((t) => t.km));
  day.kmBasis = byRoad <= 0 ? 'GPS' : byRoad >= total * 0.95 ? 'ROAD' : 'MIXED';
}

export function summariseDay(day: DayAnalysis): DaySummary {
  return {
    officerId: day.officerId, day: day.day, km: day.km, workKm: day.workKm, gapKm: day.gapKm,
    gpsKm: day.gpsKm, kmBasis: day.kmBasis, ...(day.roadPending ? { roadPending: true } : {}),
    stops: day.stops.length, storesVisited: day.storesVisited,
    storeSeconds: day.storeSeconds, officeSeconds: day.officeSeconds, otherStopSeconds: day.otherStopSeconds, movingSeconds: day.movingSeconds, gapSeconds: day.gapSeconds,
    firstAt: day.firstAt, lastAt: day.lastAt, fixesUsed: day.fixes.used, medianAccuracyM: day.accuracy.medianM, quality: day.quality,
  };
}

/** "1 h 25 min", "7 min", "45 s". */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total} s`;
  const minutes = Math.round(total / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${Math.floor(minutes / 60)} h`;
}

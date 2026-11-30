/**
 * Field activity: when each person started and finished, which stops they checked in and out of,
 * time spent in stores, and kilometres travelled, by day, week or month. Pure, so the report, the
 * server and the tests agree.
 */
import type { BeatItem } from './types';
import { BS_MONTH_DAYS, adToBs, bsToAd } from './nepali-calendar';

const NEPAL_OFFSET_MIN = 5 * 60 + 45;
/** The Nepal calendar day (AD) of a timestamp. */
export const nepalDay = (iso: string) => new Date(Date.parse(iso) + NEPAL_OFFSET_MIN * 60000).toISOString().slice(0, 10);
/** The first instant of a Nepal day, as an ISO timestamp. */
export const nepalDayStart = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - NEPAL_OFFSET_MIN * 60000).toISOString();

export interface TrackPoint { lat: number; lng: number; at: string; accuracy?: number | null }

export function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Kilometres along a trail of GPS fixes. Phones drift by tens of metres while standing still, so
 * imprecise fixes (worse than 100 m) are dropped and a move only counts once it is 30 m from the
 * last counted point. Jumps faster than 120 km/h are GPS errors and are skipped.
 */
export function trackKm(points: TrackPoint[]): number {
  const usable = points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.accuracy != null && p.accuracy > 100))
    .sort((a, b) => a.at.localeCompare(b.at));
  let metres = 0;
  let anchor: TrackPoint | null = null;
  for (const point of usable) {
    if (!anchor) { anchor = point; continue; }
    const step = metresBetween(anchor, point);
    if (step < 30) continue;
    const hours = Math.max(1 / 3600, (Date.parse(point.at) - Date.parse(anchor.at)) / 3600000);
    if (step / 1000 / hours > 120) continue;
    metres += step;
    anchor = point;
  }
  return Math.round(metres / 100) / 10;
}

/** A person's travel on one day, worked out on the server from the trail. */
export interface DayTravel { officerId: string; day: string; km: number; firstAt: string; lastAt: string; points: number }

/** Group trail points by person and Nepal day. */
export function travelByDay(rows: { officer_id: string; lat: number; lng: number; captured_at: string; accuracy_m?: number | null }[]): DayTravel[] {
  const groups = new Map<string, TrackPoint[]>();
  for (const row of rows) {
    const key = `${row.officer_id}|${nepalDay(row.captured_at)}`;
    const list = groups.get(key) || [];
    list.push({ lat: row.lat, lng: row.lng, at: row.captured_at, accuracy: row.accuracy_m });
    groups.set(key, list);
  }
  return [...groups].map(([key, points]) => {
    const [officerId, day] = key.split('|');
    const times = points.map((p) => p.at).sort();
    return { officerId, day, km: trackKm(points), firstAt: times[0], lastAt: times[times.length - 1], points: points.length };
  });
}

export type Grouping = 'DAY' | 'WEEK' | 'MONTH';

const localDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** The Nepali (BS) month a day falls in, as "2083-08". */
export function bsMonthOf(day: string): string {
  const bs = adToBs(`${day}T12:00:00`);
  return `${bs.year}-${String(bs.month).padStart(2, '0')}`;
}

/** First and last AD day of a BS month ("2083-08"), or of the month `offset` months from it. */
export function bsMonthRange(month: string, offset = 0): { from: string; to: string; month: string } {
  let [year, index] = month.split('-').map(Number);
  index += offset;
  while (index < 1) { index += 12; year--; }
  while (index > 12) { index -= 12; year++; }
  const days = (BS_MONTH_DAYS[year] || [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30])[index - 1];
  return { from: localDay(bsToAd(year, index, 1)), to: localDay(bsToAd(year, index, days)), month: `${year}-${String(index).padStart(2, '0')}` };
}

/** The period a day belongs to: the day itself, the week starting Sunday (Nepal's week), or the Nepali month. */
export function periodOf(day: string, grouping: Grouping): string {
  if (grouping === 'DAY') return day;
  if (grouping === 'MONTH') return bsMonthOf(day);
  const date = new Date(`${day}T00:00:00Z`);
  return new Date(date.getTime() - date.getUTCDay() * 86400000).toISOString().slice(0, 10);
}

export interface StopRow {
  beatId: string; storeName: string; kind: 'VISIT' | 'DELIVERY' | 'VISIT_AND_DELIVERY';
  status: BeatItem['status']; checkedInAt?: string; checkedOutAt?: string; minutes: number | null;
  /** How far from the store's pin the check-in was. */
  distanceM?: number; flags: string[]; skipReason?: string;
}

export interface ActivityRow {
  officerId: string; officerName: string;
  /** The day, the Sunday a week starts on, or the Nepali month (BS YYYY-MM). */
  period: string;
  daysWorked: number;
  firstCheckIn: string | null; lastCheckOut: string | null;
  /** From the GPS trail: first and last position of the period. */
  firstGps: string | null; lastGps: string | null;
  planned: number; visited: number; skipped: number; deliveries: number;
  minutesInStores: number;
  km: number;
  /** Check-ins more than 150 m from the store, and other warnings. */
  flagged: number;
  stops: StopRow[];
}

const minutes = (from?: string, to?: string) => from && to ? Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60000)) : null;

/**
 * One row per person per period, from their stops (check-in and check-out times) and their travel.
 * Only days with something recorded appear.
 */
export function fieldActivity(input: { beats: BeatItem[]; travel: DayTravel[]; people: { id: string; fullName: string }[]; from: string; to: string; grouping: Grouping; officerIds?: Set<string> }): ActivityRow[] {
  const { from, to, grouping } = input;
  const inRange = (day: string) => day >= from && day <= to;
  const allowed = (id: string) => !input.officerIds || input.officerIds.has(id);
  const rows = new Map<string, ActivityRow>();
  const workedDays = new Map<string, Set<string>>();
  const row = (officerId: string, day: string) => {
    const period = periodOf(day, grouping);
    const key = `${officerId}|${period}`;
    let existing = rows.get(key);
    if (!existing) {
      existing = { officerId, officerName: input.people.find((p) => p.id === officerId)?.fullName || 'Former staff', period, daysWorked: 0,
        firstCheckIn: null, lastCheckOut: null, firstGps: null, lastGps: null, planned: 0, visited: 0, skipped: 0, deliveries: 0, minutesInStores: 0, km: 0, flagged: 0, stops: [] };
      rows.set(key, existing);
      workedDays.set(key, new Set());
    }
    return { entry: existing, days: workedDays.get(key)! };
  };
  const earlier = (a: string | null, b?: string) => (!b ? a : !a || b < a ? b : a);
  const later = (a: string | null, b?: string) => (!b ? a : !a || b > a ? b : a);

  for (const beat of input.beats) {
    if (!beat.dateAd || !inRange(beat.dateAd) || !allowed(beat.officerId)) continue;
    const { entry, days } = row(beat.officerId, beat.dateAd);
    const kind = beat.visitType === 'DELIVERY' ? 'DELIVERY' : beat.dispatchIds?.length ? 'VISIT_AND_DELIVERY' : 'VISIT';
    const mins = minutes(beat.checkedInAt, beat.checkedOutAt);
    const flags = [...(beat.suspiciousFlags || []), ...(beat.checkInDistanceM !== undefined && beat.checkInDistanceM > 150 ? [`Checked in ${Math.round(beat.checkInDistanceM)} m from the store`] : [])];
    entry.planned++;
    if (beat.status === 'VISITED') entry.visited++;
    if (beat.status === 'SKIPPED') entry.skipped++;
    if (kind !== 'VISIT') entry.deliveries += beat.dispatchIds?.length || 0;
    if (mins !== null) entry.minutesInStores += mins;
    if (flags.length) entry.flagged++;
    if (beat.checkedInAt) { days.add(beat.dateAd); entry.firstCheckIn = earlier(entry.firstCheckIn, beat.checkedInAt); }
    entry.lastCheckOut = later(entry.lastCheckOut, beat.checkedOutAt);
    entry.stops.push({ beatId: beat.id, storeName: beat.storeName, kind, status: beat.status, checkedInAt: beat.checkedInAt, checkedOutAt: beat.checkedOutAt, minutes: mins,
      distanceM: beat.checkInDistanceM, flags, skipReason: beat.skipReason });
  }
  for (const day of input.travel) {
    if (!inRange(day.day) || !allowed(day.officerId)) continue;
    const { entry, days } = row(day.officerId, day.day);
    entry.km = Math.round((entry.km + day.km) * 10) / 10;
    entry.firstGps = earlier(entry.firstGps, day.firstAt);
    entry.lastGps = later(entry.lastGps, day.lastAt);
    if (day.km > 0 || day.points > 1) days.add(day.day);
  }
  for (const [key, entry] of rows) {
    entry.daysWorked = workedDays.get(key)!.size;
    entry.stops.sort((a, b) => (a.checkedInAt || '9').localeCompare(b.checkedInAt || '9'));
  }
  return [...rows.values()].sort((a, b) => b.period.localeCompare(a.period) || a.officerName.localeCompare(b.officerName));
}

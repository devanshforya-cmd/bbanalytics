/** Pure helpers behind the GPS pages: wording, freshness, and comparing logged visits with GPS stops. */
import type { DaySummary, KmBasis, Stop } from './gps-analysis';
import type { BeatVisit, LiveStaff } from './gps-types';
import { formatDuration } from './gps-analysis';

/** What a distance figure was measured along, in words for the report. */
export const BASIS_NOTE: Record<KmBasis, string> = { ROAD: 'by road', MIXED: 'by road where matched', GPS: 'straight-line between GPS points' };

export const LIVE_SECONDS = 3 * 60;
export const RECENT_SECONDS = 20 * 60;

export function ageSeconds(iso: string | null | undefined, now = Date.now()): number | null {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? Math.max(0, Math.round((now - t) / 1000)) : null;
}

/** "just now", "4 min ago", "2 h 10 min ago", "yesterday". */
export function ageLabel(iso: string | null | undefined, now = Date.now()): string {
  const seconds = ageSeconds(iso, now);
  if (seconds === null) return 'never';
  if (seconds < 45) return 'just now';
  if (seconds >= 24 * 3600) return seconds < 48 * 3600 ? 'yesterday' : `${Math.floor(seconds / 86400)} days ago`;
  return `${formatDuration(seconds)} ago`;
}

export type Freshness = 'LIVE' | 'RECENT' | 'STALE' | 'NONE';
export function freshness(iso: string | null | undefined, now = Date.now()): Freshness {
  const seconds = ageSeconds(iso, now);
  return seconds === null ? 'NONE' : seconds <= LIVE_SECONDS ? 'LIVE' : seconds <= RECENT_SECONDS ? 'RECENT' : 'STALE';
}

export type Tone = 'stop' | 'move' | 'warn' | 'idle';
/** The one line that says what a person is doing right now. */
export function liveHeadline(staff: LiveStaff, now = Date.now()): { text: string; tone: Tone } {
  if (!staff.position) return { text: 'Phone has not reported yet', tone: 'idle' };
  const { now: state } = staff;
  const seconds = state.sinceAt ? Math.max(0, Math.round((now - Date.parse(state.sinceAt)) / 1000)) : state.seconds ?? 0;
  if (state.kind === 'AT_STOP') return { text: `${state.placeName ? `At ${state.placeName}` : 'Stopped'} · ${formatDuration(seconds)}`, tone: 'stop' };
  if (state.kind === 'MOVING') return { text: seconds >= 60 ? `Moving · ${formatDuration(seconds)}` : 'Moving', tone: 'move' };
  if (state.kind === 'NO_SIGNAL') return { text: `No signal for ${formatDuration(seconds)}`, tone: 'warn' };
  return { text: `Last seen ${ageLabel(staff.position.at, now)}`, tone: 'idle' };
}

export type VisitVerdict = 'CONFIRMED' | 'NOT_AT_STORE' | 'NO_CHECKIN' | 'SKIPPED' | 'NOT_VISITED';
export interface VisitRow { beat: BeatVisit; stop: Stop | null; verdict: VisitVerdict }

const SLACK_MS = 15 * 60000;

/**
 * Compare the visits a person logged (check-ins) with where the GPS says they actually stopped.
 * `unplanned` lists store stops that match no beat that day.
 */
export function matchVisits(beats: BeatVisit[], stops: Stop[]): { rows: VisitRow[]; unplanned: Stop[] } {
  const used = new Set<number>();
  const rows: VisitRow[] = beats.map((beat) => {
    const here = stops.filter((stop) => stop.place && stop.place.kind !== 'OFFICE' && stop.place.id === beat.entityId);
    const checkIn = beat.checkedInAt ? Date.parse(beat.checkedInAt) : NaN;
    let match: Stop | null = null;
    if (here.length) {
      match = Number.isFinite(checkIn)
        ? here.find((s) => checkIn >= Date.parse(s.startAt) - SLACK_MS && checkIn <= Date.parse(s.endAt) + SLACK_MS)
          || [...here].sort((a, b) => Math.abs(Date.parse(a.startAt) - checkIn) - Math.abs(Date.parse(b.startAt) - checkIn))[0]
        : here[0];
      used.add(match.index);
    }
    const verdict: VisitVerdict = beat.checkedInAt ? (match ? 'CONFIRMED' : 'NOT_AT_STORE')
      : match ? 'NO_CHECKIN' : beat.status === 'SKIPPED' ? 'SKIPPED' : 'NOT_VISITED';
    return { beat, stop: match, verdict };
  });
  return { rows, unplanned: stops.filter((stop) => stop.place && stop.place.kind !== 'OFFICE' && !used.has(stop.index)) };
}

export interface OfficerTotals {
  officerId: string; days: number;
  km: number; workKm: number; gapKm: number; stops: number; storeVisits: number;
  storeSeconds: number; officeSeconds: number; otherStopSeconds: number; movingSeconds: number;
  poorDays: number; avgKmPerDay: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
/** One line per person from their per-day summaries. */
export function rollupByOfficer(rows: DaySummary[]): OfficerTotals[] {
  const map = new Map<string, OfficerTotals>();
  for (const row of rows) {
    const total = map.get(row.officerId) || { officerId: row.officerId, days: 0, km: 0, workKm: 0, gapKm: 0, stops: 0, storeVisits: 0, storeSeconds: 0, officeSeconds: 0, otherStopSeconds: 0, movingSeconds: 0, poorDays: 0, avgKmPerDay: 0 };
    total.days++; total.km += row.km; total.workKm += row.workKm; total.gapKm += row.gapKm; total.stops += row.stops; total.storeVisits += row.storesVisited;
    total.storeSeconds += row.storeSeconds; total.officeSeconds += row.officeSeconds; total.otherStopSeconds += row.otherStopSeconds; total.movingSeconds += row.movingSeconds;
    if (row.quality === 'POOR') total.poorDays++;
    map.set(row.officerId, total);
  }
  return [...map.values()].map((t) => ({ ...t, km: round1(t.km), workKm: round1(t.workKm), gapKm: round1(t.gapKm), avgKmPerDay: t.days ? round1(t.km / t.days) : 0 }));
}

export const VERDICT_TEXT: Record<VisitVerdict, string> = {
  CONFIRMED: 'Checked in and GPS agrees',
  NOT_AT_STORE: 'Checked in, but GPS never stopped there',
  NO_CHECKIN: 'GPS was there, no check-in',
  SKIPPED: 'Skipped',
  NOT_VISITED: 'Not visited',
};

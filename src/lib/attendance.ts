/**
 * Attendance rules, shared by the browser and the server so both agree on what "late",
 * "at the office" and "absent" mean. Everything here is pure: no database, no clock of its own.
 *
 * Days are Nepal calendar days (AD dates, "YYYY-MM-DD"); times are Nepal time (+5:45).
 */
import type { AttendanceRecord, OfficeLocation, StaffLeave } from './types';
import { nepalClock, type WorkHours } from './work-hours';

export const DEFAULT_OFFICE_RADIUS_M = 100;
export const MIN_OFFICE_RADIUS_M = 10;
export const MAX_OFFICE_RADIUS_M = 5000;

/** One record per person per day: the same id on every device, so two phones can never both clock in. */
export const attendanceId = (officerId: string, dateAd: string): string => `att_${officerId}_${dateAd}`;

const validLat = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= -90 && v <= 90;
const validLng = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= -180 && v <= 180;

/** Office coordinates as stored in Settings; anything malformed means "no office set". */
export function validateOfficeLocation(value: unknown): OfficeLocation | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (!validLat(raw.lat) || !validLng(raw.lng)) return null;
  const radius = typeof raw.radiusMetres === 'number' && Number.isFinite(raw.radiusMetres) ? raw.radiusMetres : DEFAULT_OFFICE_RADIUS_M;
  const label = typeof raw.label === 'string' ? raw.label.trim().slice(0, 60) : '';
  return {
    lat: raw.lat, lng: raw.lng,
    radiusMetres: Math.min(MAX_OFFICE_RADIUS_M, Math.max(MIN_OFFICE_RADIUS_M, Math.round(radius))),
    ...(label ? { label } : {}),
  };
}

/** Straight-line distance between two GPS points, in metres (haversine). */
export function gpsDistanceMetres(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Metres from the office, or null when there is no office or no position. */
export function distanceFromOffice(office: OfficeLocation | null | undefined, lat?: number, lng?: number): number | null {
  if (!office || !validLat(lat) || !validLng(lng)) return null;
  return Math.round(gpsDistanceMetres(lat, lng, office.lat, office.lng));
}

/** Inside the office circle? False when there is no office set or no position was captured. */
export function atOffice(office: OfficeLocation | null | undefined, lat?: number, lng?: number): boolean {
  const distance = distanceFromOffice(office, lat, lng);
  return distance !== null && office != null && distance <= office.radiusMetres;
}

const toMinutes = (hhmm: string): number => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

/** Minutes after the day's start time that someone arrived (0 = on time or early). */
export function delayMinutes(hours: Pick<WorkHours, 'start'>, clockInAt: Date | string): number {
  const { time } = nepalClock(new Date(clockInAt));
  return Math.max(0, toMinutes(time) - toMinutes(hours.start));
}

export function workedMinutes(clockInAt: string, clockOutAt: string): number {
  return Math.max(0, Math.round((Date.parse(clockOutAt) - Date.parse(clockInAt)) / 60000));
}

/** "1h 20m", "45m", "0m". */
export function formatMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
}

/** "10:05 AM" for an instant, in Nepal time. */
export function nepalTimeLabel(iso: string | undefined): string {
  if (!iso) return '–';
  const { time } = nepalClock(new Date(iso));
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

// ── Month view ───────────────────────────────────────────────────────────────

export type DayStatus = 'PRESENT' | 'LATE' | 'LEAVE' | 'ABSENT' | 'PENDING' | 'UPCOMING' | 'OFF' | 'HOLIDAY';

export interface AttendanceDay {
  dateAd: string;
  weekday: number;
  status: DayStatus;
  /** A normal working day (not a day off or holiday). */
  workDay: boolean;
  record?: AttendanceRecord;
  leave?: StaffLeave;
}

export interface MonthSummary {
  /** Working days in the whole month. */
  workingDays: number;
  /** Working days up to and including today. */
  elapsedWorkingDays: number;
  presentDays: number;
  leaveDays: number;
  /** Past working days with no clock-in and no leave. Today is never absent until it is over. */
  absentDays: number;
  lateDays: number;
  totalDelayMinutes: number;
  totalWorkedMinutes: number;
  /** Days with a clock-in that has a clock-out too. */
  completedDays: number;
  /** Clocked in at the office / clocked in away from it / no position captured. */
  atOfficeDays: number;
  remoteDays: number;
  noLocationDays: number;
  /** Days someone worked on a day off or holiday. */
  extraDays: number;
  /** Past days they clocked in but never clocked out. */
  missedClockOutDays: number;
}

export const monthOf = (dateAd: string): string => dateAd.slice(0, 7);

export function shiftMonth(monthAd: string, delta: number): string {
  const [y, m] = monthAd.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function datesInMonth(monthAd: string): string[] {
  const [y, m] = monthAd.split('-').map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${monthAd}-${String(i + 1).padStart(2, '0')}`);
}

export interface MonthInput {
  monthAd: string;
  officerId: string;
  records: AttendanceRecord[];
  leaves: StaffLeave[];
  hours: WorkHours;
  holidayDates: Set<string>;
  /** Today's Nepal date: later days are "upcoming" and today is never counted absent. */
  todayAd: string;
}

/** Every day of the month with its status, plus the totals leave and delay reports are built from. */
export function buildMonth(input: MonthInput): { days: AttendanceDay[]; summary: MonthSummary } {
  const { monthAd, officerId, hours, holidayDates, todayAd } = input;
  const records = new Map(input.records.filter((r) => r.officerId === officerId).map((r) => [r.dateAd, r]));
  const leaves = input.leaves.filter((l) => !l.cancelledAt && l.officerId === officerId);
  const summary: MonthSummary = {
    workingDays: 0, elapsedWorkingDays: 0, presentDays: 0, leaveDays: 0, absentDays: 0, lateDays: 0, totalDelayMinutes: 0,
    totalWorkedMinutes: 0, completedDays: 0, atOfficeDays: 0, remoteDays: 0, noLocationDays: 0, extraDays: 0, missedClockOutDays: 0,
  };

  const days = datesInMonth(monthAd).map((dateAd): AttendanceDay => {
    const weekday = new Date(`${dateAd}T00:00:00Z`).getUTCDay();
    const isOff = hours.offDays.includes(weekday);
    const isHoliday = !isOff && hours.holidaysOff && holidayDates.has(dateAd);
    const workDay = !isOff && !isHoliday;
    const record = records.get(dateAd);
    const leave = leaves.find((l) => l.fromAd <= dateAd && l.toAd >= dateAd);
    if (workDay) { summary.workingDays++; if (dateAd <= todayAd) summary.elapsedWorkingDays++; }

    if (record) {
      const late = workDay && record.delayMinutes > 0;
      summary.presentDays += workDay ? 1 : 0;
      if (!workDay) summary.extraDays++;
      if (late) { summary.lateDays++; summary.totalDelayMinutes += record.delayMinutes; }
      if (record.clockOutAt) { summary.completedDays++; summary.totalWorkedMinutes += record.workedMinutes ?? workedMinutes(record.clockInAt, record.clockOutAt); }
      else if (dateAd < todayAd) summary.missedClockOutDays++;
      if (record.clockInLat === undefined || record.clockInLng === undefined) summary.noLocationDays++;
      else if (record.clockInAtOffice) summary.atOfficeDays++;
      else summary.remoteDays++;
      return { dateAd, weekday, workDay, record, leave, status: late ? 'LATE' : 'PRESENT' };
    }
    if (isOff) return { dateAd, weekday, workDay, status: 'OFF' };
    if (isHoliday) return { dateAd, weekday, workDay, status: 'HOLIDAY' };
    if (leave) { summary.leaveDays++; return { dateAd, weekday, workDay, leave, status: 'LEAVE' }; }
    if (dateAd > todayAd) return { dateAd, weekday, workDay, status: 'UPCOMING' };
    if (dateAd === todayAd) return { dateAd, weekday, workDay, status: 'PENDING' };
    summary.absentDays++;
    return { dateAd, weekday, workDay, status: 'ABSENT' };
  });
  return { days, summary };
}

// ── Server-side check of a record being saved ────────────────────────────────

const MAX_CLOCK_SKEW_MS = 5 * 60_000;
const MAX_BACKDATE_MS = 7 * 24 * 3_600_000;
const MAX_SHIFT_MS = 24 * 3_600_000;

export interface SanitizeInput {
  /** The record id the write is addressed to. */
  id: string;
  incoming: Record<string, unknown>;
  prior?: Record<string, unknown> | null;
  actorId: string;
  /** Administrators may correct any field. */
  actorIsAdmin: boolean;
  office: OfficeLocation | null;
  hours: WorkHours;
  now?: Date;
}

function position(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  return validLat(lat) && validLng(lng) ? { lat, lng } : null;
}

function validTime(value: unknown, label: string): string {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms)) throw new Error(`${label} is not a valid time.`);
  return new Date(ms).toISOString();
}

/**
 * Rebuilds a record from what the device sent, so the figures other people rely on (late minutes, at the
 * office, hours worked) always follow from the times and positions and the office settings at the time of saving.
 * A person cannot change their own clock-in afterwards, only add a clock-out once. Throws a message fit to show.
 */
export function sanitizeAttendanceRecord(input: SanitizeInput): AttendanceRecord {
  const { incoming, prior, actorId, actorIsAdmin, office, hours } = input;
  const now = input.now ?? new Date();
  const officerId = typeof incoming.officerId === 'string' ? incoming.officerId : '';
  if (!officerId) throw new Error('Attendance needs to say who it is for.');
  if (prior && prior.officerId !== officerId) throw new Error('An attendance record cannot move to someone else.');
  // Managers correct other people's records; the person themselves (administrators aside) only adds a clock-out.
  const selfEdit = !!prior && actorId === officerId && !actorIsAdmin;

  const base = (selfEdit ? prior : { ...(prior ?? {}), ...incoming }) as Record<string, unknown>;
  const clockInAt = validTime(base.clockInAt, 'Clock-in time');
  const clockInMs = Date.parse(clockInAt);
  if (clockInMs > now.getTime() + MAX_CLOCK_SKEW_MS) throw new Error('Clock-in time is in the future. Check the phone clock.');
  if (!prior && !actorIsAdmin && now.getTime() - clockInMs > MAX_BACKDATE_MS) throw new Error('That clock-in is more than a week old. Ask an administrator to add it.');
  const safeIn = new Date(Math.min(clockInMs, now.getTime())).toISOString();

  const dateAd = nepalClock(new Date(safeIn)).dateAd;
  if (prior && prior.dateAd !== dateAd) throw new Error('A clock-in cannot be moved to another day.');
  if (input.id !== attendanceId(officerId, dateAd)) throw new Error('Only one attendance record is kept per person per day.');

  const inPos = position(base.clockInLat, base.clockInLng);
  const record: AttendanceRecord = {
    id: input.id,
    officerId,
    officerName: String((prior?.officerName ?? incoming.officerName) || '').slice(0, 120) || 'Staff',
    dateAd,
    clockInAt: safeIn,
    ...(inPos ? { clockInLat: inPos.lat, clockInLng: inPos.lng } : {}),
    clockInAtOffice: atOffice(office, inPos?.lat, inPos?.lng),
    delayMinutes: delayMinutes(hours, safeIn),
  };

  // The clock-out: a person can add it once; a manager can correct it.
  const outSource = selfEdit && prior?.clockOutAt ? prior : (selfEdit ? incoming : base);
  if (outSource.clockOutAt) {
    const clockOutAt = validTime(outSource.clockOutAt, 'Clock-out time');
    const outMs = Date.parse(clockOutAt);
    if (outMs < Date.parse(record.clockInAt)) throw new Error('Clock-out cannot be before clock-in.');
    if (outMs > now.getTime() + MAX_CLOCK_SKEW_MS) throw new Error('Clock-out time is in the future. Check the phone clock.');
    const safeOut = new Date(Math.min(outMs, now.getTime())).toISOString();
    if (Date.parse(safeOut) - Date.parse(record.clockInAt) > MAX_SHIFT_MS) throw new Error('A shift cannot be longer than 24 hours. Ask an administrator to correct it.');
    const outPos = position(outSource.clockOutLat, outSource.clockOutLng);
    record.clockOutAt = safeOut;
    if (outPos) { record.clockOutLat = outPos.lat; record.clockOutLng = outPos.lng; }
    record.clockOutAtOffice = atOffice(office, outPos?.lat, outPos?.lng);
    record.workedMinutes = workedMinutes(record.clockInAt, safeOut);
  }

  const note = (selfEdit ? incoming.note ?? prior?.note : base.note);
  if (typeof note === 'string' && note.trim()) record.note = note.trim().slice(0, 300);
  return record;
}

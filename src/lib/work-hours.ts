/**
 * Working hours for field staff: location is shared automatically inside them, with nothing to
 * switch on. Outside them (or on a day off, a holiday or leave) it is off unless the person goes on duty.
 */
export interface WorkHours {
  /** Share location automatically during working hours. */
  autoTracking: boolean;
  /** "10:00" to "18:00", Nepal time. */
  start: string;
  end: string;
  /** Days off, 0 = Sunday … 6 = Saturday. */
  offDays: number[];
  /** Public holidays (Settings → Holidays) are days off. */
  holidaysOff: boolean;
}

export const DEFAULT_WORK_HOURS: WorkHours = { autoTracking: true, start: '10:00', end: '18:00', offDays: [6], holidaysOff: true };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function validateWorkHours(value: unknown): WorkHours {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const start = typeof raw.start === 'string' && TIME.test(raw.start) ? raw.start : DEFAULT_WORK_HOURS.start;
  const end = typeof raw.end === 'string' && TIME.test(raw.end) && raw.end > start ? raw.end : (DEFAULT_WORK_HOURS.end > start ? DEFAULT_WORK_HOURS.end : '23:59');
  const offDays = Array.isArray(raw.offDays) ? [...new Set(raw.offDays.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : DEFAULT_WORK_HOURS.offDays;
  return { autoTracking: raw.autoTracking !== false, start, end, offDays, holidaysOff: raw.holidaysOff !== false };
}

/** The Nepal date (AD), weekday and "HH:MM" of an instant. */
export function nepalClock(now: Date = new Date()): { dateAd: string; weekday: number; time: string } {
  const local = new Date(now.getTime() + (5 * 60 + 45) * 60000);
  return { dateAd: local.toISOString().slice(0, 10), weekday: local.getUTCDay(), time: local.toISOString().slice(11, 16) };
}

/** Is this a working day (not a day off or a holiday)? */
export function isWorkDay(hours: WorkHours, dateAd: string, weekday: number, holidayDates: Set<string>): boolean {
  return !hours.offDays.includes(weekday) && !(hours.holidaysOff && holidayDates.has(dateAd));
}

/** Inside working hours right now, on a working day. */
export function inWorkHours(hours: WorkHours, holidayDates: Set<string>, now: Date = new Date()): boolean {
  if (!hours.autoTracking) return false;
  const { dateAd, weekday, time } = nepalClock(now);
  return isWorkDay(hours, dateAd, weekday, holidayDates) && time >= hours.start && time < hours.end;
}

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

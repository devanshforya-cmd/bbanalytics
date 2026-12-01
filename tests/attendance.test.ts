import test from 'node:test';
import assert from 'node:assert/strict';
import {
  atOffice, attendanceId, buildMonth, delayMinutes, distanceFromOffice, formatMinutes, sanitizeAttendanceRecord, shiftMonth, validateOfficeLocation,
} from '../src/lib/attendance.ts';
import { DEFAULT_WORK_HOURS } from '../src/lib/work-hours.ts';
import type { AttendanceRecord, StaffLeave } from '../src/lib/types.ts';

const OFFICE = { lat: 27.7172, lng: 85.324, radiusMetres: 100 };
// Nepal is UTC+5:45, so 04:30Z is 10:15 and 04:00Z is 09:45 there.
const hours = DEFAULT_WORK_HOURS; // 10:00 to 18:00, Saturday off

test('lateness is measured against the start time in Nepal time, never below zero', () => {
  assert.equal(delayMinutes(hours, '2026-12-01T04:30:00Z'), 15);
  assert.equal(delayMinutes(hours, '2026-12-01T04:15:00Z'), 0);
  assert.equal(delayMinutes(hours, '2026-12-01T04:00:00Z'), 0);
  assert.equal(formatMinutes(75), '1h 15m');
  assert.equal(formatMinutes(45), '45m');
});

test('the office circle decides at-office, and missing office or position is never "at office"', () => {
  assert.equal(atOffice(OFFICE, OFFICE.lat + 0.00036, OFFICE.lng), true);   // about 40 m
  assert.equal(atOffice(OFFICE, OFFICE.lat + 0.002, OFFICE.lng), false);    // about 220 m
  assert.equal(atOffice(OFFICE, undefined, undefined), false);
  assert.equal(atOffice(null, OFFICE.lat, OFFICE.lng), false);
  const metres = distanceFromOffice(OFFICE, OFFICE.lat + 0.001, OFFICE.lng) as number;
  assert(metres > 100 && metres < 125, `expected about 111 m, got ${metres}`);
});

test('office settings are validated and the radius is kept sensible', () => {
  assert.equal(validateOfficeLocation({ lat: 91, lng: 85 }), null);
  assert.equal(validateOfficeLocation({ lat: 'x', lng: 85 }), null);
  assert.equal(validateOfficeLocation(null), null);
  assert.equal(validateOfficeLocation({ lat: 27.7, lng: 85.3 })?.radiusMetres, 100);
  assert.equal(validateOfficeLocation({ lat: 27.7, lng: 85.3, radiusMetres: 1 })?.radiusMetres, 10);
  assert.equal(validateOfficeLocation({ lat: 27.7, lng: 85.3, radiusMetres: 99999 })?.radiusMetres, 5000);
});

test('shiftMonth crosses year boundaries', () => {
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
});

const rec = (dateAd: string, extra: Partial<AttendanceRecord> = {}): AttendanceRecord => ({
  id: attendanceId('u1', dateAd), officerId: 'u1', officerName: 'Asha', dateAd, clockInAt: `${dateAd}T04:00:00Z`,
  clockInLat: OFFICE.lat, clockInLng: OFFICE.lng, clockInAtOffice: true, delayMinutes: 0, ...extra,
});
const leave = (fromAd: string, toAd: string, extra: Partial<StaffLeave> = {}): StaffLeave => ({
  id: `l-${fromAd}`, officerId: 'u1', officerName: 'Asha', fromAd, toAd, reason: 'Sick leave', createdBy: 'm', createdAt: '2026-12-01T00:00:00Z', ...extra,
});

test('a month splits into present, late, leave, absent and days off, and today is never absent', () => {
  // December 2026: the 1st is a Tuesday; Saturdays are the 5th, 12th, 19th and 26th.
  const { days, summary } = buildMonth({
    monthAd: '2026-12', officerId: 'u1', hours, todayAd: '2026-12-10', holidayDates: new Set(['2026-12-08']),
    records: [
      rec('2026-12-01', { clockOutAt: '2026-12-01T12:00:00Z', workedMinutes: 480 }),
      rec('2026-12-02', { delayMinutes: 20, clockOutAt: '2026-12-02T11:30:00Z', workedMinutes: 450, clockInLat: OFFICE.lat + 0.01, clockInAtOffice: false }),
      rec('2026-12-06', { clockInLat: undefined, clockInLng: undefined, clockInAtOffice: false }),   // Sunday, never clocked out, no position
      rec('2026-12-05', { delayMinutes: 90 }),                                                       // a Saturday (day off)
    ],
    leaves: [leave('2026-12-03', '2026-12-04'), leave('2026-12-07', '2026-12-07', { cancelledAt: '2026-12-05T00:00:00Z' })],
  });
  const status = (d: number) => days[d - 1].status;
  assert.equal(status(1), 'PRESENT');
  assert.equal(status(2), 'LATE');
  assert.equal(status(3), 'LEAVE');
  assert.equal(status(5), 'PRESENT');   // worked on a day off
  assert.equal(status(7), 'ABSENT');    // the leave on the 7th was cancelled
  assert.equal(status(8), 'HOLIDAY');
  assert.equal(status(9), 'ABSENT');
  assert.equal(status(10), 'PENDING');
  assert.equal(status(11), 'UPCOMING');
  assert.equal(status(12), 'OFF');

  assert.equal(summary.workingDays, 26);          // 31 days, 4 Saturdays, 1 holiday
  assert.equal(summary.elapsedWorkingDays, 8);    // 1,2,3,4,6,7,9,10
  assert.equal(summary.presentDays, 3);           // 1, 2 and 6; the Saturday is extra
  assert.equal(summary.extraDays, 1);
  assert.equal(summary.leaveDays, 2);
  assert.equal(summary.absentDays, 2);
  assert.equal(summary.lateDays, 1);
  assert.equal(summary.totalDelayMinutes, 20);    // the Saturday's 90 minutes do not count
  assert.equal(summary.totalWorkedMinutes, 930);
  assert.equal(summary.completedDays, 2);
  assert.equal(summary.missedClockOutDays, 2);    // the 6th and the extra Saturday
  assert.equal(summary.atOfficeDays + summary.remoteDays + summary.noLocationDays, 4);
  assert.equal(summary.noLocationDays, 1);
  assert.equal(summary.remoteDays, 1);
  // present + leave + absent + today still to come = working days so far
  assert.equal(summary.presentDays + summary.leaveDays + summary.absentDays + 1, summary.elapsedWorkingDays);
});

test("another person's records never leak into a month", () => {
  const { summary } = buildMonth({ monthAd: '2026-12', officerId: 'u2', hours, todayAd: '2026-12-10', holidayDates: new Set(), records: [rec('2026-12-01')], leaves: [leave('2026-12-03', '2026-12-04')] });
  assert.equal(summary.presentDays, 0);
  assert.equal(summary.leaveDays, 0);
  assert.equal(summary.absentDays, 8);   // 1,2,3,4,6,7,8,9: today (the 10th) is not absent yet
});

const NOW = new Date('2026-12-01T06:00:00Z'); // 11:45 in Nepal
const base = { id: attendanceId('u1', '2026-12-01'), actorId: 'u1', actorIsAdmin: false, office: OFFICE, hours, now: NOW };

test('the server recomputes late minutes and at-office instead of trusting the device', () => {
  const saved = sanitizeAttendanceRecord({
    ...base,
    incoming: { officerId: 'u1', officerName: 'Asha', clockInAt: '2026-12-01T04:30:00Z', clockInLat: OFFICE.lat + 0.01, clockInLng: OFFICE.lng, clockInAtOffice: true, delayMinutes: 0 },
  });
  assert.equal(saved.delayMinutes, 15);
  assert.equal(saved.clockInAtOffice, false);
  assert.equal(saved.dateAd, '2026-12-01');
});

test('a clock-in in the future, on the wrong id, or a week old is refused', () => {
  const incoming = { officerId: 'u1', officerName: 'Asha', clockInAt: '2026-12-01T04:30:00Z' };
  assert.throws(() => sanitizeAttendanceRecord({ ...base, incoming: { ...incoming, clockInAt: '2026-12-01T07:00:00Z' } }), /future/);
  assert.throws(() => sanitizeAttendanceRecord({ ...base, id: 'att_u1_2026-11-30', incoming }), /one attendance record/i);
  assert.throws(() => sanitizeAttendanceRecord({ ...base, now: new Date('2026-12-10T06:00:00Z'), incoming }), /week old/);
  // An administrator can still add an old one.
  assert.equal(sanitizeAttendanceRecord({ ...base, actorIsAdmin: true, actorId: 'admin', now: new Date('2026-12-10T06:00:00Z'), incoming }).dateAd, '2026-12-01');
});

test('a person can add one clock-out but cannot rewrite their clock-in; a manager or administrator can correct', () => {
  const created = sanitizeAttendanceRecord({ ...base, incoming: { officerId: 'u1', officerName: 'Asha', clockInAt: '2026-12-01T04:30:00Z', clockInLat: OFFICE.lat, clockInLng: OFFICE.lng } });
  assert.equal(created.clockInAtOffice, true);

  // Tampering with the clock-in while clocking out: the clock-in stays as first recorded.
  const out = sanitizeAttendanceRecord({ ...base, prior: created as any, incoming: { ...created, clockInAt: '2026-12-01T03:00:00Z', delayMinutes: 0, clockOutAt: '2026-12-01T06:00:00Z', clockOutLat: OFFICE.lat, clockOutLng: OFFICE.lng } });
  assert.equal(out.clockInAt, '2026-12-01T04:30:00.000Z');
  assert.equal(out.delayMinutes, 15);
  assert.equal(out.clockOutAt, '2026-12-01T06:00:00.000Z');
  assert.equal(out.workedMinutes, 90);
  assert.equal(out.clockOutAtOffice, true);

  // A second clock-out cannot replace the first.
  const again = sanitizeAttendanceRecord({ ...base, prior: out as any, incoming: { ...out, clockOutAt: '2026-12-01T05:00:00Z' } });
  assert.equal(again.clockOutAt, '2026-12-01T06:00:00.000Z');

  // Clock-out before clock-in is refused.
  assert.throws(() => sanitizeAttendanceRecord({ ...base, prior: created as any, incoming: { ...created, clockOutAt: '2026-12-01T04:00:00Z' } }), /before clock-in/);

  // A manager (not the person) corrects the clock-in; figures follow.
  const fixed = sanitizeAttendanceRecord({ ...base, actorId: 'mgr', prior: out as any, incoming: { ...out, clockInAt: '2026-12-01T04:00:00Z' } });
  assert.equal(fixed.delayMinutes, 0);
  assert.equal(fixed.workedMinutes, 120);

  // Nobody can hand a record to someone else.
  assert.throws(() => sanitizeAttendanceRecord({ ...base, actorId: 'mgr', prior: out as any, incoming: { ...out, officerId: 'u2' } }), /someone else/);
});

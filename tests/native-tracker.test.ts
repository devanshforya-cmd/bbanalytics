import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNativeSchedule, needsPairing, trackingProblems, KEY_RENEW_AFTER_MS, type NativeStatus, type ScheduleInput } from '../src/lib/native-tracker';
import { DEFAULT_WORK_HOURS } from '../src/lib/work-hours';

const base = (over: Partial<ScheduleInput> = {}): ScheduleInput => ({
  allowed: true, fieldOfficer: true, hours: { ...DEFAULT_WORK_HOURS }, holidayDates: [], leaves: [], manualOn: false, dayEndedOn: null, todayAd: '2026-12-15', ...over,
});

test('a field officer shares automatically in working hours, with the hours and days off handed down', () => {
  const schedule = buildNativeSchedule(base());
  assert.equal(schedule.enabled, true);
  assert.equal(schedule.auto, true);
  assert.equal(schedule.manual, false);
  assert.equal(schedule.start, '10:00');
  assert.equal(schedule.end, '18:00');
  assert.deepEqual(schedule.offDays, [6]);
  assert.equal(schedule.pausedDate, '');
});

test('someone without field-tracking access never shares', () => {
  const schedule = buildNativeSchedule(base({ allowed: false, manualOn: true }));
  assert.equal(schedule.enabled, false);
  assert.equal(schedule.manual, false);
});

test('a person who is not a field officer shares only when they switch it on', () => {
  assert.equal(buildNativeSchedule(base({ fieldOfficer: false })).enabled, false);
  const manual = buildNativeSchedule(base({ fieldOfficer: false, manualOn: true }));
  assert.equal(manual.enabled, true);
  assert.equal(manual.manual, true);
  assert.equal(manual.auto, false);
});

test('automatic sharing switched off in settings means no automatic schedule', () => {
  const schedule = buildNativeSchedule(base({ hours: { ...DEFAULT_WORK_HOURS, autoTracking: false } }));
  assert.equal(schedule.auto, false);
  assert.equal(schedule.enabled, false);
});

test('holidays count only when holidays are days off, and only the coming weeks are sent', () => {
  const holidays = ['2026-12-10', '2026-12-25', '2027-01-10', '2027-06-01'];
  assert.deepEqual(buildNativeSchedule(base({ holidayDates: holidays })).offDates, ['2026-12-25', '2027-01-10']);
  assert.deepEqual(buildNativeSchedule(base({ holidayDates: holidays, hours: { ...DEFAULT_WORK_HOURS, holidaysOff: false } })).offDates, []);
});

test('leave days are expanded, trimmed to the coming weeks, and merged with holidays', () => {
  const schedule = buildNativeSchedule(base({
    holidayDates: ['2026-12-17'],
    leaves: [{ fromAd: '2026-12-13', toAd: '2026-12-17' }, { fromAd: '2026-12-30', toAd: '2026-12-31' }],
  }));
  assert.deepEqual(schedule.offDates, ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-30', '2026-12-31']);
});

test('ending the day early pauses only that date', () => {
  assert.equal(buildNativeSchedule(base({ dayEndedOn: '2026-12-15' })).pausedDate, '2026-12-15');
  assert.equal(buildNativeSchedule(base({ dayEndedOn: '2026-12-14' })).pausedDate, '');
});

const status = (over: Partial<NativeStatus> = {}): NativeStatus => ({
  native: true, sdk: 34, appVersion: '1.0.0', paired: true, userId: 'u1', pairedAt: Date.now(), authFailed: false, enabled: true, trackingNow: true, serviceRunning: true,
  locationGranted: true, backgroundGranted: true, notificationsGranted: true, batteryUnrestricted: true, playServices: true, queued: 0, lastFixAt: 0, lastAccuracyM: -1, lastUploadAt: 0, lastError: '', mockDropped: 0, ...over,
});

test('a phone needs a new key when it has none, belongs to someone else, was refused, or the key is getting old', () => {
  const now = Date.now();
  assert.equal(needsPairing(status(), 'u1', now), false);
  assert.equal(needsPairing(status({ paired: false }), 'u1', now), true);
  assert.equal(needsPairing(status({ userId: 'someone-else' }), 'u1', now), true);
  assert.equal(needsPairing(status({ authFailed: true }), 'u1', now), true);
  assert.equal(needsPairing(status({ pairedAt: now - KEY_RENEW_AFTER_MS - 1000 }), 'u1', now), true);
  assert.equal(needsPairing(status({ pairedAt: now - KEY_RENEW_AFTER_MS + 60000 }), 'u1', now), false);
});

test('problems are listed in plain words, and a healthy phone has none', () => {
  assert.deepEqual(trackingProblems(status()), []);
  assert.match(trackingProblems(status({ locationGranted: false })).join(' '), /not allowed/);
  assert.match(trackingProblems(status({ backgroundGranted: false })).join(' '), /all the time/);
  assert.match(trackingProblems(status({ batteryUnrestricted: false })).join(' '), /Battery limits/);
  assert.match(trackingProblems(status({ authFailed: true })).join(' '), /no longer connected/);
  assert.equal(trackingProblems(status({ locationGranted: false, backgroundGranted: false })).length, 1);
});

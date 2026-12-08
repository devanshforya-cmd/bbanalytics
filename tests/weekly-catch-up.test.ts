import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beatItemForCatchUp, catchUpBeatId, missedStops, nextDateOnWeekday, shortDateAd, weekdayOf } from '../src/lib/weekly-beat';
import type { BeatItem, RecurringScheduleEntry, Weekday } from '../src/lib/types';

// 2026-12-06 is a Sunday; the rider works Sun–Thu and catches up on Friday 2026-12-11.
const SUN = '2026-12-06', FRI = '2026-12-11';
const WORK: Weekday[] = ['SUN', 'MON', 'TUE', 'WED', 'THU'];
const entry = (id: string, storeId: string, over: Partial<RecurringScheduleEntry> = {}): RecurringScheduleEntry =>
  ({ id, officerId: 'rider', storeId, storeName: `Store ${storeId}`, entityType: 'RETAILER', daysOfWeek: WORK, priority: 'ROUTINE', active: true, ...over });
const beat = (storeId: string, dateAd: string, over: Partial<BeatItem> = {}): BeatItem =>
  ({ id: `b_${storeId}_${dateAd}`, officerId: 'rider', dateAd, dateBs: '', sequence: 1, entityType: 'RETAILER', entityId: storeId, storeName: `Store ${storeId}`, storeType: 'Store', address: '', contactName: '', contactPhone: '', contacts: [], lastVisitDaysAgo: 0, pendingTasks: [], status: 'VISITED', ...over }) as BeatItem;
const missed = (schedules: RecurringScheduleEntry[], beats: BeatItem[], today = FRI, officerId = 'rider') =>
  missedStops({ officerId, catchUpDate: FRI, todayAd: today, schedules, beats });

test('weekday helpers line up with the calendar', () => {
  assert.equal(weekdayOf(SUN), 'SUN'); assert.equal(weekdayOf(FRI), 'FRI');
  assert.equal(nextDateOnWeekday('2026-12-08', 'FRI'), FRI);
  assert.equal(nextDateOnWeekday(FRI, 'FRI'), FRI);
  assert.equal(nextDateOnWeekday('2026-12-12', 'FRI'), '2026-12-18');
  assert.equal(shortDateAd('2026-12-07'), 'Mon 7 Dec');
});

test('a store due on one day and never visited is missed on that day only', () => {
  const result = missed([entry('s1', 'A', { daysOfWeek: ['MON'] })], []);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].missedOn, ['2026-12-07']);
});

test('a visited stop is not missed; a store due on several days lists each missed day once', () => {
  const schedules = [entry('s1', 'A', { daysOfWeek: ['SUN', 'MON', 'TUE'] }), entry('s2', 'B', { daysOfWeek: ['WED'] })];
  const result = missed(schedules, [beat('A', SUN), beat('B', '2026-12-09')]);
  assert.equal(result.length, 1);
  assert.equal(result[0].entry.storeId, 'A');
  assert.deepEqual(result[0].missedOn, ['2026-12-07', '2026-12-08']);
});

test('visiting a store late clears the days it was due before the visit', () => {
  const result = missed([entry('s1', 'A', { daysOfWeek: ['SUN', 'MON'] })], [beat('A', '2026-12-08')]);
  assert.deepEqual(result, []);
});

test('a colleague covering the store counts as visited', () => {
  const result = missed([entry('s1', 'A', { daysOfWeek: ['MON'] })], [beat('A', '2026-12-07', { officerId: 'colleague' })]);
  assert.deepEqual(result, []);
});

test('skipped because it was just visited is handled; skipped for a closed store is still missed', () => {
  const schedules = [entry('s1', 'A', { daysOfWeek: ['MON'] }), entry('s2', 'B', { daysOfWeek: ['MON'] })];
  const result = missed(schedules, [beat('A', '2026-12-07', { status: 'SKIPPED', skipReason: 'Already visited yesterday' }), beat('B', '2026-12-07', { status: 'SKIPPED', skipReason: 'Store closed' })]);
  assert.deepEqual(result.map((r) => r.entry.storeId), ['B']);
});

test('pending stops, paused routes, other riders, moved days and days still to come are not missed', () => {
  const schedules = [
    entry('s1', 'A', { daysOfWeek: ['MON'] }),                                   // pending beat: still missed
    entry('s2', 'B', { daysOfWeek: ['MON'], active: false }),                    // paused
    entry('s3', 'C', { daysOfWeek: ['MON'], officerId: 'other' }),               // someone else's route
    entry('s4', 'D', { daysOfWeek: ['MON'], skipDatesAd: ['2026-12-07'] }),      // moved to another rider that day
    entry('s5', 'E', { daysOfWeek: ['MON'], startDateAd: '2026-12-08' }),        // route began after that day
  ];
  const result = missed(schedules, [beat('A', '2026-12-07', { status: 'PENDING' })]);
  assert.deepEqual(result.map((r) => r.entry.storeId), ['A']);
  // Checked on Wednesday for Friday: Thursday has not happened yet.
  const early = missedStops({ officerId: 'rider', catchUpDate: FRI, todayAd: '2026-12-09', schedules: [entry('s6', 'F', { daysOfWeek: ['TUE', 'WED', 'THU'] })], beats: [] });
  assert.deepEqual(early[0].missedOn, ['2026-12-08']);
});

test('the window is the seven days before: last Friday counts, a visit from before it does not hide a miss', () => {
  const schedules = [entry('s1', 'A', { daysOfWeek: ['FRI'] })];
  const result = missed(schedules, []);
  assert.deepEqual(result[0].missedOn, ['2026-12-04']);
  // A visit eight days ago is outside the window and says nothing about last Friday.
  assert.equal(missed(schedules, [beat('A', '2026-12-03')]).length, 1);
});

test('missed stops come out high priority first, then by name', () => {
  const schedules = [entry('s1', 'Z', { daysOfWeek: ['MON'] }), entry('s2', 'B', { daysOfWeek: ['MON'], priority: 'HIGH' }), entry('s3', 'A', { daysOfWeek: ['MON'] })];
  assert.deepEqual(missed(schedules, []).map((r) => r.entry.storeId), ['B', 'A', 'Z']);
});

test('the catch-up stop has its own stable id, remembers the missed dates and is not a standing stop', () => {
  const [one] = missed([entry('s1', 'A', { daysOfWeek: ['SUN', 'MON'], managerNote: 'Collect cheque' })], []);
  const item = beatItemForCatchUp(one, undefined, FRI, '', 3);
  assert.equal(item.id, catchUpBeatId('s1', FRI));
  assert.equal(item.officerId, 'rider');
  assert.equal(item.dateAd, FRI);
  assert.equal(item.sequence, 3);
  assert.equal(item.status, 'PENDING');
  assert.deepEqual(item.catchUpFor, ['2026-12-06', '2026-12-07']);
  assert.equal(item.scheduleId, undefined);
  assert.equal(item.managerNotes, 'Catch-up: missed Sun 6 Dec, Mon 7 Dec · Collect cheque');
});

// ---- through the real database service ----
import { DatabaseService } from '../src/lib/db/db-service.ts';
import { getTodayAd } from '../src/lib/nepali-calendar.ts';
import { addDaysAd } from '../src/lib/weekly-beat';
import { DEFAULT_SUPER_ADMIN } from './fixtures.ts';

test('catch-up day: missed stops join that day once, change with the setting, and leave with it', () => {
  const db = new DatabaseService({ server: true });
  const today = getTodayAd();
  const ago = (n: number) => addDaysAd(today, -n);
  const shop = (id: string) => ({ id, name: `Shop ${id}`, address: '', area: 'Thamel', city: 'Kathmandu', assignedOfficerId: 'p', contacts: [] });
  db.hydrateSnapshot({
    retailers: [shop('r1'), shop('r2'), shop('r3')] as any,
    recurringSchedules: [
      entry('sch1', 'r1', { officerId: 'p', daysOfWeek: [weekdayOf(ago(2))], priority: 'HIGH' }),  // missed
      entry('sch2', 'r2', { officerId: 'p', daysOfWeek: [weekdayOf(ago(3))] }),                    // visited
      entry('sch3', 'r3', { officerId: 'q', daysOfWeek: [weekdayOf(ago(1))] }),                    // another rider's
    ] as any,
    beatItems: [beat('r2', ago(3), { id: 'v2' })] as any,
  }, DEFAULT_SUPER_ADMIN as any);
  db.replaceUsers([DEFAULT_SUPER_ADMIN as any, { id: 'p', fullName: 'Rider P', active: true } as any, { id: 'q', fullName: 'Rider Q', active: true } as any]);

  assert.equal(db.getCatchUpDay('p'), null);
  assert.deepEqual(db.getMissedStops('p'), [], 'nothing is asked for while the rider has no catch-up day');
  const day = weekdayOf(today);
  db.setCatchUpDay('p', day);
  assert.equal(db.getCatchUpDay('p'), day);
  const added = () => db.getBeatItems().filter((b) => b.catchUpFor);
  assert.equal(added().length, 1);
  assert.equal(added()[0].entityId, 'r1');
  assert.equal(added()[0].officerId, 'p');
  assert.equal(added()[0].dateAd, today);
  assert.deepEqual(added()[0].catchUpFor, [ago(2)]);
  assert.equal(added()[0].status, 'PENDING');
  assert.equal(db.getMissedStops('p').length, 1);

  // Loading the day again (every page load does) adds nothing more.
  db.ensureWeeklyBeats(today); db.ensureWeeklyBeats(today, ['p']);
  assert.equal(added().length, 1);

  // Another rider has no catch-up day, so nothing is added for them.
  assert.equal(db.getBeatItems().filter((b) => b.officerId === 'q' && b.dateAd === today && b.catchUpFor).length, 0);

  // Moving the catch-up day takes the unvisited stop off today; switching it off clears the setting.
  const elsewhere = weekdayOf(addDaysAd(today, 3));
  db.setCatchUpDay('p', elsewhere);
  assert.equal(added().length, 0);
  assert.equal(db.getCatchUpDay('p'), elsewhere);
  db.setCatchUpDay('p', null);
  assert.equal(db.getCatchUpDay('p'), null);
  assert.equal(db.getCatchUps().length, 0);
  assert.throws(() => db.setCatchUpDay('nobody', day), /still exists/);
});

test('a catch-up stop already visited stays when the setting changes, and is not asked for twice', () => {
  const db = new DatabaseService({ server: true });
  const today = getTodayAd();
  const day = weekdayOf(today);
  db.hydrateSnapshot({
    retailers: [{ id: 'r1', name: 'Shop r1', address: '', contacts: [] }] as any,
    recurringSchedules: [entry('sch1', 'r1', { officerId: 'p', daysOfWeek: [weekdayOf(addDaysAd(today, -2))] })] as any,
    beatItems: [],
  }, DEFAULT_SUPER_ADMIN as any);
  db.replaceUsers([DEFAULT_SUPER_ADMIN as any, { id: 'p', fullName: 'Rider P', active: true } as any]);
  db.setCatchUpDay('p', day);
  const stop = db.getBeatItems().find((b) => b.catchUpFor)!;
  stop.status = 'VISITED'; stop.checkedInAt = new Date().toISOString(); stop.checkedOutAt = new Date().toISOString();
  db.setCatchUpDay('p', weekdayOf(addDaysAd(today, 3)));
  assert.equal(db.getBeatItems().filter((b) => b.catchUpFor).length, 1, 'a visited stop is history');
  assert.deepEqual(db.getMissedStops('p'), [], 'and the store is no longer missed');
});

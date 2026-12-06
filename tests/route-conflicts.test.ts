import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseService } from '../src/lib/db/db-service';
import { DEFAULT_SUPER_ADMIN } from './fixtures';
import { findRouteConflicts, holderNames, holdersByStore } from '../src/lib/route-conflicts';
import { addDaysAd, schedulesOn, weekdayOf } from '../src/lib/weekly-beat';
import { getTodayAd } from '../src/lib/nepali-calendar';
import type { BeatItem, RecurringScheduleEntry, Retailer } from '../src/lib/types';

const SUN = '2026-11-22';
const schedule = (over: Partial<RecurringScheduleEntry> = {}): RecurringScheduleEntry => ({ id: 's1', officerId: 'bikram', storeId: 'r1', storeName: 'Corner Store', entityType: 'RETAILER', daysOfWeek: ['SUN', 'WED'], priority: 'MEDIUM', ...over });
const beat = (over: Partial<BeatItem> = {}): BeatItem => ({ id: 'b1', officerId: 'bikram', dateAd: SUN, dateBs: '', sequence: 1, entityType: 'RETAILER', entityId: 'r1', storeName: 'Corner Store', storeType: 'Store', address: '', contactName: '', contactPhone: '', contacts: [], lastVisitDaysAgo: 0, pendingTasks: [], status: 'PENDING', ...over });
const names: Record<string, string> = { bikram: 'Bikram', parthak: 'Parthak', salina: 'Salina' };
const base = { officerName: (id: string) => names[id] || id, storeName: (id: string) => (id === 'r1' ? 'Corner Store' : id) };
const check = (over: Record<string, unknown>) => findRouteConflicts({ officerId: 'parthak', storeIds: ['r1'], schedules: [], beats: [], ...base, ...over } as any);

test('a store another rider already has on the day is a conflict; the rider’s own stops and other days are not', () => {
  assert.equal(check({ dateAd: SUN }).length, 0, 'nobody has it');
  const found = check({ dateAd: SUN, beats: [beat()] });
  assert.equal(found.length, 1);
  assert.equal(found[0].storeName, 'Corner Store');
  assert.deepEqual(found[0].holders.map((h) => h.officerName), ['Bikram']);
  assert.deepEqual(found[0].holders[0].beatIds, ['b1']);
  assert.equal(check({ dateAd: SUN, beats: [beat({ officerId: 'parthak' })] }).length, 0, 'their own stop is not a conflict with themselves');
  assert.equal(check({ dateAd: '2026-11-23', beats: [beat()] }).length, 0, 'another day');
  assert.equal(check({ dateAd: SUN, beats: [beat({ entityId: 'r2' })] }).length, 0, 'another store');
});

test('deliveries and skipped stops do not count as holding the store', () => {
  assert.equal(check({ dateAd: SUN, beats: [beat({ visitType: 'DELIVERY' })] }).length, 0);
  assert.equal(check({ dateAd: SUN, beats: [beat({ status: 'SKIPPED' })] }).length, 0);
  assert.equal(check({ dateAd: SUN, beats: [beat({ visitType: 'SALES' })] }).length, 1);
});

test('a standing weekly stop holds the store on its weekdays, until paused or skipped for that date', () => {
  assert.equal(check({ dateAd: SUN, schedules: [schedule()] }).length, 1, 'Sunday');
  assert.equal(check({ dateAd: '2026-11-29', schedules: [schedule()] }).length, 1, 'next Sunday');
  assert.equal(check({ dateAd: '2026-11-23', schedules: [schedule()] }).length, 0, 'Monday');
  assert.equal(check({ dateAd: SUN, schedules: [schedule({ active: false })] }).length, 0, 'paused');
  assert.equal(check({ dateAd: SUN, schedules: [schedule({ skipDatesAd: [SUN] })] }).length, 0, 'moved to someone else for that date');
  assert.equal(check({ dateAd: '2026-11-29', schedules: [schedule({ skipDatesAd: [SUN] })] }).length, 1, 'only that one date is skipped');
  assert.equal(schedulesOn([schedule({ skipDatesAd: [SUN] })], SUN).length, 0);
});

test('a standing stop and the stop it made for today count as one holder', () => {
  const found = check({ dateAd: SUN, schedules: [schedule()], beats: [beat({ scheduleId: 's1' })] });
  assert.equal(found.length, 1);
  assert.equal(found[0].holders.length, 1);
  assert.equal(found[0].holders[0].scheduleId, 's1');
  assert.deepEqual(found[0].holders[0].beatIds, ['b1']);
});

test('weekdays of a standing route: only the days both riders have are in conflict', () => {
  const found = check({ days: ['WED', 'FRI'], schedules: [schedule()] });
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].holders[0].days, ['WED'], 'Friday is free');
  assert.equal(check({ days: ['FRI'], schedules: [schedule()] }).length, 0);
  assert.equal(check({ days: ['SUN'], schedules: [schedule({ officerId: 'parthak' })] }).length, 0, 'own route');
});

test('a stop already visited cannot be taken off the rider who has it', () => {
  const open = check({ dateAd: SUN, beats: [beat()] })[0];
  assert.equal(open.locked, false);
  const visited = check({ dateAd: SUN, beats: [beat({ status: 'VISITED' })] })[0];
  assert.equal(visited.locked, true);
  const inside = check({ dateAd: SUN, beats: [beat({ checkedInAt: '2026-11-22T05:00:00Z' })] })[0];
  assert.equal(inside.locked, true, 'checked in counts as theirs for the day');
  const mixed = check({ dateAd: SUN, beats: [beat({ status: 'VISITED' }), beat({ id: 'b2', officerId: 'salina' })] })[0];
  assert.equal(mixed.locked, false, 'one holder can still be moved');
  assert.deepEqual(mixed.holders.map((h) => [h.officerName, h.locked]), [['Bikram', true], ['Salina', false]]);
});

test('several stores at once, each with its holders, in the order asked', () => {
  const found = check({ storeIds: ['r2', 'r1', 'r3'], dateAd: SUN, beats: [beat(), beat({ id: 'b2', entityId: 'r2', officerId: 'salina' })] });
  assert.deepEqual(found.map((c) => c.storeId), ['r2', 'r1']);
  const index = holdersByStore({ officerId: 'parthak', storeIds: ['r1', 'r2'], dateAd: SUN, schedules: [], beats: [beat()], ...base });
  assert.equal(index.get('r1')![0].officerName, 'Bikram');
  assert.equal(index.has('r2'), false);
  assert.deepEqual(check({ storeIds: [], dateAd: SUN, beats: [beat()] }), []);
  assert.deepEqual(check({ storeIds: ['r1', 'r1'], dateAd: SUN, beats: [beat()] }).length, 1, 'a store listed twice is one conflict');
});

test('rider names read naturally', () => {
  assert.equal(holderNames([]), '');
  assert.equal(holderNames([{ officerName: 'Bikram' }]), 'Bikram');
  assert.equal(holderNames([{ officerName: 'Bikram' }, { officerName: 'Parthak' }]), 'Bikram and Parthak');
  assert.equal(holderNames([{ officerName: 'Bikram' }, { officerName: 'Parthak' }, { officerName: 'Salina' }]), 'Bikram, Parthak and Salina');
});

// ---- Saving: the rule is enforced, and the manager's choice is carried out ----

function workspace() {
  const db = new DatabaseService({ server: true });
  const store = (id: string, name: string) => ({ id, name, type: 'GT', storeType: 'STANDALONE_RETAILER', city: 'Kathmandu', area: 'Baneshwor', address: 'Baneshwor', lat: 0, lng: 0, brandsStocked: [], contacts: [] }) as unknown as Retailer;
  const staff = (id: string, fullName: string) => ({ ...DEFAULT_SUPER_ADMIN, id, fullName, isSuperAdmin: false, is_super_admin: false });
  db.hydrateSnapshot({ retailers: [store('r1', 'Corner Store'), store('r2', 'Second Store')], products: [], combos: [], orders: [], customers: [], influencers: [] } as any, DEFAULT_SUPER_ADMIN);
  db.replaceUsers([DEFAULT_SUPER_ADMIN, staff('bikram', 'Bikram'), staff('parthak', 'Parthak')] as any);
  return db;
}
const today = getTodayAd();
const day = weekdayOf(today);

test('a standing stop cannot be given to a second rider without choosing both or move', () => {
  const db = workspace();
  db.setWeeklyStop({ officerId: 'bikram', storeId: 'r1', day, on: true });
  assert.throws(() => db.setWeeklyStop({ officerId: 'parthak', storeId: 'r1', day, on: true }), /already on Bikram's route/);
  assert.equal(db.getRecurringSchedules('parthak').length, 0, 'nothing was saved');
  // A day Bikram does not have is fine.
  const other = weekdayOf(addDaysAd(today, 1));
  assert.doesNotThrow(() => db.setWeeklyStop({ officerId: 'parthak', storeId: 'r1', day: other, on: true }));
  // Changing a priority on a stop the rider already has is never blocked.
  assert.doesNotThrow(() => db.setWeeklyStop({ officerId: 'bikram', storeId: 'r1', day, on: true, priority: 'HIGH' }));
});

test('“assign to both” keeps the store on both riders', () => {
  const db = workspace();
  db.setWeeklyStop({ officerId: 'bikram', storeId: 'r1', day, on: true });
  db.setWeeklyStop({ officerId: 'parthak', storeId: 'r1', day, on: true, shared: true });
  assert.equal(db.getRecurringSchedules('bikram')[0].daysOfWeek.includes(day), true);
  assert.equal(db.getRecurringSchedules('parthak')[0].daysOfWeek.includes(day), true);
  // Once shared, changing either rider's stop (for example its priority) is not blocked.
  assert.doesNotThrow(() => db.setWeeklyStop({ officerId: 'parthak', storeId: 'r1', day, on: true, priority: 'HIGH' }));
});

test('“move” takes only that day off the other rider and gives it to the new one', () => {
  const db = workspace();
  const wed = weekdayOf(addDaysAd(today, 3));
  db.setWeeklyStop({ officerId: 'bikram', storeId: 'r1', day, on: true });
  db.setWeeklyStop({ officerId: 'bikram', storeId: 'r1', day: wed, on: true });
  assert.equal(db.getBeatItemsFor('bikram').filter((b) => b.dateAd === today).length, 1, 'Bikram has today’s stop');
  const moved = db.moveRouteToOfficer({ officerId: 'parthak', storeId: 'r1', days: [day] });
  assert.equal(moved, 1);
  db.setWeeklyStop({ officerId: 'parthak', storeId: 'r1', day, on: true });
  assert.deepEqual(db.getRecurringSchedules('bikram')[0].daysOfWeek, [wed], 'Bikram keeps his other day');
  assert.deepEqual(db.getRecurringSchedules('parthak')[0].daysOfWeek, [day]);
  assert.equal(db.getBeatItemsFor('bikram').filter((b) => b.dateAd === today).length, 0, 'today’s stop is off Bikram');
  assert.equal(db.getBeatItemsFor('parthak').filter((b) => b.dateAd === today).length, 1, 'and on Parthak');
  assert.equal(db.findRouteConflicts({ officerId: 'parthak', storeIds: ['r1'], days: [day] }).length, 0);
});

test('moving the last day takes the whole standing stop off the other rider', () => {
  const db = workspace();
  db.setWeeklyStop({ officerId: 'bikram', storeId: 'r1', day, on: true });
  db.moveRouteToOfficer({ officerId: 'parthak', storeId: 'r1', days: [day] });
  assert.equal(db.getRecurringSchedules('bikram').length, 0);
});

test('a one-day route to a rider who is not the holder is refused until both or move is chosen', () => {
  const db = workspace();
  const date = addDaysAd(today, 2);
  db.createAndAssignBeatRoute({ officerId: 'bikram', dateAd: date, storeIds: ['r1', 'r2'] });
  assert.throws(() => db.createAndAssignBeatRoute({ officerId: 'parthak', dateAd: date, storeIds: ['r1'] }), /already on Bikram's route that day/);
  assert.throws(() => db.createAndAssignBeatRoute({ officerId: 'parthak', dateAd: date, storeIds: ['r1', 'r2'] }), /2 stores are already on another rider's route/);
  assert.equal(db.getBeatItemsFor('parthak').length, 0, 'nothing partly saved');
  assert.throws(() => db.addOneTimeBeatOverride('parthak', 'r1', date), /already on Bikram's route/);
  // Both for r1, nothing said about r2: still refused for r2.
  assert.throws(() => db.createAndAssignBeatRoute({ officerId: 'parthak', dateAd: date, storeIds: ['r1', 'r2'], sharedStoreIds: ['r1'] }), /Second Store is already on Bikram/);
  const both = db.createAndAssignBeatRoute({ officerId: 'parthak', dateAd: date, storeIds: ['r1', 'r2'], sharedStoreIds: ['r1', 'r2'] });
  assert.equal(both.length, 2);
  assert.equal(db.getBeatItemsFor('bikram').filter((b) => b.dateAd === date).length, 2, 'Bikram keeps his stops');
});

test('moving a one-day stop removes the other rider’s planned stop and gives it to the new rider', () => {
  const db = workspace();
  const date = addDaysAd(today, 2);
  db.createAndAssignBeatRoute({ officerId: 'bikram', dateAd: date, storeIds: ['r1', 'r2'] });
  assert.equal(db.moveRouteToOfficer({ officerId: 'parthak', storeId: 'r1', dateAd: date }), 1);
  const made = db.createAndAssignBeatRoute({ officerId: 'parthak', dateAd: date, storeIds: ['r1'] });
  assert.equal(made.length, 1);
  assert.deepEqual(db.getBeatItemsFor('bikram').filter((b) => b.dateAd === date).map((b) => b.entityId), ['r2'], 'Bikram keeps r2');
  assert.deepEqual(db.getBeatItemsFor('parthak').filter((b) => b.dateAd === date).map((b) => b.entityId), ['r1']);
});

test('moving a standing stop for one date skips only that date, and it is not put back', () => {
  const db = workspace();
  db.setWeeklyStop({ officerId: 'bikram', storeId: 'r1', day, on: true });
  db.moveRouteToOfficer({ officerId: 'parthak', storeId: 'r1', dateAd: today });
  const schedule = db.getRecurringSchedules('bikram')[0];
  assert.deepEqual(schedule.skipDatesAd, [today]);
  assert.deepEqual(schedule.daysOfWeek, [day], 'his standing stop is still there for other weeks');
  assert.equal(db.getBeatItemsFor('bikram').filter((b) => b.dateAd === today).length, 0);
  assert.equal(db.ensureWeeklyBeats(today).length, 0, 'today’s stop is not made again for Bikram');
  assert.equal(db.getBeatItemsFor('bikram').filter((b) => b.dateAd === today).length, 0);
  // Next week he has it again.
  assert.equal(db.findRouteConflicts({ officerId: 'parthak', storeIds: ['r1'], dateAd: addDaysAd(today, 7) }).length, 1);
});

test('a stop the other rider has already visited cannot be moved, but can still be given to both', () => {
  const db = workspace();
  db.setWeeklyStop({ officerId: 'bikram', storeId: 'r1', day, on: true });
  const stop = db.getBeatItemsFor('bikram').find((b) => b.dateAd === today)!;
  db.checkInBeat(stop.id, 27.7, 85.3);
  assert.throws(() => db.moveRouteToOfficer({ officerId: 'parthak', storeId: 'r1', dateAd: today }), /already visited today by Bikram/);
  assert.equal(db.getBeatItemsFor('bikram').filter((b) => b.dateAd === today).length, 1, 'nothing was taken off');
  assert.doesNotThrow(() => db.addOneTimeBeatOverride('parthak', 'r1', today, 'HIGH', undefined, true));
});

test('moving when nobody else has the store does nothing', () => {
  const db = workspace();
  assert.equal(db.moveRouteToOfficer({ officerId: 'parthak', storeId: 'r1', dateAd: today }), 0);
  assert.equal(db.moveRouteToOfficer({ officerId: 'parthak', storeId: 'r1', days: [day] }), 0);
});

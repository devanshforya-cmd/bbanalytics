import test from 'node:test';
import assert from 'node:assert/strict';
import { deliveryStopChanges, stopKind } from '../src/lib/delivery-stops.ts';
import { fieldActivity, nepalDay, periodOf, trackKm, travelByDay } from '../src/lib/field-activity.ts';

const dispatch = (id: string, extra: Record<string, unknown> = {}) => ({ id, dispatchNumber: id.toUpperCase(), storeId: 's1', status: 'PACKED', riderId: 'r', items: [], fulfilledBy: 'WAREHOUSE', ...extra }) as any;
const beat = (id: string, extra: Record<string, unknown> = {}) => ({ id, officerId: 'r', dateAd: '2026-11-30', entityId: 's1', status: 'PENDING', ...extra }) as any;

test('a delivery given to a rider becomes a delivery stop, or rides along on a sales visit at that store', () => {
  const fresh = deliveryStopChanges([], [dispatch('d1'), dispatch('d2'), dispatch('d3', { storeId: 's2' }), dispatch('x', { riderId: 'other' })], 'r', '2026-11-30');
  assert.deepEqual(fresh.create.map((c) => [c.storeId, c.dispatches.map((d) => d.id)]), [['s1', ['d1', 'd2']], ['s2', ['d3']]]);
  const withVisit = deliveryStopChanges([beat('b1')], [dispatch('d1')], 'r', '2026-11-30');
  assert.deepEqual(withVisit.update, [{ beatId: 'b1', dispatchIds: ['d1'] }]);
  assert.equal(withVisit.create.length, 0);
  assert.equal(stopKind({ dispatchIds: ['d1'] }), 'VISIT_AND_DELIVERY');
  assert.equal(stopKind({ visitType: 'DELIVERY', dispatchIds: ['d1'] }), 'DELIVERY');
});

test('given to someone else: an untouched delivery stop goes; a delivered one stays on record', () => {
  const stop = beat('b1', { visitType: 'DELIVERY', dispatchIds: ['d1'] });
  assert.deepEqual(deliveryStopChanges([stop], [dispatch('d1', { riderId: 'other' })], 'r', '2026-11-30').remove, ['b1']);
  assert.deepEqual(deliveryStopChanges([{ ...stop, checkedInAt: '2026-11-30T05:00:00Z' }], [dispatch('d1', { riderId: 'other' })], 'r', '2026-11-30').remove, [], 'never removed once checked in');
  const done = deliveryStopChanges([{ ...stop, status: 'VISITED' }], [dispatch('d1', { status: 'DELIVERED' })], 'r', '2026-11-30');
  assert.deepEqual(done, { update: [], create: [], remove: [] });
});

test('kilometres ignore GPS drift and impossible jumps', () => {
  const at = (min: number) => new Date(Date.parse('2026-11-30T04:00:00Z') + min * 60000).toISOString();
  // About 1.1 km north in 0.01° steps of latitude (≈1.11 km each), with jitter around each point.
  const points = [
    { lat: 27.70, lng: 85.30, at: at(0) }, { lat: 27.70005, lng: 85.30, at: at(1) }, { lat: 27.71, lng: 85.30, at: at(10) },
    { lat: 27.71002, lng: 85.30001, at: at(11) }, { lat: 28.5, lng: 85.30, at: at(12) }, { lat: 27.72, lng: 85.30, at: at(20), accuracy: 30 },
    { lat: 27.73, lng: 85.30, at: at(30), accuracy: 900 },
  ];
  assert.equal(trackKm(points), 2.2);
  assert.equal(nepalDay('2026-11-30T18:20:00Z'), '2026-12-01', 'after 18:15 UTC it is the next day in Nepal');
  const days = travelByDay([{ officer_id: 'r', lat: 27.7, lng: 85.3, captured_at: '2026-11-30T04:00:00Z' }, { officer_id: 'r', lat: 27.71, lng: 85.3, captured_at: '2026-11-30T05:00:00Z' }]);
  assert.equal(days[0].km, 1.1);
  assert.equal(days[0].day, '2026-11-30');
});

test('activity: first check-in, last check-out, time in stores and km, by day, week and Nepali month', () => {
  const beats = [
    beat('a', { checkedInAt: '2026-11-30T04:30:00Z', checkedOutAt: '2026-11-30T05:00:00Z', status: 'VISITED' }),
    beat('b', { checkedInAt: '2026-11-30T07:00:00Z', checkedOutAt: '2026-11-30T07:20:00Z', status: 'VISITED', visitType: 'DELIVERY', dispatchIds: ['d1'], checkInDistanceM: 400 }),
    beat('c', { status: 'SKIPPED', skipReason: 'Store closed' }),
    beat('d', { dateAd: '2026-11-29', checkedInAt: '2026-11-29T05:00:00Z', checkedOutAt: '2026-11-29T05:10:00Z', status: 'VISITED' }),
    beat('e', { officerId: 'hidden', checkedInAt: '2026-11-30T04:00:00Z' }),
  ];
  const travel = [{ officerId: 'r', day: '2026-11-30', km: 12.4, firstAt: '2026-11-30T04:10:00Z', lastAt: '2026-11-30T12:00:00Z', points: 40 }, { officerId: 'r', day: '2026-11-29', km: 3, firstAt: '2026-11-29T04:00:00Z', lastAt: '2026-11-29T06:00:00Z', points: 5 }];
  const people = [{ id: 'r', fullName: 'Rider' }];
  const daily = fieldActivity({ beats, travel, people, from: '2026-11-29', to: '2026-11-30', grouping: 'DAY', officerIds: new Set(['r']) });
  assert.equal(daily.length, 2);
  const today = daily[0];
  assert.equal(today.period, '2026-11-30');
  assert.equal(today.firstCheckIn, '2026-11-30T04:30:00Z');
  assert.equal(today.lastCheckOut, '2026-11-30T07:20:00Z');
  assert.deepEqual([today.planned, today.visited, today.skipped, today.deliveries, today.minutesInStores, today.km, today.flagged], [3, 2, 1, 1, 50, 12.4, 1]);
  const month = fieldActivity({ beats, travel, people, from: '2026-11-29', to: '2026-11-30', grouping: 'MONTH', officerIds: new Set(['r']) });
  assert.equal(month.length, 1);
  assert.equal(month[0].period, '2083-08');
  assert.equal(month[0].daysWorked, 2);
  assert.equal(month[0].km, 15.4);
  assert.equal(periodOf('2026-11-30', 'WEEK'), '2026-11-29');
});

test('a second delivery to the same store the same day gets its own stop once the first is finished', () => {
  const first = beat('run1', { visitType: 'DELIVERY', dispatchIds: ['d1'], status: 'VISITED', checkedInAt: '2026-11-30T05:00:00Z', checkedOutAt: '2026-11-30T05:20:00Z' });
  const plan = deliveryStopChanges([first], [dispatch('d1', { status: 'DELIVERED' }), dispatch('d2')], 'r', '2026-11-30');
  assert.deepEqual(plan.create.map((c) => c.dispatches.map((d) => d.id)), [['d2']]);
  assert.deepEqual(plan.update, [], 'the finished stop keeps only what was delivered there');
  // Still in the store: the new delivery joins the open stop.
  const inStore = deliveryStopChanges([{ ...first, checkedOutAt: undefined, dispatchIds: ['d1'] }], [dispatch('d1', { status: 'DELIVERED' }), dispatch('d2')], 'r', '2026-11-30');
  assert.deepEqual(inStore.update, [{ beatId: 'run1', dispatchIds: ['d1', 'd2'] }]);
  // Checked out without delivering: the open delivery moves to a new stop.
  const left = deliveryStopChanges([{ ...first, dispatchIds: ['d2'] }], [dispatch('d2')], 'r', '2026-11-30');
  assert.deepEqual(left.update, [], 'the finished stop keeps the order on record');
  assert.deepEqual(left.create.map((c) => c.dispatches.map((d) => d.id)), [['d2']]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_CHANNELS, NO_FILTER, accountsWithInside, beatDays, beatStoreIds, beatsOf, buildPlaces, countByChannel, filterPlaces, insideIds, isFiltered, type MapChannel, type MapFilter } from '../src/lib/map-filter.ts';

const retailer = (id: string, over: Record<string, unknown> = {}) => ({ id, name: `Shop ${id}`, lat: 27.7, lng: 85.3, distributorId: 'd1', distributorName: 'Mahalaxmi', city: 'Kathmandu', area: 'Baneshwor', ...over }) as any;
const branch = (id: string, over: Record<string, unknown> = {}) => ({ id, name: `Outlet ${id}`, lat: 27.71, lng: 85.31, distributorId: 'chain1', distributorName: 'Bhatbhateni', ...over }) as any;
const dist = (id: string, over: Record<string, unknown> = {}) => ({ id, name: `Dist ${id}`, type: 'Distributor', lat: 27.72, lng: 85.32, city: 'Lalitpur', ...over }) as any;
const stop = (over: Record<string, unknown>) => ({ id: 'rs', officerId: 'u1', storeId: 'r1', storeName: 'x', entityType: 'RETAILER', daysOfWeek: ['MON', 'WED'], priority: 'ROUTINE', ...over }) as any;

const { places, unpinned } = buildPlaces(
  [retailer('r1'), retailer('r2', { storeType: 'SAMT' }), retailer('r3', { distributorId: undefined, distributorName: undefined }), retailer('r4', { lat: 0, lng: 0 })],
  [branch('b1'), branch('b2', { lat: undefined })],
  [dist('d1'), dist('chain1', { type: 'Retail Chain', storeType: 'CHAIN_STORE' }), dist('d2', { parentDistributorId: 'd1' }), dist('d3', { lat: undefined })],
);
const filter = (over: Partial<MapFilter> = {}): MapFilter => ({ ...NO_FILTER, ...over });
const ids = (list: { id: string }[]) => list.map((p) => p.id).sort();
const TODAY = '2026-12-15';

test('every store, outlet, head office and distributor with a pin is on the map; the rest are listed as having none', () => {
  assert.deepEqual(ids(places), ['b1', 'chain1', 'd1', 'd2', 'r1', 'r2', 'r3']);
  assert.deepEqual(ids(unpinned), ['b2', 'd3', 'r4']);
  const channels = Object.fromEntries(places.map((p) => [p.id, p.channel]));
  assert.deepEqual(channels, { r1: 'RETAIL', r2: 'SAMT', r3: 'RETAIL', b1: 'OUTLET', chain1: 'CHAIN', d1: 'DISTRIBUTOR', d2: 'DISTRIBUTOR' });
  assert.deepEqual(countByChannel(places), { RETAIL: 2, SAMT: 1, OUTLET: 1, CHAIN: 1, DISTRIBUTOR: 2 });
});

test('no filter shows everything', () => {
  assert.equal(filterPlaces(places, NO_FILTER, [], TODAY).length, 7);
  assert.equal(isFiltered(NO_FILTER), false);
});

test('channel chips: only retail stores, or nothing at all', () => {
  const only = (...c: MapChannel[]) => filter({ channels: new Set(c) });
  assert.deepEqual(ids(filterPlaces(places, only('RETAIL'), [], TODAY)), ['r1', 'r3']);
  assert.deepEqual(ids(filterPlaces(places, only('RETAIL', 'SAMT'), [], TODAY)), ['r1', 'r2', 'r3']);
  assert.deepEqual(ids(filterPlaces(places, only('OUTLET', 'CHAIN'), [], TODAY)), ['b1', 'chain1']);
  assert.equal(filterPlaces(places, only(), [], TODAY).length, 0);
  assert.equal(isFiltered(only('RETAIL')), true);
  assert.equal(ALL_CHANNELS.size, 5);
});

test("a rider's beat shows only the stores on it, and a weekday narrows it further", () => {
  const schedules = [
    stop({ id: 'a', officerId: 'u1', storeId: 'r1', daysOfWeek: ['MON', 'WED'] }),
    stop({ id: 'b', officerId: 'u1', storeId: 'b1', daysOfWeek: ['TUE'] }),
    stop({ id: 'c', officerId: 'u2', storeId: 'r3', daysOfWeek: ['MON'] }),
    stop({ id: 'd', officerId: 'u1', storeId: 'r2', daysOfWeek: ['MON'], active: false }),
    stop({ id: 'e', officerId: 'u1', storeId: 'r3', daysOfWeek: ['FRI'], endDateAd: '2026-12-01' }),
  ];
  assert.deepEqual(ids(filterPlaces(places, filter({ officerId: 'u1' }), schedules, TODAY)), ['b1', 'r1'], 'paused and ended stops are not on the beat');
  assert.deepEqual(ids(filterPlaces(places, filter({ officerId: 'u1', day: 'MON' }), schedules, TODAY)), ['r1']);
  assert.deepEqual(ids(filterPlaces(places, filter({ officerId: 'u1', day: 'SAT' }), schedules, TODAY)), []);
  assert.deepEqual(ids(filterPlaces(places, filter({ officerId: 'u2' }), schedules, TODAY)), ['r3']);
  assert.deepEqual(ids(filterPlaces(places, filter({ officerId: 'nobody' }), schedules, TODAY)), []);
  assert.deepEqual([...beatStoreIds(schedules, 'u1', 'ANY', TODAY)].sort(), ['b1', 'r1']);
});

test('beat and channel work together', () => {
  const schedules = [stop({ officerId: 'u1', storeId: 'r1' }), stop({ id: 'z', officerId: 'u1', storeId: 'b1' })];
  assert.deepEqual(ids(filterPlaces(places, filter({ officerId: 'u1', channels: new Set(['OUTLET']) }), schedules, TODAY)), ['b1']);
});

test('inside a distributor: the distributor, its stores and its smaller distributors', () => {
  assert.deepEqual([...insideIds(places, 'd1')].sort(), ['d1', 'd2', 'r1', 'r2']);
  assert.deepEqual(ids(filterPlaces(places, filter({ insideId: 'd1' }), [], TODAY)), ['d1', 'd2', 'r1', 'r2']);
  assert.deepEqual(ids(filterPlaces(places, filter({ insideId: 'chain1' }), [], TODAY)), ['b1', 'chain1']);
  assert.deepEqual(ids(filterPlaces(places, filter({ insideId: 'd1', channels: new Set(['RETAIL', 'SAMT']) }), [], TODAY)), ['r1', 'r2'], 'just the stores inside');
});

test('a distributor picked in the filter lists its stores even when nested two levels', () => {
  const nested = buildPlaces([retailer('rx', { distributorId: 'd2' })], [], [dist('d1'), dist('d2', { parentDistributorId: 'd1' })]).places;
  assert.deepEqual([...insideIds(nested, 'd1')].sort(), ['d1', 'd2', 'rx']);
});

test('search matches the name, the account it sits inside, or the area', () => {
  assert.deepEqual(ids(filterPlaces(places, filter({ query: 'shop r1' }), [], TODAY)), ['r1']);
  assert.deepEqual(ids(filterPlaces(places, filter({ query: 'mahalaxmi' }), [], TODAY)), ['r1', 'r2']);
  assert.deepEqual(ids(filterPlaces(places, filter({ query: 'baneshwor shop' }), [], TODAY)), ['r1', 'r2', 'r3']);
  assert.equal(filterPlaces(places, filter({ query: 'zzz' }), [], TODAY).length, 0);
});

test('counts for the channel chips ignore the chips themselves but respect the other filters', () => {
  const schedules = [stop({ officerId: 'u1', storeId: 'r1' }), stop({ id: 'z', officerId: 'u1', storeId: 'b1' })];
  const scope = filterPlaces(places, filter({ officerId: 'u1', channels: new Set(['RETAIL']) }), schedules, TODAY, true);
  assert.deepEqual(countByChannel(scope), { RETAIL: 1, SAMT: 0, OUTLET: 1, CHAIN: 0, DISTRIBUTOR: 0 });
});

test('who has a place on their beat, and which days', () => {
  const schedules = [stop({ id: 'a', officerId: 'u1', storeId: 'r1', daysOfWeek: ['WED', 'MON'] }), stop({ id: 'b', officerId: 'u2', storeId: 'r1', daysOfWeek: ['SAT'] }), stop({ id: 'c', officerId: 'u3', storeId: 'r1', active: false })];
  assert.deepEqual(beatsOf('r1', schedules, TODAY), [{ officerId: 'u1', days: 'Mon, Wed' }, { officerId: 'u2', days: 'Sat' }]);
  assert.deepEqual(beatsOf('b1', schedules, TODAY), []);
  assert.equal(beatDays([stop({ daysOfWeek: ['FRI', 'SUN'] })]), 'Sun, Fri');
});

test('the "inside" picker lists accounts that have something inside, biggest first', () => {
  assert.deepEqual(accountsWithInside(places), [{ id: 'd1', name: 'Dist d1', count: 3 }, { id: 'chain1', name: 'Dist chain1', count: 1 }]);
});

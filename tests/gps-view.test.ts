import test from 'node:test';
import assert from 'node:assert/strict';
import { ageLabel, freshness, liveHeadline, matchVisits, rollupByOfficer } from '../src/lib/gps-view';
import type { Stop, DaySummary } from '../src/lib/gps-analysis';
import type { BeatVisit, LiveStaff } from '../src/lib/gps-types';

const NOW = Date.parse('2026-12-01T06:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60000).toISOString();

const stop = (index: number, placeId: string | null, startMin: number, endMin: number, kind: 'RETAILER' | 'OFFICE' = 'RETAILER'): Stop => ({
  index, startAt: ago(startMin), endAt: ago(endMin), seconds: (startMin - endMin) * 60, lat: 27.7, lng: 85.3, fixes: 10, accuracyM: 15, spreadM: 10,
  place: placeId ? { id: placeId, name: `Store ${placeId}`, kind, distanceM: 20 } : null, bridgedSeconds: 0, ongoing: false,
});
const beat = (id: string, entityId: string, checkedInMinAgo: number | null, status = 'VISITED'): BeatVisit => ({
  id, storeName: `Store ${entityId}`, entityId, status, checkedInAt: checkedInMinAgo === null ? null : ago(checkedInMinAgo), checkedOutAt: null, lat: 27.7, lng: 85.3, checkInDistanceM: 20,
});

test('age wording', () => {
  assert.equal(ageLabel(ago(0), NOW), 'just now');
  assert.equal(ageLabel(ago(4), NOW), '4 min ago');
  assert.equal(ageLabel(ago(130), NOW), '2 h 10 min ago');
  assert.equal(ageLabel(ago(60 * 30), NOW), 'yesterday');
  assert.equal(ageLabel(null, NOW), 'never');
  assert.equal(freshness(ago(1), NOW), 'LIVE');
  assert.equal(freshness(ago(10), NOW), 'RECENT');
  assert.equal(freshness(ago(45), NOW), 'STALE');
  assert.equal(freshness(undefined, NOW), 'NONE');
});

const staff = (now: LiveStaff['now'], position = true): LiveStaff => ({
  officerId: 'u', officerName: 'Ram', dutyStatus: 'IN_FIELD', today: null, now,
  position: position ? { lat: 27.7, lng: 85.3, at: ago(2), accuracyM: 12, speedKmh: 0, battery: 70, source: 'owntracks' } : null,
});

test('the headline says where someone is and for how long', () => {
  assert.deepEqual(liveHeadline(staff({ kind: 'AT_STOP', placeName: 'B.K Marketing', sinceAt: ago(23) }), NOW), { text: 'At B.K Marketing · 23 min', tone: 'stop' });
  assert.deepEqual(liveHeadline(staff({ kind: 'AT_STOP', sinceAt: ago(8) }), NOW), { text: 'Stopped · 8 min', tone: 'stop' });
  assert.deepEqual(liveHeadline(staff({ kind: 'MOVING', sinceAt: ago(12) }), NOW), { text: 'Moving · 12 min', tone: 'move' });
  assert.deepEqual(liveHeadline(staff({ kind: 'NO_SIGNAL', sinceAt: ago(47) }), NOW), { text: 'No signal for 47 min', tone: 'warn' });
  assert.equal(liveHeadline(staff({ kind: 'NONE' }, false), NOW).text, 'Phone has not reported yet');
  assert.equal(liveHeadline(staff({ kind: 'NONE' }), NOW).text, 'Last seen 2 min ago');
});

test('visits are compared with where the GPS actually stopped', () => {
  const stops = [stop(0, 'office', 300, 270, 'OFFICE'), stop(1, 'a', 240, 215), stop(2, 'c', 150, 130)];
  const beats = [
    beat('1', 'a', 238),            // checked in, GPS agrees
    beat('2', 'b', 100),            // checked in, GPS never stopped at b
    beat('3', 'd', null, 'PENDING'),// never visited
    beat('4', 'e', null, 'SKIPPED'),
  ];
  const { rows, unplanned } = matchVisits(beats, stops);
  assert.deepEqual(rows.map((r) => r.verdict), ['CONFIRMED', 'NOT_AT_STORE', 'NOT_VISITED', 'SKIPPED']);
  assert.equal(rows[0].stop?.index, 1);
  assert.deepEqual(unplanned.map((s) => s.index), [2], 'the stop at store c was not on the plan; the office is not a store');
});

test('a stop at a planned store with no check-in is called out', () => {
  const { rows } = matchVisits([beat('1', 'a', null, 'PENDING')], [stop(0, 'a', 60, 40)]);
  assert.equal(rows[0].verdict, 'NO_CHECKIN');
});

test('two visits to the same store pick the stop nearest the check-in', () => {
  const stops = [stop(0, 'a', 300, 280), stop(1, 'a', 100, 80)];
  const { rows } = matchVisits([beat('1', 'a', 95)], stops);
  assert.equal(rows[0].stop?.index, 1);
});

test('rollup totals per person', () => {
  const day = (officerId: string, d: string, km: number, quality: DaySummary['quality'] = 'GOOD'): DaySummary => ({
    officerId, day: d, km, workKm: km - 1, gapKm: 0, stops: 5, storesVisited: 4, storeSeconds: 3600, officeSeconds: 600, otherStopSeconds: 300, movingSeconds: 1800, gapSeconds: 0,
    firstAt: null, lastAt: null, fixesUsed: 100, medianAccuracyM: 12, quality,
  });
  const totals = rollupByOfficer([day('a', '2026-12-01', 20), day('a', '2026-12-02', 10, 'POOR'), day('b', '2026-12-01', 5)]);
  const a = totals.find((t) => t.officerId === 'a')!;
  assert.equal(a.days, 2); assert.equal(a.km, 30); assert.equal(a.workKm, 28); assert.equal(a.avgKmPerDay, 15); assert.equal(a.storeVisits, 8); assert.equal(a.storeSeconds, 7200); assert.equal(a.poorDays, 1);
  assert.equal(totals.length, 2);
});

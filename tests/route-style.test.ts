import test from 'node:test';
import assert from 'node:assert/strict';
import { stripeDash, OVERLAP_STEPS, TRIP_PALETTE, arrowsAlong, bearingDeg, distanceM, overlapStep, pathLengthM, resample, splitByOverlap, timeColor, timePieces, tripColor, type LatLng } from '../src/lib/route-style';

// A street runs east along latitude 27.700 from longitude 85.300; 0.001 degrees of longitude is about 98 m.
const street = (from: number, to: number, lat = 27.7, points = 12): LatLng[] => Array.from({ length: points + 1 }, (_, i) => [lat, from + (to - from) * i / points] as LatLng);
const km = (pieces: { lengthM: number }[]) => pieces.reduce((sum, piece) => sum + piece.lengthM, 0) / 1000;

test('distance and bearing agree with the map', () => {
  const a: LatLng = [27.7, 85.3];
  assert.ok(Math.abs(distanceM(a, [27.701, 85.3]) - 111.3) < 1);
  assert.ok(Math.abs(distanceM(a, [27.7, 85.301]) - 98.5) < 1);
  assert.equal(Math.round(bearingDeg(a, [27.701, 85.3])), 0);
  assert.equal(Math.round(bearingDeg(a, [27.7, 85.301])), 90);
  assert.equal(Math.round(bearingDeg(a, [27.699, 85.3])), 180);
  assert.equal(Math.round(bearingDeg(a, [27.7, 85.299])), 270);
  const dense = resample([a, [27.7, 85.31]], 20);
  assert.ok(dense.length > 45 && dense.every((p, i) => !i || distanceM(dense[i - 1], p) <= 20.5));
  assert.equal(resample([a], 20).length, 1);
  assert.ok(Math.abs(pathLengthM(dense) - pathLengthM([a, [27.7, 85.31]])) < 0.5);
});

test('colours: trips cycle through the palette, the day runs from cool to warm, streets get hotter the more they are used', () => {
  assert.equal(tripColor(0), TRIP_PALETTE[0]); assert.equal(tripColor(TRIP_PALETTE.length), TRIP_PALETTE[0]); assert.equal(tripColor(-1), TRIP_PALETTE[TRIP_PALETTE.length - 1]);
  assert.equal(new Set(TRIP_PALETTE).size, TRIP_PALETTE.length, 'no two trips share a colour in the first ten');
  assert.equal(timeColor(0), '#4f46e5'); assert.equal(timeColor(1), '#e11d48'); assert.equal(timeColor(-5), '#4f46e5'); assert.equal(timeColor(9), '#e11d48'); assert.equal(timeColor(NaN), '#4f46e5');
  assert.match(timeColor(0.37), /^#[0-9a-f]{6}$/);
  assert.notEqual(timeColor(0.3), timeColor(0.31), 'the colour moves smoothly');
  assert.deepEqual([0, 1, 2, 3, 4, 9].map((n) => overlapStep(n).passes), [1, 1, 2, 3, 4, 4]);
  assert.ok(OVERLAP_STEPS.every((step, i) => !i || step.weight > OVERLAP_STEPS[i - 1].weight), 'a busier street is drawn thicker');
});

test('two trips on the same street are marked where they overlap, and only there', () => {
  const pieces = splitByOverlap([{ id: 0, trip: 0, points: street(85.3, 85.31) }, { id: 1, trip: 1, points: street(85.3, 85.305) }]);
  const a = pieces.filter((p) => p.trip === 0), b = pieces.filter((p) => p.trip === 1);
  assert.deepEqual(a.map((p) => p.passes), [2, 1], 'trip 0: shared first half, then its own');
  assert.deepEqual(a[0].withTrips, [1]); assert.deepEqual(a[1].withTrips, []);
  assert.ok(Math.abs(a[0].lengthM - 490) < 30 && Math.abs(a[1].lengthM - 490) < 30, 'the split lands about half-way');
  assert.deepEqual(b.map((p) => p.passes), [2]); assert.deepEqual(b[0].withTrips, [0]);
  assert.ok(Math.abs(km(pieces) - (pathLengthM(street(85.3, 85.31)) + pathLengthM(street(85.3, 85.305))) / 1000) < 0.01, 'no stretch is lost or doubled');
});

test('the two sides of a road or a few metres of GPS wander count as the same street; another street does not', () => {
  const base = { id: 0, trip: 0, points: street(85.3, 85.31) };
  assert.ok(splitByOverlap([base, { id: 1, trip: 1, points: street(85.3, 85.31, 27.70005) }]).every((p) => p.passes === 2), '6 m apart is the same street');
  assert.ok(splitByOverlap([base, { id: 1, trip: 1, points: street(85.3, 85.31, 27.70012) }]).every((p) => p.passes === 2), '13 m apart is still the same street');
  assert.ok(splitByOverlap([base, { id: 1, trip: 1, points: street(85.3, 85.31, 27.7007) }]).every((p) => p.passes === 1), '78 m apart is another street');
  assert.ok(splitByOverlap([base, { id: 1, trip: 1, points: street(85.3, 85.31, 27.70035) }]).every((p) => p.passes === 1), '39 m apart is another street');
});

test('going out along a street and back again is two passes, and says so', () => {
  const out = street(85.3, 85.31), back = street(85.31, 85.3);
  const pieces = splitByOverlap([{ id: 0, trip: 0, points: [...out, ...back] }]);
  // The turning point itself is one pass (about 190 m around the U-turn); everything either side is used twice.
  const twice = pieces.filter((p) => p.passes === 2);
  assert.ok(twice.length === 2 && twice.every((p) => p.again && p.lengthM > 800), JSON.stringify(pieces.map((p) => [p.passes, p.again, Math.round(p.lengthM)])));
  assert.ok(pieces.filter((p) => p.passes === 1).every((p) => p.lengthM < 250));
  assert.ok(pieces.every((p) => p.withTrips.length === 0));
  const loop = splitByOverlap([{ id: 0, trip: 0, points: [...street(85.3, 85.31), [27.7015, 85.31], ...street(85.31, 85.3, 27.7015)] }]);
  assert.ok(loop.every((p) => p.passes === 1 && !p.again), 'a loop that comes back by another street is not an overlap');
});

test('three trips on one street make it hot, and many points do not slow it down', () => {
  const ids = [0, 1, 2, 3];
  const pieces = splitByOverlap(ids.map((id) => ({ id, trip: id, points: street(85.3, 85.31) })));
  assert.ok(pieces.every((p) => p.passes === 4 && p.withTrips.length === 3));
  assert.deepEqual(splitByOverlap([]), []); assert.deepEqual(splitByOverlap([{ id: 0, trip: 0, points: [[27.7, 85.3]] }]), []);
  const long: LatLng[] = Array.from({ length: 20000 }, (_, i) => [27.7 + i * 0.000004, 85.3 + Math.sin(i / 300) * 0.002] as LatLng);
  const started = Date.now();
  const many = splitByOverlap([{ id: 0, trip: 0, points: long }, { id: 1, trip: 1, points: long.slice(5000, 12000) }]);
  assert.ok(Date.now() - started < 4000, 'a day of 20,000 points is cut in a few seconds at most');
  assert.ok(many.some((p) => p.passes === 2) && many.some((p) => p.passes === 1));
});

test('arrows point the way the trip goes, spaced along it, and short trips get none', () => {
  const east = arrowsAlong(street(85.3, 85.31), 300);
  assert.ok(east.length >= 3 && east.every((a) => a.bearing === 90));
  assert.ok(east.every((a, i) => !i || distanceM([east[i - 1].lat, east[i - 1].lng], [a.lat, a.lng]) > 250));
  assert.ok(arrowsAlong(street(85.31, 85.3), 300).every((a) => a.bearing === 270));
  assert.deepEqual(arrowsAlong(street(85.3, 85.3015), 450), [], 'a trip of 150 m needs no arrow');
  assert.ok(arrowsAlong(street(85.3, 85.4, 27.7, 400), 50, 12).length <= 12, 'never more than the cap');
});

test('time pieces run from the start of the trip to its end through the day', () => {
  const trip = street(85.3, 85.31);
  const pieces = timePieces([trip], 0.2, 0.4);
  assert.ok(pieces.length >= 5);
  assert.ok(pieces[0].at >= 0.2 && pieces.at(-1)!.at <= 0.4);
  assert.ok(pieces.every((p, i) => !i || p.at > pieces[i - 1].at), 'later along the trip is later in the day');
  const total = pieces.reduce((sum, p) => sum + pathLengthM(p.points), 0);
  assert.ok(Math.abs(total - pathLengthM(trip)) < 1, 'the pieces cover the whole trip');
  const split = timePieces([street(85.3, 85.303), street(85.307, 85.31)], 0, 1);
  assert.ok(split.at(-1)!.at > 0.85 && split[0].at < 0.15);
  assert.deepEqual(timePieces([[[27.7, 85.3]]], 0, 1), []);
});

test('stripes: the lines on one street take turns and together fill it', () => {
  assert.deepEqual([0, 1].map((r) => stripeDash(r, 2)), ['8 8', '0 8 8 0']);
  assert.deepEqual([0, 1, 2].map((r) => stripeDash(r, 3)), ['8 16', '0 8 8 8', '0 16 8 0']);
  assert.equal(stripeDash(0, 1), '');
  // Every pattern repeats every count * 8 px, and each trip's dash sits in its own slot of that period.
  for (const count of [2, 3, 4]) {
    const slots = Array.from({ length: count }, (_, r) => stripeDash(r, count).split(' ').map(Number));
    assert.ok(slots.every((slot) => slot.reduce((a, b) => a + b, 0) === count * 8));
    const covered = slots.map((slot) => (slot.length === 2 ? 0 : slot[1] / 8));
    assert.deepEqual(covered, Array.from({ length: count }, (_, r) => r), 'trip r owns the r-th 8 px of every period');
  }
  assert.equal(stripeDash(9, 2), '0 8 8 0', 'a rank past the end is held to the last slot');
});

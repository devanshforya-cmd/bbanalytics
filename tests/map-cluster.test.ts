import test from 'node:test';
import assert from 'node:assert/strict';
import { clusterPoints, clusterRadius, project } from '../src/lib/map-cluster';

// Roughly 0.0001 degrees of latitude is 11 m.
const at = (id: string, lat: number, lng: number) => ({ id, lat, lng });

test('project: the same point is farther from its neighbour the more you zoom in', () => {
  const a = project(27.7, 85.3, 12), b = project(27.7, 85.301, 12);
  const a2 = project(27.7, 85.3, 16), b2 = project(27.7, 85.301, 16);
  assert.ok(Math.hypot(b2.x - a2.x, b2.y - a2.y) > Math.hypot(b.x - a.x, b.y - a.y) * 15);
});

test('stores that would overlap at a low zoom become one bubble, and separate when zoomed in', () => {
  const stores = [at('a', 27.7, 85.3), at('b', 27.7005, 85.3005), at('c', 27.7010, 85.3010)];
  const far = clusterPoints(stores, 13);
  assert.equal(far.length, 1);
  assert.equal(far[0].items.length, 3);
  const near = clusterPoints(stores, 18);
  assert.equal(near.length, 3);
});

test('stores far apart stay on their own at any zoom', () => {
  const stores = [at('a', 27.70, 85.30), at('b', 27.75, 85.36)];
  assert.equal(clusterPoints(stores, 13).length, 2);
  assert.equal(clusterPoints(stores, 18).length, 2);
});

test('stores pinned at the same spot stay stacked even zoomed all the way in', () => {
  const stores = [at('a', 27.7, 85.3), at('b', 27.7, 85.3), at('c', 27.7, 85.3)];
  const out = clusterPoints(stores, 19);
  assert.equal(out.length, 1);
  assert.equal(out[0].items.length, 3);
});

test('a bubble sits at the average of its real coordinates', () => {
  const [bubble] = clusterPoints([at('a', 27.7000, 85.3000), at('b', 27.7002, 85.3002)], 12);
  assert.ok(Math.abs(bubble.lat - 27.7001) < 1e-9);
  assert.ok(Math.abs(bubble.lng - 85.3001) < 1e-9);
});

test('grouping does not depend on the order the stores arrive in', () => {
  const stores = [at('c', 27.7010, 85.3010), at('a', 27.7, 85.3), at('b', 27.7005, 85.3005), at('z', 27.9, 85.5)];
  const sig = (list: typeof stores) => clusterPoints(list, 13).map((c) => c.items.map((i) => i.id).join(',')).sort().join('|');
  assert.equal(sig(stores), sig([...stores].reverse()));
});

test('every store lands in exactly one group', () => {
  const stores = Array.from({ length: 60 }, (_, i) => at(`s${i}`, 27.70 + (i % 10) * 0.0007, 85.30 + Math.floor(i / 10) * 0.0007));
  for (const zoom of [11, 13, 15, 17]) {
    const groups = clusterPoints(stores, zoom);
    assert.equal(groups.reduce((n, g) => n + g.items.length, 0), 60);
    assert.equal(new Set(groups.flatMap((g) => g.items.map((i) => i.id))).size, 60);
  }
});

test('the merge reach shrinks as you zoom in', () => {
  assert.ok(clusterRadius(10) > clusterRadius(14));
  assert.ok(clusterRadius(14) > clusterRadius(18));
});

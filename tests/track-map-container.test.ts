import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Leaflet adds its own classes to the element it is mounted on. If React owns that element's className and the
// class changes (full screen toggles it), React rewrites the whole attribute and the map goes blank until reload.
test('the element Leaflet mounts on has a fixed class that React never changes', () => {
  const source = readFileSync(new URL('../src/components/gps/TrackMap.tsx', import.meta.url), 'utf8');
  const mount = source.match(/<div\s+ref=\{element\}[^>]*>/);
  assert.ok(mount, 'the Leaflet mount element is rendered');
  assert.match(mount[0], /className="[^"{}$]+"/, 'its className is a plain string, not computed from props or state');
});

test('the street tiles are not given a CSS filter', () => {
  const css = readFileSync(new URL('../src/components/gps/track-map.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /filter:\s*saturate/, 'a filter on the tile layer can blur or drop tiles while zooming');
});

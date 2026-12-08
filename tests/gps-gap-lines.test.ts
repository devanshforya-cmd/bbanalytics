import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseDay, type Place, type RawFix } from '../src/lib/gps-analysis';
import { routeLayers } from '../src/components/gps/route-layers';

const BASE = Date.parse('2026-12-01T03:15:00Z');
const at = (minutes: number) => new Date(BASE + minutes * 60000).toISOString();
const places: Place[] = [];
const fix = (minute: number, lat: number, lng = 85.33): RawFix => ({ lat, lng, at: at(minute), accuracy: 10 });

/** Moving north at about 40 km/h, then silent for `quietMinutes`, then moving again. */
function journey(quietMinutes: number, jumpDeg: number): RawFix[] {
  const out: RawFix[] = [];
  for (let m = 0; m <= 10; m++) out.push(fix(m, 27.70 + m * 0.004));
  const resume = 10 + quietMinutes;
  for (let m = 0; m <= 10; m++) out.push(fix(resume + m, 27.74 + jumpDeg + m * 0.004));
  return out;
}

test('a silent stretch where the phone moved is drawn as a tappable dotted line that says it is a guess', () => {
  const analysis = analyseDay({ officerId: 'u', day: '2026-12-01', fixes: journey(40, 0.03), places });
  assert.equal(analysis.gaps.length, 1);
  const gapLines = routeLayers(analysis).lines.filter((line) => line.id.startsWith('gap-'));
  assert.equal(gapLines.length, 1);
  assert.equal(gapLines[0].dash, '6 8');
  assert.match(gapLines[0].popup!, /No signal for 40 min/);
  assert.match(gapLines[0].popup!, /not the route taken/);
  assert.match(gapLines[0].popup!, /not counted in the kilometres/);
});

test('a silent stretch where the phone did not move draws nothing, but is still listed as a gap', () => {
  const analysis = analyseDay({ officerId: 'u', day: '2026-12-01', fixes: journey(40, 0), places });
  assert.equal(analysis.gaps.length, 1);
  assert.ok(analysis.gaps[0].distanceM < 150, `distance ${analysis.gaps[0].distanceM}`);
  assert.equal(routeLayers(analysis).lines.filter((line) => line.id.startsWith('gap-')).length, 0);
});

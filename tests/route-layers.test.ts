import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseDay, type Place, type RawFix } from '../src/lib/gps-analysis';
import { routeLayers } from '../src/components/gps/route-layers';
import { TRIP_PALETTE } from '../src/lib/route-style';

const BASE = Date.parse('2026-12-01T03:15:00Z');
const at = (minutes: number) => new Date(BASE + minutes * 60000).toISOString();
const places: Place[] = [];
const fix = (minute: number, lat: number, lng = 85.33): RawFix => ({ lat, lng, at: at(minute), accuracy: 10 });

/** Out north along one road, ten minutes standing still, then back down the same road, another stop, and a trip east on a different road. */
function day(): RawFix[] {
  const out: RawFix[] = [];
  for (let m = 0; m <= 10; m++) out.push(fix(m, 27.70 + m * 0.004));
  for (let m = 11; m <= 21; m++) out.push(fix(m, 27.74));
  for (let m = 22; m <= 32; m++) out.push(fix(m, 27.74 - (m - 22) * 0.004));
  for (let m = 33; m <= 43; m++) out.push(fix(m, 27.70));
  for (let m = 44; m <= 54; m++) out.push(fix(m, 27.70, 85.33 + (m - 44) * 0.004));
  return out;
}
const analysis = analyseDay({ officerId: 'u', day: '2026-12-01', fixes: day(), places });
const road = <T extends { id: string }>(lines: T[]) => lines.filter((line) => line.id.startsWith('trip-'));

test('the test day has three trips and two stops', () => {
  assert.equal(analysis.trips.length, 3);
  assert.equal(analysis.stops.length, 2);
});

test('each trip gets its own colour, a white edge and a popup, and the arrows follow the trips', () => {
  const layers = routeLayers(analysis);
  const trips = road(layers.lines);
  assert.deepEqual([...new Set(trips.map((line) => line.id.split('-')[1]))].sort(), ['0', '1', '2']);
  assert.deepEqual([...new Set(trips.map((line) => line.color))].sort(), TRIP_PALETTE.slice(0, 3).sort());
  assert.ok(trips.every((line) => line.casing && line.opacity! > 0.9 && /Trip \d/.test(line.popup!)));
  assert.match(trips[0].popup!, /<b>[\d.]+ km<\/b>/);
  assert.ok(layers.arrows.length >= 3);
  const north = layers.arrows.filter((a) => a.id.startsWith('arrow-0-')), south = layers.arrows.filter((a) => a.id.startsWith('arrow-1-'));
  assert.ok(north.every((a) => a.bearing < 5 || a.bearing > 355), 'the first trip goes north');
  assert.ok(south.every((a) => Math.abs(a.bearing - 180) < 5), 'the second comes back south');
  assert.ok(layers.arrows.every((a) => a.color.startsWith('#')));
});

test('overlap style marks the street used on the way out and back, and the one used once', () => {
  const layers = routeLayers(analysis, { style: 'OVERLAP' });
  const colours = new Set(road(layers.lines).map((line) => line.color));
  assert.ok(colours.has('#f59e0b') && colours.has('#14b8a6'), [...colours].join());
  const twice = road(layers.lines).filter((line) => line.color === '#f59e0b');
  assert.ok(twice.every((line) => /Used 2 times today/.test(line.popup!)));
  assert.ok(twice.some((line) => /also trip 2/.test(line.popup!)) && twice.some((line) => /also trip 1/.test(line.popup!)));
  assert.ok(road(layers.lines).filter((line) => line.color === '#14b8a6').every((line) => /Only this trip/.test(line.popup!)));
  assert.ok(layers.summary.repeatedKm > 3 && layers.summary.repeatedKm < layers.summary.totalKm, JSON.stringify(layers.summary));
  const weights = twice.map((line) => line.weight!), once = road(layers.lines).filter((line) => line.color === '#14b8a6').map((line) => line.weight!);
  assert.ok(Math.min(...weights) > Math.max(...once), 'the busier street is thicker');
  const order = road(layers.lines).map((line) => line.color);
  assert.ok(order.lastIndexOf('#14b8a6') < order.indexOf('#f59e0b'), 'busy streets are drawn on top of quiet ones');
});

test('time-of-day style runs from cool to warm through the day', () => {
  const layers = routeLayers(analysis, { style: 'TIME' });
  const pieces = road(layers.lines);
  assert.ok(pieces.length > 10);
  const firstTrip = pieces.filter((line) => line.id.startsWith('trip-0-')).map((line) => line.color);
  const lastTrip = pieces.filter((line) => line.id.startsWith('trip-2-')).map((line) => line.color);
  assert.ok(firstTrip[0] !== lastTrip.at(-1), 'start and end of the day differ');
  assert.ok(Number.parseInt(firstTrip[0].slice(1, 3), 16) < 0x60 && firstTrip[0].slice(5) > 'c0', 'the day starts at the cool, blue end');
  assert.ok(Number.parseInt(lastTrip.at(-1)!.slice(1, 3), 16) > Number.parseInt(firstTrip[0].slice(1, 3), 16), 'and ends warmer (more red)');
  assert.ok(Date.parse(layers.summary.startAt!) < Date.parse(layers.summary.endAt!));
});

test('looking at one trip fades the others, keeps it on top, and leaves arrows only on it', () => {
  const layers = routeLayers(analysis, { focus: 1 });
  const trips = road(layers.lines);
  assert.ok(trips.filter((line) => line.id.startsWith('trip-1-')).every((line) => line.opacity! > 0.9 && line.casing && line.weight === 7));
  assert.ok(trips.filter((line) => !line.id.startsWith('trip-1-')).every((line) => line.opacity === 0.2 && !line.casing));
  assert.ok(trips.at(-1)!.id.startsWith('trip-1-'), 'the trip in focus is drawn last');
  assert.ok(layers.arrows.length > 0 && layers.arrows.every((a) => a.id.startsWith('arrow-1-')));
  const overlap = routeLayers(analysis, { style: 'OVERLAP', focus: 0 });
  assert.ok(road(overlap.lines).some((line) => line.id.startsWith('trip-1-') && line.opacity === 0.2), 'overlap still counts the faded trips');
  assert.equal(overlap.summary.repeatedKm, routeLayers(analysis, { style: 'OVERLAP' }).summary.repeatedKm, 'looking at one trip does not change the counts');
});

test('a day with no trips draws nothing and does not fail', () => {
  const quiet = analyseDay({ officerId: 'u', day: '2026-12-01', fixes: Array.from({ length: 12 }, (_, m) => fix(m, 27.7)), places });
  for (const style of ['TRIP', 'OVERLAP', 'TIME'] as const) {
    const layers = routeLayers(quiet, { style });
    assert.equal(road(layers.lines).length, 0); assert.equal(layers.arrows.length, 0); assert.equal(layers.summary.totalKm, 0);
  }
});

test('where two trips share a street in each-trip style they take turns along it, so both colours show', () => {
  const lines = road(routeLayers(analysis).lines);
  const striped = lines.filter((line) => line.dash), solid = lines.filter((line) => !line.dash);
  assert.ok(striped.length > 0 && solid.length > 0);
  assert.ok(striped.every((line) => line.butt && /^(8 8|8 16|0 8 8 0|0 8 8 8|0 16 8 0)$/.test(line.dash!)), 'stripes of 8 px, each trip starting where the other leaves off');
  assert.equal(striped.filter((line) => line.dash === '8 8').length, 1, 'the earlier of two trips takes the first stripe...');
  assert.equal(striped.filter((line) => line.dash === '0 8 8 0').length, 1, '...and the later one the next, so together they fill the street');
  assert.ok(striped.every((line) => /Used [23] times today/.test(line.popup!)));
  assert.ok(solid.every((line) => /Only this trip/.test(line.popup!)));
  assert.ok(lines.indexOf(striped[0]) > lines.indexOf(solid[0]) && lines.lastIndexOf(solid.at(-1)!) < lines.indexOf(striped[0]), 'shared streets are drawn on top');
  assert.ok(roadStripes(routeLayers(analysis, { style: 'TIME' }).lines) === 0 && roadStripes(routeLayers(analysis, { style: 'OVERLAP' }).lines) === 0, 'the other styles use no stripes');
});
function roadStripes(lines: { dash?: string }[]) { return lines.filter((line) => line.dash && !/6 8/.test(line.dash)).length; }

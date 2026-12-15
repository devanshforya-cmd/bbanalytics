/**
 * How a day's routes are coloured on the map, and the geometry behind it. Pure functions (no map library),
 * so the same code draws the live map and the day report and can be tested on its own.
 *
 *  - TRIP: every trip has its own colour, so two trips that run side by side are told apart.
 *  - OVERLAP: the colour says how many times the same street was used (once, twice, three times, more).
 *  - TIME: the colour runs through the day, so the direction and the order of the day can be read.
 */
export type RouteStyle = 'TRIP' | 'OVERLAP' | 'TIME';
export type LatLng = [number, number];

export const ROUTE_STYLES: { key: RouteStyle; label: string; hint: string }[] = [
  { key: 'TRIP', label: 'Each trip', hint: 'Every trip has its own colour. Tap a trip to look at it alone.' },
  { key: 'OVERLAP', label: 'Overlap', hint: 'Cool colours are streets used once. Warmer and thicker means the same street was used again.' },
  { key: 'TIME', label: 'Time of day', hint: 'The line changes colour from the first trip of the day to the last.' },
];

/** Colours that stay apart from each other on a street map, in the order the trips happened. */
export const TRIP_PALETTE = ['#2563eb', '#f97316', '#059669', '#db2777', '#7c3aed', '#0891b2', '#ca8a04', '#dc2626', '#4d7c0f', '#475569'];
export const tripColor = (index: number): string => TRIP_PALETTE[((index % TRIP_PALETTE.length) + TRIP_PALETTE.length) % TRIP_PALETTE.length];

/** From a street used once to one used four times or more. */
export const OVERLAP_STEPS: { passes: number; color: string; label: string; weight: number }[] = [
  { passes: 1, color: '#14b8a6', label: 'Once', weight: 4 },
  { passes: 2, color: '#f59e0b', label: 'Twice', weight: 5 },
  { passes: 3, color: '#ef4444', label: '3 times', weight: 6 },
  { passes: 4, color: '#7e22ce', label: '4 or more', weight: 7 },
];
export const overlapStep = (passes: number) => OVERLAP_STEPS[Math.min(Math.max(passes, 1), OVERLAP_STEPS.length) - 1];

const TIME_STOPS: [number, [number, number, number]][] = [
  [0, [79, 70, 229]], [0.25, [14, 165, 233]], [0.5, [16, 185, 129]], [0.75, [245, 158, 11]], [1, [225, 29, 72]],
];
/** The colour for a moment of the day: 0 is the first trip, 1 the last. */
export function timeColor(fraction: number): string {
  const f = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  for (let i = 1; i < TIME_STOPS.length; i++) {
    const [at, to] = TIME_STOPS[i];
    if (f <= at) {
      const [from0, from] = TIME_STOPS[i - 1];
      const k = at === from0 ? 0 : (f - from0) / (at - from0);
      const rgb = from.map((c, n) => Math.round(c + (to[n] - c) * k));
      return `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
    }
  }
  return '#e11d48';
}
export const TIME_GRADIENT = `linear-gradient(to right, ${TIME_STOPS.map(([at, [r, g, b]]) => `rgb(${r},${g},${b}) ${at * 100}%`).join(', ')})`;

// ───────────────────────────── geometry ─────────────────────────────

const M_PER_DEG = 111_320;
const rad = (deg: number) => (deg * Math.PI) / 180;

export function distanceM(a: LatLng, b: LatLng): number {
  const dy = (b[0] - a[0]) * M_PER_DEG;
  const dx = (b[1] - a[1]) * M_PER_DEG * Math.cos(rad((a[0] + b[0]) / 2));
  return Math.hypot(dx, dy);
}

/** Compass bearing from a to b in degrees, 0 = north, 90 = east. */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const dy = b[0] - a[0];
  const dx = (b[1] - a[1]) * Math.cos(rad((a[0] + b[0]) / 2));
  return (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
}

export function pathLengthM(points: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distanceM(points[i - 1], points[i]);
  return total;
}

/** The path with extra points added so no two neighbours are further apart than `stepM`. */
export function resample(points: LatLng[], stepM: number): LatLng[] {
  if (points.length < 2) return points.slice();
  const out: LatLng[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const parts = Math.max(1, Math.ceil(distanceM(a, b) / stepM));
    for (let n = 1; n < parts; n++) out.push([a[0] + (b[0] - a[0]) * n / parts, a[1] + (b[1] - a[1]) * n / parts]);
    out.push(b);
  }
  return out;
}

// ───────────────────────────── overlap ─────────────────────────────

export interface OverlapInput { /** Unique per drawn path. */ id: number; /** The trip it belongs to. */ trip: number; points: LatLng[] }
export interface OverlapPiece {
  id: number; trip: number;
  /** How many times this stretch of street was used today, this trip included. */
  passes: number;
  /** Other trips that used the same stretch. */
  withTrips: number[];
  /** The same trip came back along here. */
  again: boolean;
  points: LatLng[];
  lengthM: number;
}

/** Two samples of one path further apart than this along the path are two separate passes. */
const SEPARATE_PASS_M = 150;
const MAX_SAMPLES = 40_000;

/**
 * Cuts every path into stretches and counts, for each, how many times the same street was used. Streets are matched
 * on a grid of `cellM` metres and its neighbours, so the two sides of a road, or a phone that wandered a few metres,
 * still count as the same street, while a street one block over does not.
 */
export function splitByOverlap(paths: OverlapInput[], cellM = 14): OverlapPiece[] {
  const live = paths.filter((p) => p.points.length >= 2);
  if (!live.length) return [];
  const all = live.flatMap((p) => p.points);
  const lat0 = all.reduce((sum, p) => sum + p[0], 0) / all.length;
  const cos = Math.cos(rad(lat0));
  const totalLength = live.reduce((sum, p) => sum + pathLengthM(p.points), 0);
  const cell = Math.max(cellM, totalLength / MAX_SAMPLES * 2);
  const step = cell / 2;
  const cellOf = (p: LatLng): [number, number] => [Math.floor(p[1] * M_PER_DEG * cos / cell), Math.floor(p[0] * M_PER_DEG / cell)];

  type Sample = { point: LatLng; at: number; original: boolean };
  const dense = live.map((path) => {
    const samples: Sample[] = [];
    let along = 0;
    path.points.forEach((point, i) => {
      if (i) {
        const from = path.points[i - 1];
        const parts = Math.max(1, Math.ceil(distanceM(from, point) / step));
        for (let n = 1; n < parts; n++) {
          const between: LatLng = [from[0] + (point[0] - from[0]) * n / parts, from[1] + (point[1] - from[1]) * n / parts];
          samples.push({ point: between, at: along + distanceM(from, point) * n / parts, original: false });
        }
        along += distanceM(from, point);
      }
      samples.push({ point, at: along, original: true });
    });
    return { path, samples };
  });

  const grid = new Map<string, { id: number; trip: number; at: number }[]>();
  for (const { path, samples } of dense) {
    for (const sample of samples) {
      const [cx, cy] = cellOf(sample.point);
      const key = `${cx},${cy}`;
      const list = grid.get(key);
      const entry = { id: path.id, trip: path.trip, at: sample.at };
      if (list) list.push(entry); else grid.set(key, [entry]);
    }
  }

  // For one place: how many separate passes of which trips are within a cell of it.
  const around = (point: LatLng, ownId: number) => {
    const [cx, cy] = cellOf(point);
    const byPath = new Map<number, { trip: number; ats: number[] }>();
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const entry of grid.get(`${cx + dx},${cy + dy}`) || []) {
        const found = byPath.get(entry.id);
        if (found) found.ats.push(entry.at); else byPath.set(entry.id, { trip: entry.trip, ats: [entry.at] });
      }
    }
    let passes = 0, again = false;
    const withTrips = new Set<number>();
    for (const [id, { trip, ats }] of byPath) {
      ats.sort((a, b) => a - b);
      let groups = 1;
      for (let i = 1; i < ats.length; i++) if (ats[i] - ats[i - 1] > SEPARATE_PASS_M) groups++;
      passes += groups;
      if (id === ownId) { if (groups > 1) again = true; }
      else withTrips.add(trip);
    }
    return { passes: Math.max(1, passes), withTrips: [...withTrips], again };
  };

  const pieces: OverlapPiece[] = [];
  for (const { path, samples } of dense) {
    if (samples.length < 2) continue;
    const segments = [];
    for (let i = 1; i < samples.length; i++) {
      const mid: LatLng = [(samples[i - 1].point[0] + samples[i].point[0]) / 2, (samples[i - 1].point[1] + samples[i].point[1]) / 2];
      segments.push(around(mid, path.id));
    }
    // A stretch of one or two samples between two stretches of the same count is a wobble, not a change.
    const counts = segments.map((s) => s.passes);
    const runs: { from: number; to: number; value: number }[] = [];
    for (let i = 0; i < counts.length;) {
      let j = i;
      while (j < counts.length && counts[j] === counts[i]) j++;
      runs.push({ from: i, to: j, value: counts[i] });
      i = j;
    }
    for (let r = 1; r < runs.length - 1; r++) {
      if (runs[r].to - runs[r].from <= 2 && runs[r - 1].value === runs[r + 1].value) for (let k = runs[r].from; k < runs[r].to; k++) counts[k] = runs[r - 1].value;
    }
    let start = 0;
    for (let i = 1; i <= segments.length; i++) {
      if (i < segments.length && counts[i] === counts[start]) continue;
      const run = segments.slice(start, i);
      // Keep the path's own points (the extra ones used for counting lie on the same straight lines), plus where this stretch begins and ends.
      const points = samples.slice(start, i + 1).filter((sample, k, all) => sample.original || k === 0 || k === all.length - 1).map((sample) => sample.point);
      pieces.push({
        id: path.id, trip: path.trip, passes: counts[start],
        withTrips: [...new Set(run.flatMap((s) => s.withTrips))].sort((a, b) => a - b), again: run.some((s) => s.again),
        points, lengthM: pathLengthM(points),
      });
      start = i;
    }
  }
  return pieces;
}

// ───────────────────────────── stripes ─────────────────────────────

/**
 * The dash pattern for the `rank`-th of `count` lines that share a street, so that together they take turns along it
 * and every stripe is a different trip. (A starting gap is used instead of a dash offset, which the canvas map ignores.)
 */
export function stripeDash(rank: number, count: number, stripePx = 8): string {
  const r = Math.min(Math.max(0, Math.floor(rank)), count - 1);
  if (count < 2) return '';
  return r === 0 ? `${stripePx} ${stripePx * (count - 1)}` : `0 ${stripePx * r} ${stripePx} ${stripePx * (count - 1 - r)}`;
}

// ───────────────────────────── arrows and time ─────────────────────────────

export interface Arrow { lat: number; lng: number; bearing: number }

/** Direction arrows along a path: one about every `spacingM`, none on a path too short to need one. */
export function arrowsAlong(points: LatLng[], spacingM = 450, maxArrows = 40): Arrow[] {
  const length = pathLengthM(points);
  if (points.length < 2 || length < spacingM * 0.6) return [];
  const spacing = Math.max(spacingM, length / maxArrows);
  const out: Arrow[] = [];
  let next = Math.min(spacing / 2, length / 2);
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const seg = distanceM(a, b);
    while (seg > 0 && next <= walked + seg && out.length < maxArrows) {
      const k = (next - walked) / seg;
      const at: LatLng = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
      // Face the way the path goes a little further on, so a corner or a jittery fix does not spin the arrow.
      const ahead = points[Math.min(points.length - 1, i + 1)];
      const target = distanceM(at, b) > 12 ? b : ahead;
      out.push({ lat: at[0], lng: at[1], bearing: Math.round(bearingDeg(at, target)) });
      next += spacing;
    }
    walked += seg;
  }
  return out;
}

export interface TimePiece { points: LatLng[]; /** 0 to 1 through the day. */ at: number }

/**
 * Cuts a trip's path (one or more stretches) into short pieces, each with the moment of the day it was driven,
 * found by spreading the trip's time evenly over its length. `from` and `to` are the trip's start and end as a
 * fraction of the whole day (0 to 1).
 */
export function timePieces(parts: LatLng[][], from: number, to: number, pieceM = 150): TimePiece[] {
  const lengths = parts.map(pathLengthM);
  const total = lengths.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return parts.filter((p) => p.length >= 2).map((points) => ({ points, at: (from + to) / 2 }));
  const out: TimePiece[] = [];
  let before = 0;
  parts.forEach((part, index) => {
    if (part.length < 2) return;
    const dense = resample(part, pieceM / 3);
    let run: LatLng[] = [dense[0]], runLength = 0, runStart = before;
    let walked = 0;
    for (let i = 1; i < dense.length; i++) {
      const seg = distanceM(dense[i - 1], dense[i]);
      run.push(dense[i]); runLength += seg; walked += seg;
      if (runLength >= pieceM || i === dense.length - 1) {
        const mid = (runStart + before + walked) / 2;
        out.push({ points: run, at: from + (to - from) * Math.min(1, mid / total) });
        run = [dense[i]]; runLength = 0; runStart = before + walked;
      }
    }
    before += lengths[index];
  });
  return out;
}

import type { DayAnalysis, Stop, Trip, TripKind } from '@/lib/gps-analysis';
import { arrowsAlong, overlapStep, pathLengthM, splitByOverlap, stripeDash, timeColor, timePieces, tripColor, type LatLng, type RouteStyle } from '@/lib/route-style';
import { formatDuration } from '@/lib/gps-analysis';
import { nepalTimeLabel } from '@/lib/attendance';
import { escapeHtml, type MapArrow, type MapLine, type MapMarker, type MapStore, type StoreState } from './map-types';
import { PLACE_COLOR, stopMarkerHtml } from './staff-ui';

export const TRIP_COLOR: Record<TripKind, string> = { STORE_TO_STORE: '#2563eb', TO_STORE: '#0ea5e9', FROM_STORE: '#6366f1', OTHER: '#64748b' };
export const TRIP_LABEL: Record<TripKind, string> = { STORE_TO_STORE: 'Store to store', TO_STORE: 'On the way to a store', FROM_STORE: 'Leaving a store', OTHER: 'Other travel' };

/** Length of one stripe where trips share a street. */
const STRIPE_PX = 8;

export function stopPopup(stop: Stop): string {
  const where = stop.place ? escapeHtml(stop.place.name) : 'Stopped (not at a known store)';
  const kind = stop.place ? (stop.place.kind === 'OFFICE' ? 'Office' : 'Store') : 'Other stop';
  return `<div style="min-width:180px"><div style="font-weight:700">${where}</div>`
    + `<div style="color:#64748b;font-size:12px">${kind}${stop.place ? ` · ${stop.place.distanceM} m from the pin` : ''}</div>`
    + `<div style="margin-top:4px;font-size:13px">${nepalTimeLabel(stop.startAt)} – ${stop.ongoing ? 'now' : nepalTimeLabel(stop.endAt)} · <b>${formatDuration(stop.seconds)}</b></div>`
    + `<div style="color:#64748b;font-size:12px">${stop.accuracyM != null ? `Position accurate to ±${Math.round(stop.accuracyM)} m` : 'Accuracy not reported'}${stop.bridgedSeconds > 0 ? ` · phone quiet for ${formatDuration(stop.bridgedSeconds)}` : ''}</div></div>`;
}

export function gapPopup(gap: Pick<DayAnalysis['gaps'][number], 'startAt' | 'endAt' | 'seconds' | 'distanceM'>): string {
  return `<div style="min-width:190px"><div style="font-weight:700;color:#b91c1c">No signal for ${formatDuration(gap.seconds)}</div>`
    + `<div style="margin-top:2px;font-size:13px">${nepalTimeLabel(gap.startAt)} – ${nepalTimeLabel(gap.endAt)} · ${(gap.distanceM / 1000).toFixed(1)} km apart</div>`
    + `<div style="margin-top:4px;color:#64748b;font-size:12px">The phone sent no position during this time, so this line only joins the last position before and the first after. It is not the route taken and is not counted in the kilometres.</div></div>`;
}

export interface RouteOptions {
  onStop?: (index: number) => void;
  /** Where a known store really is, when the caller knows: stops at it are pinned there instead of at the GPS centre of the stop. */
  placeAt?: (placeId: string) => { lat: number; lng: number } | undefined;
  /** The visit badge for a stop (for example from comparing check-ins with the GPS). */
  stateOf?: (stop: Stop) => StoreState | undefined;
  /** How the trips are coloured (default: each trip its own colour). */
  style?: RouteStyle;
  /** Look at one trip alone: the others fade. */
  focus?: number | null;
}

export interface RouteSummary {
  /** Kilometres drawn, and how many of them are on streets the day used more than once (overlap style only). */
  totalKm: number; repeatedKm: number;
  /** The first and last moment of the day's trips, for the time-of-day key. */
  startAt: string | null; endAt: string | null;
}

export function tripPopup(trip: Trip, extra = ''): string {
  const to = trip.from || trip.to ? `${escapeHtml(trip.from || 'Start')} → ${escapeHtml(trip.to || 'now')}` : '';
  return `<div style="min-width:200px"><div style="font-weight:700"><span style="display:inline-block;width:10px;height:10px;border-radius:9999px;background:${tripColor(trip.index)};margin-right:6px"></span>Trip ${trip.index + 1}<span style="font-weight:500;color:#64748b"> · ${TRIP_LABEL[trip.kind].toLowerCase()}</span></div>`
    + (to ? `<div style="margin-top:2px;font-size:13px">${to}</div>` : '')
    + `<div style="margin-top:2px;font-size:13px">${nepalTimeLabel(trip.startAt)} – ${trip.ongoing ? 'now' : nepalTimeLabel(trip.endAt)} · <b>${trip.km.toFixed(1)} km</b>${trip.road ? ' by road' : ''} · ${formatDuration(trip.seconds)}</div>`
    + (trip.avgSpeedKmh ? `<div style="color:#64748b;font-size:12px">average ${Math.round(trip.avgSpeedKmh)} km/h${trip.maxSpeedKmh ? `, up to ${Math.round(trip.maxSpeedKmh)}` : ''}</div>` : '')
    + (extra ? `<div style="margin-top:4px;font-size:12px;color:#0f172a">${extra}</div>` : '') + '</div>';
}

/**
 * The lines for one day's analysis, plus its stops: stops at a store or the office become numbered
 * store pins (so the map shows which store, with the right icon), other stops numbered dots.
 */
export function routeLayers(analysis: DayAnalysis, options: RouteOptions = {}): { lines: MapLine[]; markers: MapMarker[]; stores: MapStore[]; arrows: MapArrow[]; summary: RouteSummary } {
  const { onStop, placeAt, stateOf, style = 'TRIP', focus = null } = options;
  const faded = (trip: number) => focus != null && focus !== trip;
  const draw = (id: string, trip: number, points: LatLng[], color: string, weight: number, popup: string): MapLine => (
    { id, points, color, weight: focus === trip ? weight + 2 : weight, opacity: faded(trip) ? 0.2 : 0.95, casing: !faded(trip), popup });
  // A trip matched to the road network is drawn along the roads (one line per stretch of signal); any other trip along its GPS positions.
  const partsOf = (trip: Trip): LatLng[][] => (trip.road ? trip.road.paths : [trip.path]).filter((part) => part.length >= 2);
  const lines: MapLine[] = [];
  const summary: RouteSummary = { totalKm: 0, repeatedKm: 0, startAt: null, endAt: null };
  if (analysis.trips.length) {
    summary.startAt = analysis.trips.reduce((a, t) => (Date.parse(t.startAt) < Date.parse(a) ? t.startAt : a), analysis.trips[0].startAt);
    summary.endAt = analysis.trips.reduce((a, t) => (Date.parse(t.endAt) > Date.parse(a) ? t.endAt : a), analysis.trips[0].endAt);
  }
  if (style === 'OVERLAP' || style === 'TRIP') {
    let id = 0;
    const pieces = splitByOverlap(analysis.trips.flatMap((trip) => partsOf(trip).map((points) => ({ id: id++, trip: trip.index, points }))));
    const byIndex = new Map(analysis.trips.map((trip) => [trip.index, trip]));
    summary.totalKm = pieces.reduce((sum, piece) => sum + piece.lengthM, 0) / 1000;
    summary.repeatedKm = pieces.filter((piece) => piece.passes > 1).reduce((sum, piece) => sum + piece.lengthM, 0) / 1000;
    // Busy streets are drawn last, on top of quiet ones.
    const order = pieces.map((piece, n) => ({ piece, n })).sort((a, b) => a.piece.passes - b.piece.passes || a.n - b.n);
    for (const { piece, n } of order) {
      const trip = byIndex.get(piece.trip)!;
      const note = piece.passes === 1 ? 'Only this trip used this street today.'
        : `<b>Used ${piece.passes} times today</b>${piece.withTrips.length ? ` (also trip${piece.withTrips.length > 1 ? 's' : ''} ${piece.withTrips.map((i) => i + 1).join(', ')})` : ''}${piece.again ? ', and this trip came back along it' : ''}.`;
      if (style === 'OVERLAP') {
        const step = overlapStep(piece.passes);
        lines.push(draw(`trip-${piece.trip}-o${n}`, piece.trip, piece.points, step.color, step.weight, tripPopup(trip, note)));
        continue;
      }
      // Each trip in its own colour. Where trips share a street they take turns along it, like a barber's pole,
      // so you can see there is more than one and which.
      const sharing = [...new Set([piece.trip, ...piece.withTrips])].sort((a, b) => a - b).slice(0, 4);
      const line = draw(`trip-${piece.trip}-${n}`, piece.trip, piece.points, tripColor(piece.trip), 5, tripPopup(trip, note));
      if (sharing.length > 1 && sharing.includes(piece.trip)) { line.dash = stripeDash(sharing.indexOf(piece.trip), sharing.length, STRIPE_PX); line.butt = true; }
      lines.push(line);
    }
  } else if (style === 'TIME') {
    const from = summary.startAt ? Date.parse(summary.startAt) : 0, to = summary.endAt ? Date.parse(summary.endAt) : 0;
    const span = to - from;
    const at = (iso: string) => (span > 0 ? (Date.parse(iso) - from) / span : 0.5);
    for (const trip of analysis.trips) {
      timePieces(partsOf(trip), at(trip.startAt), at(trip.endAt)).forEach((piece, n) => lines.push(draw(`trip-${trip.index}-t${n}`, trip.index, piece.points, timeColor(piece.at), 5, tripPopup(trip))));
    }
    summary.totalKm = analysis.trips.reduce((sum, trip) => sum + partsOf(trip).reduce((a, part) => a + pathLengthM(part), 0), 0) / 1000;
  }
  // With one trip in focus it is drawn last, on top of the faded rest.
  if (focus != null) lines.sort((a, b) => Number(a.id.startsWith(`trip-${focus}-`)) - Number(b.id.startsWith(`trip-${focus}-`)));
  const arrows: MapArrow[] = [];
  for (const trip of analysis.trips) {
    if (focus != null && focus !== trip.index) continue;
    partsOf(trip).forEach((points, part) => arrowsAlong(points).forEach((arrow, n) => arrows.push({ id: `arrow-${trip.index}-${part}-${n}`, lat: arrow.lat, lng: arrow.lng, bearing: arrow.bearing, color: style === 'TRIP' ? tripColor(trip.index) : '#0f172a' })));
  }
  // A signal gap is drawn as a dashed straight line between the last fix before and the first after. It is a guess, not the route:
  // the phone sent nothing in between (tap it to see how long). A gap where the phone did not move is not drawn: there is nothing to show.
  for (const gap of analysis.gaps) {
    if (gap.distanceM < 150) continue;
    const a = Date.parse(gap.startAt) / 1000, b = Date.parse(gap.endAt) / 1000;
    const before = [...analysis.trace].reverse().find((p) => p[2] <= a);
    const after = analysis.trace.find((p) => p[2] >= b);
    if (before && after) lines.push({ id: `gap-${gap.startAt}`, points: [[before[0], before[1]], [after[0], after[1]]], color: '#dc2626', weight: 3, dash: '6 8', opacity: 0.8, popup: gapPopup(gap) });
  }
  const markers: MapMarker[] = [];
  const stores: MapStore[] = [];
  for (const stop of analysis.stops) {
    if (stop.place) {
      const at = placeAt?.(stop.place.id) ?? { lat: stop.lat, lng: stop.lng };
      stores.push({
        id: `stop-${stop.index}`, lat: at.lat, lng: at.lng, name: stop.place.name, kind: stop.place.kind, number: stop.index + 1,
        state: stateOf?.(stop), showLabel: true, emphasis: stop.ongoing, z: 200 + stop.index, popup: stopPopup(stop), onClick: onStop ? () => onStop(stop.index) : undefined,
      });
    } else {
      markers.push({
        id: `stop-${stop.index}`, lat: stop.lat, lng: stop.lng, size: 26, z: 200 + stop.index,
        html: stopMarkerHtml(stop.index + 1, PLACE_COLOR.NONE), popup: stopPopup(stop),
        title: `${stop.index + 1}. Stop`, onClick: onStop ? () => onStop(stop.index) : undefined,
      });
    }
  }
  return { lines, markers, stores, arrows, summary };
}

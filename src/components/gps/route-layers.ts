import type { DayAnalysis, Stop, TripKind } from '@/lib/gps-analysis';
import { formatDuration } from '@/lib/gps-analysis';
import { nepalTimeLabel } from '@/lib/attendance';
import { escapeHtml, type MapLine, type MapMarker, type MapStore, type StoreState } from './map-types';
import { PLACE_COLOR, stopMarkerHtml } from './staff-ui';

export const TRIP_COLOR: Record<TripKind, string> = { STORE_TO_STORE: '#2563eb', TO_STORE: '#0ea5e9', FROM_STORE: '#6366f1', OTHER: '#64748b' };
export const TRIP_LABEL: Record<TripKind, string> = { STORE_TO_STORE: 'Store to store', TO_STORE: 'On the way to a store', FROM_STORE: 'Leaving a store', OTHER: 'Other travel' };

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
}

/**
 * The lines for one day's analysis, plus its stops: stops at a store or the office become numbered
 * store pins (so the map shows which store, with the right icon), other stops numbered dots.
 */
export function routeLayers(analysis: DayAnalysis, options: RouteOptions = {}): { lines: MapLine[]; markers: MapMarker[]; stores: MapStore[] } {
  const { onStop, placeAt, stateOf } = options;
  // A trip matched to the road network is drawn along the roads (one line per stretch of signal); any other trip along its GPS positions.
  const lines: MapLine[] = analysis.trips.flatMap((trip) => (trip.road
    ? trip.road.paths.map((points, part) => ({ id: `trip-${trip.index}-${part}`, points, color: TRIP_COLOR[trip.kind], weight: 4, opacity: 0.9 }))
    : [{ id: `trip-${trip.index}`, points: trip.path, color: TRIP_COLOR[trip.kind], weight: 4, opacity: 0.9 }]));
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
  return { lines, markers, stores };
}

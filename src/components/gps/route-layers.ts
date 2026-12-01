import type { DayAnalysis, Stop, TripKind } from '@/lib/gps-analysis';
import { formatDuration } from '@/lib/gps-analysis';
import { nepalTimeLabel } from '@/lib/attendance';
import { escapeHtml, type MapLine, type MapMarker } from './map-types';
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

/** The lines and numbered stop markers for one day's analysis. */
export function routeLayers(analysis: DayAnalysis, onStop?: (index: number) => void): { lines: MapLine[]; markers: MapMarker[] } {
  const lines: MapLine[] = analysis.trips.map((trip) => ({ id: `trip-${trip.index}`, points: trip.road?.path ?? trip.path, color: TRIP_COLOR[trip.kind], weight: 4, opacity: 0.9 }));
  // A signal gap is drawn as a dashed straight line between the last fix before and the first after.
  for (const gap of analysis.gaps) {
    const a = Date.parse(gap.startAt) / 1000, b = Date.parse(gap.endAt) / 1000;
    const before = [...analysis.trace].reverse().find((p) => p[2] <= a);
    const after = analysis.trace.find((p) => p[2] >= b);
    if (before && after) lines.push({ id: `gap-${gap.startAt}`, points: [[before[0], before[1]], [after[0], after[1]]], color: '#dc2626', weight: 3, dash: '6 8', opacity: 0.8 });
  }
  const markers: MapMarker[] = analysis.stops.map((stop) => ({
    id: `stop-${stop.index}`, lat: stop.lat, lng: stop.lng, size: 26, z: 200 + stop.index,
    html: stopMarkerHtml(stop.index + 1, PLACE_COLOR[stop.place?.kind ?? 'NONE']), popup: stopPopup(stop),
    title: `${stop.index + 1}. ${stop.place?.name || 'Stop'}`, onClick: onStop ? () => onStop(stop.index) : undefined,
  }));
  return { lines, markers };
}

/** The popup shown when a store, branch or distributor pin is tapped on the live map. Plain strings, so it can be tested. */
import { CHANNEL_LABEL, type MapPlace } from '@/lib/map-filter';
import { escapeHtml } from './map-types';
import { PLACE_COLOR } from './store-icons';

export function placePopupHtml(place: MapPlace, beats: { name: string; days: string }[]): string {
  const row = (text: string) => `<div style="margin-top:3px;font-size:12px;color:#475569">${text}</div>`;
  return `<div style="min-width:180px"><div style="font-weight:700">${escapeHtml(place.name)}</div>`
    + `<div style="margin-top:2px;font-size:12px;color:#64748b"><span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:${PLACE_COLOR[place.kind]};margin-right:5px"></span>${CHANNEL_LABEL[place.channel]}${place.area ? ` · ${escapeHtml(place.area)}` : ''}</div>`
    + (place.parentName ? row(`${place.channel === 'OUTLET' ? 'Outlet of' : place.channel === 'DISTRIBUTOR' ? 'Supplied by' : 'Inside'} <strong>${escapeHtml(place.parentName)}</strong>`) : '')
    + (beats.length ? row(`On the beat of ${beats.map((b) => `<strong>${escapeHtml(b.name)}</strong> (${escapeHtml(b.days)})`).join(', ')}`) : '')
    + '</div>';
}

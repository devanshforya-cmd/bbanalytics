/**
 * The pictures for stores on the map: a teardrop pin whose tip is the exact spot, a glyph that says
 * what kind of place it is, a small badge for how the visit went, and a count bubble for pins that
 * would overlap. Plain strings (no Leaflet), so they can be tested and rendered anywhere.
 */
import type { PlaceKind } from '@/lib/gps-analysis';
import { escapeHtml, type StoreState } from './map-types';

export const PLACE_COLOR: Record<PlaceKind | 'NONE', string> = { RETAILER: '#059669', BRANCH: '#0d9488', DISTRIBUTOR: '#7c3aed', OFFICE: '#4f46e5', NONE: '#d97706' };
export const KIND_LABEL: Record<PlaceKind, string> = { RETAILER: 'Retailer', BRANCH: 'Branch', DISTRIBUTOR: 'Distributor', OFFICE: 'Office' };

/** 24 x 24 line drawings, drawn white on the pin. */
const GLYPH: Record<PlaceKind, string> = {
  RETAILER: '<path d="M3.5 9.5 5 4h14l1.5 5.5"/><path d="M3.5 9.5a2.8 2.8 0 0 0 5.5 0 2.8 2.8 0 0 0 6 0 2.8 2.8 0 0 0 5.5 0"/><path d="M5 12.5V20h14v-7.5"/><path d="M10 20v-4.5h4V20"/>',
  BRANCH: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  DISTRIBUTOR: '<path d="M2.5 6.5h11V16h-11z"/><path d="M13.5 9.5h4l3 3.2V16h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
  OFFICE: '<path d="M6 21V4h9v17"/><path d="M15 9h4v12"/><path d="M4 21h16"/><path d="M9 8h3M9 12h3M9 16h3"/>',
};

export const STATE_COLOR: Record<StoreState, string> = { VISITED: '#16a34a', UNLOGGED: '#2563eb', MISMATCH: '#f59e0b', PENDING: '#64748b', MISSED: '#dc2626' };
export const STATE_MARK: Record<StoreState, string> = { VISITED: '✓', UNLOGGED: '?', MISMATCH: '!', PENDING: '…', MISSED: '×' };
export const STATE_TEXT: Record<StoreState, string> = {
  VISITED: 'Visited: checked in and the GPS agrees',
  UNLOGGED: 'GPS stopped here, but no check-in was logged',
  MISMATCH: 'Checked in, but the GPS never stopped here',
  PENDING: 'Planned, not reached yet',
  MISSED: 'Skipped or not visited',
};

const glyph = (kind: PlaceKind, size: number, extra = '') =>
  `<svg ${extra} width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GLYPH[kind]}</svg>`;

export interface StorePinOptions {
  kind: PlaceKind; state?: StoreState; number?: number;
  /** The name, drawn under the pin. */
  label?: string; showLabel?: boolean; emphasis?: boolean;
}

/** Pin size in pixels; Leaflet anchors the tip (bottom centre) on the coordinate. */
export const PIN = { width: 34, height: 44, anchorX: 17, anchorY: 43 } as const;

export function storePinHtml(options: StorePinOptions): string {
  const color = PLACE_COLOR[options.kind];
  const badge = options.state ? `<span class="bb-store-state" style="background:${STATE_COLOR[options.state]}" title="${escapeHtml(STATE_TEXT[options.state])}">${STATE_MARK[options.state]}</span>` : '';
  const number = options.number != null ? `<span class="bb-store-num">${Math.max(0, Math.floor(options.number))}</span>` : '';
  const label = options.label ? `<span class="bb-store-label" style="border-left-color:${color}">${escapeHtml(options.label)}</span>` : '';
  return `<div class="bb-store-pin" data-label="${options.showLabel || options.emphasis ? 'always' : 'zoom'}" data-emph="${options.emphasis ? 1 : 0}">`
    + `<svg width="${PIN.width}" height="${PIN.height}" viewBox="0 0 34 44" aria-hidden="true">`
    + `<path d="M17 1C8.7 1 2 7.7 2 16c0 11 15 26 15 26s15-15 15-26C32 7.7 25.3 1 17 1z" fill="${color}" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>`
    + `${glyph(options.kind, 16, 'x="9" y="8"')}</svg>${badge}${number}${label}</div>`;
}

/** Diameter of the count bubble: grows slowly with the number of stores in it. */
export function clusterSize(count: number): number { return Math.round(Math.min(54, 34 + Math.log2(Math.max(1, count)) * 5)); }

/** A small arrow showing which way a route goes. White with a coloured edge, so it reads on any line colour. */
export function arrowHtml(bearing: number, color: string): string {
  const safe = /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#0f172a';
  const turn = Number.isFinite(bearing) ? Math.round(bearing) : 0;
  return `<div style="width:16px;height:16px;transform:rotate(${turn}deg)"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5 L13 13 L8 10.2 L3 13 Z" fill="#ffffff" stroke="${safe}" stroke-width="1.6" stroke-linejoin="round"/></svg></div>`;
}

/** A round count bubble for several overlapping stores; coloured by the most common kind among them. */
export function clusterHtml(count: number, kind: PlaceKind): string {
  const size = clusterSize(count);
  return `<div class="bb-store-cluster" style="width:${size}px;height:${size}px;background:${PLACE_COLOR[kind]};box-shadow:0 0 0 5px ${PLACE_COLOR[kind]}33,0 2px 6px rgba(15,23,42,.45)">${count}</div>`;
}

/** A small round chip with the glyph, for legends and lists. */
export function kindChipHtml(kind: PlaceKind, size = 20): string {
  return `<span style="display:inline-flex;width:${size}px;height:${size}px;align-items:center;justify-content:center;border-radius:9999px;background:${PLACE_COLOR[kind]}">${glyph(kind, Math.round(size * 0.65))}</span>`;
}

export function storePopupHtml(store: { name: string; kind: PlaceKind; state?: StoreState; number?: number }): string {
  return `<div style="min-width:170px"><div style="font-weight:700">${store.number != null ? `${Math.floor(store.number)}. ` : ''}${escapeHtml(store.name)}</div>`
    + `<div style="margin-top:2px;font-size:12px;color:#64748b"><span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:${PLACE_COLOR[store.kind]};margin-right:5px"></span>${KIND_LABEL[store.kind]}</div>`
    + (store.state ? `<div style="margin-top:4px;font-size:12px;color:${STATE_COLOR[store.state]};font-weight:600">${escapeHtml(STATE_TEXT[store.state])}</div>` : '')
    + '</div>';
}

/** The popup for a pile of stores pinned at the same spot. */
export function stackPopupHtml(stores: { name: string; kind: PlaceKind }[]): string {
  const rows = stores.slice(0, 12).map((store) => `<div style="display:flex;align-items:center;gap:6px;margin-top:3px;font-size:13px"><span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:${PLACE_COLOR[store.kind]};flex:none"></span>${escapeHtml(store.name)}</div>`).join('');
  return `<div style="min-width:180px"><div style="font-weight:700">${stores.length} places pinned at this spot</div>${rows}${stores.length > 12 ? `<div style="margin-top:3px;font-size:12px;color:#64748b">and ${stores.length - 12} more</div>` : ''}</div>`;
}

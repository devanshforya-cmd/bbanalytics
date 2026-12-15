/** Map layer shapes and helpers that do not touch Leaflet, so server rendering can import them. */
import type { PlaceKind } from '@/lib/gps-analysis';

export interface MapMarker { id: string; lat: number; lng: number; html: string; size?: number; popup?: string; title?: string; z?: number; onClick?: () => void }
export interface MapLine {
  id: string; points: [number, number][]; color: string; weight?: number; dash?: string; opacity?: number;
  /** HTML shown when the line is tapped. */ popup?: string;
  /** A white edge under the line, so a coloured route stands out from the street map and from the routes beside it. */
  casing?: boolean;
  /** Flat line ends, for stripes (round ends would join the dashes into a solid line). */
  butt?: boolean;
}
/** A small arrow on a route showing which way it goes. Decorative: it takes no clicks and no keyboard focus. */
export interface MapArrow { id: string; lat: number; lng: number; /** Compass degrees, 0 = north. */ bearing: number; color: string }
export interface MapCircle { id: string; lat: number; lng: number; radius: number; color: string; fill?: number; dash?: string }
/**
 * How a store stands for the day, shown as a small badge on its pin:
 * VISITED = checked in and the GPS agrees; UNLOGGED = the GPS was there but nobody checked in (or it was not planned);
 * MISMATCH = checked in but the GPS never stopped there; PENDING = planned, not reached yet; MISSED = skipped or never visited.
 */
export type StoreState = 'VISITED' | 'UNLOGGED' | 'MISMATCH' | 'PENDING' | 'MISSED';

/** A store, branch, distributor or the office, drawn as an icon pin (and merged into a count bubble when pins would overlap). */
export interface MapStore {
  id: string; lat: number; lng: number; name: string; kind: PlaceKind;
  state?: StoreState;
  /** Order of the stop in the day's route; shown as a small number on the pin. */
  number?: number;
  /** Always show the name under the pin (otherwise only when zoomed in). */
  showLabel?: boolean;
  /** Bigger pin with the name always shown: where someone is right now. */
  emphasis?: boolean;
  popup?: string; z?: number; onClick?: () => void;
}

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

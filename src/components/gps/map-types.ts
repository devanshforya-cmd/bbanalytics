/** Map layer shapes and helpers that do not touch Leaflet, so server rendering can import them. */
export interface MapMarker { id: string; lat: number; lng: number; html: string; size?: number; popup?: string; title?: string; z?: number; onClick?: () => void }
export interface MapLine { id: string; points: [number, number][]; color: string; weight?: number; dash?: string; opacity?: number }
export interface MapCircle { id: string; lat: number; lng: number; radius: number; color: string; fill?: number; dash?: string }
export interface MapDot { id: string; lat: number; lng: number; label: string; color?: string }

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

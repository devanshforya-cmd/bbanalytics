/**
 * Which pinned store a person is at: the nearest store within reach of their position. Used on the
 * live map so the office sees "at B.K Marketing" without the rider doing anything.
 */
export interface PinnedStore { id: string; name: string; lat: number; lng: number; kind: 'RETAILER' | 'BRANCH' | 'DISTRIBUTOR' }

export function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Stores with a real pin. (0, 0) means "no pin". */
export function pinnedStores(retailers: { id: string; name: string; lat?: number; lng?: number }[], branches: { id: string; name: string; lat?: number; lng?: number }[], distributors: { id: string; name: string; lat?: number; lng?: number }[]): PinnedStore[] {
  const ok = (s: { lat?: number; lng?: number }) => typeof s.lat === 'number' && typeof s.lng === 'number' && Number.isFinite(s.lat) && Number.isFinite(s.lng) && !(s.lat === 0 && s.lng === 0);
  return [
    ...retailers.filter(ok).map((s) => ({ id: s.id, name: s.name, lat: s.lat!, lng: s.lng!, kind: 'RETAILER' as const })),
    ...branches.filter(ok).map((s) => ({ id: s.id, name: s.name, lat: s.lat!, lng: s.lng!, kind: 'BRANCH' as const })),
    ...distributors.filter(ok).map((s) => ({ id: s.id, name: s.name, lat: s.lat!, lng: s.lng!, kind: 'DISTRIBUTOR' as const })),
  ];
}

/** The store someone is at: nearest pinned store within `reach` metres (default 150). */
export function storeAt(position: { lat: number; lng: number }, stores: PinnedStore[], reach = 150): { store: PinnedStore; distance: number } | null {
  let best: { store: PinnedStore; distance: number } | null = null;
  for (const store of stores) {
    const distance = metres(position, store);
    if (distance <= reach && (!best || distance < best.distance)) best = { store, distance };
  }
  return best;
}

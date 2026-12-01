/**
 * Groups map points that would sit on top of each other on screen, so zooming out shows a count
 * bubble instead of a pile of overlapping pins. Works in screen pixels (Web Mercator) so the same
 * rule holds at every zoom. Pure and deterministic: points are processed in id order, so a
 * refresh does not shuffle which bubble a store belongs to.
 */
export interface ClusterPoint { id: string; lat: number; lng: number }
export interface Cluster<T extends ClusterPoint> { lat: number; lng: number; items: T[] }

const TILE = 256;

/** Web Mercator pixel position of a coordinate at a zoom level. */
export function project(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = TILE * 2 ** zoom;
  const sin = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * scale, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale };
}

/**
 * Pixels within which pins are merged. Pins are about 34 px wide, so 30 px merges exactly the ones
 * that would overlap; zoomed far out a wider reach keeps the map readable; zoomed right in only
 * stores pinned at (almost) the same spot are stacked.
 */
export function clusterRadius(zoom: number): number {
  if (zoom >= 17) return 12;
  if (zoom >= 12) return 30;
  return 44;
}

export function clusterPoints<T extends ClusterPoint>(points: T[], zoom: number, radiusPx = clusterRadius(zoom)): Cluster<T>[] {
  const groups: { x: number; y: number; items: T[] }[] = [];
  for (const point of [...points].sort((a, b) => a.id.localeCompare(b.id))) {
    const { x, y } = project(point.lat, point.lng, zoom);
    let home: (typeof groups)[number] | null = null;
    let best = radiusPx;
    for (const group of groups) {
      const distance = Math.hypot(group.x - x, group.y - y);
      if (distance <= best) { best = distance; home = group; }
    }
    if (home) {
      home.items.push(point);
      home.x += (x - home.x) / home.items.length;
      home.y += (y - home.y) / home.items.length;
    } else groups.push({ x, y, items: [point] });
  }
  // Report each group at the average of its members' real coordinates, not of the pixels.
  return groups.map((group) => ({
    lat: group.items.reduce((sum, item) => sum + item.lat, 0) / group.items.length,
    lng: group.items.reduce((sum, item) => sum + item.lng, 0) / group.items.length,
    items: group.items,
  }));
}

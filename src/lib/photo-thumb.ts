/**
 * Photos are filed in Drive and opened through /api/drive/files/<id>. A grid of small tiles should
 * not download every full photo, so the same link takes ?w=<width> to get a small copy of it.
 * Server and browser share these helpers so they agree on which widths exist.
 */

/** The widths a small copy can have. Anything else is rounded up to the next one. */
export const THUMB_WIDTHS = [320, 640, 960] as const;
export type ThumbWidth = typeof THUMB_WIDTHS[number];

/** The width to serve for a ?w= value, or null when the full photo is wanted. */
export function thumbWidthFor(value: string | null | undefined): ThumbWidth | null {
  if (value === null || value === undefined || value === '') return null;
  const wanted = Number(value);
  if (!Number.isFinite(wanted) || wanted <= 0) return null;
  return THUMB_WIDTHS.find((width) => wanted <= width) ?? THUMB_WIDTHS[THUMB_WIDTHS.length - 1];
}

/** A plain app photo link, with nothing after the id (no ?download=1, no ?retry=1). */
const PLAIN_PHOTO_LINK = /^(?:https?:\/\/[^/]+)?\/api\/drive\/files\/[A-Za-z0-9_-]{10,200}$/;

/** The small copy of a saved photo for tiles. Other links (inline data, other sites, downloads) are left as they are. */
export function photoThumbUrl(url: string, width: ThumbWidth = 640): string {
  return PLAIN_PHOTO_LINK.test(url) ? `${url}?w=${width}` : url;
}

const prefetched = new Set<string>();

/**
 * Start downloading a photo before it is opened, so it is in the browser cache by the time someone
 * taps it. Safe to call again and again for the same link.
 */
export function prefetchPhoto(url: string | null | undefined): void {
  if (!url || typeof window === 'undefined' || prefetched.has(url) || /^(data|blob):/i.test(url)) return;
  prefetched.add(url);
  const image = new window.Image();
  image.decoding = 'async';
  image.onerror = () => { prefetched.delete(url); };
  image.src = url;
}

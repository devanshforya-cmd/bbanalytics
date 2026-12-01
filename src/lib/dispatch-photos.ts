/**
 * The photos of a signed challan. A rider can take up to two at the store (the challan can run to two
 * pages, or one photo can miss a corner). They are kept as a list, and the first is also kept in the older
 * single `documentUrl` field so exports, other screens and older phones that only know that field still work.
 */

/** How many photos the rider may attach when marking an order delivered. */
export const DELIVERY_PHOTO_LIMIT = 2;

type WithChallanPhotos = { documentUrl?: string | null; documentUrls?: (string | null | undefined)[] | null };

const clean = (urls: (string | null | undefined)[]) => {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const url of urls) {
    const value = String(url || '').trim();
    if (value && !seen.has(value)) { seen.add(value); list.push(value); }
  }
  return list;
};

/** Every challan photo on an order, once each, the main one first. */
export function dispatchPhotos(dispatch?: WithChallanPhotos | null): string[] {
  if (!dispatch) return [];
  return clean([dispatch.documentUrl, ...(Array.isArray(dispatch.documentUrls) ? dispatch.documentUrls : [])]);
}

/** What to save for the photos a rider attached: the list (capped) and the main photo. */
export function challanPhotoFields(urls: string | (string | null | undefined)[] | undefined | null, limit = DELIVERY_PHOTO_LIMIT): { documentUrl?: string; documentUrls?: string[] } {
  const list = clean(Array.isArray(urls) ? urls : [urls]).slice(0, limit);
  return list.length ? { documentUrl: list[0], documentUrls: list } : {};
}

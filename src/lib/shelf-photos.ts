/** Most photos a shelf visit can hold on each side: 15 before arranging and 15 after. */
export const SHELF_PHOTO_LIMIT = 15;

/** A list of shelf photos held to the limit. Anything past the limit is dropped, newest last. */
export function limitShelfPhotos<T>(photos: readonly T[] | undefined | null, limit = SHELF_PHOTO_LIMIT): T[] {
  return Array.isArray(photos) ? photos.slice(0, limit) : [];
}

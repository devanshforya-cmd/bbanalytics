/**
 * How a photo saved to Google Drive is named and filed, so a file can be recognised without opening it:
 *   <Store>_<date>_<time>_<Rider>.jpg      e.g. Shree_Pharmacy_Kalanki_2026-12-06_14-35-07_Ramesh_Thapa.jpg
 * Date and time are Nepal time, from when the photo was taken. Photos with no store (online orders,
 * reviews) start with the kind of photo instead.
 *
 * A photo taken with no signal stays on its record as image data. It carries the store, the moment it was
 * taken and who took it inside the data link itself, so the hourly job can still name it properly later:
 *   data:image/jpeg;bbstore=Shree%20Pharmacy;bbat=1796559307000;bbby=Ramesh%20Thapa;base64,....
 * Browsers ignore the extra parameters, so such a photo still shows as before.
 */

export interface PhotoStamp { store?: string; at?: number; by?: string }

const NEPAL_OFFSET_MS = 345 * 60_000;
/** A photo's own time is trusted only when it is recent and not in the future; otherwise "now" is used. */
const MAX_AGE_MS = 45 * 24 * 3600_000;
const MAX_AHEAD_MS = 10 * 60_000;

/** Nepal-time date (YYYY-MM-DD) and time (HH-MM-SS) of a moment. */
export function nepalParts(ms: number): { date: string; time: string } {
  const iso = new Date(ms + NEPAL_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 19).replace(/:/g, '-') };
}

/** The moment a photo was taken: what the sender said if it is believable, otherwise now. */
export function trustedCaptureTime(value: unknown, now = Date.now()): number {
  const ms = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? (/^\d{10,}$/.test(value.trim()) ? Number(value) : Date.parse(value)) : NaN;
  return Number.isFinite(ms) && ms <= now + MAX_AHEAD_MS && ms >= now - MAX_AGE_MS ? Math.min(ms, now) : now;
}

/** A piece of a file name: letters (any script, with their vowel marks) and digits kept, everything else becomes one underscore. */
export function namePart(text: unknown, max = 40): string {
  const cleaned = String(text ?? '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '');
  return cleaned.length > max ? cleaned.slice(0, max).replace(/_+$/, '') : cleaned;
}

/** A store's folder name in Drive: readable, with the characters Drive and paths dislike taken out. */
export function folderName(text: unknown): string {
  return String(text ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f/\\]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).trim();
}

/** `exact`: the time is already known to be right (read from a saved record), so it is used as it is. */
export function photoFileName(input: { store?: string; label?: string; at?: number; rider?: string; ext: string; index?: number; exact?: boolean }): string {
  const { date, time } = nepalParts(input.exact && Number.isFinite(input.at) ? input.at! : trustedCaptureTime(input.at));
  const lead = namePart(input.store) || namePart(input.label) || 'Photo';
  const parts = [lead, date, time, namePart(input.rider), input.index && input.index > 1 ? String(input.index) : ''].filter(Boolean);
  return `${parts.join('_')}.${input.ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin'}`;
}

/** Put the store, time and person into a photo's data link (see the top of this file). */
export function withPhotoStamp(dataUrl: string, stamp: PhotoStamp): string {
  const params = [stamp.store ? `bbstore=${encodeURIComponent(folderName(stamp.store))}` : '', stamp.at ? `bbat=${Math.round(stamp.at)}` : '', stamp.by ? `bbby=${encodeURIComponent(folderName(stamp.by))}` : '']
    .filter(Boolean).join(';');
  return params ? dataUrl.replace(/;base64,/, `;${params};base64,`) : dataUrl;
}

/** Split a photo's data link into its type, the stamp it carries and its base64 content. */
export function splitInlineFile(dataUrl: string): { mimeType: string; stamp: PhotoStamp; base64: string } | null {
  const match = /^data:([^;,]+)((?:;[a-z]+=[^;,]*)*);base64,([\s\S]*)$/i.exec(dataUrl);
  if (!match) return null;
  const params = Object.fromEntries(match[2].split(';').filter(Boolean).map((pair) => { const at = pair.indexOf('='); return [pair.slice(0, at).toLowerCase(), pair.slice(at + 1)]; }));
  const decode = (value?: string) => { try { return value ? decodeURIComponent(value) : undefined; } catch { return undefined; } };
  const at = Number(params.bbat);
  const store = decode(params.bbstore); const by = decode(params.bbby);
  return { mimeType: match[1], base64: match[3], stamp: { ...(store ? { store } : {}), ...(by ? { by } : {}), ...(Number.isFinite(at) && at > 0 ? { at } : {}) } };
}

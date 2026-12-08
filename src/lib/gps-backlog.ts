import { validGpsCoordinates, type GpsFix } from './gps-validation';

/**
 * The browser tracker's backlog. A phone in a weak-signal area keeps getting positions but cannot always
 * upload them; the single "latest fix, good for two minutes" the tracker used to keep lost the whole
 * stretch and the map drew a straight dotted line across it. Now every fix is kept on the phone until
 * the server has confirmed it, then sent in batches, oldest first.
 */
export const BACKLOG_MIN_SPACING_MS = 10000;
/** About eight hours at one fix every 20 seconds. */
export const BACKLOG_MAX = 1500;
/** The server takes fixes up to this old (the trail is what stops and kilometres are worked out from). */
export const BACKLOG_MAX_AGE_MS = 24 * 3600 * 1000;
/** A fix may be at most this far ahead of the server's clock. */
export const BACKLOG_MAX_FUTURE_MS = 120000;
export const BACKLOG_BATCH = 100;

const timeOf = (fix: GpsFix) => Date.parse(fix.capturedAt);

/** A fix the server will accept into the trail: real coordinates, a real time inside the window, a sane accuracy. */
export function validBacklogFix(fix: unknown, now = Date.now()): fix is GpsFix {
  if (!fix || typeof fix !== 'object') return false;
  const { lat, lng, capturedAt, accuracy } = fix as Record<string, unknown>;
  if (!validGpsCoordinates(lat, lng) || typeof capturedAt !== 'string') return false;
  const at = Date.parse(capturedAt);
  if (!Number.isFinite(at) || at > now + BACKLOG_MAX_FUTURE_MS || at < now - BACKLOG_MAX_AGE_MS) return false;
  return accuracy === undefined || (typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 100000);
}

/** Drops fixes that are too old, then the oldest ones beyond the cap. */
export function pruneBacklog(list: readonly GpsFix[], now = Date.now()): GpsFix[] {
  const fresh = list.filter((fix) => validBacklogFix(fix, now));
  return fresh.length > BACKLOG_MAX ? fresh.slice(fresh.length - BACKLOG_MAX) : fresh;
}

/** Adds a fix, keeping time order and at least BACKLOG_MIN_SPACING_MS between kept fixes. A repeat of a time already held is ignored. */
export function addToBacklog(list: readonly GpsFix[], fix: GpsFix, now = Date.now()): GpsFix[] {
  const kept = pruneBacklog(list, now);
  if (!validBacklogFix(fix, now)) return kept;
  const at = timeOf(fix);
  if (kept.some((held) => timeOf(held) === at)) return kept;
  const last = kept[kept.length - 1];
  if (last && at - timeOf(last) < BACKLOG_MIN_SPACING_MS && at >= timeOf(last)) return kept;
  const next = [...kept, { lat: fix.lat, lng: fix.lng, capturedAt: fix.capturedAt, ...(fix.accuracy !== undefined ? { accuracy: fix.accuracy } : {}) }];
  next.sort((a, b) => timeOf(a) - timeOf(b));
  return next.length > BACKLOG_MAX ? next.slice(next.length - BACKLOG_MAX) : next;
}

/** The next fixes to send: the oldest first, so the trail fills in order. */
export function nextBatch(list: readonly GpsFix[], size = BACKLOG_BATCH): GpsFix[] {
  return list.slice(0, size);
}

/** What is left once the server has confirmed `sent` (matched by time, so fixes added meanwhile stay). */
export function withoutSent(list: readonly GpsFix[], sent: readonly GpsFix[]): GpsFix[] {
  const done = new Set(sent.map((fix) => fix.capturedAt));
  return list.filter((fix) => !done.has(fix.capturedAt));
}

/** The server's side: what a request's `fixes` holds. Invalid entries are counted, not trusted. Oldest first, no repeats. */
export function parseBacklogBody(value: unknown, now = Date.now(), limit = BACKLOG_BATCH): { fixes: GpsFix[]; rejected: number } {
  if (!Array.isArray(value)) return { fixes: [], rejected: 0 };
  const seen = new Set<string>();
  const fixes: GpsFix[] = [];
  let rejected = 0;
  for (const entry of value.slice(0, limit)) {
    if (!validBacklogFix(entry, now)) { rejected++; continue; }
    if (seen.has(entry.capturedAt)) continue;
    seen.add(entry.capturedAt);
    fixes.push({ lat: entry.lat, lng: entry.lng, capturedAt: entry.capturedAt, ...(typeof entry.accuracy === 'number' ? { accuracy: entry.accuracy } : {}) });
  }
  rejected += Math.max(0, value.length - limit);
  fixes.sort((a, b) => timeOf(a) - timeOf(b));
  return { fixes, rejected };
}

/**
 * The browser's fixes are only a stand-in for the phone app. Those within `windowMs` of a phone-app
 * report are left out, so the trail does not carry two noisy streams of the same journey.
 */
export function withoutPhoneAppOverlap(fixes: readonly GpsFix[], phoneAppTimes: readonly number[], windowMs = 120000): GpsFix[] {
  if (!phoneAppTimes.length) return [...fixes];
  const times = [...phoneAppTimes].sort((a, b) => a - b);
  return fixes.filter((fix) => {
    const at = timeOf(fix);
    let low = 0, high = times.length - 1, nearest = Infinity;
    while (low <= high) {
      const mid = (low + high) >> 1;
      nearest = Math.min(nearest, Math.abs(times[mid] - at));
      if (times[mid] < at) low = mid + 1; else high = mid - 1;
    }
    for (const index of [low - 1, low]) if (times[index] !== undefined) nearest = Math.min(nearest, Math.abs(times[index] - at));
    return nearest >= windowMs;
  });
}

/**
 * OwnTracks (https://owntracks.org) is the phone app that keeps reporting position in the
 * background, with the screen off and the phone in a pocket. This file is the small piece of
 * the OwnTracks protocol the server needs: reading its JSON location message and building the
 * one-tap configuration link. Pure, so it is easy to test.
 */
import { validGpsCoordinates, type GpsFix } from './gps-validation';

export interface OwnTracksFix extends GpsFix {
  speedKmh?: number;
  batteryLevel?: number;
  /** What made the phone send it (OwnTracks `t`): p ping, c circular, b beacon, r report, u manual, t timer, v iOS visit/significant. */
  trigger?: string;
  /** Connection (OwnTracks `conn`): w wifi, m mobile, o offline. */
  conn?: string;
}

/** Oldest queued fix accepted. A phone with no signal for a day should not lose its trail. */
export const OWNTRACKS_MAX_AGE_MS = 3 * 86400000;
/** Cheapest way to stop a phone's wrong clock from writing into the future. */
export const OWNTRACKS_MAX_FUTURE_MS = 120000;

export type OwnTracksResult = { kind: 'fix'; fix: OwnTracksFix } | { kind: 'ignored' } | { kind: 'invalid'; reason: string };

/** One OwnTracks message → a fix, "not a location" (ignored), or invalid. */
export function parseOwnTracksMessage(message: unknown, now = Date.now()): OwnTracksResult {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return { kind: 'invalid', reason: 'Not an object' };
  const m = message as Record<string, unknown>;
  if (m._type !== 'location') return { kind: 'ignored' };
  const { lat, lon: lng } = m;
  if (typeof lat !== 'number' || typeof lng !== 'number' || !validGpsCoordinates(lat, lng)) return { kind: 'invalid', reason: 'Valid coordinates are required' };
  if (typeof m.tst !== 'number' || !Number.isFinite(m.tst)) return { kind: 'invalid', reason: 'Position timestamp is required' };
  const at = m.tst < 1e12 ? m.tst * 1000 : m.tst;
  if (at > now + OWNTRACKS_MAX_FUTURE_MS || at < now - OWNTRACKS_MAX_AGE_MS) return { kind: 'invalid', reason: 'Position timestamp is outside the accepted window' };
  const number = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined;
  const text = (value: unknown) => typeof value === 'string' && /^[a-z]$/.test(value) ? value : undefined;
  const accuracy = number(m.acc, 0, 100000);
  // A vertical-only error or a negative speed ("unknown" on iOS) is not a value.
  const speed = number(m.vel, 0, 400);
  const battery = number(m.batt, 0, 100);
  return {
    kind: 'fix',
    fix: {
      lat, lng, capturedAt: new Date(at).toISOString(),
      ...(accuracy !== undefined ? { accuracy } : {}),
      ...(speed !== undefined ? { speedKmh: speed } : {}),
      ...(battery !== undefined ? { batteryLevel: battery } : {}),
      ...(text(m.t) ? { trigger: text(m.t) } : {}),
      ...(text(m.conn) ? { conn: text(m.conn) } : {}),
    },
  };
}

/** The OwnTracks settings that suit a field rep: keeps tracking in a pocket without flattening the battery. */
export function ownTracksConfiguration(input: { url: string; username: string; password: string; trackerId: string }) {
  return {
    _type: 'configuration',
    // 3 = HTTP: every fix is POSTed to our server, and queued by the app when there is no signal.
    mode: 3,
    url: input.url,
    auth: true,
    username: input.username,
    password: input.password,
    deviceId: 'phone',
    tid: input.trackerId,
    // Move mode: continuous tracking, not one fix every 15 minutes.
    monitoring: 2,
    locatorInterval: 60,
    locatorDisplacement: 25,
    locatorPriority: 3,
    moveModeLocatorInterval: 30,
    // Do not send a fix worse than 100 m; the office would only see a wandering dot.
    ignoreInaccurateLocations: 100,
    ignoreStaleLocations: 1,
    extendedData: true,
  };
}

/** "Ramesh Kumar" → "RK" (OwnTracks tracker ids are two characters). */
export function trackerId(fullName: string): string {
  const letters = fullName.split(/\s+/).map((part) => part.replace(/[^A-Za-z0-9]/g, '')[0]).filter(Boolean).join('').toUpperCase();
  return (letters + 'XX').slice(0, 2);
}

/** Tapping this on the phone opens OwnTracks and imports the settings in one step. */
export function ownTracksLink(configuration: object): string {
  const json = JSON.stringify(configuration);
  const base64 = typeof Buffer !== 'undefined' ? Buffer.from(json, 'utf8').toString('base64') : btoa(unescape(encodeURIComponent(json)));
  return `owntracks:///config?inline=${encodeURIComponent(base64)}`;
}

/** Basic auth as OwnTracks sends it: the username is the user id and the password is the token. */
export function identifierFromBasicAuth(header: string | null): string {
  const match = /^Basic\s+([A-Za-z0-9+/=_-]+)$/i.exec(header || '');
  if (!match) return '';
  let decoded = '';
  try { decoded = Buffer.from(match[1], 'base64').toString('utf8'); } catch { return ''; }
  const colon = decoded.indexOf(':');
  return colon < 1 ? '' : `${decoded.slice(0, colon)}.${decoded.slice(colon + 1)}`;
}

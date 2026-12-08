import { StaffLiveLocation, StaffLiveStatus } from '../types';
import { db } from './db-service';
import { freshGpsFix, validGpsCoordinates, type GpsFix } from '../gps-validation';
import { addToBacklog, nextBatch, pruneBacklog, withoutSent } from '../gps-backlog';

export interface GpsPingRecord {
  id?: string;
  officer_id: string;
  officer_name?: string;
  lat: number;
  lng: number;
  status?: string;
  current_store_name?: string | null;
  battery_level?: number | null;
  created_at?: string;
}

const pendingKey = (userId: string) => `bb_gps_latest_v1_${userId}`;

export function clearPendingGps(userId: string) {
  if (typeof window !== 'undefined') localStorage.removeItem(pendingKey(userId));
}

export async function retryPendingGps(userId: string): Promise<boolean> {
  if (typeof window === 'undefined' || db.getCurrentUser().id !== userId) return false;
  let pending: any;
  try { pending = JSON.parse(localStorage.getItem(pendingKey(userId)) || 'null'); } catch { clearPendingGps(userId); return false; }
  if (!pending) return true;
  if (pending.officerId !== userId || !freshGpsFix(pending)) { clearPendingGps(userId); return false; }
  try {
    const response = await fetch('/api/gps/ping', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(pending) });
    if (db.getCurrentUser().id !== userId) return false;
    if (!response.ok) return false;
    // A newer fix may have replaced this one while its request was in flight.
    const latest = JSON.parse(localStorage.getItem(pendingKey(userId)) || 'null');
    if (latest?.capturedAt === pending.capturedAt) clearPendingGps(userId);
    return true;
  } catch { return false; }
}

// ---- The backlog: every fix kept on this phone until the server has confirmed it ----

const backlogKey = (userId: string) => `bb_gps_backlog_v1_${userId}`;
interface Backlog { fixes: GpsFix[]; status: StaffLiveStatus; currentStoreName?: string }

function readBacklog(userId: string): Backlog {
  try {
    const parsed = JSON.parse(localStorage.getItem(backlogKey(userId)) || 'null');
    if (parsed && Array.isArray(parsed.fixes)) return { fixes: pruneBacklog(parsed.fixes), status: parsed.status || 'IN_TRANSIT', currentStoreName: parsed.currentStoreName };
  } catch { /* unreadable: start again */ }
  return { fixes: [], status: 'IN_TRANSIT' };
}
function writeBacklog(userId: string, backlog: Backlog): boolean {
  try { if (backlog.fixes.length) localStorage.setItem(backlogKey(userId), JSON.stringify(backlog)); else localStorage.removeItem(backlogKey(userId)); return true; } catch { return false; }
}

export function clearGpsBacklog(userId: string) {
  if (typeof window !== 'undefined') try { localStorage.removeItem(backlogKey(userId)); } catch { /* nothing to clear */ }
}
/** How many positions on this phone are waiting to be uploaded. */
export function gpsBacklogSize(userId: string): number {
  return typeof window === 'undefined' ? 0 : readBacklog(userId).fixes.length;
}

/** Keeps a fix for upload (spaced, capped, oldest dropped first). The live dot on this device moves at once. */
export function queueGpsFix(userId: string, fix: GpsFix, status: StaffLiveStatus = 'IN_TRANSIT', currentStoreName?: string): boolean {
  if (typeof window === 'undefined' || db.getCurrentUser().id !== userId || !validGpsCoordinates(fix.lat, fix.lng) || !freshGpsFix(fix)) return false;
  db.updateStaffPing(userId, fix.lat, fix.lng, status, currentStoreName, undefined);
  const backlog = readBacklog(userId);
  return writeBacklog(userId, { fixes: addToBacklog(backlog.fixes, fix), status, currentStoreName });
}

const flushing = new Set<string>();
/**
 * Sends what this phone has kept, oldest first in batches, removing each batch only once the server
 * confirms it. Resolves true when nothing is left waiting. Safe to call often: one upload runs at a time.
 */
export async function flushGpsBacklog(userId: string): Promise<boolean> {
  if (typeof window === 'undefined' || db.getCurrentUser().id !== userId || flushing.has(userId)) return false;
  flushing.add(userId);
  try {
    for (let round = 0; round < 30; round++) {
      const backlog = readBacklog(userId);
      if (!backlog.fixes.length) { writeBacklog(userId, backlog); return true; }
      const batch = nextBatch(backlog.fixes);
      let response: Response;
      try {
        response = await fetch('/api/gps/ping', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
          body: JSON.stringify({ fixes: batch, status: backlog.status, ...(backlog.currentStoreName ? { currentStoreName: backlog.currentStoreName } : {}) }) });
      } catch { return false; }
      if (db.getCurrentUser().id !== userId) return false;
      // A batch the server calls invalid would block everything behind it: drop it. Any other failure (no signal, signed out, server busy) keeps it for the next try.
      if (!response.ok && response.status !== 400) return false;
      const latest = readBacklog(userId);
      writeBacklog(userId, { ...latest, fixes: withoutSent(latest.fixes, batch) });
    }
    return readBacklog(userId).fixes.length === 0;
  } finally { flushing.delete(userId); }
}

/** Retain only the latest genuine fix on the current user's device until confirmed. */
export async function recordGpsPing(
  officerId: string, officerName: string, lat: number, lng: number,
  status: StaffLiveStatus = 'IN_TRANSIT', currentStoreName?: string, batteryLevel?: number,
  capturedAt = new Date().toISOString(), accuracy?: number
): Promise<boolean> {
  if (db.getCurrentUser().id !== officerId || !validGpsCoordinates(lat, lng) || !freshGpsFix({ lat, lng, capturedAt })) return false;
  const pending = { officerId, lat, lng, status, currentStoreName, batteryLevel, capturedAt, accuracy };
  db.updateStaffPing(officerId, lat, lng, status, currentStoreName, batteryLevel);
  if (typeof window === 'undefined') return false;
  try { localStorage.setItem(pendingKey(officerId), JSON.stringify(pending)); } catch { return false; }
  return retryPendingGps(officerId);
}

/**
 * Fetch latest GPS pings from Supabase
 */
export async function fetchLatestPingsFromSupabase(): Promise<{ locations: StaffLiveLocation[]; error?: string }> {
  const owner = db.getCurrentUser().id;
  try {
    const response = await fetch('/api/gps/ping', { cache: 'no-store', credentials: 'same-origin' });
    const result = await response.json().catch(() => null);
    if (db.getCurrentUser().id !== owner) return { locations: [] };
    if (!response.ok || !result?.success || !Array.isArray(result.data)) {
      return {
        locations: db.getStaffLiveLocations(),
        error: result?.error || `Live GPS service is unavailable (${response.status}).`,
      };
    }

    const latestByOfficer = new Map<string, GpsPingRecord>();
    for (const row of result.data as GpsPingRecord[]) {
      if (!latestByOfficer.has(row.officer_id)) latestByOfficer.set(row.officer_id, row);
    }
    const locations: StaffLiveLocation[] = [...latestByOfficer.values()].map((ping) => {
      const user = db.getUserById(ping.officer_id);
      return {
        officerId: ping.officer_id,
        officerName: user?.fullName || ping.officer_name || 'Sales Officer',
        currentLat: Number(ping.lat), currentLng: Number(ping.lng),
        status: (ping.status as StaffLiveStatus) || 'IN_TRANSIT',
        currentStoreName: ping.current_store_name || undefined,
        batteryLevel: ping.battery_level ?? 0,
        lastPingTimestamp: ping.created_at || '',
        dutyStatus: user?.dutyStatus || 'OFFLINE',
        isOnline: user?.dutyStatus !== 'OFFLINE',
        todayDistanceKm: 0, todayRoute: [],
      };
    });
    // An empty authorized result must also remove locations that are no longer visible.
    db.replaceStaffLiveLocations(locations);
    return { locations: db.getStaffLiveLocations() };
  } catch {
    if (db.getCurrentUser().id !== owner) return { locations: [] };
    return {
      locations: db.getStaffLiveLocations(),
      error: 'Live GPS service could not be reached. Showing this device’s cached locations.',
    };
  }
}


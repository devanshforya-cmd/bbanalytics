import { supabaseAdmin } from './db/supabase-server';
import type { User, StaffLiveStatus } from './types';
import type { GpsFix } from './gps-validation';
import { withoutPhoneAppOverlap } from './gps-backlog';
import { inWorkHours, nepalClock, validateWorkHours } from './work-hours';

export interface GpsMeta {
  source?: 'owntracks' | 'traccar' | 'app' | 'browser';
  speedKmh?: number;
  /** OwnTracks trigger letter (p, c, b, r, u, t, v). */
  trigger?: string;
  /** OwnTracks connection letter (w, m, o). */
  conn?: string;
}

/**
 * Stores a position. Every accepted fix is kept in the trail (gps_track) — even an old one that a
 * phone sends late after being offline, since the trail is what stops and kilometres are worked out
 * from. The "live" row (gps_pings) is only replaced when the fix is newer than the one it holds,
 * so late fixes never drag the dot backwards.
 */
export async function saveTrustedGps(user: User, fix: GpsFix, status: StaffLiveStatus, currentStoreName?: string, batteryLevel?: number, meta: GpsMeta = {}) {
  const unavailable = () => Object.assign(new Error('GPS position could not be saved. Please retry.'), { status: 503 });
  // The browser only reports while its tab is open. When the phone app is already reporting (in the
  // last two minutes), the browser's fixes would add a second, noisier stream to the same trail.
  if (meta.source === 'browser') {
    const { data: current, error } = await supabaseAdmin.from('gps_pings').select('created_at,source').eq('officer_id', user.id).maybeSingle();
    if (error) throw unavailable();
    if ((current?.source === 'owntracks' || current?.source === 'traccar' || current?.source === 'app') && Math.abs(Date.parse(fix.capturedAt) - Date.parse(current.created_at)) < 120000) return { saved: false, capturedAt: current.created_at, skipped: 'phone-app' as const };
  }
  // 1. The trail. A repeat of the same fix (a phone retrying) is ignored by the unique index.
  const track = await supabaseAdmin.from('gps_track').upsert({
    officer_id: user.id, lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy ?? null, captured_at: fix.capturedAt,
    speed_kmh: meta.speedKmh ?? null, battery: batteryLevel ?? null, source: meta.source ?? null, trigger: meta.trigger ?? null, conn: meta.conn ?? null,
  }, { onConflict: 'officer_id,captured_at', ignoreDuplicates: true });
  if (track.error) { console.error('[GPS] Trail point not saved:', track.error.code); throw unavailable(); }

  return saveLivePosition(user, fix, status, currentStoreName, batteryLevel, meta);
}

/** The live position (gps_pings): replaced only when the fix is newer than the one it holds. */
async function saveLivePosition(user: User, fix: GpsFix, status: StaffLiveStatus, currentStoreName: string | undefined, batteryLevel: number | undefined, meta: GpsMeta) {
  const unavailable = () => Object.assign(new Error('GPS position could not be saved. Please retry.'), { status: 503 });
  const payload = { officer_id: user.id, officer_name: user.fullName, lat: fix.lat, lng: fix.lng, status,
    current_store_name: currentStoreName?.slice(0, 160) || null, battery_level: batteryLevel ?? null, created_at: fix.capturedAt,
    accuracy_m: fix.accuracy ?? null, speed_kmh: meta.speedKmh ?? null, source: meta.source ?? null };
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: previous, error: readError } = await supabaseAdmin.from('gps_pings').select('created_at').eq('officer_id', user.id).maybeSingle();
    if (readError) throw unavailable();
    if (previous && Date.parse(previous.created_at) >= Date.parse(fix.capturedAt)) return { saved: false, capturedAt: previous.created_at };
    const result = previous
      ? await supabaseAdmin.from('gps_pings').update(payload).eq('officer_id', user.id).eq('created_at', previous.created_at).select('id,created_at')
      : await supabaseAdmin.from('gps_pings').insert(payload).select('id,created_at');
    if (result.error?.code === '23505') continue;
    if (result.error) throw unavailable();
    if (result.data?.length) return { saved: true, capturedAt: result.data[0].created_at };
  }
  throw unavailable();
}


/**
 * Many fixes at once: what a phone sends after it has been out of signal, or after a stretch where it
 * could not upload. All go into the trail in a single write; the live position moves to the newest.
 * Fixes from the browser that fall within two minutes of a phone-app report are left out.
 */
export async function saveTrustedGpsBatch(user: User, fixes: GpsFix[], status: StaffLiveStatus, currentStoreName?: string, batteryLevel?: number, meta: GpsMeta = {}) {
  const unavailable = () => Object.assign(new Error('GPS position could not be saved. Please retry.'), { status: 503 });
  if (!fixes.length) return { saved: 0, skipped: 0 };
  const sorted = [...fixes].sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
  let kept = sorted;
  if (meta.source === 'browser') {
    const from = new Date(Date.parse(sorted[0].capturedAt) - 120000).toISOString();
    const to = new Date(Date.parse(sorted[sorted.length - 1].capturedAt) + 120000).toISOString();
    const { data, error } = await supabaseAdmin.from('gps_track').select('captured_at').eq('officer_id', user.id).in('source', ['owntracks', 'traccar', 'app']).gte('captured_at', from).lte('captured_at', to).limit(5000);
    if (error) throw unavailable();
    kept = withoutPhoneAppOverlap(sorted, (data || []).map((row) => Date.parse(row.captured_at)).filter(Number.isFinite));
  }
  if (!kept.length) return { saved: 0, skipped: sorted.length };
  const track = await supabaseAdmin.from('gps_track').upsert(kept.map((fix) => ({
    officer_id: user.id, lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy ?? null, captured_at: fix.capturedAt,
    speed_kmh: meta.speedKmh ?? null, battery: batteryLevel ?? null, source: meta.source ?? null, trigger: meta.trigger ?? null, conn: meta.conn ?? null,
  })), { onConflict: 'officer_id,captured_at', ignoreDuplicates: true });
  if (track.error) { console.error('[GPS] Trail points not saved:', track.error.code); throw unavailable(); }
  await saveLivePosition(user, kept[kept.length - 1], status, currentStoreName, batteryLevel, meta);
  return { saved: kept.length, skipped: sorted.length - kept.length };
}

/**
 * Working hours apply to the phone tracker too: inside them a field officer's position is stored
 * even if they never switched on duty (unless they are on leave). Read fresh for each report.
 */
const workHoursCache = new Map<string, { at: number; value: Promise<[any, any, any]> }>();
const WORK_HOURS_TTL_MS = 60000;

export async function inServerWorkHours(user: User, isOfficer: boolean, now = new Date()): Promise<boolean> {
  if (!isOfficer) return false;
  // Phones report every 30–60 seconds; the settings behind this answer change a few times a year.
  const cached = workHoursCache.get(user.id);
  const loading: Promise<[any, any, any]> = cached && Date.now() - cached.at < WORK_HOURS_TTL_MS ? cached.value : Promise.all([
    supabaseAdmin.from('workspace_records').select('data').eq('collection', 'workspaceConfig').eq('id', 'workspace').maybeSingle(),
    supabaseAdmin.from('workspace_records').select('data').eq('collection', 'holidays').limit(1000),
    supabaseAdmin.from('workspace_records').select('data').eq('collection', 'staffLeaves').eq('data->>officerId', user.id).limit(200),
  ]);
  if (loading !== cached?.value) {
    workHoursCache.set(user.id, { at: Date.now(), value: loading });
    if (workHoursCache.size > 500) workHoursCache.delete(workHoursCache.keys().next().value!);
  }
  const [config, holidays, leaves] = await loading;
  if (config.error || holidays.error || leaves.error) { workHoursCache.delete(user.id); return false; }
  const hours = validateWorkHours(config.data?.data?.workHours);
  const today = nepalClock(now).dateAd;
  if ((leaves.data || []).some((row: any) => !row.data?.cancelledAt && row.data?.fromAd <= today && row.data?.toAd >= today)) return false;
  return inWorkHours(hours, new Set((holidays.data || []).map((row: any) => String(row.data?.dateAd || ''))), now);
}

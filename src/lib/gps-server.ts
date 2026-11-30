import { supabaseAdmin } from './db/supabase-server';
import type { User, StaffLiveStatus } from './types';
import type { GpsFix } from './gps-validation';
import { inWorkHours, nepalClock, validateWorkHours } from './work-hours';

/** Old queued positions cannot make an officer appear live or replace a newer fix. */
export async function saveTrustedGps(user: User, fix: GpsFix, status: StaffLiveStatus, currentStoreName?: string, batteryLevel?: number) {
  const unavailable = () => Object.assign(new Error('GPS position could not be saved. Please retry.'), { status: 503 });
  const payload = { officer_id: user.id, officer_name: user.fullName, lat: fix.lat, lng: fix.lng, status,
    current_store_name: currentStoreName?.slice(0, 160) || null, battery_level: batteryLevel ?? null, created_at: fix.capturedAt };
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: previous, error: readError } = await supabaseAdmin.from('gps_pings').select('created_at').eq('officer_id', user.id).maybeSingle();
    if (readError) throw unavailable();
    if (previous && Date.parse(previous.created_at) >= Date.parse(fix.capturedAt)) return { saved: false, capturedAt: previous.created_at };
    const result = previous
      ? await supabaseAdmin.from('gps_pings').update(payload).eq('officer_id', user.id).eq('created_at', previous.created_at).select('id,created_at')
      : await supabaseAdmin.from('gps_pings').insert(payload).select('id,created_at');
    if (result.error?.code === '23505') continue;
    if (result.error) throw unavailable();
    if (result.data?.length) {
      // Keep the trail too, for kilometres travelled per day. A failure here never blocks the live position.
      try {
        const track = await supabaseAdmin.from('gps_track').insert({ officer_id: user.id, lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy ?? null, captured_at: fix.capturedAt });
        if (track?.error) console.error('[GPS] Trail point not saved:', track.error.code);
      } catch { console.error('[GPS] Trail point not saved.'); }
      return { saved: true, capturedAt: result.data[0].created_at };
    }
  }
  throw unavailable();
}

/**
 * Working hours apply to the phone tracker too: inside them a field officer's position is stored
 * even if they never switched on duty (unless they are on leave). Read fresh for each report.
 */
export async function inServerWorkHours(user: User, isOfficer: boolean, now = new Date()): Promise<boolean> {
  if (!isOfficer) return false;
  const [config, holidays, leaves] = await Promise.all([
    supabaseAdmin.from('workspace_records').select('data').eq('collection', 'workspaceConfig').eq('id', 'workspace').maybeSingle(),
    supabaseAdmin.from('workspace_records').select('data').eq('collection', 'holidays').limit(1000),
    supabaseAdmin.from('workspace_records').select('data').eq('collection', 'staffLeaves').eq('data->>officerId', user.id).limit(200),
  ]);
  if (config.error || holidays.error || leaves.error) return false;
  const hours = validateWorkHours(config.data?.data?.workHours);
  const today = nepalClock(now).dateAd;
  if ((leaves.data || []).some((row) => !row.data?.cancelledAt && row.data?.fromAd <= today && row.data?.toAd >= today)) return false;
  return inWorkHours(hours, new Set((holidays.data || []).map((row) => String(row.data?.dateAd || ''))), now);
}

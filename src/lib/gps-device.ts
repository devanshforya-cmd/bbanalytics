import { createHash, timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from './db/supabase-server';
import { mapStoredUser } from './db/server-workspace';
import { hasAccess } from './permissions';
import type { User } from './types';

/** `<userId>.<43-character token>` — what a paired phone tracker presents. Never log it. */
export const DEVICE_IDENTIFIER = /^([A-Za-z0-9_-]{1,100})\.[A-Za-z0-9_-]{43}$/;

export type DeviceAuth = { ok: true; user: User } | { ok: false; status: 401 | 403 | 503; message: string };

/**
 * Checks a paired device's identifier against the stored hash and expiry, and that the person it
 * belongs to is still active and allowed to report a position. Shared by every phone receiver
 * (OwnTracks, Traccar) so they cannot drift apart.
 */
export async function authenticateDevice(identifier: string): Promise<DeviceAuth> {
  const match = DEVICE_IDENTIFIER.exec(identifier);
  if (!match) return { ok: false, status: 401, message: 'Unknown device' };
  const { data: pairing, error: pairingError } = await supabaseAdmin.from('system_settings').select('value').eq('key', `gps_device_v1_${match[1]}`).maybeSingle();
  if (pairingError) return { ok: false, status: 503, message: 'Storage unavailable' };
  const hash = pairing?.value?.hash;
  const expires = Date.parse(pairing?.value?.expiresAt || '');
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash) || !Number.isFinite(expires) || expires <= Date.now()
    || !timingSafeEqual(Buffer.from(hash, 'hex'), createHash('sha256').update(identifier).digest())) return { ok: false, status: 401, message: 'Unknown device' };
  const { data: row, error: userError } = await supabaseAdmin.from('users').select('*').eq('id', match[1]).maybeSingle();
  if (userError) return { ok: false, status: 503, message: 'Storage unavailable' };
  if (!row) return { ok: false, status: 401, message: 'Unknown device' };
  const user = mapStoredUser(row);
  if (user.active === false || row.active === false || !hasAccess(user, 'beat_plans')) return { ok: false, status: 403, message: 'Device access revoked' };
  return { ok: true, user };
}

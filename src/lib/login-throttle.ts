import { createHmac } from 'node:crypto';
import { supabaseAdmin } from './db/supabase-server';

export function loginThrottleKey(identifier: string, ip: string, secret: string): string {
  return createHmac('sha256', secret).update(`login:${ip}:${identifier.toLowerCase()}`).digest('hex');
}

export async function takeLoginAttempt(key: string): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const { data, error } = await supabaseAdmin.rpc('take_login_attempt', { p_key: key });
  if (error || typeof data?.allowed !== 'boolean') throw new Error('Login attempt protection is unavailable.');
  return data;
}

export async function clearLoginAttempts(key: string): Promise<void> {
  const { error } = await supabaseAdmin.from('login_rate_limits').delete().eq('key', key);
  if (error) throw new Error('Login attempt protection could not be reset.');
}

/** Failed sign-ins allowed per account, from every address combined, in one window. */
export const ACCOUNT_FAILURE_LIMIT = 15;
/** Failed sign-ins allowed per address, across every account, in one window. Generous so a shared office or carrier address is not locked out by a few typos. */
export const IP_FAILURE_LIMIT = 60;
export const FAILURE_WINDOW_SECONDS = 15 * 60;

export function accountFailureKey(identifier: string, secret: string): string {
  return createHmac('sha256', secret).update(`account-failures:${identifier.toLowerCase()}`).digest('hex');
}

export function ipFailureKey(ip: string, secret: string): string {
  return createHmac('sha256', secret).update(`ip-failures:${ip}`).digest('hex');
}

export async function failureLimitStatus(key: string, limit: number, windowSeconds = FAILURE_WINDOW_SECONDS): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const { data, error } = await supabaseAdmin.rpc('rate_limit_status', { p_key: key, p_limit: limit, p_window_seconds: windowSeconds });
  if (error || typeof data?.allowed !== 'boolean') throw new Error('Login attempt protection is unavailable.');
  return data;
}

export async function recordFailure(key: string, windowSeconds = FAILURE_WINDOW_SECONDS): Promise<void> {
  const { error } = await supabaseAdmin.rpc('rate_limit_record', { p_key: key, p_window_seconds: windowSeconds });
  if (error) throw new Error('Login attempt protection could not record the failure.');
}

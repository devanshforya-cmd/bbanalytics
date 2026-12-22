/**
 * Every sign-in ends at 12:00 am Nepal time, so nobody is dropped in the middle of a working day and
 * everyone starts the morning with a fresh sign-in. Nepal has no daylight saving: it is always UTC+5:45.
 * This file has no server or browser dependencies, so the server (cookie and token) and the app (timer, notice)
 * work out the same moment.
 */
export const SESSION_TIME_ZONE = 'Asia/Kathmandu';
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The next 12:00 am in Nepal after `fromMs` (milliseconds). A sign-in exactly at midnight lasts a full day. */
export function nextSessionEnd(fromMs: number): number {
  return (Math.floor((fromMs + NEPAL_OFFSET_MS) / DAY_MS) + 1) * DAY_MS - NEPAL_OFFSET_MS;
}

/**
 * When a sign-in stored on this device ends (ms): the stored end, or the first 12:00 am Nepal time after it was opened,
 * whichever is first. Sign-ins stored before the nightly rule were 24 hours long, so they are cut at the first midnight too.
 * A stored sign-in always records when it was opened; without that the stored end is used, and the server still decides.
 */
export function clampSessionEnd(expiresAt: number, createdAt?: number): number {
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) return expiresAt;
  return Math.min(expiresAt, nextSessionEnd(createdAt));
}

const NOTICE_KEY = 'bb_signout_notice';
/** midnight: the nightly sign-out. ended: the server no longer accepts the session. */
export type SignOutReason = 'midnight' | 'ended';

/** Leave a note for the sign-in page, so a person who was signed out is told why instead of finding a bare login form. */
export function rememberSignOutNotice(reason: SignOutReason): void {
  try { if (typeof window !== 'undefined') window.localStorage.setItem(NOTICE_KEY, reason); } catch { /* The sign-in page just shows no note. */ }
}

/** Read the note once; reading it removes it. */
export function consumeSignOutNotice(): SignOutReason | null {
  try {
    if (typeof window === 'undefined') return null;
    const value = window.localStorage.getItem(NOTICE_KEY);
    window.localStorage.removeItem(NOTICE_KEY);
    return value === 'midnight' || value === 'ended' ? value : null;
  } catch { return null; }
}

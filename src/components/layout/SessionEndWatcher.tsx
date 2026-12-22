'use client';

import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { endSessionForTheNight, sessionEndsAt } from '@/lib/auth';
import { db } from '@/lib/db/db-service';

/** How long before 12:00 am the banner appears. */
const WARN_MS = 10 * 60 * 1000;
/** Last chance to send unsaved work: after midnight the server no longer accepts this sign-in. */
const FLUSH_MS = 90 * 1000;

/**
 * Everyone is signed out at 12:00 am Nepal time. This signs this tab out at that moment, even if the phone was
 * asleep (it checks again when the app comes back), and tells people in the last ten minutes so nobody is
 * surprised halfway through a task. The tab never waits for the next request to find out.
 */
export default function SessionEndWatcher() {
  const [minutesLeft, setMinutesLeft] = useState<number | null>(null);

  useEffect(() => {
    let flushed = false;
    let ended = false;
    let knownEnd: number | null = null;
    let timer: number | undefined;
    const check = () => {
      if (ended) return;
      // Another part of the app may already have cleared an expired sign-in, so keep the last end we saw.
      const end = sessionEndsAt() ?? knownEnd;
      if (end === null) return;
      knownEnd = end;
      const left = end - Date.now();
      if (left <= 0) { ended = true; setMinutesLeft(null); endSessionForTheNight(); return; }
      setMinutesLeft(left <= WARN_MS ? Math.ceil(left / 60000) : null);
      if (left <= FLUSH_MS && !flushed) { flushed = true; void db.syncWithSupabase(); }
      window.clearTimeout(timer);
      // Wake at the exact second the sign-in ends, or at the next warning step, whichever comes first.
      const next = left <= WARN_MS ? Math.min(left + 50, 15000) : Math.min(left - WARN_MS + 50, 60000);
      timer = window.setTimeout(check, Math.max(250, next));
    };
    check();
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearTimeout(timer); window.removeEventListener('focus', check); document.removeEventListener('visibilitychange', onVisible); };
  }, []);

  if (minutesLeft === null) return null;
  return (
    <div role="status" aria-live="off" className="pointer-events-none fixed inset-x-0 top-[max(0.5rem,env(safe-area-inset-top))] z-[70] flex justify-center px-3">
      <p className="pointer-events-auto flex max-w-md items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950 shadow-lg">
        <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
        <span>Everyone is signed out at 12:00 am, in about {minutesLeft} {minutesLeft === 1 ? 'minute' : 'minutes'}. Finish what you are doing; unsent work is kept and sent after you sign in again.</span>
      </p>
    </div>
  );
}

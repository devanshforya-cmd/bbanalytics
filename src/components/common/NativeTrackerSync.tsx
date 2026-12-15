'use client';

/**
 * Runs inside the Brand Bucket Field Android app (and does nothing in a browser). It gives the app
 * the person's private tracking key, keeps it told when to share (working hours, days off, holidays,
 * leave, "end my day"), and shows a short banner while something still stops tracking from surviving
 * a locked phone.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { db } from '@/lib/db/db-service';
import { hasAccess } from '@/lib/permissions';
import { isFieldOfficer } from '@/lib/staff-roles';
import { nepalClock } from '@/lib/work-hours';
import { useGpsSharing } from '@/lib/gps-sharing-store';
import { buildNativeSchedule, needsPairing, type NativeSchedule, nativeTracker, nativeTrackerAvailable, pairNativeTracker, refreshNativeTracker, reportNativeError, runNativeAction, useNativeTracker } from '@/lib/native-tracker';
import { installNativeDownloads } from '@/lib/native-downloads';
import { consentKey, dayEndedKey } from './FieldGpsTracker';

const DISMISSED = 'bb_native_banner_dismissed_v1';

export default function NativeTrackerSync() {
  const [native, setNative] = useState(false);
  useEffect(() => { const inApp = nativeTrackerAvailable(); if (inApp) installNativeDownloads(); setNative(inApp); }, []);
  return native ? <Running /> : null;
}

function Running() {
  const [user, setUser] = useState(() => db.getCurrentUser());
  const sharing = useGpsSharing();
  const { status } = useNativeTracker();
  const [tick, setTick] = useState(0);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(() => { try { return sessionStorage.getItem(DISMISSED) === '1'; } catch { return false; } });
  const pushed = useRef('');
  const latest = useRef<NativeSchedule | null>(null);

  useEffect(() => {
    const update = () => { setUser({ ...db.getCurrentUser() }); setTick((t) => t + 1); };
    const timer = window.setInterval(() => setTick((t) => t + 1), 60000);
    window.addEventListener('bb-db-updated', update);
    return () => { window.clearInterval(timer); window.removeEventListener('bb-db-updated', update); };
  }, []);

  // What the phone is told: the same rules the website's own tracker follows.
  const schedule = useMemo(() => {
    void tick; void sharing.enabled; // recomputed each minute, and when sharing is switched on or off by hand
    const allowed = hasAccess(user, 'beat_plans');
    const dutyOk = user.dutyStatus !== 'OFFLINE' && user.dutyStatus !== 'ON_LEAVE' && !db.leaveOn(user.id);
    let consent = false; let ended: string | null = null;
    try { consent = localStorage.getItem(consentKey(user.id)) === 'on'; ended = localStorage.getItem(dayEndedKey(user.id)); } catch { /* private mode: treated as off */ }
    return buildNativeSchedule({
      allowed, fieldOfficer: isFieldOfficer(user), hours: db.getWorkHours(), holidayDates: db.getHolidayDates(),
      leaves: db.getStaffLeaves().filter((leave) => leave.officerId === user.id), manualOn: consent && dutyOk, dayEndedOn: ended, todayAd: nepalClock().dateAd,
    });
  }, [user, tick, sharing.enabled]);
  const scheduleJson = JSON.stringify(schedule);
  latest.current = schedule;
  const allowed = hasAccess(user, 'beat_plans');

  // Connect the phone to this account (once, and again when the key is old or refused), then hand it the schedule.
  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    (async () => {
      let current = await refreshNativeTracker();
      if (cancelled || !current) return;
      if (allowed && needsPairing(current, user.id)) {
        try { current = await pairNativeTracker(user.id); pushed.current = ''; }
        catch (error) {
          reportNativeError(error instanceof Error ? error.message : 'Tracking could not be connected.');
          timer = window.setTimeout(() => { if (!cancelled) setRetry((n) => n + 1); }, 5 * 60000);
          return;
        }
      }
      if (cancelled || !current?.paired) return;
      if (scheduleJson !== pushed.current && latest.current) {
        try { await nativeTracker.setSchedule(latest.current); pushed.current = scheduleJson; } catch (error) { reportNativeError(error instanceof Error ? error.message : 'The schedule could not be sent to the app.'); }
      }
      if (!cancelled) await refreshNativeTracker();
    })();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [allowed, user.id, scheduleJson, retry]);

  // Keep the checklist fresh, including when the person comes back from the phone's settings.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') void refreshNativeTracker(); };
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);

  const missing = status && status.enabled && (!status.locationGranted || !status.backgroundGranted || !status.batteryUnrestricted);
  if (!missing || dismissed) return null;
  const fix = async () => {
    setBusy(true);
    await runNativeAction(async () => { await nativeTracker.requestPermissions(); });
    const latest = await refreshNativeTracker();
    if (latest && !latest.batteryUnrestricted) await runNativeAction(() => nativeTracker.requestBatteryExemption());
    setBusy(false);
  };
  return (
    <div role="alert" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      <div className="flex items-start gap-3">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Finish setting up location sharing</p>
          <p className="mt-0.5 text-xs">
            {!status.locationGranted || !status.backgroundGranted ? 'Allow location “all the time” so sharing continues when your phone is locked. ' : ''}
            {!status.batteryUnrestricted ? 'Remove the battery limit so the phone does not stop it.' : ''}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void fix()} className="btn btn-primary text-xs disabled:opacity-50">{busy ? 'Opening…' : 'Fix now'}</button>
            <button type="button" onClick={() => { try { sessionStorage.setItem(DISMISSED, '1'); } catch { /* ignore */ } setDismissed(true); }} className="btn btn-secondary text-xs">Later</button>
          </div>
        </div>
      </div>
    </div>
  );
}

'use client';

/**
 * Inside the Brand Bucket Field Android app: a short checklist that says whether tracking will keep
 * working in a pocket, with a button for each thing that is not yet allowed.
 */
import React, { useEffect, useState } from 'react';
import { BatteryMedium, CheckCircle2, Settings, Smartphone, TriangleAlert } from 'lucide-react';
import { nativeTracker, pairNativeTracker, refreshNativeTracker, runNativeAction, trackingProblems, useNativeTracker, type NativeStatus } from '@/lib/native-tracker';
import { ageLabel } from '@/lib/gps-view';

const iso = (ms: number) => (ms > 0 ? new Date(ms).toISOString() : null);

function Row({ ok, label, detail, action, busy }: { ok: boolean; label: string; detail: string; action?: { text: string; run: () => void }; busy?: boolean }) {
  return (
    <li className="flex items-start gap-3 rounded-xl border border-black/[0.08] bg-white p-3">
      {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium text-slate-900">{label}</p>
        <p className="text-xs text-slate-500">{detail}</p>
      </div>
      {!ok && action && <button type="button" disabled={busy} onClick={action.run} className="btn btn-primary shrink-0 text-xs disabled:opacity-50">{action.text}</button>}
    </li>
  );
}

function headline(status: NativeStatus, now: number): { text: string; tone: 'good' | 'warn' | 'idle' } {
  if (!status.paired || status.authFailed) return { text: 'Not connected to your account yet', tone: 'warn' };
  if (!status.enabled) return { text: 'Not sharing: nothing is switched on for you', tone: 'idle' };
  if (!status.locationGranted || !status.backgroundGranted) return { text: 'Needs your permission to keep tracking', tone: 'warn' };
  if (!status.trackingNow) return { text: 'Ready: waiting for your next working period', tone: 'good' };
  const fresh = status.lastFixAt > 0 && now - status.lastFixAt < 5 * 60000;
  return fresh ? { text: 'Tracking is working', tone: 'good' } : { text: 'Tracking is starting, finding your position…', tone: 'idle' };
}

export default function NativePhonePanel({ userId }: { userId: string }) {
  const { status, error } = useNativeTracker();
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    void refreshNativeTracker();
    const timer = window.setInterval(() => { setNow(Date.now()); void refreshNativeTracker(); }, 10000);
    return () => window.clearInterval(timer);
  }, []);

  const act = async (action: () => Promise<NativeStatus | void>) => { setBusy(true); await runNativeAction(action); setNow(Date.now()); setBusy(false); };

  if (!status) return <p className="text-xs text-slate-500">{error || 'Reading this phone’s tracking state…'}</p>;
  const state = headline(status, now);
  const problems = trackingProblems(status);
  return (
    <div className="space-y-3 text-sm text-slate-700">
      <div role="status" className={`flex items-start gap-3 rounded-xl border p-3 ${state.tone === 'good' ? 'border-emerald-200 bg-emerald-50' : state.tone === 'warn' ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-slate-50'}`}>
        {state.tone === 'good' ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /> : state.tone === 'warn' ? <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" /> : <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" />}
        <div className="min-w-0">
          <p className="font-semibold text-slate-900">{state.text}</p>
          <p className="mt-0.5 text-xs text-slate-600">
            {status.lastFixAt > 0 ? <>Last position {ageLabel(iso(status.lastFixAt), now)}{status.lastAccuracyM >= 0 ? `, accurate to ±${Math.round(status.lastAccuracyM)} m` : ''}. </> : 'No position yet on this phone. '}
            {status.lastUploadAt > 0 ? <>Last sent to the office {ageLabel(iso(status.lastUploadAt), now)}.</> : null}
            {status.queued > 0 ? <> {status.queued} waiting to be sent{status.lastError ? '' : ' (no signal?)'}.</> : null}
          </p>
          {status.lastError && <p className="mt-1 text-xs text-amber-800">{status.lastError}</p>}
        </div>
      </div>
      {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</p>}

      <ul className="space-y-2">
        <Row ok={status.locationGranted && status.backgroundGranted} busy={busy}
          label="Location: allow all the time"
          detail={!status.locationGranted ? 'Not allowed yet.' : !status.backgroundGranted ? 'Only allowed while the app is open, so it stops when the phone locks.' : 'Allowed all the time.'}
          action={{ text: 'Allow', run: () => void act(() => nativeTracker.requestPermissions()) }} />
        <Row ok={status.batteryUnrestricted} busy={busy}
          label="Battery: no limits for this app"
          detail={status.batteryUnrestricted ? 'No limits.' : 'The phone may stop tracking to save power. Choose “Allow” or “Unrestricted”.'}
          action={{ text: 'Remove limit', run: () => void act(() => nativeTracker.requestBatteryExemption()) }} />
        <Row ok={status.notificationsGranted} busy={busy}
          label="Notifications"
          detail={status.notificationsGranted ? 'On. A small icon shows while you are being tracked.' : 'Off. Tracking still works, but its small icon is hidden.'}
          action={{ text: 'Allow', run: () => void act(() => nativeTracker.requestPermissions()) }} />
        <Row ok={status.paired && !status.authFailed} busy={busy}
          label="Connected to your account"
          detail={status.paired && !status.authFailed ? 'Connected.' : 'This phone must be connected again.'}
          action={{ text: 'Connect', run: () => void act(() => pairNativeTracker(userId)) }} />
      </ul>

      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void act(async () => undefined)} className="btn btn-secondary text-xs disabled:opacity-50"><BatteryMedium className="h-3.5 w-3.5" />Check again</button>
        <button type="button" onClick={() => void nativeTracker.openSettings().catch(() => undefined)} className="btn btn-secondary text-xs"><Settings className="h-3.5 w-3.5" />Open phone settings</button>
      </div>

      <details className="text-xs">
        <summary className="w-fit cursor-pointer text-slate-500 hover:text-slate-800">Tracking stops after a while on my phone</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-600">
          <li>Settings → Apps → Brand Bucket Field → Battery → <strong>Unrestricted</strong>.</li>
          <li>Xiaomi, Redmi, Poco, Oppo, Realme, Vivo, OnePlus, Samsung: also allow <strong>Autostart</strong> or <strong>Run in background</strong> for Brand Bucket Field, and lock the app in the recent-apps screen.</li>
          <li>Keep Location (GPS) and mobile data on. Do not use “Force stop”.</li>
        </ul>
      </details>
      {problems.length === 0 && status.mockDropped > 0 && <p className="text-xs text-amber-800">A fake-location app was detected on this phone, so those positions were not recorded.</p>}
      <p className="text-[11px] text-slate-400">App version {status.appVersion}{status.playServices ? '' : ' · Google Play services not found, using the phone’s own GPS'}.</p>
    </div>
  );
}

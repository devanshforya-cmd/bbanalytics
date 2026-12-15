'use client';

/**
 * Phone tracking set-up. Browsers stop sending GPS when a phone locks, so field staff install the
 * free OwnTracks app once; it then reports from a pocket. This panel makes that a few taps:
 * create the private key, open OwnTracks pre-configured (or scan a QR code from another screen),
 * allow location "all the time", then confirm that fixes are really arriving.
 */
import React, { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { BatteryMedium, CheckCircle2, Download, ExternalLink, Smartphone, TriangleAlert } from 'lucide-react';
import { ageLabel, freshness } from '@/lib/gps-view';
import { ANDROID_APP, useNativeTracker } from '@/lib/native-tracker';
import NativePhonePanel from './NativePhonePanel';

interface Pairing { owntracks: { url: string; username: string; password: string; link: string; configuration: object }; identifier: string; serverUrl: string; expiresAt: string }
interface Status { paired: boolean; expiresAt: string | null; lastFix: { at: string; source: string | null; accuracyM: number | null; battery: number | null } | null }

const PLAY_STORE = 'https://play.google.com/store/apps/details?id=org.owntracks.android';
const APP_STORE = 'https://apps.apple.com/app/owntracks/id692424691';

const SOURCE_NAME: Record<string, string> = { owntracks: 'OwnTracks', traccar: 'Traccar', app: 'the Brand Bucket Field app', browser: 'the browser' };

/**
 * Inside the Brand Bucket Field Android app: its own checklist. In a browser: the app download (Android)
 * and the OwnTracks route, which is what iPhones use.
 */
export default function PhoneSetup({ userId }: { userId: string }) {
  const native = useNativeTracker();
  if (native.available) return <NativePhonePanel userId={userId} />;
  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-slate-700">
        <h4 className="text-sm font-semibold text-slate-900">Android: install the Brand Bucket Field app</h4>
        <p className="mt-1 text-xs text-slate-600">The same app you use now, with tracking that keeps working when the phone is locked. It connects itself to your account, with nothing to type.</p>
        <a href={ANDROID_APP.url} download className="btn btn-primary mt-2 inline-flex text-xs"><Download className="h-3.5 w-3.5" />Download for Android ({ANDROID_APP.sizeLabel})</a>
        <details className="mt-2 text-xs">
          <summary className="w-fit cursor-pointer text-slate-500 hover:text-slate-800">How to install it</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-slate-600">
            <li>Open the downloaded file. If the phone says it cannot install apps from this source, tap <strong>Settings</strong> and allow it for this browser, then go back.</li>
            <li>Tap <strong>Install</strong>, then open <strong>Brand Bucket Field</strong> and sign in as usual.</li>
            <li>When it asks, allow location <strong>all the time</strong> and remove the battery limit. A checklist in the app shows what is left.</li>
          </ol>
        </details>
      </section>
      <div>
        <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">iPhone, or if you prefer OwnTracks</h4>
        <OwnTracksSetup userId={userId} />
      </div>
    </div>
  );
}

function OwnTracksSetup({ userId }: { userId: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [qr, setQr] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/gps/devices', { cache: 'no-store', headers: { 'X-Workspace-User': userId } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Phone setup is unavailable.');
      setStatus(result); setError(''); setNow(Date.now());
    } catch (e) { setError(e instanceof Error ? e.message : 'Phone setup could not be reached.'); }
  }, [userId]);

  useEffect(() => { void load(); }, [load]);
  // While the set-up key is on screen, keep checking so "connected" appears by itself once the phone reports.
  useEffect(() => {
    if (!pairing) return;
    const timer = window.setInterval(() => void load(), 8000);
    return () => window.clearInterval(timer);
  }, [pairing, load]);

  const change = async (method: 'POST' | 'DELETE') => {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/gps/devices', { method, headers: { 'X-Workspace-User': userId } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Phone setup failed.');
      if (method === 'POST') {
        setPairing(result);
        setQr(await QRCode.toDataURL(result.owntracks.link, { errorCorrectionLevel: 'M', margin: 1, width: 240 }).catch(() => ''));
      } else { setPairing(null); setQr(''); }
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Phone setup failed.'); }
    finally { setBusy(false); }
  };

  const downloadConfig = () => {
    if (!pairing) return;
    const blob = new Blob([JSON.stringify(pairing.owntracks.configuration, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'brand-bucket-tracking.otrc'; link.click();
    URL.revokeObjectURL(url);
  };

  const last = status?.lastFix;
  const state = freshness(last?.at, now);
  const working = state === 'LIVE' || state === 'RECENT';
  const fromPhoneApp = last?.source === 'owntracks' || last?.source === 'traccar' || last?.source === 'app';
  const insecure = pairing?.owntracks.url.startsWith('http:');

  return (
    <div className="space-y-4 text-sm text-slate-700">
      {/* Where things stand */}
      <div role="status" className={`flex items-start gap-3 rounded-xl border p-3 ${working && fromPhoneApp ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-slate-50'}`}>
        {working && fromPhoneApp ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /> : <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" />}
        <div className="min-w-0">
          <p className="font-semibold text-slate-900">
            {working && fromPhoneApp ? 'Background tracking is working'
              : status?.paired ? 'Set up, waiting for the phone to report' : 'Not set up on a phone yet'}
          </p>
          <p className="mt-0.5 text-xs text-slate-600">
            {last ? <>Last position {ageLabel(last.at, now)}{last.source ? ` from ${SOURCE_NAME[last.source] || last.source}` : ''}{last.accuracyM != null ? `, accurate to ±${Math.round(last.accuracyM)} m` : ''}{last.battery != null ? `, battery ${Math.round(last.battery)}%` : ''}.</> : 'No position has reached the office yet.'}
            {working && !fromPhoneApp ? ' This one came from the browser; it stops when the phone locks.' : ''}
          </p>
          {status?.paired && status.expiresAt && <p className="mt-0.5 text-[11px] text-slate-500">Key valid until {new Date(status.expiresAt).toLocaleDateString()}.</p>}
        </div>
      </div>
      {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</p>}

      {/* Step 1 */}
      <section>
        <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">1 · Install OwnTracks (free)</h4>
        <div className="mt-2 flex flex-wrap gap-2">
          <a className="btn btn-secondary text-xs" href={PLAY_STORE} target="_blank" rel="noreferrer"><ExternalLink className="h-3.5 w-3.5" />Android</a>
          <a className="btn btn-secondary text-xs" href={APP_STORE} target="_blank" rel="noreferrer"><ExternalLink className="h-3.5 w-3.5" />iPhone</a>
        </div>
      </section>

      {/* Step 2 */}
      <section>
        <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">2 · Connect it to your account</h4>
        {!pairing ? (
          <div className="mt-2 space-y-2">
            <p className="text-xs text-slate-600">This makes a private key just for your phone. It is shown once, then only the phone holds it. {status?.paired ? 'Making a new one disconnects the old phone.' : ''}</p>
            <button type="button" disabled={busy} onClick={() => void change('POST')} className="btn btn-primary text-sm disabled:opacity-50">
              {busy ? <><span className="bb-spinner" aria-hidden="true" />Working…</> : status?.paired ? 'Set up again / another phone' : 'Set up my phone'}
            </button>
          </div>
        ) : (
          <div className="mt-2 space-y-3">
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900"><TriangleAlert className="mr-1 inline h-3.5 w-3.5" />Anyone with this key can send positions as you. Use it on your phone only; do not share screenshots of it.</p>
            {insecure && <p className="text-xs text-amber-800">This is a local address. Open the live website to set up a real phone.</p>}
            <div className="flex flex-wrap items-center gap-2">
              <a href={pairing.owntracks.link} className="btn btn-primary text-sm">Open in OwnTracks</a>
              <button type="button" onClick={downloadConfig} className="btn btn-secondary text-sm"><Download className="h-4 w-4" />Config file</button>
            </div>
            <p className="text-xs text-slate-600">On the phone, tap <strong>Open in OwnTracks</strong>, then <strong>Import</strong> if it asks. Setting up from a computer? Scan this with the phone camera:</p>
            {qr && <img src={qr} alt="QR code that opens OwnTracks with your settings" width={200} height={200} className="rounded-lg border border-slate-200 bg-white" />}
            <details className="text-xs">
              <summary className="w-fit cursor-pointer text-slate-500 hover:text-slate-800">Enter it by hand instead</summary>
              <dl className="mt-2 space-y-1.5">
                <div><dt className="text-slate-500">Mode</dt><dd>HTTP (in Connection)</dd></div>
                <div><dt className="text-slate-500">URL</dt><dd className="break-all font-mono">{pairing.owntracks.url}</dd></div>
                <div><dt className="text-slate-500">Username</dt><dd className="break-all font-mono">{pairing.owntracks.username}</dd></div>
                <div><dt className="text-slate-500">Password</dt><dd className="break-all font-mono">{pairing.owntracks.password}</dd></div>
                <div><dt className="text-slate-500">Monitoring mode</dt><dd>Move</dd></div>
              </dl>
            </details>
          </div>
        )}
      </section>

      {/* Step 3 */}
      <section>
        <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">3 · Let it run in your pocket</h4>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-600">
          <li>Location permission: <strong>Allow all the time</strong>, with <strong>Precise</strong> on.</li>
          <li>Android: Settings → Apps → OwnTracks → Battery → <strong>Unrestricted</strong> (not “Optimised”).</li>
          <li>iPhone: Settings → General → Background App Refresh → on for OwnTracks.</li>
          <li>Keep location (GPS) and mobile data on. Do not swipe OwnTracks away from recent apps.</li>
        </ul>
      </section>

      {/* Step 4 */}
      <section className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void load()} className="btn btn-secondary text-xs"><BatteryMedium className="h-3.5 w-3.5" />Check that it is reporting</button>
        {status?.paired && <button type="button" disabled={busy} onClick={() => void change('DELETE')} className="btn btn-secondary text-xs text-rose-700 disabled:opacity-50">Disconnect phone</button>}
      </section>

      <details className="text-xs">
        <summary className="w-fit cursor-pointer text-slate-500 hover:text-slate-800">Already using Traccar? It still works.</summary>
        <p className="mt-2 text-slate-600">Keep the Traccar client you have. Choose “Set up my phone” above, then in Traccar use the OsmAnd protocol with the server address <span className="break-all font-mono">{pairing?.serverUrl || '(shown after set-up)'}</span> and the identifier <span className="break-all font-mono">{pairing?.identifier || '(shown after set-up)'}</span>. OwnTracks is recommended: it queues positions while offline and needs no manual typing.</p>
      </details>
    </div>
  );
}

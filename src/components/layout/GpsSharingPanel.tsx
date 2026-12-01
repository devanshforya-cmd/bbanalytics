'use client';

import React, { useState } from 'react';
import { MapPin, Smartphone } from 'lucide-react';
import { gpsActions, useGpsSharing } from '@/lib/gps-sharing-store';
import PhoneSetup from '@/components/gps/PhoneSetup';

/** GPS sharing controls, shown in the profile and duty drawer under the duty status. */
export default function GpsSharingPanel({ userId }: { userId: string }) {
  const { allowed, enabled, onDuty, message, lastSaved, automatic, hours } = useGpsSharing();
  const [nativeOpen, setNativeOpen] = useState(false);

  if (!allowed) return null;
  const live = enabled && onDuty;
  return (
    <section aria-label="GPS sharing" className="space-y-3">
      <div>
        <h4 className="text-xs font-medium text-slate-500">GPS sharing</h4>
        <p className="text-[11px] text-slate-500">{automatic ? `On by itself during working hours (${hours}). Nothing to switch on. This tab only reports while it is open; for a locked phone or a pocket, set up background tracking below.` : 'Shares your location with the office while you are on duty.'}</p>
      </div>
      <div className="rounded-xl border border-black/[0.08] bg-white p-3">
        <div className="flex items-start gap-3">
          <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${live ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-400'}`}>
            <MapPin className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1" role="status">
            <p className="text-[13px] font-medium text-slate-900">{!enabled ? 'Not sharing' : !onDuty ? 'Paused, you are off duty' : automatic ? 'Sharing your location (working hours)' : 'Sharing your location'}</p>
            <p className="mt-0.5 text-xs leading-snug text-slate-500">
              {!enabled ? 'Turn on to share your location while this app is open.' : !onDuty ? 'It resumes when you go on duty above.' : message}
              {lastSaved && live ? ` · last confirmed ${lastSaved}` : ''}
            </p>
          </div>
          {!automatic && <button type="button" role="switch" aria-checked={enabled} aria-label="Share GPS from this device" onClick={() => gpsActions.setEnabled(!enabled)}
            className={`relative mt-1 h-6 w-11 shrink-0 rounded-full transition-colors ${enabled ? 'bg-blue-600' : 'bg-slate-300'}`}>
            <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${enabled ? 'translate-x-5' : ''}`} />
          </button>}
        </div>
        {live && <button type="button" onClick={gpsActions.retry} className="mt-2 ml-11 text-xs font-medium text-blue-700 hover:underline">Find my position again</button>}
      </div>

      <details onToggle={(event) => setNativeOpen(event.currentTarget.open)} className="text-xs" open={nativeOpen}>
        <summary className="w-fit cursor-pointer py-1 text-slate-500 hover:text-slate-800"><Smartphone className="mr-1 inline h-3.5 w-3.5" />Keep tracking when the phone is locked</summary>
        <div className="pt-2">{nativeOpen && <PhoneSetup userId={userId} />}</div>
      </details>
    </section>
  );
}

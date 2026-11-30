'use client';

import React, { useState } from 'react';
import { Clock } from 'lucide-react';
import { db } from '@/lib/db/db-service';
import { toast } from '@/components/common/Toast';
import { WEEKDAY_NAMES, type WorkHours } from '@/lib/work-hours';

/** Field working hours: location sharing turns itself on inside them. */
export default function WorkHoursSettings() {
  const [hours, setHours] = useState<WorkHours>(() => db.getWorkHours());
  const save = (next: Partial<WorkHours>) => {
    try { setHours(db.setWorkHours(next)); toast.success('Working hours saved.'); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Not saved.'); }
  };
  return (
    <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="rounded-2xl bg-emerald-50 p-2.5 text-emerald-600"><Clock className="h-5 w-5" /></div>
          <div>
            <h3 className="text-base font-bold text-slate-900">Working hours and location sharing</h3>
            <p className="text-xs text-slate-500">During working hours every field staff member shares their location by itself, with nothing to switch on. It stops at the end of the day, on days off, on holidays and on leave. Staff only need to allow location once on their phone.</p>
          </div>
        </div>
        <label className="relative inline-flex shrink-0 cursor-pointer items-center" title="Share location automatically during working hours">
          <input type="checkbox" checked={hours.autoTracking} onChange={(e) => save({ autoTracking: e.target.checked })} className="peer sr-only" aria-label="Share location automatically during working hours" />
          <div className="h-6 w-11 rounded-full bg-slate-200 after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:border after:border-slate-300 after:bg-white after:transition peer-checked:bg-emerald-600 peer-checked:after:translate-x-full peer-checked:after:border-white" />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3 text-xs">
        <label className="font-semibold text-slate-700">Starts<input type="time" value={hours.start} onChange={(e) => setHours((h) => ({ ...h, start: e.target.value }))} onBlur={() => save({ start: hours.start })} className="mt-1 block rounded-lg border border-slate-300 px-2 py-1.5" /></label>
        <label className="font-semibold text-slate-700">Ends<input type="time" value={hours.end} onChange={(e) => setHours((h) => ({ ...h, end: e.target.value }))} onBlur={() => save({ end: hours.end })} className="mt-1 block rounded-lg border border-slate-300 px-2 py-1.5" /></label>
        <label className="flex items-center gap-2 pb-2 font-semibold text-slate-700"><input type="checkbox" checked={hours.holidaysOff} onChange={(e) => save({ holidaysOff: e.target.checked })} className="h-4 w-4 rounded border-slate-300" />Holidays are days off</label>
      </div>
      <fieldset>
        <legend className="mb-1.5 text-xs font-semibold text-slate-700">Days off</legend>
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAY_NAMES.map((name, day) => {
            const off = hours.offDays.includes(day);
            return <button key={name} type="button" aria-pressed={off} onClick={() => save({ offDays: off ? hours.offDays.filter((d) => d !== day) : [...hours.offDays, day] })}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${off ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>{name}</button>;
          })}
        </div>
      </fieldset>
      <p className="rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-600">Phones only share while the app is open in the browser. For sharing with the phone locked, set up the phone tracker once from each person&apos;s profile menu (GPS sharing → Background tracking on your phone).</p>
    </div>
  );
}

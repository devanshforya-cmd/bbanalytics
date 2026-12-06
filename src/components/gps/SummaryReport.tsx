'use client';

/**
 * Per person over a period: days tracked, kilometres (and how many of them were to or between
 * stores), stores visited, and where the time went — in stores, at the office, at other stops, or
 * travelling. Open a person to see each day, and a day to see its route.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download } from 'lucide-react';
import { formatDuration, type DaySummary } from '@/lib/gps-analysis';
import { bsMonthOf, bsMonthRange, nepalDay } from '@/lib/field-activity';
import { formatBsDateOnly } from '@/lib/nepali-calendar';
import { downloadCsv } from '@/lib/csv-download';
import { rollupByOfficer } from '@/lib/gps-view';

interface Props {
  people: { id: string; name: string }[];
  onOpenDay: (officerId: string, day: string) => void;
  canDownload: boolean;
}

type Preset = 'WEEK' | 'MONTH' | 'LAST_MONTH' | 'CUSTOM';
const shift = (day: string, delta: number) => new Date(Date.parse(`${day}T00:00:00Z`) + delta * 86400000).toISOString().slice(0, 10);
const QUALITY_DOT: Record<DaySummary['quality'], string> = { GOOD: 'bg-emerald-500', FAIR: 'bg-amber-500', POOR: 'bg-rose-500', NONE: 'bg-slate-300' };

export default function SummaryReport({ people, onOpenDay, canDownload }: Props) {
  const today = nepalDay(new Date().toISOString());
  const [preset, setPreset] = useState<Preset>('MONTH');
  const [custom, setCustom] = useState({ from: shift(today, -6), to: today });
  const [rows, setRows] = useState<DaySummary[]>([]);
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [incomplete, setIncomplete] = useState(false);
  const [message, setMessage] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const range = useMemo(() => {
    const month = bsMonthOf(today);
    if (preset === 'WEEK') return { from: shift(today, -6), to: today };
    if (preset === 'MONTH') { const r = bsMonthRange(month); return { from: r.from, to: r.to < today ? r.to : today }; }
    if (preset === 'LAST_MONTH') { const r = bsMonthRange(month, -1); return { from: r.from, to: r.to }; }
    return custom;
  }, [preset, custom, today]);

  useEffect(() => {
    if (range.from > range.to) return;
    let cancelled = false;
    setState('loading'); setMessage('');
    fetch(`/api/gps/summary?from=${range.from}&to=${range.to}`, { cache: 'no-store', credentials: 'same-origin' })
      .then((response) => response.json().then((body) => ({ ok: response.ok, body })))
      .then(({ ok, body }) => {
        if (cancelled) return;
        if (ok && body?.success && Array.isArray(body.data)) { setRows(body.data); setIncomplete(Boolean(body.incomplete)); setState('ok'); }
        else { setRows([]); setMessage(body?.error || 'Could not load the summary.'); setState('error'); }
      })
      .catch(() => { if (!cancelled) { setRows([]); setMessage('Could not reach the server.'); setState('error'); } });
    return () => { cancelled = true; };
  }, [range.from, range.to]);

  const name = (id: string) => people.find((p) => p.id === id)?.name || 'Former staff';
  const totals = useMemo(() => rollupByOfficer(rows).sort((a, b) => b.km - a.km), [rows]);
  const grand = totals.reduce((sum, t) => ({ km: sum.km + t.km, workKm: sum.workKm + t.workKm, store: sum.store + t.storeSeconds, visits: sum.visits + t.storeVisits }), { km: 0, workKm: 0, store: 0, visits: 0 });

  const exportCsv = () => downloadCsv(`gps-summary-${range.from}-to-${range.to}.csv`, [
    ['Person', 'Day', 'Km', 'Km to/between stores', 'Stops', 'Stores visited', 'In stores (min)', 'At office (min)', 'Other stops (min)', 'Travelling (min)', 'No-signal (min)', 'GPS quality', 'Typical accuracy (m)'],
    ...rows.map((r) => [name(r.officerId), r.day, r.km, r.workKm, r.stops, r.storesVisited, Math.round(r.storeSeconds / 60), Math.round(r.officeSeconds / 60), Math.round(r.otherStopSeconds / 60), Math.round(r.movingSeconds / 60), Math.round(r.gapSeconds / 60), r.quality, r.medianAccuracyM ?? '']),
  ]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs font-medium" role="tablist" aria-label="Period">
          {([['WEEK', 'Last 7 days'], ['MONTH', 'This month'], ['LAST_MONTH', 'Last month'], ['CUSTOM', 'Custom']] as [Preset, string][]).map(([value, label]) => (
            <button key={value} type="button" role="tab" aria-selected={preset === value} onClick={() => setPreset(value)} className={`rounded-md px-3 py-1.5 ${preset === value ? 'bg-white font-bold text-slate-900 shadow-sm' : 'text-slate-600'}`}>{label}</button>
          ))}
        </div>
        {preset === 'CUSTOM' && (
          <div className="flex items-center gap-2 text-xs">
            <input type="date" aria-label="From" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })} className="rounded-lg border border-slate-300 px-2 py-1.5" />
            <span>to</span>
            <input type="date" aria-label="To" value={custom.to} min={custom.from} max={today} onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })} className="rounded-lg border border-slate-300 px-2 py-1.5" />
          </div>
        )}
        <p className="pb-1.5 text-xs text-slate-500">{formatBsDateOnly(`${range.from}T12:00:00`)} – {formatBsDateOnly(`${range.to}T12:00:00`)}</p>
        {canDownload && rows.length > 0 && <button type="button" onClick={exportCsv} className="btn btn-secondary ml-auto text-xs"><Download className="h-3.5 w-3.5" />Download CSV</button>}
      </div>

      {state === 'error' && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">{message}</div>}
      {incomplete && <div role="status" className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900">Some older days are still being calculated. Reload in a moment to include them.</div>}
      {state === 'loading' && <div className="h-40 animate-pulse rounded-2xl bg-slate-100" />}

      {state === 'ok' && totals.length === 0 && <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">No GPS was recorded in this period.</div>}

      {state === 'ok' && totals.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">Person</th><th className="px-3 py-2 text-right font-medium">Days</th><th className="px-3 py-2 text-right font-medium">Distance</th>
                <th className="px-3 py-2 text-right font-medium">To / between stores</th><th className="px-3 py-2 text-right font-medium">Stores visited</th><th className="px-3 py-2 text-right font-medium">In stores</th>
                <th className="px-3 py-2 text-right font-medium">At office</th><th className="px-3 py-2 text-right font-medium">Other stops</th><th className="px-3 py-2 text-right font-medium">Travelling</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {totals.map((t) => {
                const expanded = open === t.officerId;
                return (
                  <React.Fragment key={t.officerId}>
                    <tr className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(expanded ? null : t.officerId)}>
                      <td className="px-3 py-2 font-semibold text-slate-900"><button type="button" aria-expanded={expanded} className="flex items-center gap-1.5 text-left">{expanded ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}{name(t.officerId)}{t.poorDays > 0 && <span className="rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700" title="Days with poor GPS quality">{t.poorDays} poor</span>}</button></td>
                      <td className="px-3 py-2 text-right tabular-nums">{t.days}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-semibold">{t.km.toFixed(1)} km<span className="block text-[11px] font-normal text-slate-500">{t.avgKmPerDay.toFixed(1)} / day</span></td>
                      <td className="px-3 py-2 text-right tabular-nums">{t.workKm.toFixed(1)} km</td>
                      <td className="px-3 py-2 text-right tabular-nums">{t.storeVisits}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatDuration(t.storeSeconds)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatDuration(t.officeSeconds)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatDuration(t.otherStopSeconds)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatDuration(t.movingSeconds)}</td>
                    </tr>
                    {expanded && rows.filter((r) => r.officerId === t.officerId).sort((a, b) => b.day.localeCompare(a.day)).map((r) => (
                      <tr key={r.day} className="bg-slate-50/70 text-xs">
                        <td className="px-3 py-1.5 pl-9"><button type="button" onClick={() => onOpenDay(r.officerId, r.day)} className="flex items-center gap-2 font-medium text-blue-700 hover:underline"><span className={`h-2 w-2 rounded-full ${QUALITY_DOT[r.quality]}`} title={`GPS quality: ${r.quality.toLowerCase()}`} />{formatBsDateOnly(`${r.day}T12:00:00`)}</button></td>
                        <td className="px-3 py-1.5" />
                        <td className="px-3 py-1.5 text-right tabular-nums">{r.km.toFixed(1)} km</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{r.workKm.toFixed(1)} km</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{r.storesVisited}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{formatDuration(r.storeSeconds)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{formatDuration(r.officeSeconds)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{formatDuration(r.otherStopSeconds)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{formatDuration(r.movingSeconds)}</td>
                      </tr>
                    ))}
                  </React.Fragment>
                );
              })}
            </tbody>
            <tfoot className="border-t-2 border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800">
              <tr><td className="px-3 py-2">Everyone</td><td /><td className="px-3 py-2 text-right tabular-nums">{grand.km.toFixed(1)} km</td><td className="px-3 py-2 text-right tabular-nums">{grand.workKm.toFixed(1)} km</td><td className="px-3 py-2 text-right tabular-nums">{grand.visits}</td><td className="px-3 py-2 text-right tabular-nums">{formatDuration(grand.store)}</td><td colSpan={3} /></tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="text-[11px] text-slate-500">Distance follows the road each trip was matched to (straight between GPS points only where a trip could not be matched). Time with no signal is never added. “To / between stores” is the part of the distance that started or ended at a store.</p>
    </div>
  );
}

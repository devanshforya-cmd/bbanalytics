'use client';

import { useMemo } from 'react';

const DAY_MS = 86400000;
const shift = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10);
const monthEnd = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
const previousMonth = (day: string) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
const spanOf = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;

const field = 'mt-1 block min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 disabled:opacity-60';

/**
 * From and To pickers with a few quick ranges, kept inside the dates the link allows.
 * The server checks the same limits again, so this only makes the right choice the easy one.
 */
export default function DateRangeFilter({ from, to, min, max, maxDays, onChange, disabled }: { from: string; to: string; min: string; max: string; maxDays: number; onChange: (from: string, to: string) => void; disabled?: boolean }) {
  const quick = useMemo(() => {
    const last = previousMonth(max);
    const list = [
      { label: 'Last 7 days', from: shift(max, -6), to: max },
      { label: 'Last 30 days', from: shift(max, -29), to: max },
      { label: 'This month', from: `${max.slice(0, 7)}-01`, to: max },
      { label: 'Last month', from: `${last}-01`, to: monthEnd(last) },
    ];
    return list.filter((entry) => spanOf(entry.from, entry.to) <= maxDays && entry.to >= min).map((entry) => ({ ...entry, from: entry.from < min ? min : entry.from }));
  }, [max, min, maxDays]);
  const upper = to > max ? to : max;

  // Keep the range in order and no longer than allowed: moving one end pulls the other along instead of failing.
  const pickFrom = (value: string) => {
    if (!value) return;
    let nextTo = to;
    if (value > nextTo) nextTo = value;
    if (spanOf(value, nextTo) > maxDays) nextTo = shift(value, maxDays - 1);
    onChange(value, nextTo > upper ? upper : nextTo);
  };
  const pickTo = (value: string) => {
    if (!value) return;
    let nextFrom = from;
    if (value < nextFrom) nextFrom = value;
    if (spanOf(nextFrom, value) > maxDays) nextFrom = shift(value, -(maxDays - 1));
    onChange(nextFrom < min ? min : nextFrom, value);
  };

  return (
    <div className="flex flex-wrap items-end gap-3" role="group" aria-label="Date range">
      <label className="text-xs font-semibold text-slate-700">From
        <input type="date" value={from} min={min} max={upper} disabled={disabled} onChange={(event) => pickFrom(event.target.value)} className={field} /></label>
      <label className="text-xs font-semibold text-slate-700">To
        <input type="date" value={to} min={min} max={upper} disabled={disabled} onChange={(event) => pickTo(event.target.value)} className={field} /></label>
      <div className="flex flex-wrap items-center gap-1.5 pb-0.5" aria-label="Quick ranges">
        {quick.map((entry) => {
          const active = entry.from === from && entry.to === to;
          return <button key={entry.label} type="button" disabled={disabled} aria-pressed={active} onClick={() => onChange(entry.from, entry.to)}
            className={`min-h-[34px] rounded-full px-3 text-xs font-semibold disabled:opacity-60 ${active ? 'bg-blue-700 text-white' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>{entry.label}</button>;
        })}
      </div>
    </div>
  );
}

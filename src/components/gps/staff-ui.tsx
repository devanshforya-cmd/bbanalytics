import type { Tone } from '@/lib/gps-view';
import type { PlaceKind } from '@/lib/gps-analysis';
import { escapeHtml, type StoreState } from './map-types';
import { KIND_LABEL, kindChipHtml, PLACE_COLOR, STATE_COLOR, STATE_MARK, STATE_TEXT } from './store-icons';

export { PLACE_COLOR };

export const TONE_COLOR: Record<Tone, string> = { stop: '#059669', move: '#2563eb', warn: '#d97706', idle: '#94a3b8' };
export const TONE_PILL: Record<Tone, string> = {
  stop: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  move: 'bg-blue-50 text-blue-800 border-blue-200',
  warn: 'bg-amber-50 text-amber-900 border-amber-200',
  idle: 'bg-slate-100 text-slate-600 border-slate-200',
};

export const initials = (name: string) => name.split(/\s+/).map((part) => part[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || '?';

export function staffMarkerHtml(name: string, color: string, selected: boolean): string {
  const ring = selected ? '0 0 0 3px rgba(37,99,235,.55), 0 2px 6px rgba(0,0,0,.45)' : '0 1px 4px rgba(0,0,0,.4)';
  return `<div style="width:34px;height:34px;border-radius:9999px;background:${color};color:#fff;border:3px solid #fff;box-shadow:${ring};display:flex;align-items:center;justify-content:center;font:700 12px system-ui,sans-serif">${escapeHtml(initials(name))}</div>`;
}

export function stopMarkerHtml(number: number, color: string): string {
  return `<div style="width:26px;height:26px;border-radius:9999px;background:${color};color:#fff;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;font:700 12px system-ui,sans-serif">${number}</div>`;
}

/** What the pins on the map mean. Pass the kinds that are actually on the map; `states` adds the visit badges. */
export function MapLegend({ kinds, states = false }: { kinds: PlaceKind[]; states?: StoreState[] | false }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-600" aria-label="Map legend">
      {kinds.map((kind) => (
        <span key={kind} className="inline-flex items-center gap-1.5"><span aria-hidden dangerouslySetInnerHTML={{ __html: kindChipHtml(kind, 20) }} />{KIND_LABEL[kind]}</span>
      ))}
      {states && states.map((state) => (
        <span key={state} className="inline-flex items-center gap-1.5" title={STATE_TEXT[state]}>
          <span aria-hidden className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold text-white" style={{ background: STATE_COLOR[state] }}>{STATE_MARK[state]}</span>{STATE_TEXT[state]}
        </span>
      ))}
    </div>
  );
}

export function Stat({ label, value, sub, tone = 'text-slate-900' }: { label: string; value: string | number; sub?: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 text-xl font-bold leading-tight ${tone}`}>{value}</p>
      {sub && <p className="mt-0.5 text-[11px] text-slate-500">{sub}</p>}
    </div>
  );
}

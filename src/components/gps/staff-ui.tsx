import type { Tone } from '@/lib/gps-view';
import type { PlaceKind } from '@/lib/gps-analysis';
import { escapeHtml } from './map-types';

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

export const PLACE_COLOR: Record<PlaceKind | 'NONE', string> = { RETAILER: '#059669', BRANCH: '#0d9488', DISTRIBUTOR: '#7c3aed', OFFICE: '#4f46e5', NONE: '#d97706' };

export function stopMarkerHtml(number: number, color: string): string {
  return `<div style="width:26px;height:26px;border-radius:9999px;background:${color};color:#fff;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;font:700 12px system-ui,sans-serif">${number}</div>`;
}

export function officeMarkerHtml(): string {
  return '<div style="width:28px;height:28px;border-radius:8px;background:#4f46e5;color:#fff;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;font:700 11px system-ui,sans-serif">HQ</div>';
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

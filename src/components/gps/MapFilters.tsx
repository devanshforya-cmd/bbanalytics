'use client';

/**
 * The bar above the live map: which kinds of place to show, whose beat to look at (and on which
 * weekday), which distributor or chain to look inside, and a name search. Presentational: the board
 * owns the state, so the same bar works in the page and in the full-screen map.
 */
import React from 'react';
import { RotateCcw, Search } from 'lucide-react';
import type { Weekday } from '@/lib/types';
import { MAP_CHANNELS, type MapChannel, type MapDay, type MapFilter, type UnpinnedPlace, CHANNEL_LABEL } from '@/lib/map-filter';
import { WEEKDAYS, WEEKDAY_SHORT } from '@/lib/weekly-beat';
import { PLACE_COLOR } from './store-icons';

export interface MapFilterBarProps {
  filter: MapFilter;
  onChange: (next: MapFilter) => void;
  /** How many places each channel chip would show right now. */
  counts: Record<MapChannel, number>;
  riders: { id: string; name: string; stops: number }[];
  accounts: { id: string; name: string; count: number }[];
  shown: number;
  total: number;
  unpinned: UnpinnedPlace[];
  filtered: boolean;
  onReset: () => void;
  /** Tighter layout for the full-screen map. */
  compact?: boolean;
}

const field = 'h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-800 outline-none focus:border-blue-500';

export default function MapFilterBar({ filter, onChange, counts, riders, accounts, shown, total, unpinned, filtered, onReset, compact = false }: MapFilterBarProps) {
  const set = (patch: Partial<MapFilter>) => onChange({ ...filter, ...patch });
  const toggle = (channel: MapChannel) => {
    const next = new Set(filter.channels);
    if (next.has(channel)) next.delete(channel); else next.add(channel);
    set({ channels: next });
  };
  const allOn = filter.channels.size === MAP_CHANNELS.length;

  return (
    <div className={`rounded-2xl border border-slate-200 bg-white ${compact ? 'p-2.5' : 'p-3'}`} role="group" aria-label="Map filters">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Kinds of place">
        {MAP_CHANNELS.map((channel) => {
          const on = filter.channels.has(channel.id);
          return (
            <button key={channel.id} type="button" aria-pressed={on} onClick={() => toggle(channel.id)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${on ? 'border-slate-300 bg-white text-slate-900 shadow-xs' : 'border-dashed border-slate-300 bg-slate-50 text-slate-400 line-through'}`}>
              <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: on ? PLACE_COLOR[channel.kind] : '#cbd5e1' }} />
              {channel.label} <span className="tabular-nums text-slate-500">{counts[channel.id]}</span>
            </button>
          );
        })}
        <button type="button" onClick={() => set({ channels: new Set(allOn ? [] : MAP_CHANNELS.map((c) => c.id)) })} className="rounded-md px-1.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50">{allOn ? 'Hide all' : 'Show all'}</button>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-xs text-slate-600">
          <span className="font-medium">Beat of</span>
          <select value={filter.officerId} onChange={(e) => set({ officerId: e.target.value, day: 'ANY' })} className={`${field} max-w-[11rem]`} aria-label="Show only this rider's beat">
            <option value="">All stores</option>
            {riders.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.stops} {r.stops === 1 ? 'stop' : 'stops'})</option>)}
          </select>
        </label>
        {filter.officerId && (
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <span className="font-medium">Day</span>
            <select value={filter.day} onChange={(e) => set({ day: e.target.value as MapDay })} className={field} aria-label="Weekday of the beat">
              <option value="ANY">Any day</option>
              {WEEKDAYS.map((d: Weekday) => <option key={d} value={d}>{WEEKDAY_SHORT[d]}</option>)}
            </select>
          </label>
        )}
        <label className="flex items-center gap-1.5 text-xs text-slate-600">
          <span className="font-medium">Inside</span>
          <select value={filter.insideId} onChange={(e) => set({ insideId: e.target.value })} className={`${field} max-w-[12rem]`} aria-label="Show only what is inside this distributor or chain">
            <option value="">Everything</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.count})</option>)}
          </select>
        </label>
        <label className="relative">
          <span className="sr-only">Find a place</span>
          <Search className="pointer-events-none absolute left-2 top-2 h-4 w-4 text-slate-400" aria-hidden="true" />
          <input type="search" value={filter.query} onChange={(e) => set({ query: e.target.value })} placeholder="Find a place" className={`${field} w-40 pl-7`} />
        </label>
        {filtered && <button type="button" onClick={onReset} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"><RotateCcw className="h-3.5 w-3.5" />Reset</button>}
      </div>

      <div className="mt-2 text-[11px] text-slate-500">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1" aria-live="polite"><span><strong className="text-slate-800">{shown}</strong> of {total} places on the map{filter.officerId ? ` · beat of ${riders.find((r) => r.id === filter.officerId)?.name || 'this rider'}${filter.day !== 'ANY' ? `, ${WEEKDAY_SHORT[filter.day]}` : ''}` : ''}</span>
          {shown === 0 && total > 0 && <span className="font-semibold text-amber-700">Nothing matches these filters.</span>}
        </p>
        {unpinned.length > 0 && (
          <details className="mt-1">
            <summary className="cursor-pointer list-none font-medium text-amber-700 hover:underline">{unpinned.length} {unpinned.length === 1 ? 'place has' : 'places have'} no location, so not on the map</summary>
            <div className="mt-1 max-h-32 overflow-y-auto rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
              <p className="mb-1">Open the store and set its location to see it here.</p>
              <ul className="space-y-0.5">{unpinned.slice(0, 80).map((p) => <li key={p.id}>{p.name} <span className="text-amber-700">· {CHANNEL_LABEL[p.channel]}</span></li>)}</ul>
              {unpinned.length > 80 && <p className="mt-1">and {unpinned.length - 80} more</p>}
            </div>
          </details>
        )}
      </div>
    </div>
  );
}


'use client';

import React, { useEffect, useState } from 'react';
import { Clock, Layers, Route as RouteIcon, X } from 'lucide-react';
import type { Trip } from '@/lib/gps-analysis';
import { nepalTimeLabel } from '@/lib/attendance';
import { OVERLAP_STEPS, ROUTE_STYLES, TIME_GRADIENT, tripColor, type RouteStyle } from '@/lib/route-style';
import type { RouteSummary } from './route-layers';

const STORAGE_KEY = 'bb_route_style_v1';
const ICON: Record<RouteStyle, React.ComponentType<{ className?: string }>> = { TRIP: RouteIcon, OVERLAP: Layers, TIME: Clock };

/** The chosen colouring is remembered on this device. */
export function useRouteStyle(): [RouteStyle, (style: RouteStyle) => void] {
  const [style, setStyle] = useState<RouteStyle>('TRIP');
  useEffect(() => {
    try { const saved = localStorage.getItem(STORAGE_KEY); if (saved === 'TRIP' || saved === 'OVERLAP' || saved === 'TIME') setStyle(saved); } catch { /* storage may be unavailable; the choice then lasts for this visit */ }
  }, []);
  const choose = (next: RouteStyle) => {
    setStyle(next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* same */ }
  };
  return [style, choose];
}

/**
 * Chooses how the routes are coloured and explains the colours: every trip in its own colour (tap one to look at it
 * alone), how many times each street was used, or the time of day.
 */
export default function RouteStyleBar({ trips, style, onStyle, focus, onFocus, summary }: {
  trips: Trip[]; style: RouteStyle; onStyle: (style: RouteStyle) => void; focus: number | null; onFocus: (trip: number | null) => void; summary: RouteSummary | null;
}) {
  if (!trips.length) return null;
  const hint = ROUTE_STYLES.find((entry) => entry.key === style)?.hint;
  const repeated = summary && summary.totalKm > 0 ? Math.round(summary.repeatedKm / summary.totalKm * 100) : null;
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-2.5" aria-label="Route colours">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div role="radiogroup" aria-label="Colour the routes by" className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs font-medium">
          {ROUTE_STYLES.map((entry) => {
            const Icon = ICON[entry.key];
            return (
              <button key={entry.key} type="button" role="radio" aria-checked={style === entry.key} onClick={() => onStyle(entry.key)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 ${style === entry.key ? 'bg-white font-bold text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
                <Icon className="h-3.5 w-3.5" />{entry.label}
              </button>
            );
          })}
        </div>
        <p className="w-full min-w-0 text-xs text-slate-600 sm:w-auto sm:flex-1">{hint}</p>
        {focus != null && (
          <button type="button" onClick={() => onFocus(null)} className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white">
            Trip {focus + 1} only<X className="h-3 w-3" aria-hidden="true" /><span className="sr-only">Show all trips</span>
          </button>
        )}
      </div>

      {style === 'TRIP' && (
        <ul className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto" aria-label="Trips">
          {trips.map((trip) => (
            <li key={trip.index}>
              <button type="button" onClick={() => onFocus(focus === trip.index ? null : trip.index)} aria-pressed={focus === trip.index}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-xs ${focus === trip.index ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
                <span className="h-2.5 w-5 shrink-0 rounded-full" style={{ background: tripColor(trip.index) }} aria-hidden="true" />
                <span className="font-semibold">Trip {trip.index + 1}</span>
                <span className={focus === trip.index ? 'text-slate-200' : 'text-slate-500'}>{trip.km.toFixed(1)} km · {nepalTimeLabel(trip.startAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {style === 'OVERLAP' && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-700">
          {OVERLAP_STEPS.map((step) => (
            <span key={step.passes} className="inline-flex items-center gap-1.5">
              <span className="w-7 rounded-full" style={{ background: step.color, height: step.weight }} aria-hidden="true" />{step.label}
            </span>
          ))}
          {repeated != null && summary && (
            <span className="text-slate-600"><strong className="text-slate-900">{summary.repeatedKm.toFixed(1)} of {summary.totalKm.toFixed(1)} km</strong> ({repeated}%) was on streets used more than once.</span>
          )}
        </div>
      )}

      {style === 'TIME' && summary?.startAt && summary.endAt && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-700">
          <span className="font-semibold">{nepalTimeLabel(summary.startAt)}</span>
          <span className="h-2.5 w-32 rounded-full sm:w-56" style={{ background: TIME_GRADIENT }} aria-hidden="true" />
          <span className="font-semibold">{nepalTimeLabel(summary.endAt)}</span>
          <span className="text-slate-500">first trip to last trip</span>
        </div>
      )}
    </div>
  );
}

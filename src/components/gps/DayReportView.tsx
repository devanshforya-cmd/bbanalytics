'use client';

/**
 * One person, one day: the route on the map, every stop with how long it lasted and which store or
 * the office it was, every trip with its kilometres, any time the phone went quiet, and a check of
 * the visits they logged against where the GPS says they really were.
 */
import React, { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { ChevronLeft, ChevronRight, Download, Signal } from 'lucide-react';
import { formatDuration } from '@/lib/gps-analysis';
import { nepalTimeLabel } from '@/lib/attendance';
import { nepalDay } from '@/lib/field-activity';
import { formatBsDateOnly } from '@/lib/nepali-calendar';
import { downloadCsv } from '@/lib/csv-download';
import type { DayReport } from '@/lib/gps-types';
import { BASIS_NOTE, matchVisits, VERDICT_TEXT, type VisitVerdict } from '@/lib/gps-view';
import type { PinnedStore } from '@/lib/store-presence';
import type { MapArrow, MapMarker, MapStore, StoreState } from './map-types';
import { MapLegend, PLACE_COLOR, Stat } from './staff-ui';
import { routeLayers, TRIP_LABEL } from './route-layers';
import RouteStyleBar, { useRouteStyle } from './RouteStyleBar';
import { tripColor } from '@/lib/route-style';

const TrackMap = dynamic(() => import('./TrackMap'), { ssr: false, loading: () => <div className="h-[460px] animate-pulse rounded-2xl bg-slate-100" /> });

interface Props {
  people: { id: string; name: string }[];
  officerId: string;
  day: string;
  onChange: (officerId: string, day: string) => void;
  canDownload: boolean;
  /** Every pinned store: lets the map put stops on the store's real pin and show other stores on request. */
  stores?: PinnedStore[];
}

const shiftDay = (day: string, delta: number) => new Date(Date.parse(`${day}T00:00:00Z`) + delta * 86400000).toISOString().slice(0, 10);
const QUALITY = { GOOD: ['Good', 'text-emerald-700'], FAIR: ['Fair', 'text-amber-700'], POOR: ['Poor', 'text-rose-700'], NONE: ['No data', 'text-slate-500'] } as const;
const VERDICT_STYLE: Record<VisitVerdict, string> = {
  CONFIRMED: 'bg-emerald-50 text-emerald-800 border-emerald-200', NOT_AT_STORE: 'bg-rose-50 text-rose-800 border-rose-200', NO_CHECKIN: 'bg-amber-50 text-amber-900 border-amber-200',
  SKIPPED: 'bg-slate-100 text-slate-600 border-slate-200', NOT_VISITED: 'bg-slate-100 text-slate-600 border-slate-200',
};
const time = (iso: string | null | undefined) => nepalTimeLabel(iso || undefined);

export default function DayReportView({ people, officerId, day, onChange, canDownload, stores = [] }: Props) {
  const [report, setReport] = useState<DayReport | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const today = nepalDay(new Date().toISOString());

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(''); setOpenId(null);
    const load = async (quiet: boolean) => {
      try {
        const response = await fetch(`/api/gps/day?officerId=${encodeURIComponent(officerId)}&day=${day}`, { cache: 'no-store', credentials: 'same-origin' });
        const body = await response.json().catch(() => null);
        if (!response.ok || !body?.success) throw new Error(body?.error || `Could not load this day (${response.status}).`);
        if (!cancelled) { setReport(body.data); setError(''); }
      } catch (e) { if (!cancelled && !quiet) { setReport(null); setError(e instanceof Error ? e.message : 'Could not load this day.'); } }
      finally { if (!cancelled) setLoading(false); }
    };
    void load(false);
    const timer = day === today ? window.setInterval(() => { if (document.visibilityState === 'visible') void load(true); }, 30000) : null;
    return () => { cancelled = true; if (timer) window.clearInterval(timer); };
  }, [officerId, day, today]);

  const analysis = report?.analysis;
  const visits = useMemo(() => report && analysis ? matchVisits(report.beats, analysis.stops) : null, [report, analysis]);
  // Where each known place really is, so a stop at a store is pinned on the store itself.
  const where = useMemo(() => {
    const map = new Map<string, { lat: number; lng: number }>(stores.map((store) => [store.id, store]));
    for (const beat of report?.beats || []) if (beat.lat != null && beat.lng != null) map.set(beat.entityId, { lat: beat.lat, lng: beat.lng });
    if (report?.office) map.set('office', report.office);
    return map;
  }, [stores, report]);
  const [routeStyle, setRouteStyle] = useRouteStyle();
  const [focusTrip, setFocusTrip] = useState<number | null>(null);
  useEffect(() => { setFocusTrip(null); }, [officerId, day]);
  const layers = useMemo(() => {
    if (!analysis) return { lines: [], markers: [], stores: [] as MapStore[], arrows: [] as MapArrow[], summary: null };
    const state = new Map<number, StoreState>();
    for (const row of visits?.rows || []) if (row.stop) state.set(row.stop.index, row.verdict === 'CONFIRMED' ? 'VISITED' : 'UNLOGGED');
    for (const stop of visits?.unplanned || []) state.set(stop.index, 'UNLOGGED');
    return routeLayers(analysis, { onStop: (index) => setOpenId(`stop-${index}`), placeAt: (id) => where.get(id), stateOf: (stop) => state.get(stop.index), style: routeStyle, focus: focusTrip });
  }, [analysis, visits, where, routeStyle, focusTrip]);

  const markers: MapMarker[] = [...layers.markers];
  const mapStores: MapStore[] = [...layers.stores];
  const drawnPlaces = new Set(analysis?.stops.flatMap((stop) => (stop.place ? [stop.place.id] : [])));
  // Planned stores the GPS never stopped at: shown where they are, with how the visit stands.
  const kindOf = new Map(stores.map((store) => [store.id, store.kind]));
  for (const row of visits?.rows || []) {
    if (row.stop || row.beat.lat == null || row.beat.lng == null) continue;
    const state: StoreState = row.verdict === 'NOT_AT_STORE' ? 'MISMATCH' : row.verdict === 'SKIPPED' ? 'MISSED' : day >= today ? 'PENDING' : 'MISSED';
    drawnPlaces.add(row.beat.entityId);
    mapStores.push({ id: `beat-${row.beat.id}`, lat: row.beat.lat, lng: row.beat.lng, name: row.beat.storeName, kind: kindOf.get(row.beat.entityId) ?? 'RETAILER', state, showLabel: true, z: 100 });
  }
  if (report?.office && !drawnPlaces.has('office')) mapStores.push({ id: 'office', lat: report.office.lat, lng: report.office.lng, name: report.office.label?.trim() || 'Office', kind: 'OFFICE', z: 50 });
  if (showAll) for (const store of stores) if (!drawnPlaces.has(store.id)) mapStores.push({ id: `all-${store.id}`, lat: store.lat, lng: store.lng, name: store.name, kind: store.kind });
  const legendKinds = [...new Set(mapStores.map((store) => store.kind))];
  const legendStates = [...new Set(mapStores.flatMap((store) => (store.state ? [store.state] : [])))];
  // A faint trace of every cleaned fix, under the coloured trips, shows where the phone really was. When every trip is
  // drawn along the road it is left out: straight lines between sparse fixes beside a road route only confuse.
  const trace = analysis && analysis.trace.length > 1 && analysis.kmBasis !== 'ROAD' ? [{ id: 'trace', points: analysis.trace.map((p) => [p[0], p[1]] as [number, number]), color: '#0f172a', weight: 1, opacity: 0.25 }] : [];

  const timeline = useMemo(() => {
    if (!analysis) return [];
    return [
      ...analysis.stops.map((stop) => ({ at: stop.startAt, kind: 'stop' as const, stop })),
      ...analysis.trips.map((trip) => ({ at: trip.startAt, kind: 'trip' as const, trip })),
      ...analysis.gaps.map((gap) => ({ at: gap.startAt, kind: 'gap' as const, gap })),
    ].sort((a, b) => a.at.localeCompare(b.at) || (a.kind === 'stop' ? -1 : 1));
  }, [analysis]);

  const exportCsv = () => {
    if (!analysis || !report) return;
    downloadCsv(`gps-${report.officerName.replace(/\s+/g, '-').toLowerCase()}-${day}.csv`, [
      ['Type', 'From', 'To', 'Duration (min)', 'Place / route', 'Kind', 'Km', 'Accuracy (m)', 'Notes'],
      ...timeline.map((item) => item.kind === 'stop'
        ? ['Stop', time(item.stop.startAt), item.stop.ongoing ? 'now' : time(item.stop.endAt), Math.round(item.stop.seconds / 60), item.stop.place?.name || 'Other stop', item.stop.place ? (item.stop.place.kind === 'OFFICE' ? 'Office' : 'Store') : 'Other', '', item.stop.accuracyM ?? '', item.stop.bridgedSeconds ? `phone quiet ${Math.round(item.stop.bridgedSeconds / 60)} min` : '']
        : item.kind === 'trip'
          ? ['Trip', time(item.trip.startAt), item.trip.ongoing ? 'now' : time(item.trip.endAt), Math.round(item.trip.seconds / 60), `${item.trip.from || 'Start'} → ${item.trip.to || 'now'}`, TRIP_LABEL[item.trip.kind], item.trip.km, '', item.trip.gapKm ? `${item.trip.gapKm} km across a signal gap, not counted` : '']
          : ['No signal', time(item.gap.startAt), time(item.gap.endAt), Math.round(item.gap.seconds / 60), '', '', '', '', `${(item.gap.distanceM / 1000).toFixed(1)} km straight line, not counted`]),
      [],
      ['Total km', '', '', '', '', '', analysis.km, '', `to/between stores ${analysis.workKm}`],
    ]);
  };

  const quality = QUALITY[analysis?.quality || 'NONE'];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-slate-700">Person
          <select value={officerId} onChange={(e) => onChange(e.target.value, day)} className="mt-1 block min-w-[12rem] rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal">
            {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </label>
        <div>
          <span className="block text-xs font-semibold text-slate-700">Day</span>
          <div className="mt-1 flex items-center gap-1">
            <button type="button" aria-label="Previous day" onClick={() => onChange(officerId, shiftDay(day, -1))} className="rounded-lg border border-slate-300 p-2 hover:bg-slate-50"><ChevronLeft className="h-4 w-4" /></button>
            <input type="date" aria-label="Day" value={day} max={today} onChange={(e) => e.target.value && onChange(officerId, e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <button type="button" aria-label="Next day" disabled={day >= today} onClick={() => onChange(officerId, shiftDay(day, 1))} className="rounded-lg border border-slate-300 p-2 hover:bg-slate-50 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
            {day !== today && <button type="button" onClick={() => onChange(officerId, today)} className="btn btn-secondary text-xs">Today</button>}
          </div>
        </div>
        <p className="pb-2 text-xs text-slate-500">{formatBsDateOnly(`${day}T12:00:00`)}</p>
        {canDownload && analysis && analysis.stops.length + analysis.trips.length > 0 && <button type="button" onClick={exportCsv} className="btn btn-secondary ml-auto text-xs"><Download className="h-3.5 w-3.5" />Download CSV</button>}
      </div>

      {error && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">{error}</div>}
      {loading && !report && <div className="h-40 animate-pulse rounded-2xl bg-slate-100" />}

      {analysis && analysis.fixes.used === 0 && !loading && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
          <p className="font-semibold text-slate-800">No usable GPS for {report!.officerName} on this day.</p>
          <p className="mt-1">{analysis.fixes.received ? `${analysis.fixes.received} positions arrived but none were precise enough.` : 'The phone did not report anything. For tracking in a pocket it needs the Brand Bucket Field app (Android) or OwnTracks, set up under Profile → GPS sharing.'}</p>
        </div>
      )}

      {analysis && analysis.fixes.used > 0 && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
            <Stat label="Distance" value={`${analysis.km.toFixed(1)} km`} sub={`${analysis.workKm.toFixed(1)} km to or between stores · ${BASIS_NOTE[analysis.kmBasis ?? 'GPS']}`} />
            <Stat label="Stops" value={analysis.stops.length} sub={`${analysis.storesVisited} store${analysis.storesVisited === 1 ? '' : 's'} visited`} />
            <Stat label="In stores" value={formatDuration(analysis.storeSeconds)} />
            <Stat label="At office" value={formatDuration(analysis.officeSeconds)} />
            <Stat label="Other stops" value={formatDuration(analysis.otherStopSeconds)} sub="not at a known store" />
            <Stat label="Travelling" value={formatDuration(analysis.movingSeconds)} />
            <Stat label="GPS quality" value={quality[0]} tone={quality[1]} sub={analysis.accuracy.medianM != null ? `typically ±${analysis.accuracy.medianM} m${analysis.gaps.length ? ` · ${analysis.gaps.length} gap${analysis.gaps.length > 1 ? 's' : ''}` : ''}` : undefined} />
          </div>

          <div className="space-y-2">
            {analysis && <RouteStyleBar trips={analysis.trips} style={routeStyle} onStyle={setRouteStyle} focus={focusTrip} onFocus={setFocusTrip} summary={layers.summary} />}
            <TrackMap markers={markers} lines={[...trace, ...layers.lines]} arrows={layers.arrows} stores={mapStores} fitKey={`${officerId}:${day}`} openId={openId} className="h-[420px] lg:h-[520px]" label="Route map" />
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
              <MapLegend kinds={legendKinds} states={legendStates} />
              {stores.length > 0 && (
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />Show all store pins ({stores.length})
                </label>
              )}
            </div>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-900">Timeline</h3>
              <ol className="mt-3 space-y-1.5">
                {timeline.map((item) => item.kind === 'stop' ? (
                  <li key={`s${item.stop.index}`}>
                    <button type="button" onClick={() => setOpenId(`stop-${item.stop.index}`)} className="flex w-full items-start gap-3 rounded-xl bg-slate-50 px-3 py-2 text-left hover:bg-slate-100">
                      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white" style={{ background: PLACE_COLOR[item.stop.place?.kind ?? 'NONE'] }}>{item.stop.index + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-slate-900">{item.stop.place?.name || 'Stopped (not at a known store)'}</span>
                        <span className="block text-xs text-slate-600">{time(item.stop.startAt)} – {item.stop.ongoing ? 'now' : time(item.stop.endAt)} · <strong>{formatDuration(item.stop.seconds)}</strong>{item.stop.accuracyM != null ? ` · ±${Math.round(item.stop.accuracyM)} m` : ''}{item.stop.bridgedSeconds > 0 ? ` · phone quiet ${formatDuration(item.stop.bridgedSeconds)}` : ''}</span>
                      </span>
                    </button>
                  </li>
                ) : item.kind === 'trip' ? (
                  <li key={`t${item.trip.index}`} className="flex items-start gap-3 px-3 py-1 text-xs text-slate-600">
                    <span className="mt-1 h-3 w-1.5 shrink-0 rounded-full" style={{ background: tripColor(item.trip.index) }} aria-hidden="true" />
                    <span><strong className="text-slate-800">{item.trip.km.toFixed(1)} km</strong>{item.trip.road ? ' by road' : ' straight-line'} · {formatDuration(item.trip.seconds)} · {TRIP_LABEL[item.trip.kind].toLowerCase()}{item.trip.avgSpeedKmh ? ` · avg ${Math.round(item.trip.avgSpeedKmh)} km/h` : ''}{item.trip.ongoing ? ' · now' : ''}</span>
                  </li>
                ) : (
                  <li key={`g${item.gap.startAt}`} className="flex items-start gap-3 px-3 py-1 text-xs text-rose-700">
                    <Signal className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>No signal {time(item.gap.startAt)} – {time(item.gap.endAt)} ({formatDuration(item.gap.seconds)}); {(item.gap.distanceM / 1000).toFixed(1)} km apart, not counted</span>
                  </li>
                ))}
              </ol>
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-900">Logged visits vs GPS</h3>
              {visits && visits.rows.length > 0 ? (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-slate-500"><tr><th className="py-1 pr-2 font-medium">Store</th><th className="py-1 pr-2 font-medium">Checked in</th><th className="py-1 pr-2 font-medium">GPS on site</th><th className="py-1 font-medium">Result</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {visits.rows.map(({ beat, stop, verdict }) => (
                        <tr key={beat.id}>
                          <td className="py-1.5 pr-2 font-medium text-slate-800">{beat.storeName}</td>
                          <td className="py-1.5 pr-2 text-slate-600">{beat.checkedInAt ? time(beat.checkedInAt) : '–'}</td>
                          <td className="py-1.5 pr-2 text-slate-600">{stop ? `${time(stop.startAt)} · ${formatDuration(stop.seconds)}` : '–'}</td>
                          <td className="py-1.5"><span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${VERDICT_STYLE[verdict]}`}>{VERDICT_TEXT[verdict]}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="mt-3 text-xs text-slate-500">No beat visits were planned for this person on this day.</p>}
              {visits && visits.unplanned.length > 0 && (
                <p className="mt-3 text-xs text-slate-600"><strong className="text-slate-800">Stopped at stores that were not planned:</strong> {visits.unplanned.map((stop) => `${stop.place!.name} (${formatDuration(stop.seconds)})`).join(', ')}</p>
              )}
              <p className="mt-3 text-[11px] text-slate-500">A stop counts once the phone stays within about 50 m for 2 minutes at a pinned store, or 5 minutes anywhere else. Positions worse than ±100 m and impossible jumps are ignored. Time without signal is never counted as travel.</p>
              {analysis.gaps.length > 0 && (
                <p className="mt-2 text-[11px] text-slate-500" data-testid="gap-explainer"><strong className="text-slate-700">Why a red dotted line?</strong> The phone sent nothing for 20 minutes or more, and the app does not guess a route. It happens when the screen is off or the app is in the background (a browser stops reporting then), when there is no mobile data for a while, or when the phone’s battery saver stops the tracker. The phone app keeps reporting with the screen off. Positions a phone could not upload are kept on it and fill in once it is back online.</p>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
